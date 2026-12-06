// @vitest-environment node
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createRecoveryDatabase } from "../../scripts/database-recovery/replay.mjs";
import { recoveryIds as id, seedRecoveryData } from "../../scripts/database-recovery/synthetic-seed.mjs";

type Event = { id: string; start_at: string; revision: number; status: string };
type Page = { events: Event[]; has_more: boolean };
const start = "2026-12-04T10:00:00+05:30";
const principal = id.claimantA;
const familyUsers = [id.guardianA, id.studentUserA];
let db: PGlite;

async function asRole<T>(user: string, sql: string, args: unknown[] = [],
  aal = familyUsers.includes(user) ? "aal1" : "aal2", role = "authenticated", storageOperation = "") {
  await db.exec("savepoint school_events_actor");
  try {
    await db.exec(`set local role ${role}`);
    await db.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true),
      set_config('storage.operation',$3,true)`, [user, JSON.stringify({ sub: user, session_id: user, aal, role }), storageOperation]);
    const { rows } = await db.query<{ value: T }>(sql, args);
    await db.exec("reset role; release savepoint school_events_actor");
    return rows[0]?.value;
  } catch (error) {
    await db.exec("rollback to savepoint school_events_actor; release savepoint school_events_actor");
    throw error;
  }
}

const list = (user = id.adminA, school = id.schoolA, limit = 25, after: Event | null = null) => asRole<Page>(user,
  "select public.list_school_events($1,$2,$3,$4) as value", [school, limit, after?.start_at ?? null, after?.id ?? null]);
const create = (event: string, { user = id.adminA, school = id.schoolA, title = "Term meeting", end = null as string | null,
  allDay = false, eventStart = start, eventType = "ptm" } = {}) => asRole<Event>(user,
  "select public.create_school_event($1,$2,$3,'Line 1' || chr(10) || 'Line 2',$4,$5,$6,$7,'Hall') as value",
  [school, event, title, eventType, eventStart, end, allDay]);
const update = (event: string, revision: number | null, user = principal, school = id.schoolA) => asRole<Event>(user,
  "select public.update_school_event($1,$2,'Rescheduled',null,'ptm',$3,null,false,null,$4) as value", [school, event, start, revision]);
const cancel = (event: string, revision: number, user = principal, school = id.schoolA) => asRole<Event>(user,
  "select public.cancel_school_event($1,$2,$3) as value", [school, event, revision]);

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
  for (const user of familyUsers) {
    await db.query("insert into auth.sessions(id,user_id,aal) values($1,$1,'aal1')", [user]);
  }
}, 60_000);
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db?.close(); });

describe("school events", () => {
  it("reads legacy rows through an active same-school Office account and keeps raw access closed", async () => {
    const legacy = randomUUID();
    await db.query(`insert into public.school_events(id,school_id,title,start_at,audience,status,class_id)
      values($1,$2,'Existing class event',$3,'selected_classes','completed',$4)`, [legacy, id.schoolA, start, id.classA]);
    expect(await list(principal)).toMatchObject({ events: [{ id: legacy, title: "Existing class event", status: "completed",
      audience: "selected_classes", revision: 1 }], has_more: false });
    expect(await list(id.adminB, id.schoolB)).toEqual({ events: [], has_more: false });
    for (const user of [id.adminB, id.teacherA, id.guardianA, id.studentUserA]) {
      await expect(list(user)).rejects.toMatchObject({ code: "42501" });
    }
    await expect(update(legacy, 1)).rejects.toMatchObject({ code: "PT409" });
    await expect(cancel(legacy, 1)).rejects.toMatchObject({ code: "PT409" });
    await expect(asRole(id.adminA, "select public.list_school_events($1) as value", [id.schoolA], "aal1"))
      .rejects.toMatchObject({ code: "42501" });
    for (const role of ["anon", "authenticated", "service_role"]) {
      await expect(asRole(id.adminA, "select id as value from public.school_events", [], "aal2", role))
        .rejects.toMatchObject({ code: "42501" });
      await expect(asRole(id.adminA, "delete from public.school_events where id=$1", [legacy], "aal2", role))
        .rejects.toMatchObject({ code: "42501" });
    }
    await expect(asRole(id.adminA, "select public.list_school_events($1) as value", [id.schoolA], "aal2", "anon"))
      .rejects.toMatchObject({ code: "42501" });
    const saved = await db.query("select class_id from public.school_events where id=$1", [legacy]);
    expect(saved.rows).toEqual([{ class_id: id.classA }]);
  });

  it("rejects inactive school, revoked session, and removed Office membership", async () => {
    await db.query("update public.schools set is_active=false where id=$1", [id.schoolA]);
    await expect(list()).rejects.toMatchObject({ code: "42501" });
    await db.query("update public.schools set is_active=true where id=$1", [id.schoolA]);
    await db.query("delete from auth.sessions where id=$1", [id.adminA]);
    await expect(create(randomUUID())).rejects.toMatchObject({ code: "42501" });
    await db.query("delete from public.user_roles where user_id=$1 and role='principal'", [principal]);
    await expect(list(principal)).rejects.toMatchObject({ code: "42501" });
  });

  it("replays the original create, guards each edit and cancellation, and preserves cancelled rows", async () => {
    const event = randomUUID();
    const newEvent = await create(event);
    expect(newEvent).toMatchObject({ id: event, title: "Term meeting", audience: "staff", revision: 1, status: "scheduled" });
    expect(newEvent).not.toHaveProperty("create_payload");
    expect(await create(event, { eventStart: "2026-12-04T04:30:00Z" })).toEqual(newEvent);
    await expect(create(event, { title: "Different text" })).rejects.toMatchObject({ code: "PT409" });
    await expect(create(event, { user: principal })).rejects.toMatchObject({ code: "PT409" });
    await expect(create(event, { user: id.adminB, school: id.schoolB })).rejects.toMatchObject({ code: "PT409" });
    await expect(update(event, 1, id.adminB, id.schoolB)).rejects.toMatchObject({ code: "PT409" });
    await expect(cancel(event, 1, id.adminB, id.schoolB)).rejects.toMatchObject({ code: "PT409" });
    await expect(update(event, null)).rejects.toMatchObject({ code: "22023" });

    const edited = await update(event, 1);
    expect(edited).toMatchObject({ id: event, title: "Rescheduled", revision: 2, status: "scheduled" });
    await expect(update(event, 1)).rejects.toMatchObject({ code: "PT409" });
    await expect(cancel(event, 1)).rejects.toMatchObject({ code: "PT409" });
    const cancelled = await cancel(event, 2);
    expect(cancelled).toMatchObject({ id: event, title: "Rescheduled", revision: 3, status: "cancelled" });
    await expect(update(event, 3)).rejects.toMatchObject({ code: "PT409" });
    await expect(cancel(event, 3)).rejects.toMatchObject({ code: "PT409" });
    expect(await create(event)).toEqual(cancelled);
    expect(await list()).toEqual({ events: [cancelled], has_more: false });
  });

  it("pages equal start times using both cursor values and bounds the page size", async () => {
    const keys = [randomUUID(), randomUUID(), randomUUID()].sort().reverse();
    for (const key of keys) await create(key);
    const first = await list(id.adminA, id.schoolA, 2);
    expect(first.events.map((event) => event.id)).toEqual(keys.slice(0, 2));
    expect(first.has_more).toBe(true);
    const last = await list(id.adminA, id.schoolA, 2, first.events[1]);
    expect(last.events.map((event) => event.id)).toEqual(keys.slice(2));
    expect(last.has_more).toBe(false);
    await expect(list(id.adminA, id.schoolA, 51)).rejects.toMatchObject({ code: "22023" });
    await expect(asRole(id.adminA, "select public.list_school_events($1, 2, $2, null) as value", [id.schoolA, start]))
      .rejects.toMatchObject({ code: "22023" });
  });

  it("validates event text, type and school-local date and time", async () => {
    for (const invalid of [
      { title: "   " }, { title: "x".repeat(121) }, { eventType: "unknown" }, { eventStart: "infinity" },
      { end: start }, { allDay: true }, { allDay: true, eventStart: "2026-12-04T00:00:00+05:30", end: start },
    ]) await expect(create(randomUUID(), invalid)).rejects.toMatchObject({ code: "22023" });
    expect(await create(randomUUID(), { allDay: true, eventStart: "2026-12-04T00:00:00+05:30" }))
      .toMatchObject({ start_at: "2026-12-03T18:30:00+00:00", end_at: null, all_day: true });
    expect(await create(randomUUID(), { allDay: true, eventStart: "2026-12-04T00:00:00+05:30", end: "2026-12-06T00:00:00+05:30" }))
      .toMatchObject({ end_at: "2026-12-05T18:30:00+00:00", all_day: true });
    expect(await create(randomUUID(), { end: "2026-12-05T01:00:00+05:30" }))
      .toMatchObject({ end_at: "2026-12-04T19:30:00+00:00", all_day: false });
  });

  it("keeps an unchanged legacy schedule when editing other event details", async () => {
    const legacy = randomUUID();
    await db.query("insert into public.school_events(id,school_id,title,start_at,all_day,audience) values($1,$2,'Old event',$3,true,'everyone')",
      [legacy, id.schoolA, start]);
    const revise = (when: string) => asRole<Event>(principal,
      "select public.update_school_event($1,$2,'New title',null,'other',$3,null,true,null,1) as value", [id.schoolA, legacy, when]);
    await expect(revise("2026-12-04T11:00:00+05:30")).rejects.toMatchObject({ code: "22023" });
    expect(await revise(start)).toMatchObject({ title: "New title", start_at: "2026-12-04T04:30:00+00:00", all_day: true,
      audience: "everyone", revision: 2 });
  });
});

describe("school family publications", () => {
  type Document = { id: string; school_id: string; revision: number; status: string; file_path: string };
  const saveDocument = (key: string, title = "Family circular", aal = "aal2") => asRole<Document>(id.adminA,
    "select public.create_school_document($1,$2,$3,'Read before Friday','Circular.pdf') as value", [id.schoolA, key, title], aal);
  const documentStatus = (key: string, revision: number, action: string, user = principal, school = id.schoolA) => asRole<Document>(user,
    "select public.set_school_document_status($1,$2,$3,$4) as value", [school, key, revision, action]);
  const familyDocuments = (user = id.guardianA, role = "parent", student = id.pupilA) => asRole<{ documents: Document[]; has_more: boolean }>(user,
    "select public.list_family_school_documents($1,$2) as value", [role, student]);
  const upload = (path: string, user = id.adminA, owner = user, aal = "aal2", operation = "object.upload") => asRole(user,
    `insert into storage.objects(bucket_id,name,owner_id,metadata) values('school-assets',$1,$2,'{"size":4096,"mimetype":"application/pdf"}')`,
    [path, owner], aal, "authenticated", operation);
  const object = (path: string, user: string, operation = "", aal?: string) => asRole<string>(user,
    "select name as value from storage.objects where bucket_id='school-assets' and name=$1", [path], aal, "authenticated", operation);
  const grant = (key: string, user: string, aal?: string) => asRole(user,
    "select public.authorize_private_school_document($1) as value", [key], aal);

  it("creates an owned PDF exactly once and authorizes downloads only through current scope", async () => {
    const key = randomUUID(), path = `${id.schoolA}/documents/${key}.pdf`;
    await expect(saveDocument(key)).rejects.toMatchObject({ code: "22023" });
    await expect(upload(path, id.guardianA)).rejects.toMatchObject({ code: "42501" });
    await expect(upload(path, id.adminB)).rejects.toMatchObject({ code: "42501" });
    await expect(upload(path, id.adminA, id.guardianA)).rejects.toMatchObject({ code: "42501" });
    await expect(upload(path, id.adminA, id.adminA, "aal1")).rejects.toMatchObject({ code: "42501" });
    await expect(upload(path, id.adminA, id.adminA, "aal2", "")).rejects.toMatchObject({ code: "42501" });
    await upload(path);

    expect(await object(path, id.adminA, "object.upload")).toBe(path);
    expect(await object(path, id.adminA)).toBeUndefined();
    expect(await object(path, id.adminA, "object.get_authenticated", "aal1")).toBeUndefined();
    const saved = await saveDocument(key);
    expect(saved).toMatchObject({ id: key, school_id: id.schoolA, file_path: path, revision: 1, status: "active",
      published_to_families: false, file_size: 4096 });
    expect(await saveDocument(key)).toEqual(saved);
    expect(await grant(key, principal)).toMatchObject({
      id: key, kind: "school-document", bucket: "school-assets", path, byte_size: 4096, version: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    await expect(grant(key, id.adminA, "aal1")).rejects.toMatchObject({ code: "42501" });
    await expect(grant(key, id.guardianA)).rejects.toMatchObject({ code: "42501" });
    await expect(saveDocument(key, "Different circular")).rejects.toMatchObject({ code: "PT409" });
    await expect(saveDocument(key, "Family circular", "aal1")).rejects.toMatchObject({ code: "42501" });
    expect(await familyDocuments()).toEqual({ documents: [], has_more: false });
    expect(await object(path, id.guardianA, "object.get_authenticated")).toBeUndefined();

    await expect(documentStatus(key, 1, "share", id.adminB, id.schoolB)).rejects.toMatchObject({ code: "PT409" });
    expect(await documentStatus(key, 1, "share")).toMatchObject({ revision: 2, published_to_families: true });
    const family = await familyDocuments();
    expect(family.documents).toMatchObject([{ id: key, school_id: id.schoolA, file_path: path }]);
    expect(family.documents[0]).not.toHaveProperty("uploaded_by");
    expect((await familyDocuments(id.studentUserA, "student")).documents).toEqual(family.documents);
    await expect(familyDocuments(id.guardianA, "parent", id.unlinkedPupilA)).rejects.toMatchObject({ code: "42501" });
    expect(await grant(key, id.guardianA, "aal1")).toMatchObject({ id: key, user_id: id.guardianA, path });
    expect(await grant(key, id.studentUserA)).toMatchObject({ id: key, user_id: id.studentUserA, path });
    await expect(grant(key, id.teacherA)).rejects.toMatchObject({ code: "42501" });
    await expect(grant(key, id.adminB)).rejects.toMatchObject({ code: "42501" });
    expect(await object(path, id.guardianA, "storage.object.get_authenticated")).toBeUndefined();
    expect(await object(path, id.adminA, "object.get_authenticated")).toBeUndefined();
    expect(await object(path, id.adminA, "object.sign")).toBeUndefined();
    expect(await object(path, id.guardianA, "object.list")).toBeUndefined();
    expect(await object(path, id.guardianA)).toBeUndefined();
    expect(await object(path, id.teacherA, "object.get_authenticated")).toBeUndefined();
    expect(await object(path, id.adminB, "object.get_authenticated")).toBeUndefined();

    await db.query("update public.students set status='withdrawn' where id=$1", [id.pupilA]);
    await expect(grant(key, id.guardianA)).rejects.toMatchObject({ code: "42501" });
    expect(await object(path, id.guardianA, "object.get_authenticated")).toBeUndefined();
    await expect(familyDocuments()).rejects.toMatchObject({ code: "42501" });
    await db.query("update public.students set status='active' where id=$1", [id.pupilA]);
    await db.query("update public.schools set is_active=false where id=$1", [id.schoolA]);
    await expect(grant(key, id.guardianA)).rejects.toMatchObject({ code: "42501" });
    expect(await object(path, id.guardianA, "object.get_authenticated")).toBeUndefined();
    await expect(familyDocuments()).rejects.toMatchObject({ code: "42501" });
    await db.query("update public.schools set is_active=true where id=$1", [id.schoolA]);
    await db.query("delete from auth.sessions where id=$1", [id.guardianA]);
    await expect(grant(key, id.guardianA)).rejects.toMatchObject({ code: "42501" });
    expect(await object(path, id.guardianA, "object.get_authenticated")).toBeUndefined();
    await expect(familyDocuments()).rejects.toMatchObject({ code: "42501" });
    expect(await documentStatus(key, 2, "archive")).toMatchObject({ revision: 3, published_to_families: false, status: "archived" });
    await expect(grant(key, id.studentUserA)).rejects.toMatchObject({ code: "42501" });
    expect(await familyDocuments(id.studentUserA, "student")).toEqual({ documents: [], has_more: false });
    expect(await object(path, id.studentUserA, "object.get_authenticated")).toBeUndefined();
  });

  it("publishes only school-wide upcoming events to their own school and removes cancelled events from family", async () => {
    const eventId = randomUUID(), otherSchool = randomUUID(), classOnly = randomUUID();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const shared = (event: string, revision: number, school = id.schoolA, user = id.adminA) => asRole<Event>(user,
      "select public.set_school_event_family_visibility($1,$2,$3,true) as value", [school, event, revision]);
    const familyEvents = (user = id.guardianA, role = "parent", student = id.pupilA) => asRole<Page>(user,
      "select public.list_family_school_events($1,$2) as value", [role, student]);

    await create(eventId, { eventStart: future });
    await create(otherSchool, { user: id.adminB, school: id.schoolB, eventStart: future });
    await shared(otherSchool, 1, id.schoolB, id.adminB);
    await db.query(`insert into public.school_events(id,school_id,title,start_at,audience,class_id)
      values($1,$2,'Class event',$3,'selected_classes',$4)`, [classOnly, id.schoolA, future, id.classA]);
    await expect(shared(classOnly, 1)).rejects.toMatchObject({ code: "PT409" });
    expect(await familyEvents()).toEqual({ events: [], has_more: false });
    expect(await shared(eventId, 1)).toMatchObject({ revision: 2, published_to_families: true });
    await expect(shared(eventId, 1)).rejects.toMatchObject({ code: "PT409" });
    const visible = await familyEvents();
    expect(visible).toMatchObject({ events: [{ id: eventId, status: "scheduled" }], has_more: false });
    expect(visible.events[0]).not.toHaveProperty("revision");
    expect((await familyEvents(id.studentUserA, "student")).events).toEqual(visible.events);
    await expect(familyEvents(id.guardianA, "parent", id.unlinkedPupilA)).rejects.toMatchObject({ code: "42501" });
    await db.query("update public.students set status='withdrawn' where id=$1", [id.pupilA]);
    await expect(familyEvents()).rejects.toMatchObject({ code: "42501" });
    await db.query("update public.students set status='active' where id=$1", [id.pupilA]);
    expect(await cancel(eventId, 2)).toMatchObject({ status: "cancelled" });
    expect(await familyEvents()).toEqual({ events: [], has_more: false });
  });
});
