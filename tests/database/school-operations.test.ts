// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRecoveryDatabase } from "../../scripts/database-recovery/replay.mjs";
import { recoveryIds as id, seedRecoveryData } from "../../scripts/database-recovery/synthetic-seed.mjs";
import type {
  FamilyLibraryPage, FamilyTransport, LibraryBook, LibraryIssue, LibraryPage, TransportAssignment,
  TransportPage, TransportRoute, TransportVehicle,
} from "../../lib/school-operations";

const principal = id.claimantA;
let db: PGlite, today: string;

async function rpc<T>(user: string, call: string, values: unknown[], role = "authenticated", aal = "aal2") {
  await db.exec("savepoint school_operations");
  try {
    await db.exec(`set local role ${role}`);
    await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
      [user, JSON.stringify({ sub: user, session_id: user, role, aal })]);
    const { rows } = await db.query<{ value: T }>(call, values);
    await db.exec("reset role; release savepoint school_operations");
    return rows[0]?.value;
  } catch (error) {
    await db.exec("rollback to savepoint school_operations; release savepoint school_operations");
    throw error;
  }
}

const catalogue = (school = id.schoolA, actor = id.adminA, offset = 0, limit = 25) => rpc<LibraryPage>(actor,
  "select public.get_school_library($1,$2,$3) as value", [school, offset, limit]);
const saveBook = (book: string, copies = 1, revision: number | null = null, title = "Science", school = id.schoolA) =>
  rpc<LibraryBook>(principal, "select public.save_school_library_book($1,$2,$3,'Author','ISBN','Reference',$4,$5) as value",
    [school, book, title, copies, revision]);
const issue = (book: string, loan: string, pupil = id.pupilA, school = id.schoolA) => rpc<LibraryIssue>(id.adminA,
  "select public.issue_school_library_book($1,$2,$3,$4,$5) as value", [school, loan, book, pupil, today]);
const returnBook = (loan: string, school = id.schoolA, actor = id.adminA) => rpc<LibraryIssue>(actor,
  "select public.return_school_library_book($1,$2) as value", [school, loan]);
const familyLibrary = (actor = id.guardianA, pupil = id.pupilA, role = "parent", limit = 25) => rpc<FamilyLibraryPage>(actor,
  "select public.get_family_library($1,$2,$3,0) as value", [role, pupil, limit], "authenticated", "aal1");

const transport = (school = id.schoolA, actor = id.adminA, offset = 0, limit = 25) => rpc<TransportPage>(actor,
  "select public.get_school_transport($1,$2,$3) as value", [school, offset, limit]);
const vehicle = (vehicleId: string, number = "DL 01 AB 1234", capacity: number | null = 1, revision: number | null = null,
  status = "active", school = id.schoolA, actor = id.adminA) => rpc<TransportVehicle>(actor,
  "select public.save_school_transport_vehicle($1,$2,$3,'Bus',$4,'Office-only Driver',$5,$6) as value",
  [school, vehicleId, number, capacity, status, revision]);
const route = (routeId: string, vehicleId: string | null, revision: number | null = null, name = "Morning route") =>
  rpc<TransportRoute>(principal, "select public.save_school_transport_route($1,$2,$3,$4,array['Library','School'],$5) as value",
    [id.schoolA, routeId, name, vehicleId, revision]);
const assign = (assignment: string, routeId: string, pupil = id.pupilA, pickup = "Library", school = id.schoolA) => rpc<TransportAssignment>(id.adminA,
  "select public.assign_school_transport($1,$2,$3,$4,$5,'School') as value", [school, assignment, pupil, routeId, pickup]);
const end = (assignment: string, source = "assignment", school = id.schoolA) => rpc<TransportAssignment>(principal,
  "select public.end_school_transport_assignment($1,$2,$3) as value", [school, assignment, source]);
const familyTransport = (actor = id.studentUserA, pupil = id.pupilA, role = "student") => rpc<FamilyTransport>(actor,
  "select public.get_family_transport($1,$2) as value", [role, pupil], "authenticated", "aal1");

beforeAll(async () => {
  db = await createRecoveryDatabase();
  await seedRecoveryData(db);
  await db.query("update public.profiles set school_id=$1 where id=$2", [id.schoolA, principal]);
  await db.query("insert into public.user_roles(user_id,school_id,role) values($1,$2,'principal')", [principal, id.schoolA]);
  for (const user of [id.adminA, id.adminB, principal, id.teacherA]) {
    const factor = randomUUID();
    await db.query("insert into auth.mfa_factors(id,user_id,factor_type,status) values($1,$2,'totp','verified')", [factor, user]);
    await db.query("insert into auth.sessions(id,user_id,aal,factor_id) values($1,$1,'aal2',$2)", [user, factor]);
  }
  for (const user of [id.guardianA, id.studentUserA, id.studentUserB]) {
    await db.query("insert into auth.sessions(id,user_id,aal) values($1,$1,'aal1')", [user]);
  }
  today = (await db.query<{ today: string }>("select (now() at time zone 'Asia/Kolkata')::date::text as today")).rows[0].today;
}, 60_000);
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db?.close(); });

describe("Library operations", () => {
  it("keeps stock and catalogue version consistent across issue, replay, edit and return", async () => {
    const book = randomUUID(), loan = randomUUID();
    const original = await saveBook(book);
    expect(original).toMatchObject({ id: book, total_copies: 1, available_copies: 1, revision: 1 });
    expect(await saveBook(book)).toEqual(original);
    await expect(saveBook(book, 2)).rejects.toMatchObject({ code: "PT409" });

    const issued = await issue(book, loan);
    expect(issued).toMatchObject({ id: loan, student_id: id.pupilA, title: "Science", due_date: today,
      returned_at: null, fine: 0, status: "issued" });
    expect(await issue(book, loan)).toEqual(issued);
    await expect(issue(book, loan, id.unlinkedPupilA)).rejects.toMatchObject({ code: "PT409" });
    await expect(issue(book, randomUUID(), id.unlinkedPupilA)).rejects.toMatchObject({ code: "PT409" });
    await expect(issue(book, randomUUID(), id.pupilB)).rejects.toMatchObject({ code: "22023" });
    await expect(saveBook(book, 0, 1)).rejects.toMatchObject({ code: "PT409" });
    expect((await catalogue()).books[0]).toMatchObject({ available_copies: 0, revision: 1 });

    const edited = await saveBook(book, 3, 1, "Natural Science");
    expect(edited).toMatchObject({ title: "Natural Science", total_copies: 3, available_copies: 2, revision: 2 });
    expect(await saveBook(book, 3, 1, "Natural Science")).toEqual(edited);
    await expect(saveBook(book, 3, 1, "Stale title")).rejects.toMatchObject({ code: "PT409" });
    const returned = await returnBook(loan);
    expect(returned).toMatchObject({ status: "returned", returned_at: expect.any(String), fine: 0 });
    expect(await returnBook(loan)).toEqual(returned);
    expect(await issue(book, loan)).toEqual(returned);
    expect(await catalogue()).toMatchObject({ books: [{ total_copies: 3, available_copies: 3, revision: 2 }], issues: [returned],
      books_has_more: false, issues_has_more: false });
  });

  it("returns only the current pupil's books, refuses revoked and cross-school actors, and retains historical issues", async () => {
    const book = randomUUID(), loan = randomUUID(), unrelated = randomUUID();
    await saveBook(book, 2);
    await issue(book, loan);
    await issue(book, unrelated, id.unlinkedPupilA);
    const parent = await familyLibrary();
    expect(parent).toMatchObject({ user_id: id.guardianA, school_id: id.schoolA, student_id: id.pupilA, loans: [{ id: loan }], has_more: false });
    expect(parent.loans[0]).not.toHaveProperty("student_name");
    expect((await familyLibrary(id.studentUserA, id.pupilA, "student")).loans).toEqual(parent.loans);
    await expect(familyLibrary(id.studentUserA, id.pupilA, "parent")).rejects.toMatchObject({ code: "42501" });
    await expect(familyLibrary(id.guardianA, id.unlinkedPupilA)).rejects.toMatchObject({ code: "42501" });
    await expect(familyLibrary(id.studentUserB, id.pupilA, "student")).rejects.toMatchObject({ code: "42501" });
    await expect(catalogue(id.schoolA, id.teacherA)).rejects.toMatchObject({ code: "42501" });
    await expect(catalogue(id.schoolA, id.adminB)).rejects.toMatchObject({ code: "42501" });
    await expect(returnBook(loan, id.schoolB, id.adminB)).rejects.toMatchObject({ code: "PT409" });
    await db.query("delete from auth.sessions where id=$1", [id.studentUserA]);
    await db.query("delete from public.student_parents where student_id=$1", [id.pupilA]);
    await expect(familyLibrary(id.studentUserA, id.pupilA, "student")).rejects.toMatchObject({ code: "42501" });
    await expect(familyLibrary()).rejects.toMatchObject({ code: "42501" });

    const first = await catalogue(id.schoolA, principal, 0, 1);
    expect(first).toMatchObject({ books_has_more: false, issues_has_more: true });
    expect((await catalogue(id.schoolA, principal, 1, 1)).issues[0].id).not.toBe(first.issues[0].id);
    expect(await catalogue(id.schoolB, id.adminB)).toEqual({ books: [], issues: [], books_has_more: false, issues_has_more: false });
    await expect(rpc(id.adminA, "delete from public.library_issues where id=$1", [loan])).rejects.toMatchObject({ code: "42501" });
  });
});

describe("Transport operations", () => {
  it("enforces school, seat, stop and assignment guards and replays an end/reassignment safely", async () => {
    const bus = randomUUID(), routeId = randomUUID(), assignment = randomUUID(), secondRoute = randomUUID(), foreign = randomUUID();
    await vehicle(foreign, "OTHER", 2, null, "active", id.schoolB, id.adminB);
    await expect(route(routeId, foreign)).rejects.toMatchObject({ code: "22023" });
    const originalVehicle = await vehicle(bus, " dl 01 ab 1234 ");
    expect(originalVehicle).toMatchObject({ vehicle_number: "DL 01 AB 1234", revision: 1 });
    await expect(vehicle(randomUUID())).rejects.toMatchObject({ code: "PT409" });
    expect(await vehicle(bus)).toEqual(originalVehicle);
    expect(await route(routeId, bus)).toMatchObject({ id: routeId, vehicle_id: bus, stops: ["Library", "School"], revision: 1 });
    await expect(route(secondRoute, bus)).rejects.toMatchObject({ code: "PT409" });
    await expect(assign(assignment, routeId, id.pupilA, "Unknown")).rejects.toMatchObject({ code: "22023" });

    const active = await assign(assignment, routeId);
    expect(active).toMatchObject({ id: assignment, source: "assignment", student_id: id.pupilA, route_id: routeId,
      status: "active", start_date: today, end_date: null });
    expect(await assign(assignment, routeId)).toEqual(active);
    await expect(assign(randomUUID(), routeId, id.unlinkedPupilA)).rejects.toMatchObject({ code: "PT409" });
    await expect(assign(randomUUID(), routeId, id.pupilB)).rejects.toMatchObject({ code: "22023" });
    await expect(route(routeId, null, 1)).rejects.toMatchObject({ code: "PT409" });
    await expect(vehicle(bus, "DL 01 AB 1234", null, 1)).rejects.toMatchObject({ code: "PT409" });
    const renamed = await route(routeId, bus, 1, "Morning express");
    expect(await route(routeId, bus, 1, "Morning express")).toEqual(renamed);
    await expect(route(routeId, bus, 1, "Stale edit")).rejects.toMatchObject({ code: "PT409" });
    const edited = await vehicle(bus, "DL 01 AB 8888", 2, 1);
    expect(await vehicle(bus, "DL 01 AB 8888", 2, 1)).toEqual(edited);
    await expect(assign(randomUUID(), routeId)).rejects.toMatchObject({ code: "PT409" });

    await db.query("update public.transport_vehicles set driver_mobile='PRIVATE1' where id=$1", [bus]);
    await db.query("update public.transport_routes set driver_phone='PRIVATE2' where id=$1", [routeId]);
    const own = await familyTransport();
    expect(own).toEqual({ user_id: id.studentUserA, school_id: id.schoolA, student_id: id.pupilA, assignments: [
      { id: assignment, route_id: routeId, route_name: "Morning express", vehicle_number: "DL 01 AB 8888",
        pickup_stop: "Library", drop_stop: "School", start_date: today },
    ] });
    expect((await familyTransport(id.guardianA, id.pupilA, "parent")).assignments).toEqual(own.assignments);
    await expect(familyTransport(id.guardianA, id.unlinkedPupilA, "parent")).rejects.toMatchObject({ code: "42501" });
    await expect(familyTransport(id.studentUserB)).rejects.toMatchObject({ code: "42501" });
    await expect(transport(id.schoolA, id.adminB)).rejects.toMatchObject({ code: "42501" });
    await expect(rpc(id.adminA, "delete from public.transport_vehicles where id=$1", [bus])).rejects.toMatchObject({ code: "42501" });

    const ended = await end(assignment);
    expect(ended).toMatchObject({ status: "ended", end_date: today });
    expect(await end(assignment)).toEqual(ended);
    expect((await familyTransport()).assignments).toEqual([]);
    const replacement = randomUUID();
    expect(await assign(replacement, routeId)).toMatchObject({ id: replacement, status: "active" });
    const page = await transport(id.schoolA, principal, 0, 1);
    expect(page).toMatchObject({ routes_has_more: false, vehicles_has_more: false, assignments_has_more: true });
    expect((await transport(id.schoolA, principal, 1, 1)).assignments[0].id).not.toBe(page.assignments[0].id);
  });

  it("returns and ends legacy allocations, and ends an upcoming reservation without blocking new seats", async () => {
    const legacyRoute = randomUUID(), allocation = randomUUID(), upcoming = randomUUID();
    const oldDetails = [{ name: "Legacy stop", time: "08:30" }];
    await db.query("insert into public.transport_routes(id, school_id, name, vehicle_no, route_details) values($1,$2,'Legacy','OLD',$3)",
      [legacyRoute, id.schoolA, JSON.stringify(oldDetails)]);
    await db.query("insert into public.transport_allocations(id,school_id,student_id,route_id,stop_name) values($1,$2,$3,$4,'Legacy stop')",
      [allocation, id.schoolA, id.pupilA, legacyRoute]);
    expect((await transport()).routes).toMatchObject([{ id: legacyRoute, stops: ["Legacy stop"], vehicle_number: "OLD", revision: 1 }]);
    expect((await familyTransport()).assignments).toMatchObject([{ id: allocation, pickup_stop: "Legacy stop", vehicle_number: "OLD" }]);
    expect(await end(allocation, "allocation")).toMatchObject({ id: allocation, status: "ended", end_date: today });
    expect((await familyTransport()).assignments).toEqual([]);

    const bus = randomUUID();
    await vehicle(bus);
    await route(legacyRoute, bus, 1);
    await route(legacyRoute, bus, 2, "Renamed legacy route");
    expect((await db.query("select route_details from public.transport_routes where id=$1", [legacyRoute])).rows)
      .toEqual([{ route_details: oldDetails }]);
    await db.query("insert into public.transport_assignments(id,route_id,student_id,start_date) values($1,$2,$3,$4::date+1)",
      [upcoming, legacyRoute, id.pupilA, today]);
    expect((await familyTransport()).assignments).toEqual([]);
    await expect(assign(randomUUID(), legacyRoute)).rejects.toMatchObject({ code: "PT409" });
    expect(await end(upcoming)).toMatchObject({ id: upcoming, status: "ended" });
    expect(await assign(randomUUID(), legacyRoute)).toMatchObject({ status: "active" });
  });
});
