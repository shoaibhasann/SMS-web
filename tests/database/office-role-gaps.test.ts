// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRecoveryDatabase } from "../../scripts/database-recovery/replay.mjs";
import { recoveryIds as id, seedRecoveryData } from "../../scripts/database-recovery/synthetic-seed.mjs";

// 20261206090000_close_office_role_gaps: OFF-02, SEC-03/OFF-03, ATT-1/SEC-06, OFF-04, OFF-06.
// 20261206091000_require_live_staff_session: SEC-02.
let db: PGlite;
const office = { principal: randomUUID(), accountant: randomUUID(), reception_staff: randomUUID() };

beforeAll(async () => {
  db = await createRecoveryDatabase();
  await seedRecoveryData(db);
  for (const [role, user] of Object.entries(office)) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())", [user, `${role}@role-gaps.invalid`]);
    await db.query("update public.profiles set school_id=$2 where id=$1", [user, id.schoolA]);
    await db.query("insert into public.user_roles(user_id,school_id,role) values($1,$2,$3)", [user, id.schoolA, role]);
  }
  await db.exec("insert into auth.sessions(id,user_id,aal) select id,id,'aal1' from auth.users");
}, 60_000);
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db?.close(); });

async function as<T>(actor: string, sql: string, params: unknown[] = []) {
  await db.exec("savepoint role_gaps_actor");
  try {
    await db.exec("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
      [actor, JSON.stringify({ sub: actor, session_id: actor, aal: "aal1", role: "authenticated" })]);
    const result = await db.query<T>(sql, params);
    await db.exec("reset role;release savepoint role_gaps_actor");
    return result.rows;
  } catch (error) {
    await db.exec("rollback to savepoint role_gaps_actor;release savepoint role_gaps_actor");
    throw error;
  }
}

async function asPostgres<T>(sql: string, params: unknown[] = []) {
  await db.exec("savepoint role_gaps_owner");
  try {
    const result = await db.query<T>(sql, params);
    await db.exec("release savepoint role_gaps_owner");
    return result.rows;
  } catch (error) {
    await db.exec("rollback to savepoint role_gaps_owner;release savepoint role_gaps_owner");
    throw error;
  }
}

describe("office role gaps closed by 20261206090000", () => {
  it("keeps a pupil's login mapping out of raw office updates (OFF-02)", async () => {
    for (const user of [id.adminA, office.principal, office.accountant, office.reception_staff]) {
      await expect(as(user, "update public.students set profile_id=$2 where id=$1 returning id", [id.pupilA, id.claimantA]))
        .rejects.toMatchObject({ code: "42501" });
      await expect(as(user, "update public.students set profile_id=null where id=$1 returning id", [id.pupilA]))
        .rejects.toMatchObject({ code: "42501" });
    }
    const rows = await db.query<{ profile_id: string | null }>("select profile_id from public.students where id=$1", [id.pupilA]);
    expect(rows.rows[0].profile_id).toBe(id.studentUserA);
  });

  it("still lets the owner-run workflows change a pupil's login mapping", async () => {
    await asPostgres("update public.students set profile_id=null where id=$1", [id.unlinkedPupilA]);
    const rows = await db.query<{ profile_id: string | null }>("select profile_id from public.students where id=$1", [id.unlinkedPupilA]);
    expect(rows.rows[0].profile_id).toBeNull();
  });

  it("gives Reception no raw fee structure, demand or receipt access (SEC-03/OFF-03)", async () => {
    const user = office.reception_staff;
    expect(await as(user, "select id from public.fee_structures where school_id=$1", [id.schoolA])).toEqual([]);
    expect(await as(user, "select id from public.student_fees where school_id=$1", [id.schoolA])).toEqual([]);
    expect(await as(user, "select id from public.fee_payments where school_id=$1", [id.schoolA])).toEqual([]);
    expect(await as(user, "update public.fee_structures set amount=1 where id=$1 returning id", [id.structureA])).toEqual([]);
    await expect(as(user, "insert into public.fee_structures(school_id,academic_year_id,name,frequency,amount) values($1,$2,'Reception tariff','monthly',10)",
      [id.schoolA, id.yearA])).rejects.toMatchObject({ code: "42501" });
  });

  it("keeps the finance roles' fee structure access", async () => {
    for (const user of [office.principal, office.accountant]) {
      expect(await as(user, "select id from public.fee_structures where id=$1", [id.structureA])).toEqual([{ id: id.structureA }]);
      expect(await as(user, "select id from public.student_fees where id=$1", [id.feeA])).toEqual([{ id: id.feeA }]);
    }
  });

  it("gives Accountant and Reception no raw school-wide attendance (ATT-1)", async () => {
    for (const user of [office.accountant, office.reception_staff]) {
      expect(await as(user, "select id from public.attendance where school_id=$1", [id.schoolA])).toEqual([]);
    }
    expect(await as(office.principal, "select id from public.attendance where id=$1", [id.attendanceA])).toEqual([{ id: id.attendanceA }]);
  });

  it("limits office academic reads to School Admin and Principal (SEC-06)", async () => {
    const read = (user: string) => as<{ value: boolean }>(user, "select app_private.academic_office_read($1) as value", [id.schoolA]);
    expect(await read(office.accountant)).toEqual([{ value: false }]);
    expect(await read(office.reception_staff)).toEqual([{ value: false }]);
    expect(await read(office.principal)).toEqual([{ value: true }]);
  });

  it("rejects a duplicate live fee structure for the same scope (OFF-06)", async () => {
    const insert = (name: string, classId: string | null = null) => as(id.adminA,
      "insert into public.fee_structures(school_id,academic_year_id,class_id,name,frequency,amount) values($1,$2,$3,$4,'monthly',900) returning id",
      [id.schoolA, id.yearA, classId, name]);
    expect(await insert("Tuition")).toHaveLength(1);
    await expect(insert(" tuition ")).rejects.toMatchObject({ code: "23505" });
    expect(await insert("Tuition", id.classA)).toHaveLength(1);
    expect(await insert("Transport")).toHaveLength(1);
  });

  it("records one live office payment per UPI or bank transfer reference (OFF-04)", async () => {
    const pay = (method: string, reference: string, receipt: string) => asPostgres(
      `insert into public.fee_payments(school_id,student_fee_id,student_id,receipt_no,amount,payment_method,transaction_id,status,paid_at,office_request_id)
       values($1,$2,$3,$4,100,$5,$6,'paid',now(),$7) returning id`,
      [id.schoolA, id.feeA, id.pupilA, receipt, method, reference, randomUUID()]);
    expect(await pay("upi", "UTR123456", "GAP-1")).toHaveLength(1);
    await expect(pay("upi", " utr123456 ", "GAP-2")).rejects.toMatchObject({ code: "23505" });
    await expect(pay("bank_transfer", "UTR123456", "GAP-3")).rejects.toMatchObject({ code: "23505" });
    expect(await pay("cheque", "000123", "GAP-4")).toHaveLength(1);
    expect(await pay("cheque", "000123", "GAP-5")).toHaveLength(1);
  });

  it("rejects a staff AAL1 token after its Auth session ends, even when MFA is optional (SEC-02)", async () => {
    const gate = (user: string) => as(user, "select set_config('request.path','/rest/v1/students',true) as path, public.check_staff_mfa_request() as gate");
    const state = async (user: string) => (await as<{ value: { allowed: boolean; action: string } }>(user,
      "select public.get_my_staff_mfa_status() as value"))[0].value;
    expect(await state(office.accountant)).toMatchObject({ allowed: true, action: "none" });
    await gate(office.accountant);
    await db.query("delete from auth.sessions where user_id=$1", [office.accountant]);
    await expect(state(office.accountant)).rejects.toMatchObject({ code: "42501" });
    await expect(gate(office.accountant)).rejects.toMatchObject({ code: "42501" });
    expect(await as(office.accountant, "select id from public.fee_structures where id=$1", [id.structureA])).toEqual([]);
  });

  it("keeps family AAL1 access unchanged by the staff live-session rule", async () => {
    expect((await as<{ value: { allowed: boolean } }>(id.guardianA, "select public.get_my_staff_mfa_status() as value"))[0].value)
      .toMatchObject({ allowed: true });
  });
});
