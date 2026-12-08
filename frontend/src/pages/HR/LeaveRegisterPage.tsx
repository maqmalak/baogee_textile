/** /hr/leave-register — every active employee × leave type for one leave period: allocated, taken, waiting for
 * approval and balance (from the Leave Ledger, as HRMS checks applications). Backend hr_insights.leave_register. */
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BookOpenCheck, CalendarOff, Download, Search, ShieldCheck, Sun, Thermometer, Coffee, Ban, Hourglass } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { NameSelect } from "@/components/hr/period-filter";
import { ThemeTabs } from "@/components/hr/theme-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { useDebounced, useHrInsights } from "@/hooks/useHrInsights";
import { formatDate } from "@/utils/dates";
import { cn } from "@/utils/cn";

interface Cell { allocated: number; carried: number; taken: number; encashed: number; expired: number; balance: number; pending?: number }
interface Row {
  employee: string; employee_name: string; department?: string; designation?: string; employment_type?: string;
  date_of_joining?: string; leave_policy?: string; cells: Record<string, Cell>;
}
interface LeaveType { name: string; is_lwp: number; is_ppl: number; fraction_of_daily_salary_per_leave?: number }
interface Register {
  periods: { name: string; from_date: string; to_date: string; is_active: number }[];
  leave_period: { name: string; from_date: string; to_date: string } | null;
  leave_types: LeaveType[]; rows: Row[]; totals: Record<string, Cell & { employees: number }>;
  policies?: { name: string; title: string }[]; without_policy?: number;
}

/** Fixed colour per leave type (Tailwind needs whole class names). */
const TONES: Record<string, { icon: typeof Sun; bar: string; soft: string; text: string }> = {
  "Annual Leave": { icon: Sun, bar: "bg-emerald-500", soft: "bg-emerald-500/10", text: "text-emerald-700 dark:text-emerald-300" },
  "Casual Leave": { icon: Coffee, bar: "bg-sky-500", soft: "bg-sky-500/10", text: "text-sky-700 dark:text-sky-300" },
  "Sick Leave": { icon: Thermometer, bar: "bg-rose-500", soft: "bg-rose-500/10", text: "text-rose-700 dark:text-rose-300" },
  "Leave Without Pay": { icon: Ban, bar: "bg-slate-500", soft: "bg-slate-500/10", text: "text-slate-700 dark:text-slate-300" },
};
const OTHER = { icon: CalendarOff, bar: "bg-violet-500", soft: "bg-violet-500/10", text: "text-violet-700 dark:text-violet-300" };
const tone = (lt: string) => TONES[lt] ?? OTHER;
const num = (n?: number) => (n ? Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 }) : "0");
const strip = (s?: string) => (s || "").replace(/ - [^-]+$/, "");
type View = "balance" | "full";

export default function LeaveRegisterPage() {
  const { company } = useCompanyContext();
  const [period, setPeriod] = useState("");
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  const [etype, setEtype] = useState("");
  const [policy, setPolicy] = useState("");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<View>("full");
  const [only, setOnly] = useState<"" | "taken" | "pending" | "low">("");
  const q = useDebounced(search);
  const { data, isLoading } = useHrInsights<Register>("leave_register",
    { company, leave_period: period, department, branch, employment_type: etype, leave_policy: policy, search: q }, Boolean(company));

  const types = data?.leave_types ?? [];
  const policyTitle = useMemo(() => Object.fromEntries((data?.policies ?? []).map((p) => [p.name, p.title])), [data?.policies]);
  const rows = useMemo(() => (data?.rows ?? []).filter((r) => {
    const cs = Object.values(r.cells);
    if (only === "taken") return cs.some((c) => c.taken > 0);
    if (only === "pending") return cs.some((c) => (c.pending ?? 0) > 0);
    if (only === "low") return cs.some((c) => c.allocated > 0 && c.balance / (c.allocated + c.carried) <= 0.25);
    return true;
  }), [data?.rows, only]);
  const counts = useMemo(() => {
    const all = data?.rows ?? [];
    return {
      taken: all.filter((r) => Object.values(r.cells).some((c) => c.taken > 0)).length,
      pending: all.filter((r) => Object.values(r.cells).some((c) => (c.pending ?? 0) > 0)).length,
      low: all.filter((r) => Object.values(r.cells).some((c) => c.allocated > 0 && c.balance / (c.allocated + c.carried) <= 0.25)).length,
    };
  }, [data?.rows]);

  function exportCsv() {
    const head = ["Employee", "Name", "Department", "Employment type", "Policy",
      ...types.flatMap((t) => [`${t.name} allocated`, `${t.name} taken`, `${t.name} pending`, `${t.name} balance`])];
    const lines = rows.map((r) => [r.employee, r.employee_name, strip(r.department), r.employment_type ?? "", policyTitle[r.leave_policy ?? ""] ?? "",
      ...types.flatMap((t): (string | number)[] => { const c = r.cells[t.name]; return c ? [c.allocated + c.carried, c.taken, c.pending ?? 0, c.balance] : ["", "", "", ""]; })]);
    const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `leave-register-${data?.leave_period?.name ?? "period"}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const lp = data?.leave_period;
  return (
    <div className="space-y-5">
      <PageHeader title="Leave Register" icon={<BookOpenCheck className="h-5 w-5" />}
        subtitle={lp ? `${formatDate(lp.from_date)} – ${formatDate(lp.to_date)} · allocated, taken, waiting and balance for every employee` : "Leave balances for every employee"}
        actions={<>
          <Link to="/hr/leave-applications"><Button variant="outline" size="sm"><CalendarOff className="h-4 w-4" /> Leave applications</Button></Link>
          <Link to="/hr/leave-policy-assignments"><Button variant="outline" size="sm"><ShieldCheck className="h-4 w-4" /> Policy assignments</Button></Link>
          <Button variant="primary" size="sm" disabled={!rows.length} onClick={exportCsv}><Download className="h-4 w-4" /> Export</Button>
        </>} />

      {/* one card per leave type */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {types.map((t) => {
          const tot = data?.totals[t.name];
          const given = (tot?.allocated ?? 0) + (tot?.carried ?? 0);
          const used = given ? Math.min(100, ((tot?.taken ?? 0) / given) * 100) : 0;
          const tn = tone(t.name);
          const Icon = tn.icon;
          return (
            <div key={t.name} className="surface rounded-2xl p-4">
              <div className="flex items-center gap-3">
                <span className={cn("flex h-10 w-10 items-center justify-center rounded-xl", tn.soft, tn.text)}><Icon className="h-5 w-5" /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{t.name}</p>
                  <p className="text-xs text-muted-foreground">{tot?.employees ?? 0} employees{t.is_ppl ? ` · ${Math.round((t.fraction_of_daily_salary_per_leave ?? 0) * 100)}% pay` : t.is_lwp ? " · unpaid" : ""}</p>
                </div>
                <div className="text-end">
                  <p className="text-2xl font-bold tabular-nums">{num(tot?.taken)}</p>
                  <p className="text-[11px] text-muted-foreground">days taken</p>
                </div>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", tn.bar)} style={{ width: `${Math.max(used, used ? 2 : 0)}%` }} /></div>
              <div className="mt-2 flex justify-between text-[11px] text-muted-foreground tabular-nums">
                <span>{num(given)} given</span>
                {tot?.pending ? <span className="font-medium text-amber-600">{num(tot.pending)} waiting</span> : null}
                <span>{num(tot?.balance)} left</span>
              </div>
            </div>
          );
        })}
        {!types.length && !isLoading && (
          <div className="surface col-span-full rounded-2xl p-6 text-center text-sm text-muted-foreground">
            No leave allocated in this period. Assign leave policies from <Link className="text-primary hover:underline" to="/hr/leave-policy-assignments">Policy assignments</Link>.
          </div>
        )}
      </div>

      <div className="surface flex flex-col gap-2 rounded-2xl p-3 lg:flex-row lg:flex-wrap lg:items-center">
        <div className="w-full sm:w-56">
          <Select value={period || lp?.name || ""} onChange={(e) => setPeriod(e.target.value)} aria-label="Leave period">
            {(data?.periods ?? []).map((p) => <option key={p.name} value={p.name}>{formatDate(p.from_date)} – {formatDate(p.to_date)}{p.is_active ? "" : " (closed)"}</option>)}
          </Select>
        </div>
        <NameSelect doctype="Department" value={department} onChange={setDepartment} placeholder="All departments" filters={company ? [["company", "=", company]] : undefined} />
        <NameSelect doctype="Branch" value={branch} onChange={setBranch} placeholder="All branches" />
        <NameSelect doctype="Employment Type" value={etype} onChange={setEtype} placeholder="All employment types" />
        <div className="w-full sm:w-56">
          <Select value={policy} onChange={(e) => setPolicy(e.target.value)} aria-label="Leave policy">
            <option value="">All leave policies</option>
            {(data?.policies ?? []).map((p) => <option key={p.name} value={p.name}>{p.title}</option>)}
          </Select>
        </div>
        <div className="relative flex-1 lg:min-w-48">
          <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="h-9 ps-8" placeholder="Search name or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <section className="surface rounded-2xl">
        <header className="flex flex-col gap-3 border-b px-4 py-3 lg:flex-row lg:items-center dark:border-white/10">
          <ThemeTabs<"" | "taken" | "pending" | "low"> value={only} onChange={setOnly} className="flex-1" tabs={[
            { key: "", icon: BookOpenCheck, title: "Everyone", badge: String(data?.rows.length ?? 0) },
            { key: "taken", icon: CalendarOff, title: "Took leave", badge: String(counts.taken) },
            { key: "pending", icon: Hourglass, title: "Waiting approval", badge: String(counts.pending), warn: counts.pending > 0 },
            { key: "low", icon: Ban, title: "Low balance", text: "A quarter or less left", badge: String(counts.low), warn: counts.low > 0 },
          ]} />
          <div className="flex rounded-lg border p-0.5 text-xs dark:border-white/10">
            {(["full", "balance"] as View[]).map((v) => (
              <button key={v} type="button" onClick={() => setView(v)}
                className={cn("rounded-md px-2.5 py-1 font-medium transition", view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                {v === "full" ? "Given · taken · left" : "Balance only"}
              </button>
            ))}
          </div>
        </header>
        {data?.without_policy ? (
          <p className="border-b bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:border-white/10 dark:text-amber-300">
            {data.without_policy} employee{data.without_policy === 1 ? " has" : "s have"} no leave policy for this period — assign one from Policy assignments.
          </p>
        ) : null}

        <div className="max-h-[640px] overflow-auto">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-20 bg-muted/90 text-xs text-muted-foreground backdrop-blur">
              <tr>
                <th rowSpan={view === "full" ? 2 : 1} className="sticky start-0 z-30 min-w-60 bg-muted px-3 py-2 text-start font-medium">Employee</th>
                {types.map((t) => {
                  const tn = tone(t.name);
                  const Icon = tn.icon;
                  return (
                    <th key={t.name} colSpan={view === "full" ? 3 : 1} className={cn("border-s px-2 py-2 text-center font-semibold dark:border-white/10", tn.text)}>
                      <span className="inline-flex items-center gap-1.5"><Icon className="h-3.5 w-3.5" />{t.name}</span>
                    </th>
                  );
                })}
              </tr>
              {view === "full" && (
                <tr>
                  {types.map((t) => (<Fragment key={t.name}>
                    <th key={`${t.name}-g`} className="border-s px-2 pb-1.5 text-end font-medium dark:border-white/10">Given</th>
                    <th key={`${t.name}-t`} className="px-2 pb-1.5 text-end font-medium">Taken</th>
                    <th key={`${t.name}-b`} className="px-2 pb-1.5 text-end font-medium">Left</th>
                  </Fragment>))}
                </tr>
              )}
            </thead>
            <tbody>
              {isLoading && !data && <tr><td colSpan={1 + types.length * 3} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>}
              {data && !rows.length && <tr><td colSpan={1 + types.length * 3} className="px-4 py-10 text-center text-muted-foreground">No employees here.</td></tr>}
              {rows.map((r) => (
                <tr key={r.employee} className="group hover:bg-accent/30">
                  <td className="sticky start-0 z-10 border-t bg-card px-3 py-2 group-hover:bg-accent dark:border-white/5">
                    <div className="truncate font-medium">{r.employee_name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      <Link to={`/hr/employees/${encodeURIComponent(r.employee)}`} className="hover:text-primary hover:underline">{r.employee}</Link>
                      {r.department ? ` · ${strip(r.department)}` : r.employment_type ? ` · ${r.employment_type}` : ""}
                      {!r.leave_policy && <span className="ms-1 text-amber-600">· no policy</span>}
                    </div>
                  </td>
                  {types.map((t) => {
                    const c = r.cells[t.name];
                    const tn = tone(t.name);
                    const given = c ? c.allocated + c.carried : 0;
                    const pct = given ? Math.max(0, Math.min(100, (c!.balance / given) * 100)) : 0;
                    const link = `/hr/leave-applications?employee=${encodeURIComponent(r.employee)}&leave_type=${encodeURIComponent(t.name)}`;
                    const left = (
                      <td className="border-t px-2 py-2 text-end dark:border-white/5">
                        {c ? (
                          <div className="ms-auto w-20">
                            <div className="flex items-center justify-end gap-1 tabular-nums">
                              {c.pending ? <span title={`${num(c.pending)} waiting for approval`} className="rounded bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-700">+{num(c.pending)}</span> : null}
                              <span className={cn("font-semibold", pct <= 25 && given ? "text-rose-600" : "")}>{num(c.balance)}</span>
                            </div>
                            {given > 0 && <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", tn.bar)} style={{ width: `${pct}%` }} /></div>}
                          </div>
                        ) : <span className="text-muted-foreground/40">—</span>}
                      </td>
                    );
                    return view === "full" ? (<Fragment key={t.name}>
                      <td key={`${t.name}-g`} className="border-s border-t px-2 py-2 text-end tabular-nums text-muted-foreground dark:border-white/5">
                        {c ? <>{num(c.allocated)}{c.carried ? <span className="text-[10px] text-emerald-600"> +{num(c.carried)}</span> : null}</> : ""}
                      </td>
                      <td key={`${t.name}-t`} className="border-t px-2 py-2 text-end tabular-nums dark:border-white/5">
                        {c?.taken ? <Link to={link} className={cn("rounded px-1.5 py-0.5 font-semibold hover:underline", tn.soft, tn.text)}>{num(c.taken)}</Link> : c ? <span className="text-muted-foreground/50">0</span> : ""}
                      </td>
                      {left}
                    </Fragment>) : <Fragment key={t.name}>{left}</Fragment>;
                  })}
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && data && (
              <tfoot className="sticky bottom-0 z-20 bg-muted/95 text-xs font-semibold backdrop-blur">
                <tr>
                  <td className="sticky start-0 z-30 bg-muted px-3 py-2">Total · {rows.length} employees</td>
                  {types.map((t) => {
                    const sum = (k: keyof Cell) => rows.reduce((n, r) => n + Number(r.cells[t.name]?.[k] ?? 0), 0);
                    return view === "full" ? (<Fragment key={t.name}>
                      <td key={`${t.name}-g`} className="border-s px-2 py-2 text-end tabular-nums dark:border-white/10">{num(sum("allocated") + sum("carried"))}</td>
                      <td key={`${t.name}-t`} className="px-2 py-2 text-end tabular-nums">{num(sum("taken"))}</td>
                      <td key={`${t.name}-b`} className="px-2 py-2 text-end tabular-nums">{num(sum("balance"))}</td>
                    </Fragment>) : <td key={t.name} className="border-s px-2 py-2 text-end tabular-nums dark:border-white/10">{num(sum("balance"))}</td>;
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
    </div>
  );
}
