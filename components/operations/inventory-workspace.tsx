"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Boxes } from "lucide-react";
import { LoadingState } from "@/components/ui/skeleton";
import { loadSchoolManagementAccess } from "@/lib/attendance/repository";
import { createClient } from "@/lib/supabase/client";

type Client = ReturnType<typeof createClient>;
type Item = { id: string; school_id: string; name: string; unit: string | null; quantity: number; reorder_level: number };
type Movement = { id: string; item_id: string; transaction_type: string; quantity: number; reference: string | null; created_at: string };
type Page = { rows: (Item | Movement)[]; has_more: boolean; stock?: Item };
type Editor = { kind: "item" } | { kind: "movement"; itemId: string };
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export function InventoryWorkspace({ userId }: { userId: string }) {
  const [client] = useState(createClient);
  const [schools, setSchools] = useState<{ id: string; name: string }[]>();
  const [selected, setSelected] = useState("");
  const [problem, setProblem] = useState("");
  const [retry, setRetry] = useState(0);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    let active = true;
    void loadSchoolManagementAccess(client, "inventory", ["school_admin", "principal"], { allowGlobalAdmin: false }).then((access) => {
      if (!active) return;
      if (access.userId !== userId) { setProblem("Your sign-in changed. Reopen Inventory."); return; }
      setSchools(access.schools);
    }, () => { if (active) setProblem("Inventory access could not be loaded. Check your sign-in and try again."); });
    return () => { active = false; };
  }, [client, retry, userId]);

  const schoolId = schools?.find(({ id }) => id === selected)?.id ?? (schools?.length === 1 ? schools[0].id : "");
  return <div className="space-y-5">
    <header className="flex items-start gap-3">
      <Boxes className="mt-1 shrink-0 text-[var(--primary)]" aria-hidden="true" />
      <div><h1 className="text-2xl font-bold sm:text-3xl">Inventory</h1>
        <p className="mt-2 text-sm muted">Track supplies, stock levels and movement history.</p></div>
    </header>
    {problem ? <div className="card space-y-3 p-5"><p role="alert">{problem}</p>
      <button type="button" className="btn btn-secondary" onClick={() => { setProblem(""); setRetry((n) => n + 1); }}>Retry</button></div>
      : !schools ? <LoadingState variant="form">Checking school access…</LoadingState> : <>
        <label className="card block p-4 text-sm font-semibold">School
          <select className="field" disabled={locked || schools.length === 1} value={schoolId} onChange={(event) => setSelected(event.target.value)}>
            <option value="">Choose a school</option>
            {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
          </select>
        </label>
        {schoolId && <Stock key={schoolId} client={client} schoolId={schoolId} setLocked={setLocked} />}
      </>}
  </div>;
}

function Stock({ client, schoolId, setLocked }: { client: Client; schoolId: string; setLocked(value: boolean): void }) {
  const [page, setPage] = useState<Page>();
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [history, setHistory] = useState<Item>();
  const [editor, setEditor] = useState<Editor>();
  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [intent, setIntent] = useState<{ rpc: string; args: Record<string, string> }>();
  const historyId = history?.id;

  useEffect(() => {
    const controller = new AbortController();
    void client.rpc("list_school_inventory", { p_school_id: schoolId, p_item_id: historyId, p_offset: offset })
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error || !Array.isArray(data?.rows) || (historyId && (data.stock?.id !== historyId || data.stock.school_id !== schoolId)) ||
          data.rows.some((row: Item | Movement) =>
          historyId ? !("item_id" in row && row.item_id === historyId) : !("school_id" in row && row.school_id === schoolId))) {
          setLoadError(true);
        } else setPage(data);
      }, () => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [client, schoolId, historyId, offset, refresh]);
  useEffect(() => { setLocked(Boolean(editor)); return () => setLocked(false); }, [editor, setLocked]);

  function load(next = offset) {
    setPage(undefined);
    setLoadError(false);
    setOffset(next);
    setRefresh((n) => n + 1);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending.current) return;
    pending.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      const fields = new FormData(event.currentTarget);
      const value = (key: string) => String(fields.get(key) ?? "").trim();
      const common = { p_school_id: schoolId, p_id: intent?.args.p_id ?? crypto.randomUUID() };
      const submitted = intent ?? (editor.kind === "item" ? {
        rpc: "create_school_stock_item",
        args: { ...common, p_name: value("name"), p_unit: value("unit"), p_reorder_level: value("reorder") },
      } : {
        rpc: "record_school_stock_movement",
        args: { ...common, p_item_id: editor.itemId, p_direction: value("direction"), p_quantity: value("quantity"), p_reference: value("reference") },
      });
      setIntent(submitted);
      const { data, error } = await client.rpc(submitted.rpc, submitted.args);
      if (error?.code === "22023" || error?.code === "PT409") {
        setIntent(undefined); setError(error.message); return;
      }
      if (error || data?.school_id !== schoolId) throw new Error("Unconfirmed save");
      if (history) setHistory(data);
      setEditor(undefined); setIntent(undefined);
      setNotice(editor.kind === "item" ? "Stock item added." : "Stock movement recorded.");
      load(0);
    } catch {
      setError("The save could not be confirmed. Retry the same save or close and refresh the list.");
    } finally {
      setBusy(false); pending.current = false;
    }
  }

  return <section className="card space-y-4 p-5" aria-label="Inventory">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold">{history ? history.name + " · movement history" : "Stock items"}</h2>
        {history && <p className="text-sm muted">{(page?.stock ?? history).quantity} {history.unit ?? ""} on hand</p>}</div>
      <div className="flex flex-wrap gap-2">
        {history && <button type="button" className="btn btn-secondary" disabled={Boolean(editor)} onClick={() => {
          setHistory(undefined); load(0);
        }}>Back to stock items</button>}
        <button type="button" className="btn btn-secondary" disabled={Boolean(editor)} onClick={() => load()}>Refresh</button>
        <button type="button" className="btn btn-primary" disabled={Boolean(editor) || !page} onClick={() => {
          setError(""); setEditor(history ? { kind: "movement", itemId: history.id } : { kind: "item" });
        }}>{history ? "Record movement" : "Add stock item"}</button>
      </div>
    </div>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    {editor && <form className="space-y-4 rounded-xl border border-[var(--border)] p-4" onSubmit={(event) => void save(event)}>
      <h3 className="font-semibold">{editor.kind === "item" ? "New stock item" : "Stock movement"}</h3>
      <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy || Boolean(intent)}>
        {editor.kind === "item" ? <>
          <label>Name<input className="field" name="name" maxLength={120} required /></label>
          <label>Unit<input className="field" name="unit" maxLength={40} placeholder="e.g. boxes" required /></label>
          <label>Reorder level<input className="field" name="reorder" type="number" defaultValue="0" min="0" max="1000000000" step="0.001" required /></label>
        </> : <>
          <label>Direction<select className="field" name="direction"><option value="in">Stock in</option><option value="out">Stock out</option></select></label>
          <label>Quantity<input className="field" name="quantity" type="number" min="0.001" max="1000000000" step="0.001" required /></label>
          <label className="sm:col-span-2">Reference or note<input className="field" name="reference" maxLength={200} /></label>
        </>}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : intent ? "Retry same save" : "Save"}</button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setEditor(undefined); setIntent(undefined); setError(""); }}>Close</button>
      </div>
    </form>}
    {loadError ? <p role="alert" className="text-sm">Inventory could not be loaded. Refresh or reopen the item.</p>
      : !page ? <LoadingState variant="list">Loading {history ? "history" : "stock"}…</LoadingState>
        : page.rows.length === 0 ? <p className="muted">{history ? "No movements recorded yet." : "No stock items yet."}</p>
          : <ul className="divide-y divide-[var(--border)]">
            {page.rows.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>{"item_id" in row ? <>
                <p className="font-medium">{row.transaction_type === "in" ? "Stock in" : row.transaction_type === "out" ? "Stock out" : row.transaction_type} · {row.quantity} {history?.unit}</p>
                <p className="text-sm muted">{date.format(new Date(row.created_at))}{row.reference ? " · " + row.reference : ""}</p>
              </> : <>
                <p className="font-medium">{row.name}</p><p className="text-sm muted">{row.quantity} {row.unit ?? ""} on hand
                  {row.quantity <= row.reorder_level ? " · At or below reorder level" : ""}</p>
              </>}</div>
              {"school_id" in row && <button type="button" className="btn btn-secondary" disabled={Boolean(editor)} onClick={() => { setHistory(row); load(0); }}>Open stock item<span className="sr-only"> {row.name}</span></button>}
            </li>)}
          </ul>}
    {(offset > 0 || page?.has_more) && <div className="flex gap-2">
      <button type="button" className="btn btn-secondary" disabled={offset === 0 || Boolean(editor) || !page} onClick={() => load(offset - 25)}>Previous</button>
      <button type="button" className="btn btn-secondary" disabled={!page?.has_more || Boolean(editor)} onClick={() => load(offset + 25)}>Next</button>
    </div>}
  </section>;
}
