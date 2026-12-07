/** Employee Attendance Tool in React: mark attendance for many employees on one day, set the other half of half days
 * that came from a leave application, and (second tab) review the punch-based days tagged for HR.
 * Same rules as the HRMS desk tool; backend baogee_textile.bulk_tools.attendance_*. */
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { Link, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { CalendarCheck, CalendarDays, CalendarRange, ClipboardCheck, ExternalLink, Filter, Hourglass, LogOut, Search, ShieldCheck, UserCheck } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/hr/form-kit";
import {
  Field, LinkSelect, MoreFilters, RunProgress, RunResults, activeFilters, strip, useBatchRun, useSelection, type FilterRow,
} from "@/components/hr/bulk-tool-kit";
import { PeriodControl, usePeriod } from "@/components/hr/period-filter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ThemeTabs, type ThemeTab } from "@/components/hr/theme-tabs";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { useHrInsights } from "@/hooks/useHrInsights";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError, postCall } from "@/services/frappe";
import { formatDate, startOfMonthISO, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";
import { HourRules, reviewTags } from "./AttendancePage";
import { EmployeeDaysTab } from "./AttendanceEmployeeDays";
import { RegisterTab } from "./AttendanceRegister";

const M = "baogee_textile.bulk_tools";
const STATUSES = ["Present", "Absent", "Half Day", "Work From Home", "On Leave"] as const;
const STATUS_TONE: Record<string, string> = {
  Present: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  "Work From Home": "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  "Half Day": "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  "On Leave": "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  Absent: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
};

interface Emp { employee: string; employee_name: string; branch?: string; department?: string; designation?: string; shift?: string }
interface Att {
  name: string; employee: string; employee_name: string; status: string; docstatus: number; shift?: string; leave_type?: string;
  in_time?: string; out_time?: string; working_hours?: number; late_entry?: number; early_exit?: number; half_day_status?: string;
  mm_reviewed?: number; mm_provisional?: number; tags?: string;
}
interface Lists { unmarked: Emp[]; marked: Att[]; half_day: Att[] }
type List = "unmarked" | "marked" | "half_day";

const time = (dt?: string) => (dt ? String(dt).slice(11, 16) : "");
const attUrl = (n: string) => `/hr/attendance/${encodeURIComponent(n)}`;
const savedShort = () => { try { const v = Number(localStorage.getItem("baogee.attendance.shortHours")); return v > 0 && v <= 24 ? v : 4; } catch { return 4; } };

const count = (doctype: string, filters: unknown) =>
  getCall<number>("frappe.client.get_count", { doctype, filters: JSON.stringify(filters) });

type ToolTab = "mark" | "days" | "employee" | "review";

/** The four ways in, as compact theme-coloured tabs. */
function ToolTabs({ value, onChange }: { value: ToolTab; onChange: (t: ToolTab) => void }) {
  const { company } = useCompanyContext();
  const { data: n } = useSWR(company ? ["attendance-tool-counts", company] : null, async () => {
    const today = todayISO();
    const [marked, absent, review] = await Promise.all([
      count("Attendance", { company, attendance_date: today, docstatus: 1 }),
      count("Attendance", [["company", "=", company], ["attendance_date", "between", [startOfMonthISO(), today]], ["docstatus", "=", 1], ["status", "=", "Absent"]]),
      count("Attendance", [["company", "=", company], ["docstatus", "=", 1], ["_user_tags", "like", "%Check-out Missing%"]]),
    ]);
    return { marked, absent, review };
  }, { revalidateOnFocus: false });
  const tabs: ThemeTab<ToolTab>[] = [
    { key: "mark", icon: UserCheck, title: "Mark attendance", text: "One day, many employees", badge: n ? `${n.marked} today` : undefined },
    { key: "days", icon: CalendarDays, title: "Tick days", text: "Tick Present, untick Absent", badge: n ? `${n.absent} absent` : undefined, warn: Boolean(n?.absent) },
    { key: "employee", icon: CalendarRange, title: "One employee", text: "A range of days for one person" },
    { key: "review", icon: ClipboardCheck, title: "Review punches", text: "Waiting for an HR decision", badge: n ? `${n.review} waiting` : undefined, warn: Boolean(n?.review) },
  ];
  return <ThemeTabs tabs={tabs} value={value} onChange={onChange} />;
}

export default function AttendanceToolPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const tab: ToolTab = raw === "review" || raw === "employee" || raw === "days" ? raw : "mark";
  const setTab = (t: ToolTab) => setParams((p) => { const n = new URLSearchParams(p); if (t === "mark") n.delete("tab"); else n.set("tab", t); return n; }, { replace: true });
  return (
    <div className="space-y-5">
      <PageHeader title="Employee Attendance Tool" icon={<CalendarCheck className="h-5 w-5" />}
        subtitle="Mark attendance for many employees on one day, or review the punch days waiting for an HR decision"
        actions={<>
          <Link to="/hr/attendance"><Button variant="outline" size="sm">Attendance</Button></Link>
          <a href="/desk/employee-attendance-tool" target="_blank" rel="noreferrer"><Button variant="ghost" size="sm"><ExternalLink className="h-4 w-4" /> Desk tool</Button></a>
        </>} />
      <ToolTabs value={tab} onChange={setTab} />
      {tab === "mark" ? <MarkTab /> : tab === "days" ? <RegisterTab /> : tab === "employee" ? <EmployeeDaysTab initialEmployee={params.get("employee") || ""} /> : <ReviewTab />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- mark

function MarkTab() {
  const { company } = useCompanyContext();
  const [v, setV] = useState({
    date: todayISO(), status: "Present", leave_type: "", half_day_status: "Absent", shift: "",
    branch: "", department: "", designation: "", grade: "", employment_type: "", shift_filter: "",
  });
  const [late, setLate] = useState(false);
  const [early, setEarly] = useState(false);
  const [otherHalf, setOtherHalf] = useState("Present");
  const [more, setMore] = useState<FilterRow[]>([]);
  const [data, setData] = useState<Lists>({ unmarked: [], marked: [], half_day: [] });
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState<List>("unmarked");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [confirm, setConfirm] = useState<null | "mark" | "half">(null);
  const [reload, setReload] = useState(0);
  const sel = useSelection();
  const markRun = useBatchRun<string>(`${M}.attendance_mark`);
  const halfRun = useBatchRun<string>(`${M}.attendance_half_day`);
  const set = (k: keyof typeof v) => (val: string) => setV((s) => ({ ...s, [k]: val }));

  const listValues = useMemo(() => ({
    company, date: v.date, branch: v.branch, department: v.department, designation: v.designation, grade: v.grade,
    employment_type: v.employment_type, shift_filter: v.shift_filter,
  }), [company, v.date, v.branch, v.department, v.designation, v.grade, v.employment_type, v.shift_filter]);
  const filters = activeFilters(more);
  const key = JSON.stringify([listValues, filters, reload]);

  useEffect(() => {
    if (!company || !v.date) { setData({ unmarked: [], marked: [], half_day: [] }); return; }
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      postCall<Lists>(`${M}.attendance_employees`, { values: listValues, filters })
        .then((r) => { if (live) { setData(r ?? { unmarked: [], marked: [], half_day: [] }); sel.clear(); } })
        .catch((e) => live && toast.error(humanizeError(e)))
        .finally(() => live && setLoading(false));
    }, 300);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => { if (list === "half_day" && !data.half_day.length) setList("unmarked"); }, [data.half_day.length, list]);

  const q = search.trim().toLowerCase();
  const match = (r: { employee: string; employee_name: string }) => !q || `${r.employee} ${r.employee_name}`.toLowerCase().includes(q);
  const unmarked = data.unmarked.filter(match);
  const marked = data.marked.filter((r) => match(r) && (!statusFilter || markedStatus(r) === statusFilter));
  const halfDay = data.half_day.filter(match);
  const statusCounts = data.marked.reduce<Record<string, number>>((acc, r) => { const s = markedStatus(r); acc[s] = (acc[s] || 0) + 1; return acc; }, {});

  const selectable = list === "unmarked" ? unmarked.map((r) => r.employee) : list === "half_day" ? halfDay.map((r) => r.name) : [];
  const allOn = selectable.length > 0 && selectable.every(sel.has);
  const picked = selectable.filter(sel.has);
  const names = Object.fromEntries([...data.unmarked, ...data.marked, ...data.half_day].map((r) => [r.employee, r.employee_name]));
  const busy = Boolean(markRun.progress || halfRun.progress);
  const needLeave = v.status === "On Leave" && !v.leave_type;
  const future = v.date > todayISO();
  const switchList = (l: List) => { setList(l); sel.clear(); };

  const markValues = { ...listValues, status: v.status, leave_type: v.leave_type, half_day_status: v.half_day_status, shift: v.shift, late_entry: late ? 1 : 0, early_exit: early ? 1 : 0 };
  async function doMark() {
    setConfirm(null);
    const r = await markRun.run(picked, (batch) => ({ values: markValues, employees: batch }), (e) => e);
    finish(r.success.length, r.failure.length, `marked ${v.status}`);
  }
  async function doHalf() {
    setConfirm(null);
    const r = await halfRun.run(picked, (batch) => ({ values: { ...markValues, half_day_status: otherHalf }, records: batch }), (n) => n);
    finish(r.success.length, r.failure.length, `other half set ${otherHalf}`);
  }
  function finish(ok: number, bad: number, what: string) {
    if (ok) toast.success(`${ok} × ${what}`);
    if (bad) toast.error(`${bad} not done — see the reasons below`);
    notifyDataChanged();
    setReload((n) => n + 1);
  }
  const progress = markRun.progress || halfRun.progress;
  const result = list === "half_day" ? halfRun.result : markRun.result;

  return (
    <>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel icon={UserCheck} title="Day and status" description={company ? `Company: ${company}` : "Pick a company at the top first"}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date" required hint={future ? "Attendance cannot be marked for a future date." : undefined}>
              <Input type="date" value={v.date} max={todayISO()} onChange={(e) => set("date")(e.target.value)} />
            </Field>
            <Field label="Status" required>
              <Select value={v.status} onChange={(e) => set("status")(e.target.value)} aria-label="Status">
                {STATUSES.map((s) => <option key={s}>{s}</option>)}
              </Select>
            </Field>
            {(v.status === "On Leave" || v.status === "Half Day") && (
              <LinkSelect doctype="Leave Type" label="Leave type" required={v.status === "On Leave"} value={v.leave_type} onChange={set("leave_type")}
                placeholder={v.status === "Half Day" ? "None" : undefined} />
            )}
            {v.status === "Half Day" && (
              <Field label="Other half" hint="Status for the other half of the day">
                <Select value={v.half_day_status} onChange={(e) => set("half_day_status")(e.target.value)} aria-label="Other half">
                  <option>Absent</option><option>Present</option>
                </Select>
              </Field>
            )}
            <LinkSelect doctype="Shift Type" label="Shift" placeholder="Each employee's own shift" value={v.shift} onChange={set("shift")}
              hint="Empty: each person gets the shift assigned to them that day (or their default shift)." />
            <div className="flex flex-col justify-end gap-2 pb-1 text-sm">
              <Checkbox label="Late entry" checked={late} onChange={(e) => setLate(e.target.checked)} />
              <Checkbox label="Early exit" checked={early} onChange={(e) => setEarly(e.target.checked)} />
            </div>
          </div>
        </Panel>

        <Panel icon={Filter} title="Which employees" description="Active employees who had joined by the date; leave empty for everyone">
          <div className="grid gap-4 sm:grid-cols-3">
            <LinkSelect doctype="Branch" label="Branch" value={v.branch} onChange={set("branch")} />
            <LinkSelect doctype="Department" label="Department" filters={company ? [["company", "=", company]] : undefined} value={v.department} onChange={set("department")} />
            <LinkSelect doctype="Designation" label="Designation" value={v.designation} onChange={set("designation")} />
            <LinkSelect doctype="Employee Grade" label="Grade" value={v.grade} onChange={set("grade")} />
            <LinkSelect doctype="Employment Type" label="Employment type" value={v.employment_type} onChange={set("employment_type")} />
            <LinkSelect doctype="Shift Type" label="On shift" placeholder="Any shift" value={v.shift_filter} onChange={set("shift_filter")} />
          </div>
          <div className="mt-4 border-t pt-4 dark:border-white/10">
            <p className="mb-2 text-xs font-medium text-muted-foreground">More filters</p>
            <MoreFilters rows={more} onChange={setMore} />
          </div>
        </Panel>
      </div>

      {progress && <RunProgress progress={progress} label={list === "half_day" ? "Updating half days" : "Marking attendance"} onCancel={list === "half_day" ? halfRun.cancel : markRun.cancel} />}
      {result && !progress && (
        <RunResults result={result} names={names} verb={list === "half_day" ? "updated" : "marked"} onClose={() => (list === "half_day" ? halfRun.setResult(null) : markRun.setResult(null))} />
      )}

      <section className="surface rounded-2xl">
        <header className="flex flex-col gap-3 border-b px-5 py-4 lg:flex-row lg:items-center dark:border-white/10">
          <div className="flex flex-1 flex-wrap items-center gap-3">
            <ThemeTabs value={list} onChange={switchList} tabs={[
              { key: "unmarked", icon: Hourglass, title: "Not marked", badge: String(data.unmarked.length), warn: data.unmarked.length > 0 },
              { key: "marked", icon: UserCheck, title: "Marked", badge: String(data.marked.length) },
              ...(data.half_day.length ? [{ key: "half_day" as List, icon: CalendarRange, title: "Half day from leave", badge: String(data.half_day.length), warn: true }] : []),
            ]} />
            {picked.length > 0 && <Badge variant="primary">{picked.length} selected</Badge>}
          </div>
          <div className="relative lg:w-60">
            <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="h-9 ps-8" placeholder="Search name or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {list === "unmarked" && (
            <Button variant="primary" size="sm" disabled={!picked.length || busy || needLeave || future} loading={busy} onClick={() => setConfirm("mark")}
              title={needLeave ? "Choose the leave type for On Leave" : undefined}>
              <UserCheck className="h-4 w-4" /> Mark {v.status} ({picked.length})
            </Button>
          )}
          {list === "half_day" && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Other half</span>
              <div className="w-32"><Select value={otherHalf} onChange={(e) => setOtherHalf(e.target.value)} aria-label="Other half"><option>Present</option><option>Absent</option></Select></div>
              <Button variant="primary" size="sm" disabled={!picked.length || busy} loading={busy} onClick={() => setConfirm("half")}>Update ({picked.length})</Button>
            </div>
          )}
        </header>

        {list === "marked" && data.marked.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-b px-5 py-2.5 dark:border-white/10">
            {[["", `All ${data.marked.length}`], ...Object.entries(statusCounts).sort((a, b) => b[1] - a[1]).map(([s, n]) => [s, `${s} ${n}`])].map(([s, label]) => (
              <button key={s} type="button" onClick={() => setStatusFilter(s)}
                className={cn("rounded-full px-2.5 py-1 text-xs font-medium transition", statusFilter === s ? "bg-primary text-primary-foreground" : s ? STATUS_TONE[s] || "bg-muted" : "bg-muted text-foreground/80")}>
                {label}
              </button>
            ))}
          </div>
        )}

        <div className="max-h-[600px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted/60 text-xs text-muted-foreground backdrop-blur">
              <tr>
                {list !== "marked" && <th className="w-10 px-4 py-2.5"><Checkbox aria-label="Select all" checked={allOn} disabled={!selectable.length} onChange={(e) => sel.setAll(selectable, e.target.checked)} /></th>}
                <th className="px-3 py-2.5 text-start font-medium">Employee</th>
                {list === "unmarked" ? (<>
                  <th className="px-3 py-2.5 text-start font-medium">Department</th>
                  <th className="px-3 py-2.5 text-start font-medium">Designation</th>
                  <th className="px-3 py-2.5 text-start font-medium">Branch</th>
                  <th className="px-3 py-2.5 text-start font-medium">Shift that day</th>
                </>) : (<>
                  <th className="px-3 py-2.5 text-start font-medium">Status</th>
                  <th className="px-3 py-2.5 text-start font-medium">Shift</th>
                  <th className="px-3 py-2.5 text-start font-medium">In → Out</th>
                  <th className="px-3 py-2.5 text-end font-medium">Hours</th>
                  <th className="px-3 py-2.5 text-start font-medium">Record</th>
                </>)}
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>}
              {!loading && (list === "unmarked" ? unmarked : list === "marked" ? marked : halfDay).length === 0 && (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                  {!company ? "Select a company first." : list === "unmarked" ? "Everyone in these filters already has attendance for this day." : "Nothing here."}
                </td></tr>
              )}
              {!loading && list === "unmarked" && unmarked.map((r) => (
                <tr key={r.employee} className={cn("cursor-pointer border-t hover:bg-accent/40 dark:border-white/5", sel.has(r.employee) && "bg-primary/5")} onClick={() => sel.toggle(r.employee)}>
                  <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}><Checkbox aria-label={`Select ${r.employee_name}`} checked={sel.has(r.employee)} onChange={() => sel.toggle(r.employee)} /></td>
                  <td className="px-3 py-2"><div className="font-medium">{r.employee_name}</div>
                    <Link to={`/hr/employees/${encodeURIComponent(r.employee)}`} onClick={(e) => e.stopPropagation()} className="text-xs text-muted-foreground hover:text-primary hover:underline">{r.employee}</Link></td>
                  <td className="px-3 py-2">{strip(r.department) || "—"}</td>
                  <td className="px-3 py-2">{r.designation || "—"}</td>
                  <td className="px-3 py-2">{strip(r.branch) || "—"}</td>
                  <td className="px-3 py-2">{r.shift || <span className="text-muted-foreground">None</span>}</td>
                </tr>
              ))}
              {!loading && list !== "unmarked" && (list === "marked" ? marked : halfDay).map((r) => (
                <tr key={r.name} className={cn("border-t hover:bg-accent/40 dark:border-white/5", list === "half_day" && "cursor-pointer", sel.has(r.name) && "bg-primary/5")}
                  onClick={() => list === "half_day" && sel.toggle(r.name)}>
                  {list === "half_day" && <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}><Checkbox aria-label={`Select ${r.employee_name}`} checked={sel.has(r.name)} onChange={() => sel.toggle(r.name)} /></td>}
                  <td className="px-3 py-2"><div className="font-medium">{r.employee_name}</div><div className="text-xs text-muted-foreground">{r.employee}</div></td>
                  <td className="px-3 py-2"><StatusCell r={r} /></td>
                  <td className="px-3 py-2">{r.shift || "—"}</td>
                  <td className="px-3 py-2 tabular-nums">{r.in_time ? <>{time(r.in_time)} → {r.out_time ? time(r.out_time) : <span className="text-amber-600">missing</span>}</> : <span className="text-muted-foreground">by hand</span>}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{r.in_time && r.out_time ? Number(r.working_hours ?? 0).toFixed(1) : "—"}</td>
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}><Link className="text-primary hover:underline" to={attUrl(r.name)}>{r.name}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog open={confirm === "mark"} onClose={() => setConfirm(null)} onConfirm={() => void doMark()}
        title={`Mark ${picked.length} employee${picked.length === 1 ? "" : "s"} ${v.status} on ${formatDate(v.date)}?`}
        description={[
          v.status === "On Leave" ? `Leave type: ${v.leave_type}.` : "",
          v.status === "Half Day" ? `Other half: ${v.half_day_status}.` : "",
          v.shift ? `Shift: ${v.shift}.` : "Each person gets their own shift for that day.",
          late || early ? `Flags: ${[late && "late entry", early && "early exit"].filter(Boolean).join(", ")}.` : "",
          "Each record is created and submitted; to change one later, open it from the Marked list.",
        ].filter(Boolean).join(" ")}
        confirmLabel={`Mark ${picked.length}`} />
      <ConfirmDialog open={confirm === "half"} onClose={() => setConfirm(null)} onConfirm={() => void doHalf()}
        title={`Set the other half to ${otherHalf} for ${picked.length} half day${picked.length === 1 ? "" : "s"}?`}
        description="These half days came from a leave application; the leave half stays as it is."
        confirmLabel="Update" />
    </>
  );
}

/** One word for the marked list's status chips: provisional and draft records count apart. */
function markedStatus(r: Att) {
  if (r.docstatus === 0) return "Draft";
  if (r.mm_provisional) return "Checked in";
  return r.status;
}

function StatusCell({ r }: { r: Att }) {
  const s = markedStatus(r);
  const tags = (r.tags || "").split(",").filter(Boolean);
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", STATUS_TONE[r.status] || "bg-muted")}>{s}</span>
      {r.status === "Half Day" && r.half_day_status && <span className="text-xs text-muted-foreground">other half {r.half_day_status}</span>}
      {r.leave_type && <span className="text-xs text-muted-foreground">{r.leave_type}</span>}
      {r.late_entry ? <Badge variant="warning">Late</Badge> : null}
      {r.early_exit ? <Badge variant="warning">Early exit</Badge> : null}
      {tags.includes("Check-out Missing") && <Badge variant="warning">Check-out missing</Badge>}
      {tags.includes("Half Day") && <Badge variant="warning">Under 4 h</Badge>}
      {r.mm_reviewed ? <Badge variant="info">HR reviewed</Badge> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- review

function ReviewTab() {
  const { company } = useCompanyContext();
  const period = usePeriod("month");
  const shortHours = savedShort();
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  const filters = { from_date: period.from, to_date: period.to, company, department, branch, short_hours: shortHours };
  const { data: ov, isLoading, mutate } = useHrInsights<{ review?: Record<string, number> }>("attendance_overview", filters, Boolean(company));
  const tiles = [
    ...reviewTags(shortHours).map((t, i) => ({ ...t, icon: i === 0 ? LogOut : Hourglass, tone: "text-amber-600 bg-amber-500/10" })),
    { tag: "Reviewed", label: "Reviewed by HR", hint: "Days HR has already decided.", icon: ShieldCheck, tone: "text-sky-600 bg-sky-500/10" },
  ];
  const listUrl = (tag: string) => `/hr/attendance?view=list&status=${encodeURIComponent(`review:${tag}`)}`;
  return (
    <div className="space-y-5">
      <div className="surface flex flex-col gap-3 rounded-2xl p-3 xl:flex-row xl:items-center">
        <PeriodControl period={period} />
        <div className="flex flex-1 flex-wrap items-center gap-2 xl:justify-end">
          <div className="w-52"><LinkSelect doctype="Department" label="Department" filters={company ? [["company", "=", company]] : undefined} value={department} onChange={setDepartment} /></div>
          <div className="w-52"><LinkSelect doctype="Branch" label="Branch" value={branch} onChange={setBranch} /></div>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Anyone who punched is marked Present. Days with only a check-in, or with under {shortHours} hours worked, wait here for HR to keep them Present
        or change them to Half Day / Absent. A day with no punch at all is Absent.
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        {tiles.map((t) => {
          const Icon = t.icon;
          return (
            <Link key={t.tag} to={listUrl(t.tag)} className="surface group rounded-2xl p-4 transition hover:-translate-y-px hover:shadow-md">
              <div className="flex items-center gap-3">
                <span className={cn("flex h-10 w-10 items-center justify-center rounded-xl", t.tone)}><Icon className="h-5 w-5" /></span>
                <div className="flex-1">
                  <p className="text-sm font-semibold">{t.label}</p>
                  <p className="text-xs text-muted-foreground">{t.hint}</p>
                </div>
                <span className="text-2xl font-bold tabular-nums">{isLoading && !ov ? "…" : ov?.review?.[t.tag] ?? 0}</span>
              </div>
              <p className="mt-3 text-xs font-medium text-primary group-hover:underline">Open the list to tick and decide →</p>
            </Link>
          );
        })}
      </div>
      <div className="surface rounded-2xl p-4 text-sm">
        <p className="mb-2 font-semibold">Decide by hours for the whole period</p>
        <HourRules filters={filters} periodLabel={period.label} onDone={() => { notifyDataChanged(); void mutate(); }} />
      </div>
    </div>
  );
}
