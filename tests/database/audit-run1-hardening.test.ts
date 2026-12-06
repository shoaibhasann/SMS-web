// @vitest-environment node
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRecoveryDatabase } from "../../scripts/database-recovery/replay.mjs";
import { recoveryIds as id, seedRecoveryData } from "../../scripts/database-recovery/synthetic-seed.mjs";

// 20261206120000_audit_run1_hardening: per-network auth request throttle, family live-session readers,
// teacher notice backdating.
let db: PGlite;
const ipA = "a".repeat(64);
const ipB = "b".repeat(64);

beforeAll(async () => {
  db = await createRecoveryDatabase();
  await seedRecoveryData(db);
  await db.exec("insert into auth.sessions(id,user_id,aal) select id,id,'aal1' from auth.users on conflict do nothing");
}, 60_000);
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db?.close(); });

async function as<T>(actor: string, sql: string, params: unknown[] = []) {
  await db.exec("savepoint audit_actor");
  try {
    await db.exec("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
      [actor, JSON.stringify({ sub: actor, session_id: actor, aal: "aal1", role: "authenticated" })]);
    const result = await db.query<T>(sql, params);
    await db.exec("reset role;release savepoint audit_actor");
    return result.rows;
  } catch (error) {
    await db.exec("rollback to savepoint audit_actor;release savepoint audit_actor");
    throw error;
  }
}

const consume = async (action: string, ip: string | null, subject: string) =>
  (await db.query<{ ok: boolean }>("select public.consume_auth_endpoint_attempt($1,$2,$3) as ok", [action, ip, subject])).rows[0].ok;
const endSession = (user: string) => db.query("delete from auth.sessions where user_id=$1", [user]);

describe("auth request throttle is per network (AUTH-THROTTLE)", () => {
  it("does not let one network exhaust another network's recovery budget for the same email", async () => {
    for (let i = 0; i < 3; i++) expect(await consume("recovery_request", ipA, "victim@example.test")).toBe(true);
    expect(await consume("recovery_request", ipA, " Victim@example.test ")).toBe(false);
    expect(await consume("recovery_request", ipB, "victim@example.test")).toBe(true);
  });

  it("keeps the global subject bucket for code verification", async () => {
    for (let i = 0; i < 10; i++) expect(await consume("admin_email_verify", i % 2 ? ipA : ipB, "admin@example.test")).toBe(true);
    expect(await consume("admin_email_verify", "c".repeat(64), "admin@example.test")).toBe(false);
  });
});

describe("family readers need a live session (FAMILY-LIVE)", () => {
  it("serves the family fee ledger only while the guardian's session is live", async () => {
    await as(id.guardianA, "select public.get_family_fee_ledger($1,10,0)", [id.pupilA]);
    await endSession(id.guardianA);
    await expect(as(id.guardianA, "select public.get_family_fee_ledger($1,10,0)", [id.pupilA])).rejects.toMatchObject({ code: "42501" });
  });

  it("stops the family timetable after sign-out", async () => {
    await endSession(id.guardianA);
    await expect(as(id.guardianA, "select public.get_family_timetable($1)", [id.pupilA])).rejects.toMatchObject({ code: "42501" });
  });

  it("shows school notices to a guardian only while the session is live", async () => {
    expect(await as(id.guardianA, "select id from public.notices where id=$1", [id.noticeA])).toEqual([{ id: id.noticeA }]);
    await endSession(id.guardianA);
    expect(await as(id.guardianA, "select id from public.notices where id=$1", [id.noticeA])).toEqual([]);
  });

  it("returns no absence alerts once the guardian's session ends", async () => {
    await db.query("insert into app_private.guardian_absence_alerts(attendance_id,student_id,parent_id,recipient_user_id) values($1,$2,$3,$4) on conflict do nothing",
      [id.attendanceA, id.pupilA, id.parentA, id.guardianA]);
    const inbox = async () => (await as<{ value: { alerts: unknown[] } }>(id.guardianA, "select public.get_guardian_absence_inbox() as value"))[0].value.alerts;
    expect(await inbox()).toHaveLength(1);
    await endSession(id.guardianA);
    expect(await inbox()).toEqual([]);
  });
});

describe("teacher notices cannot be backdated (NOTICE-BACKDATE)", () => {
  const audience = () => JSON.stringify({ roles: ["student", "parent"], teacher_id: id.teacherRecordA });
  const insert = (actor: string, publishedAt: string) => as(actor,
    "insert into public.notices(school_id,title,content,audience,published_at,created_by) values($1,'T','Body',$2::jsonb,$3::timestamptz,$4) returning id",
    [id.schoolA, audience(), publishedAt, actor]);

  it("rejects a teacher notice dated in a previous year", async () => {
    await expect(insert(id.teacherA, new Date(Date.now() - 400 * 86_400_000).toISOString())).rejects.toMatchObject({ code: "42501" });
  });

  it("still allows a teacher to publish now or schedule ahead", async () => {
    expect(await insert(id.teacherA, new Date().toISOString())).toHaveLength(1);
    expect(await insert(id.teacherA, new Date(Date.now() + 2 * 86_400_000).toISOString())).toHaveLength(1);
  });
});
