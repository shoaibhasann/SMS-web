// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRecoveryDatabase } from "../../scripts/database-recovery/replay.mjs";
import { recoveryIds as id, seedRecoveryData } from "../../scripts/database-recovery/synthetic-seed.mjs";

let db: PGlite;
const principal = id.claimantA;
const month = "2026-11-01";

async function call<T = unknown>(actor: string, sql: string, values: unknown[] = [], aal = "aal2", role = "authenticated") {
  await db.exec("savepoint staff_operations_actor");
  try {
    await db.exec(`set local role ${role}`);
    await db.query("select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)",
      [actor, JSON.stringify({ sub: actor, session_id: actor, aal, role })]);
    const { rows } = await db.query<{ value: T }>(sql, values);
    await db.exec("reset role; release savepoint staff_operations_actor");
    return rows[0]?.value;
  } catch (error) {
    await db.exec("rollback to savepoint staff_operations_actor; release savepoint staff_operations_actor");
    throw error;
  }
}

const employees = (actor = id.adminA, school = id.schoolA, query = "") => call<Array<{ id: string; updated_at: string }>>(actor,
  "select public.list_school_hr_employees($1,$2,0) as value", [school, query]);
const saveEmployee = (key: string, name = "Test Employee", updatedAt: string | null = null, salary = "31000.25") => call(id.adminA,
  "select public.save_school_hr_employee($1,$2,'RECOVERY-TEACHER-A',$3,'Academics','Teacher',$4,'active',$5)",
  [id.schoolA, key, name, salary, updatedAt]);
const payroll = (actor = id.adminA, school = id.schoolA) => call<Array<{ id: string; updated_at: string }>>(actor,
  "select public.list_school_hr_payroll($1,$2,0) as value", [school, month]);
const savePayroll = (key: string, employee: string, deduction = "300.10") => call(id.adminA,
  "select public.save_school_hr_payroll($1,$2,$3,$4,31000.25,$5,null)", [id.schoolA, key, employee, month, deduction]);
const transitionPayroll = (key: string, status: string, stamp: string) => call(principal,
  "select public.transition_school_hr_payroll($1,$2,$3,$4)", [id.schoolA, key, status, stamp]);
const leave = (actor: string, school: string | null) => call(actor,
  "select public.list_school_staff_leave($1,0) as value", [school]);
const submit = (actor: string, key: string, reason = "Appointment") => call(actor,
  "select public.submit_school_staff_leave($1,'sick','2026-11-10','2026-11-11',$2)", [key, reason]);
const decide = (actor: string, school: string | null, key: string, status: string, note: string | null = null) => call(actor,
  "select public.decide_school_staff_leave($1,$2,$3,$4)", [school, key, status, note]);

beforeAll(async () => {
  db = await createRecoveryDatabase();
  await seedRecoveryData(db);
  await db.query("update public.profiles set school_id=$1 where id=$2", [id.schoolA, principal]);
  await db.query("insert into public.user_roles(user_id,school_id,role) values($1,$2,'principal')", [principal, id.schoolA]);
  for (const user of [id.adminA, id.adminB, principal, id.teacherA, id.guardianA]) {
    const factor = randomUUID();
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status) values($1,$2,'totp','verified')", [factor, user]);
    await db.query("insert into auth.sessions(id,user_id,aal,factor_id) values($1,$1,'aal2',$2)", [user, factor]);
  }
}, 60_000);
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db?.close(); });

describe("school HR and payroll", () => {
  it("authorizes verified school office staff and preserves an exact monthly payroll record", async () => {
    const employee = randomUUID();
    const draft = randomUUID();
    await saveEmployee(employee);
    await saveEmployee(employee);
    const list = await employees(principal, id.schoolA, "recovery-teacher");
    expect(list).toMatchObject([{ id: employee, salary: 31000.25, full_name: "Test Employee" }]);
    await expect(saveEmployee(employee, "Changed", "2020-01-01")).rejects.toMatchObject({ code: "PT409" });
    await saveEmployee(employee, "Updated", list[0].updated_at);
    await expect(saveEmployee(randomUUID())).rejects.toMatchObject({ code: "PT409" });
    await expect(savePayroll(draft, employee, "31001")).rejects.toMatchObject({ code: "22023" });
    await savePayroll(draft, employee);
    await savePayroll(draft, employee);
    await expect(savePayroll(randomUUID(), employee)).rejects.toMatchObject({ code: "PT409" });
    let records = await payroll();
    expect(records).toMatchObject([{ id: draft, full_name: "Updated", net_salary: 30700.15, status: "draft" }]);
    await expect(transitionPayroll(draft, "paid", records[0].updated_at)).rejects.toMatchObject({ code: "PT409" });
    await transitionPayroll(draft, "processed", records[0].updated_at);
    records = await payroll();
    await transitionPayroll(draft, "paid", records[0].updated_at);
    expect(await payroll()).toMatchObject([{ net_salary: 30700.15, status: "paid" }]);
    expect(await payroll(id.adminB, id.schoolB)).toBeNull();
    for (const other of [id.adminB, id.teacherA, id.guardianA]) {
      await expect(employees(other)).rejects.toMatchObject({ code: "42501" });
      await expect(payroll(other)).rejects.toMatchObject({ code: "42501" });
    }
    await expect(call(id.adminA, "select public.list_school_hr_payroll($1,$2,0)", [id.schoolA, month], "aal1")).rejects.toMatchObject({ code: "42501" });
    await expect(call(id.adminA, "select * from public.hr_payroll")).rejects.toMatchObject({ code: "42501" });
  });
});

describe("staff leave", () => {
  it("keeps teacher requests private, rejects duplicates and records a separate office decision", async () => {
    const request = randomUUID();
    const employee = randomUUID();
    await saveEmployee(employee);
    await submit(id.teacherA, request);
    await submit(id.teacherA, request);
    await expect(submit(id.teacherA, randomUUID())).rejects.toMatchObject({ code: "PT409" });
    expect(await leave(id.teacherA, null)).toMatchObject([{ id: request, status: "pending" }]);
    expect(await leave(principal, id.schoolA)).toMatchObject([{ id: request, status: "pending", full_name: "Test Employee" }]);
    expect(await leave(id.adminB, id.schoolB)).toBeNull();
    await expect(leave(id.guardianA, null)).rejects.toMatchObject({ code: "42501" });
    await expect(leave(id.teacherA, id.schoolA)).rejects.toMatchObject({ code: "42501" });
    await expect(decide(id.teacherA, null, request, "approved")).rejects.toMatchObject({ code: "42501" });
    await expect(decide(id.adminB, id.schoolB, request, "approved")).rejects.toMatchObject({ code: "PT409" });
    await expect(decide(principal, id.schoolA, request, "rejected")).rejects.toMatchObject({ code: "22023" });
    await decide(principal, id.schoolA, request, "rejected", "Please submit different dates.");
    expect(await leave(id.teacherA, null)).toMatchObject([{ id: request, status: "rejected", review_note: "Please submit different dates." }]);
    const next = randomUUID();
    await submit(id.teacherA, next);
    await decide(id.teacherA, null, next, "cancelled");
    await expect(decide(principal, id.schoolA, next, "approved")).rejects.toMatchObject({ code: "PT409" });
    await db.query("delete from auth.sessions where id=$1", [id.teacherA]);
    await expect(leave(id.teacherA, null)).rejects.toMatchObject({ code: "42501" });
  });
});
