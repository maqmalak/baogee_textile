/** Attendance Tool, "Tick days" tab: many employees × many days for the days the punch machines missed.
 * Ticked = Present, unticked = Absent. Only changed cells are saved (backend baogee_textile.bulk_tools.register_*). */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { Check, Filter, RotateCcw, Save, Search, SquareCheck, SquareX, X } from "lucide-react";
import { Panel } from "@/components/hr/form-kit";
import { Field, LinkSelect, RunProgress, RunResults, useBatchRun } from "@/components/hr/bulk-tool-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { humanizeError, postCall } from "@/services/frappe";
import { addDaysISO, formatDate, startOfMonthISO, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";

const M = "baogee_textile.bulk_tools";
const PRESENT_LIKE = ["Present", "Work From Home", "Half Day"];

interface Cell { name: string; status: string; draft: number; provisional: number; leave_type?: string; punched: number }
interface Emp {
  employee: string; employee_name: string; department?: string; designation?: string;
  date_of_joining?: string; relieving_date?: string; holidays: string[]; cells: Record<string, Cell>;
}
interface Register { days: string[]; employees: Emp[] }
interface Change { employee: string; date: string; present: boolean }

const k = (e: string, d: string) => `${e}|${d}`;
const strip = (s?: string) => (s || "").replace(/ - [^-]+$/, "");
const defaultTo = () => { const t = todayISO(); return t.slice(8) === "01" ? t : addDaysISO(t, -1); };

/** Why a cell cannot be ticked, or "" when it can. */
function lockReason(e: Emp, d: string): string {
  if (e.date_of_joining && d < e.date_of_joining) return "Not joined yet";
  if (e.relieving_date && d > e.relieving_date) return "Left";
  const c = e.cells[d];
  if (!c) return "";
  if (c.draft) return "Draft record — open it";
  if (c.provisional) return "Checked in today";
  if (c.status === "On Leave" || c.leave_type) return `Leave${c.leave_type ? `: ${c.leave_type}` : ""}`;
  return "";
}
const originally = (e: Emp, d: string) => { const c = e.cells[d]; return Boolean(c && (c.provisional || PRESENT_LIKE.includes(c.status))); };

export function RegisterTab() {
  const { company } = useCompanyContext();
  const [range, setRange] = useState({ from: startOfMonthISO(), to: defaultTo() });
  const [f, setF] = useState({ department: "", branch: "", shift_filter: "" });
  const [search, setSearch] = useState("");
  const [data, setData] = useState<Register>({ days: [], employees: [] });
  const [loading, setLoading] = useState(false);
  const [edits, setEdits] = useState<Map<string, boolean>>(new Map());
  const [reload, setReload] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const run = useBatchRun<Change>(`${M}.register_save`);
  const tooLong = range.from && range.to ? (Date.parse(range.to) - Date.parse(range.from)) / 864e5 >= 31 : false;

  useEffect(() => {
    if (!company || !range.from || !range.to || range.from > range.to || tooLong) { setData({ days: [], employees: [] }); return; }
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      postCall<Register>(`${M}.register_days`, { values: { company, from_date: range.from, to_date: range.to, ...f } })
        .then((r) => { if (live) { setData(r ?? { days: [], employees: [] }); setEdits(new Map()); } })
        .catch((e) => live && toast.error(humanizeError(e)))
        .finally(() => live && setLoading(false));
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [company, range.from, range.to, f, reload, tooLong]);

  const q = search.trim().toLowerCase();
  const rows = useMemo(() => data.employees.filter((e) => !q || `${e.employee} ${e.employee_name} ${e.department ?? ""}`.toLowerCase().includes(q)), [data.employees, q]);
  const ticked = (e: Emp, d: string) => edits.get(k(e.employee, d)) ?? originally(e, d);

  /** Set many cells at once; a cell set back to its saved value drops out of the edits. */
  function setCells(cells: [Emp, string][], on: boolean) {
    setEdits((prev) => {
      const n = new Map(prev);
      for (const [e, d] of cells) {
        if (lockReason(e, d)) continue;
        if (originally(e, d) === on) n.delete(k(e.employee, d)); else n.set(k(e.employee, d), on);
      }
      return n;
    });
  }
  const colCells = (d: string) => rows.map((e) => [e, d] as [Emp, string]);
  /** Row and "tick all" leave holidays alone (a holiday column can still be ticked from its header or cell by cell). */
  const rowCells = (e: Emp) => data.days.filter((d) => !e.holidays.includes(d)).map((d) => [e, d] as [Emp, string]);
  const allCells = () => rows.flatMap(rowCells);
  const isAll = (cells: [Emp, string][]) => { const open = cells.filter(([e, d]) => !lockReason(e, d)); return open.length > 0 && open.every(([e, d]) => ticked(e, d)); };

  const byKey = useMemo(() => new Map(data.employees.map((e) => [e.employee, e])), [data.employees]);
  const changes: Change[] = [...edits.entries()].map(([key, present]) => { const [employee, date] = key.split("|"); return { employee, date, present }; })
    // unticking a day with no record changes nothing (the punch job marks it Absent anyway)
    .filter((c) => c.present || byKey.get(c.employee)?.cells[c.date]);
  const toPresent = changes.filter((c) => c.present).length;
  const toAbsent = changes.length - toPresent;

  const dayTotals = data.days.map((d) => rows.reduce((n, e) => n + (ticked(e, d) ? 1 : 0), 0));

  async function save() {
    setConfirm(false);
    const r = await run.run(changes, (batch) => ({ values: { company }, changes: batch }), (c) => `${c.employee} · ${c.date}`);
    if (r.success.length) toast.success(`${r.success.length} day${r.success.length === 1 ? "" : "s"} saved`);
    if (r.failure.length) toast.error(`${r.failure.length} not saved — see the reasons below`);
    notifyDataChanged();
    setReload((n) => n + 1);
  }

  const names = Object.fromEntries(data.employees.flatMap((e) => data.days.map((d) => [`${e.employee} · ${d}`, `${e.employee_name} · ${formatDate(d)}`])));
  const busy = Boolean(run.progress);

  return (
    <>
      <Panel icon={Filter} title="Days and employees"
        description="For days the punch machines missed: tick = Present, untick = Absent. Leave days, today's check-ins and days before joining are locked.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="From" required><Input type="date" value={range.from} max={todayISO()} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} /></Field>
          <Field label="To" required hint={tooLong ? "At most 31 days." : undefined}>
            <Input type="date" value={range.to} max={todayISO()} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
          </Field>
          <LinkSelect doctype="Department" label="Department" filters={company ? [["company", "=", company]] : undefined} value={f.department} onChange={(v) => setF((s) => ({ ...s, department: v }))} />
          <LinkSelect doctype="Branch" label="Branch" value={f.branch} onChange={(v) => setF((s) => ({ ...s, branch: v }))} />
          <LinkSelect doctype="Shift Type" label="On shift" placeholder="Any shift" value={f.shift_filter} onChange={(v) => setF((s) => ({ ...s, shift_filter: v }))} />
        </div>
      </Panel>

      {run.progress && <RunProgress progress={run.progress} label="Saving attendance" onCancel={run.cancel} />}
      {run.result && !run.progress && <RunResults result={run.result} names={names} verb="saved" onClose={() => run.setResult(null)} />}

      <section className="surface rounded-2xl">
        <header className="flex flex-col gap-3 border-b px-5 py-4 lg:flex-row lg:items-center dark:border-white/10">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <Badge variant="default">{rows.length} employees · {data.days.length} days</Badge>
            <Button variant="outline" size="sm" disabled={!rows.length || busy} onClick={() => setCells(allCells(), true)}><SquareCheck className="h-4 w-4 text-emerald-600" /> Tick all</Button>
            <Button variant="outline" size="sm" disabled={!rows.length || busy} onClick={() => setCells(allCells(), false)}><SquareX className="h-4 w-4 text-rose-600" /> Untick all</Button>
            {edits.size > 0 && <Button variant="ghost" size="sm" onClick={() => setEdits(new Map())}><RotateCcw className="h-4 w-4" /> Undo changes</Button>}
            {changes.length > 0 && <span className="text-xs text-muted-foreground">
              <span className="font-semibold text-emerald-600">{toPresent} → Present</span> · <span className="font-semibold text-rose-600">{toAbsent} → Absent</span>
            </span>}
          </div>
          <div className="relative lg:w-60">
            <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="h-9 ps-8" placeholder="Search name, ID, department" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Button variant="primary" size="sm" disabled={!changes.length || busy} loading={busy} onClick={() => setConfirm(true)}>
            <Save className="h-4 w-4" /> Save {changes.length || ""} change{changes.length === 1 ? "" : "s"}
          </Button>
        </header>

        <div className="flex flex-wrap items-center gap-4 border-b px-5 py-2 text-xs text-muted-foreground dark:border-white/10">
          <Legend className="bg-emerald-500 text-white"><Check className="h-3 w-3" /></Legend> Present
          <Legend className="border border-rose-300 bg-rose-50 text-rose-500 dark:bg-rose-500/10"><X className="h-3 w-3" /></Legend> Absent
          <Legend className="border border-dashed border-muted-foreground/40" /> Not marked yet
          <Legend className="bg-violet-500/15 text-[9px] font-bold text-violet-700">L</Legend> Leave (locked)
          <Legend className="ring-2 ring-primary ring-offset-1" /> Changed, not saved
          <span className="rounded bg-muted px-1.5">grey column</span> holiday
        </div>

        <div className="max-h-[640px] overflow-auto">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-20 bg-muted/80 text-xs text-muted-foreground backdrop-blur">
              <tr>
                <th className="sticky start-0 z-30 min-w-56 bg-muted/95 px-3 py-2 text-start font-medium">Employee</th>
                {data.days.map((d, i) => {
                  const dt = new Date(`${d}T00:00:00`);
                  const all = isAll(colCells(d));
                  return (
                    <th key={d} className="px-1 py-1.5 text-center font-medium">
                      <button type="button" title={all ? "Untick this day for everyone listed" : "Tick this day for everyone listed"} disabled={busy}
                        onClick={() => setCells(colCells(d), !all)}
                        className={cn("mx-auto flex w-12 flex-col items-center rounded-lg px-1 py-1 transition hover:bg-primary/10", all && "bg-primary text-primary-foreground hover:bg-primary/90")}>
                        <span className="text-[10px] uppercase">{dt.toLocaleDateString("en-GB", { weekday: "short" })}</span>
                        <span className="text-base font-bold leading-tight">{dt.getDate()}</span>
                        <span className={cn("text-[10px] tabular-nums", all ? "opacity-90" : "text-emerald-600")}>{dayTotals[i]}</span>
                      </button>
                    </th>
                  );
                })}
                <th className="px-3 py-2 text-end font-medium">Present</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={data.days.length + 2} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={data.days.length + 2} className="px-4 py-10 text-center text-muted-foreground">
                  {!company ? "Select a company first." : tooLong ? "Choose at most 31 days." : "No employees in these filters."}
                </td></tr>
              )}
              {!loading && rows.map((e) => {
                const all = isAll(rowCells(e));
                const count = data.days.filter((d) => ticked(e, d)).length;
                return (
                  <tr key={e.employee} className="group hover:bg-accent/30">
                    <td className="sticky start-0 z-10 border-t bg-card px-3 py-1.5 group-hover:bg-accent dark:border-white/5">
                      <div className="flex items-center gap-2">
                        <button type="button" title={all ? "Untick every day" : "Tick every day"} disabled={busy} onClick={() => setCells(rowCells(e), !all)}
                          className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition", all ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40 hover:border-primary")}>
                          {all && <Check className="h-3.5 w-3.5" />}
                        </button>
                        <div className="min-w-0">
                          <div className="truncate font-medium">{e.employee_name}</div>
                          <div className="truncate text-xs text-muted-foreground">
                            <Link to={`/hr/employees/${encodeURIComponent(e.employee)}`} className="hover:text-primary hover:underline">{e.employee}</Link>
                            {e.department ? ` · ${strip(e.department)}` : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    {data.days.map((d) => <DayCell key={d} e={e} d={d} on={ticked(e, d)} changed={edits.has(k(e.employee, d))} disabled={busy}
                      onToggle={() => setCells([[e, d]], !ticked(e, d))} />)}
                    <td className="border-t px-3 py-1.5 text-end font-semibold tabular-nums dark:border-white/5">{count}/{data.days.length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => void save()}
        title={`Save ${changes.length} attendance change${changes.length === 1 ? "" : "s"}?`}
        description={`${toPresent} day${toPresent === 1 ? "" : "s"} become Present, ${toAbsent} become Absent (${formatDate(range.from)} – ${formatDate(range.to)}). `
          + "Days with no record get a new Present attendance; existing ones keep their number, are marked HR-reviewed and get a comment saying who changed them."}
        confirmLabel={`Save ${changes.length}`} />
    </>
  );
}

function Legend({ className, children }: { className?: string; children?: ReactNode }) {
  return <span className={cn("inline-flex h-4 w-4 items-center justify-center rounded", className)}>{children}</span>;
}

function DayCell({ e, d, on, changed, disabled, onToggle }: { e: Emp; d: string; on: boolean; changed: boolean; disabled: boolean; onToggle: () => void }) {
  const c = e.cells[d];
  const lock = lockReason(e, d);
  const holiday = e.holidays.includes(d);
  const title = [formatDate(d), holiday && "Holiday", c ? `${c.status}${c.punched ? " (punched)" : ""} · ${c.name}` : "Not marked", lock, changed && "changed — not saved"]
    .filter(Boolean).join(" · ");
  return (
    <td className={cn("border-t px-1 py-1.5 text-center dark:border-white/5", holiday && "bg-muted/60")}>
      {lock ? (
        <span title={title} className={cn("mx-auto flex h-7 w-7 items-center justify-center rounded-md text-[10px] font-bold",
          c && (c.status === "On Leave" || c.leave_type) ? "bg-violet-500/15 text-violet-700 dark:text-violet-300" : c?.provisional ? "bg-emerald-500/20 text-emerald-700" : "text-muted-foreground/40")}>
          {c && (c.status === "On Leave" || c.leave_type) ? "L" : c?.provisional ? <Check className="h-3.5 w-3.5" /> : c?.draft ? "D" : "—"}
        </span>
      ) : (
        <button type="button" title={title} disabled={disabled} onClick={onToggle} aria-pressed={on} aria-label={`${e.employee_name} ${d}`}
          className={cn("mx-auto flex h-7 w-7 items-center justify-center rounded-md transition active:scale-90",
            on ? (c?.status === "Half Day" && !changed ? "bg-amber-500 text-white" : "bg-emerald-500 text-white shadow-sm shadow-emerald-500/30 hover:bg-emerald-600")
              : c ? "border border-rose-300 bg-rose-50 text-rose-500 hover:border-emerald-400 dark:border-rose-500/40 dark:bg-rose-500/10"
                : "border border-dashed border-muted-foreground/40 hover:border-emerald-400",
            changed && "ring-2 ring-primary ring-offset-1 ring-offset-card")}>
          {on ? (c?.status === "Half Day" && !changed ? <span className="text-[10px] font-bold">½</span> : <Check className="h-4 w-4" />) : c ? <X className="h-3.5 w-3.5" /> : null}
        </button>
      )}
    </td>
  );
}
