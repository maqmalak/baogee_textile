/** "One employee, many days" tab of the Employee Attendance Tool — the React version of the desk's Mark Attendance
 * dialog (Attendance list): pick an employee and a date range, see every day (marked / holiday / punched / free),
 * tick the free days and mark them. Backend: baogee_textile.bulk_tools.employee_days / employee_mark_days. */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { CalendarRange, Check, ExternalLink, Fingerprint, UserCheck } from "lucide-react";
import { Panel } from "@/components/hr/form-kit";
import { Field, LinkSelect, RunProgress, RunResults, strip, useBatchRun } from "@/components/hr/bulk-tool-kit";
import { FrappeLinkField } from "@/components/forms/field-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError } from "@/services/frappe";
import { formatDate, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";

const M = "baogee_textile.bulk_tools";
const STATUSES = ["Present", "Absent", "Half Day", "Work From Home", "On Leave"];
/** Pale fill + strong left edge + dark text: readable in light and dark mode. */
const TONE: Record<string, { box: string; pill: string }> = {
  Present: { box: "border-l-emerald-500 bg-emerald-50 dark:bg-emerald-500/10", pill: "bg-emerald-600 text-white" },
  "Work From Home": { box: "border-l-sky-500 bg-sky-50 dark:bg-sky-500/10", pill: "bg-sky-600 text-white" },
  "Half Day": { box: "border-l-amber-500 bg-amber-50 dark:bg-amber-500/10", pill: "bg-amber-500 text-white" },
  "On Leave": { box: "border-l-violet-500 bg-violet-50 dark:bg-violet-500/10", pill: "bg-violet-600 text-white" },
  Absent: { box: "border-l-rose-500 bg-rose-50 dark:bg-rose-500/10", pill: "bg-rose-600 text-white" },
};
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface Day {
  date: string; punches: number; attendance?: string | null; status?: string | null; docstatus?: number | null; provisional?: number;
  leave_type?: string | null; in_time?: string | null; out_time?: string | null; holiday?: string | null; weekly_off?: number;
}
interface Info {
  employee: string; employee_name: string; company: string; department?: string; date_of_joining?: string; relieving_date?: string;
  status: string; shift?: string; from_date: string; to_date: string; days: Day[];
}

const time = (dt?: string | null) => (dt ? String(dt).slice(11, 16) : "");
const monthStart = () => `${todayISO().slice(0, 8)}01`;

export function EmployeeDaysTab({ initialEmployee }: { initialEmployee?: string }) {
  const [employee, setEmployee] = useState(initialEmployee ?? "");
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayISO());
  const [v, setV] = useState({ status: "Present", leave_type: "", half_day_status: "Absent", shift: "" });
  const [late, setLate] = useState(false);
  const [early, setEarly] = useState(false);
  const [skipHolidays, setSkipHolidays] = useState(true);
  const [info, setInfo] = useState<Info | null>(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [reload, setReload] = useState(0);
  const runner = useBatchRun<string>(`${M}.employee_mark_days`);
  const set = (k: keyof typeof v) => (val: string) => setV((s) => ({ ...s, [k]: val }));

  useEffect(() => {
    if (!employee || !from || !to || from > to) { setInfo(null); return; }
    let live = true;
    setLoading(true);
    getCall<Info>(`${M}.employee_days`, { employee, from_date: from, to_date: to })
      .then((r) => { if (live) setInfo(r); })
      .catch((e) => { if (live) { setInfo(null); toast.error(humanizeError(e)); } })
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [employee, from, to, reload]);

  const free = useMemo(() => (info?.days ?? []).filter((d) => !d.attendance), [info]);
  const freeWork = useMemo(() => free.filter((d) => !d.holiday), [free]);
  // a new list (or the holiday switch) re-picks the free days, as the desk dialog ticks every unmarked day
  useEffect(() => { setPicked(new Set((skipHolidays ? freeWork : free).map((d) => d.date))); }, [free, freeWork, skipHolidays]);

  /** Free days can be marked; submitted days can be changed to another status (cancel + amend); a day already in
   * the chosen status, a draft or today's provisional record cannot be ticked. */
  const sameStatus = (d: Day) => Boolean(d.attendance && d.status === v.status && (v.status !== "On Leave" || d.leave_type === v.leave_type));
  const canTick = (d: Day) => !d.attendance || (d.docstatus === 1 && !d.provisional && !sameStatus(d));
  const byDate = useMemo(() => new Map((info?.days ?? []).map((d) => [d.date, d])), [info]);
  // switching the status drops ticks that now mean "no change"
  useEffect(() => {
    setPicked((s) => { const n = new Set([...s].filter((k) => { const d = byDate.get(k); return d && canTick(d); })); return n.size === s.size ? s : n; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.status, v.leave_type, byDate]);
  const toggle = (d: string) => setPicked((s) => { const n = new Set(s); n.has(d) ? n.delete(d) : n.add(d); return n; });
  const pickWhere = (fn: (d: Day) => boolean) => setPicked(new Set((info?.days ?? []).filter((d) => canTick(d) && fn(d)).map((d) => d.date)));
  const marked = (info?.days ?? []).filter((d) => d.attendance && d.docstatus === 1);
  const counts = marked.reduce<Record<string, number>>((a, d) => { a[d.status!] = (a[d.status!] || 0) + 1; return a; }, {});
  const needLeave = v.status === "On Leave" && !v.leave_type;
  const busy = Boolean(runner.progress);
  const list = [...picked].sort();
  const changing = list.filter((k) => byDate.get(k)?.attendance).length;
  const names = Object.fromEntries((info?.days ?? []).map((d) => [d.date, formatDate(d.date)]));

  async function run() {
    setConfirm(false);
    const values = { employee, ...v, late_entry: late ? 1 : 0, early_exit: early ? 1 : 0 };
    const r = await runner.run(list, (batch) => ({ values, dates: batch }), (d) => d);
    if (r.success.length) toast.success(`${r.success.length} day${r.success.length === 1 ? "" : "s"} marked ${v.status}`);
    if (r.failure.length) toast.error(`${r.failure.length} not done — see the reasons below`);
    notifyDataChanged();
    setReload((n) => n + 1);
  }

  // calendar weeks (Mon-first) over the range
  const weeks = useMemo(() => {
    const days = info?.days ?? [];
    if (!days.length) return [] as (Day | null)[][];
    const lead = (new Date(`${days[0].date}T00:00`).getDay() + 6) % 7;
    const cells: (Day | null)[] = [...Array(lead).fill(null), ...days];
    while (cells.length % 7) cells.push(null);
    return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  }, [info]);

  return (
    <>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel icon={CalendarRange} title="Employee and dates" description="Days before joining, after relieving or in the future are left out">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Employee" required className="sm:col-span-2">
              <FrappeLinkField meta={{ fieldname: "employee", label: "Employee", fieldtype: "Link", options: "Employee" }} value={employee} onChange={setEmployee} allowCreate={false} />
            </Field>
            <Field label="Start" required><Input type="date" value={from} max={todayISO()} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="End" required><Input type="date" value={to} min={from} max={todayISO()} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
          {info && (
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
              <Link to={`/hr/employees/${encodeURIComponent(info.employee)}`} className="font-semibold text-primary hover:underline">{info.employee_name}</Link>
              <span className="text-muted-foreground">{strip(info.department) || "No department"} · shift {info.shift || "none"} · joined {formatDate(info.date_of_joining)}</span>
              {info.status !== "Active" && <Badge variant="warning">{info.status}</Badge>}
            </div>
          )}
        </Panel>

        <Panel icon={UserCheck} title="Mark as" description="Applied to every ticked day">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Status" required>
              <Select value={v.status} onChange={(e) => set("status")(e.target.value)} aria-label="Status">{STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>
            </Field>
            <LinkSelect doctype="Shift Type" label="Shift" placeholder="Their own shift each day" value={v.shift} onChange={set("shift")} />
            {(v.status === "On Leave" || v.status === "Half Day") && (
              <LinkSelect doctype="Leave Type" label="Leave type" required={v.status === "On Leave"} value={v.leave_type} onChange={set("leave_type")} placeholder={v.status === "Half Day" ? "None" : undefined} />
            )}
            {v.status === "Half Day" && (
              <Field label="Other half">
                <Select value={v.half_day_status} onChange={(e) => set("half_day_status")(e.target.value)} aria-label="Other half"><option>Absent</option><option>Present</option></Select>
              </Field>
            )}
            <div className="flex flex-col gap-2 text-sm sm:col-span-2 sm:flex-row sm:gap-6">
              <Checkbox label="Late entry" checked={late} onChange={(e) => setLate(e.target.checked)} />
              <Checkbox label="Early exit" checked={early} onChange={(e) => setEarly(e.target.checked)} />
              <Checkbox label="Leave out holidays and weekly offs" checked={skipHolidays} onChange={(e) => setSkipHolidays(e.target.checked)} />
            </div>
          </div>
        </Panel>
      </div>

      {runner.progress && <RunProgress progress={runner.progress} label="Marking days" onCancel={runner.cancel} />}
      {runner.result && !runner.progress && <RunResults result={runner.result} names={names} verb="marked" onClose={() => runner.setResult(null)} />}

      <section className="surface rounded-2xl">
        <header className="flex flex-col gap-3 border-b px-5 py-4 lg:flex-row lg:items-center dark:border-white/10">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">Days</h2>
            {info && <>
              <Badge variant="primary">{info.days.length} in range</Badge>
              <Badge variant="warning">{free.length} not marked</Badge>
              {Object.entries(counts).map(([s, n]) => <Badge key={s} variant="secondary">{s} {n}</Badge>)}
              {picked.size > 0 && <Badge variant="success">{picked.size} ticked{changing ? ` · ${changing} to change` : ""}</Badge>}
            </>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="xs" disabled={!freeWork.length} onClick={() => pickWhere((d) => !d.attendance && !d.holiday)}>Free working days</Button>
            <Button variant="outline" size="xs" disabled={!free.length} onClick={() => pickWhere((d) => !d.attendance)}>All free days</Button>
            <Button variant="outline" size="xs" disabled={!counts.Absent} onClick={() => pickWhere((d) => d.status === "Absent")}>Absent days</Button>
            <Button variant="outline" size="xs" onClick={() => pickWhere(() => true)}>Every day</Button>
            <Button variant="ghost" size="xs" disabled={!picked.size} onClick={() => setPicked(new Set())}>Clear</Button>
          </div>
          <Button variant="primary" size="sm" disabled={!picked.size || busy || needLeave} loading={busy} onClick={() => setConfirm(true)}
            title={needLeave ? "Choose the leave type for On Leave" : undefined}>
            <UserCheck className="h-4 w-4" /> Mark {v.status} ({picked.size} day{picked.size === 1 ? "" : "s"})
          </Button>
        </header>

        <div className="p-5">
          {!employee ? <p className="py-8 text-center text-sm text-muted-foreground">Choose an employee to see their days.</p>
            : loading && !info ? <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
            : !info?.days.length ? <p className="py-8 text-center text-sm text-muted-foreground">No days in this range (check the joining date and the dates).</p>
            : (
              <>
                <div className="mb-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border-2 border-primary bg-primary/15" /> Ticked</span>
                  <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded bg-emerald-600" /> Present</span>
                  <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded bg-rose-600" /> Absent</span>
                  <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded bg-amber-500" /> Half day</span>
                  <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded bg-violet-600" /> On leave</span>
                  <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded bg-rose-100 ring-1 ring-rose-300 dark:bg-rose-500/20" /> Holiday / weekly off</span>
                  <span className="flex items-center gap-1.5"><Fingerprint className="h-3 w-3" /> Punches that day</span>
                  <span>Click any day to tick or untick it — a marked day is changed to the new status. <ExternalLink className="inline h-3 w-3" /> opens the record.</span>
                </div>
                <div className="grid grid-cols-7 gap-2 text-sm">
                  {DOW.map((d) => <div key={d} className="pb-1 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">{d}</div>)}
                  {weeks.flat().map((d, i) => d ? <DayCell key={d.date} d={d} on={picked.has(d.date)} can={canTick(d)} same={sameStatus(d)} onToggle={() => toggle(d.date)} /> : <div key={`e${i}`} />)}
                </div>
              </>
            )}
        </div>
      </section>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => void run()}
        title={`Mark ${info?.employee_name ?? employee} ${v.status} on ${picked.size} day${picked.size === 1 ? "" : "s"}?`}
        description={[
          list.length ? `${formatDate(list[0])}${list.length > 1 ? ` – ${formatDate(list[list.length - 1])}` : ""}.` : "",
          v.status === "On Leave" ? `Leave type: ${v.leave_type}.` : "",
          v.status === "Half Day" ? `Other half: ${v.half_day_status}.` : "",
          v.shift ? `Shift: ${v.shift}.` : "Their own shift each day.",
          changing ? `${changing} day${changing === 1 ? " is" : "s are"} already marked: each is cancelled and an amended copy is submitted with the new status (punch times kept, marked HR reviewed).` : "",
          "Each day is created and submitted; days that fail are listed with the reason.",
        ].filter(Boolean).join(" ")}
        confirmLabel={`Mark ${picked.size}`} />
    </>
  );
}

function DayCell({ d, on, can, same, onToggle }: { d: Day; on: boolean; can: boolean; same: boolean; onToggle: () => void }) {
  const day = Number(d.date.slice(8));
  const month = new Date(`${d.date}T00:00`).toLocaleDateString(undefined, { month: "short" });
  const t = d.attendance ? TONE[d.status ?? ""] : undefined;
  const box = t ? t.box : d.holiday ? "border-l-rose-300 bg-rose-50/60 dark:bg-rose-500/5" : "border-l-border bg-card";
  const why = same ? "Already in the chosen status" : d.provisional ? "Checked in today (provisional)" : d.docstatus === 0 ? "Draft — open it to submit" : "";
  const times = d.in_time ? `${time(d.in_time)}${d.out_time ? ` – ${time(d.out_time)}` : " – no out"}` : "";
  return (
    <div role="checkbox" aria-checked={on} aria-disabled={!can} tabIndex={can ? 0 : -1}
      onClick={() => can && onToggle()} onKeyDown={(e) => { if (can && (e.key === " " || e.key === "Enter")) { e.preventDefault(); onToggle(); } }}
      title={`${formatDate(d.date)}${d.holiday ? ` · ${d.holiday}` : ""}${d.attendance ? ` · ${d.status} (${d.attendance})` : ""}${why ? ` · ${why}` : ""}`}
      className={cn("relative flex min-h-[92px] select-none flex-col gap-1 rounded-xl border border-l-[5px] border-border p-2 text-foreground shadow-sm transition dark:border-white/10", box,
        can ? "cursor-pointer hover:shadow-md" : "cursor-default",
        on && "border-primary ring-2 ring-primary dark:border-primary")}>
      <div className="flex items-center gap-1.5">
        <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2",
          on ? "border-primary bg-primary text-primary-foreground" : can ? "border-muted-foreground/60 bg-background" : "border-dashed border-muted-foreground/30 bg-transparent")}>
          {on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
        </span>
        <span className="text-lg font-bold leading-none tabular-nums">{day}</span>
        {day === 1 && <span className="text-xs font-medium text-muted-foreground">{month}</span>}
        <span className="flex-1" />
        {d.punches > 0 && <span className="flex items-center gap-0.5 text-xs font-medium text-muted-foreground" title={`${d.punches} punch(es)`}><Fingerprint className="h-3.5 w-3.5" />{d.punches}</span>}
        {d.attendance && (
          <Link to={`/hr/attendance/${encodeURIComponent(d.attendance)}`} onClick={(e) => e.stopPropagation()} className="text-muted-foreground hover:text-primary" aria-label="Open the record">
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
      {d.attendance ? (
        <>
          <div className="flex flex-wrap items-center gap-1">
            <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-semibold", t?.pill ?? "bg-muted")}>{d.status}</span>
            {d.docstatus === 0 && <span className="text-xs text-muted-foreground">Draft</span>}
            {d.provisional ? <span className="text-xs text-muted-foreground">Checked in</span> : null}
            {on && <span className="text-xs font-semibold text-primary">→ change</span>}
          </div>
          {times && <span className="text-xs tabular-nums text-muted-foreground">{times}</span>}
          {d.holiday && <span className="truncate text-xs font-medium text-rose-700 dark:text-rose-300">{d.holiday}</span>}
          {same && !times && !d.holiday && <span className="text-[11px] text-muted-foreground">already {d.status?.toLowerCase()}</span>}
        </>
      ) : d.holiday ? (
        <span className="line-clamp-2 text-xs font-medium text-rose-700 dark:text-rose-300">{d.holiday}</span>
      ) : (
        <span className={cn("text-xs font-medium", on ? "text-primary" : "text-muted-foreground")}>{on ? "To mark" : "Not marked"}</span>
      )}
    </div>
  );
}
