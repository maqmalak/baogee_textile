/** /hr/analytics — HR & payroll analytics: workforce, attendance, payroll cost, leave & claims and the payroll
 * ledgers in one place. Filter by year, branch and department; click a department anywhere to drill into it.
 * Backend: baogee_textile.hr_analytics.dashboard. */
import { useMemo, useState } from "react";
import useSWR from "swr";
import {
  Activity, BadgeDollarSign, BarChart3, BookOpen, Briefcase, CalendarCheck, CalendarOff, CircleDollarSign, Clock3, GraduationCap,
  HandCoins, Landmark, LineChart as LineIcon, MessageSquareWarning, Receipt, TrendingDown, UserPlus, Users, Wallet, X,
} from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { ChartCard } from "@/components/charts/chart-card";
import { AreaChart, BarChart, ComboChart, DonutChart } from "@/components/charts/charts";
import { KpiGrid } from "@/components/doc/dashboard-kit";
import { ThemeTabs } from "@/components/hr/theme-tabs";
import { getCall } from "@/services/frappe";
import { cn } from "@/utils/cn";

type Row = Record<string, any>;
interface Data {
  year: number;
  kpis: Record<string, number>;
  monthly: Row[];
  departments: Row[];
  department_list: string[];
  grades: Row[];
  by_shift: Row[];
  weekday: Row[];
  top_absent: Row[];
  tenure: Row[];
  age: Row[];
  salary_bands: Row[];
  gender: { name: string; value: number }[];
  employment_type: { name: string; value: number }[];
  components: Row[];
  leave_monthly: Row[];
  leave_types: string[];
  leave_balance: Row[];
  claims: Row[];
  claim_status: Row[];
  advances: Row[];
  grievances: Row[];
  training: Row[];
  ledgers: Row[];
  branches: string[];
}
type Tab = "overview" | "workforce" | "attendance" | "payroll" | "leave" | "ledgers";

const C = {
  blue: "hsl(221 83% 53%)", emerald: "hsl(160 84% 39%)", amber: "hsl(38 92% 50%)", violet: "hsl(262 83% 58%)", rose: "hsl(351 95% 59%)",
  sky: "hsl(199 89% 48%)", teal: "hsl(173 80% 40%)", slate: "hsl(215 16% 55%)", pink: "hsl(330 81% 60%)", lime: "hsl(84 81% 44%)",
};
const PIE = [C.blue, C.emerald, C.amber, C.violet, C.rose, C.sky, C.teal, C.pink];
const rs = (v: number) => `Rs ${Math.round(v || 0).toLocaleString()}`;
const short = (v: number) => {
  const a = Math.abs(v || 0);
  if (a >= 1e7) return `Rs ${(v / 1e7).toFixed(2)} cr`;
  if (a >= 1e5) return `Rs ${(v / 1e5).toFixed(1)} lac`;
  return rs(v);
};
const strip = (d?: string) => (d ? d.replace(/ - [A-Z0-9]{2,6}$/, "") : "No department");
const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());

function Select({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}
      className="h-9 rounded-xl border border-primary/20 bg-background px-3 text-sm shadow-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20">
      <option value="">{placeholder}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** Ranked bars you can click to filter the whole page by that department. */
function DeptRank({ rows, valueKey, format, onPick, active, tone = "bg-primary" }: {
  rows: Row[]; valueKey: string; format: (v: number) => string; onPick: (d: string) => void; active: string; tone?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r[valueKey] || 0));
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.department ?? "none"}>
          <button type="button" onClick={() => r.department && onPick(r.department === active ? "" : r.department)}
            className={cn("group w-full rounded-lg px-2 py-1 text-left transition hover:bg-primary/5", r.department === active && "bg-primary/10 ring-1 ring-primary/30")}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-medium">{title(strip(r.department))}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{format(r[valueKey] || 0)}</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
              <div className={cn("h-full rounded-full transition-all group-hover:opacity-90", tone)} style={{ width: `${((r[valueKey] || 0) / max) * 100}%` }} />
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Empty({ text = "No data for this selection." }: { text?: string }) {
  return <p className="py-16 text-center text-sm text-muted-foreground">{text}</p>;
}

export default function HrAnalyticsPage() {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [branch, setBranch] = useState("");
  const [department, setDepartment] = useState("");
  const [tab, setTab] = useState<Tab>("overview");
  const { data, isLoading } = useSWR<Data>(["hr-analytics", year, branch, department],
    () => getCall<Data>("baogee_textile.hr_analytics.dashboard", { year, branch, department }), { keepPreviousData: true });
  const k = data?.kpis ?? {};
  const monthly = data?.monthly ?? [];
  const years = useMemo(() => { const y = new Date().getFullYear(); return [y, y - 1, y - 2].map((v) => ({ value: String(v), label: String(v) })); }, []);

  const tabs = [
    { key: "overview" as const, icon: BarChart3, title: "Overview", text: "The year at a glance" },
    { key: "workforce" as const, icon: Users, title: "Workforce", text: "Headcount, turnover, mix" },
    { key: "attendance" as const, icon: CalendarCheck, title: "Attendance", text: "Rates, shifts, absenteeism" },
    { key: "payroll" as const, icon: Wallet, title: "Payroll", text: "Cost, components, departments" },
    { key: "leave" as const, icon: CalendarOff, title: "Leave & claims", text: "Leave, expenses, advances", badge: k.open_grievances ? String(k.open_grievances) : undefined, warn: !!k.open_grievances },
    { key: "ledgers" as const, icon: BookOpen, title: "Ledgers", text: "Payroll accounts in the GL" },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="HR & Payroll Analytics" icon={<LineIcon className="h-5 w-5" />}
        subtitle={`Workforce, attendance, payroll cost and ledgers — ${data?.year ?? year}${department ? ` · ${title(strip(department))}` : ""}${branch ? ` · ${branch}` : ""}`} />

      {/* filters */}
      <div className="surface flex flex-wrap items-center gap-2 rounded-2xl p-3">
        <Select value={year} onChange={(v) => setYear(v || String(new Date().getFullYear()))} options={years} placeholder="Year" />
        <Select value={branch} onChange={setBranch} options={(data?.branches ?? []).map((b) => ({ value: b, label: b }))} placeholder="All branches" />
        <Select value={department} onChange={setDepartment} options={(data?.department_list ?? []).map((d) => ({ value: d, label: title(strip(d)) }))} placeholder="All departments" />
        {(department || branch) && (
          <button type="button" onClick={() => { setDepartment(""); setBranch(""); }}
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-rose-500/30 px-3 text-sm text-rose-600 transition hover:bg-rose-500/10"><X className="h-4 w-4" /> Clear</button>
        )}
        <span className="ms-auto text-xs text-muted-foreground">{isLoading ? "Updating…" : "Tip: click a department bar to drill in"}</span>
      </div>

      <KpiGrid items={[
        { label: "Active staff", value: (k.headcount ?? 0).toLocaleString(), icon: <Users className="h-4 w-4" />, tone: "primary", valueSuffix: `+${k.joiners ?? 0} / −${k.leavers ?? 0}` },
        { label: "Attrition", value: `${k.attrition ?? 0}%`, icon: <TrendingDown className="h-4 w-4" />, tone: (k.attrition ?? 0) > 30 ? "rose" : "emerald", valueSuffix: "of avg headcount" },
        { label: "Attendance rate", value: `${k.attendance_rate ?? 0}%`, icon: <CalendarCheck className="h-4 w-4" />, tone: "emerald", valueSuffix: `${k.absenteeism ?? 0}% absent` },
        { label: "Gross payroll", value: short(k.gross ?? 0), icon: <CircleDollarSign className="h-4 w-4" />, tone: "indigo", valueSuffix: `net ${short(k.net ?? 0)}` },
        { label: "Cost per head", value: rs(k.cost_per_head ?? 0), icon: <BadgeDollarSign className="h-4 w-4" />, tone: "sky", valueSuffix: "per month" },
        { label: "Income tax", value: short(k.tax ?? 0), icon: <Landmark className="h-4 w-4" />, tone: "amber", valueSuffix: "withheld" },
      ]} />

      <ThemeTabs tabs={tabs} value={tab} onChange={setTab} />

      {tab === "overview" && (
        <div className="grid gap-4 xl:grid-cols-3">
          <ChartCard className="xl:col-span-2" title="Payroll cost and headcount" subtitle="Gross pay by month (bars) against staff paid (line)">
            <ComboChart data={monthly} xKey="month" money currency="PKR" legend dualAxis height={300}
              series={[{ key: "gross", label: "Gross pay", color: C.blue }, { key: "net", label: "Net pay", color: C.emerald },
                { key: "paid", label: "Staff paid", type: "line", axis: "right", format: "number", color: C.amber }]} />
          </ChartCard>
          <ChartCard title="Attendance rate" subtitle="Present (½ for half days) ÷ marked days">
            <AreaChart data={monthly} xKey="month" percent height={300} series={[{ key: "attendance_rate", label: "Attendance %", color: C.emerald }, { key: "absenteeism", label: "Absent %", color: C.rose }]} legend />
          </ChartCard>
          <ChartCard title="Top departments by payroll" subtitle="Click to drill in">
            <DeptRank rows={(data?.departments ?? []).slice(0, 8)} valueKey="gross" format={short} onPick={setDepartment} active={department} />
          </ChartCard>
          <ChartCard title="Joiners and leavers" subtitle="Turnover by month">
            <BarChart data={monthly} xKey="month" legend height={280} series={[{ key: "joiners", label: "Joined", color: C.emerald }, { key: "leavers", label: "Left", color: C.rose }]} />
          </ChartCard>
          <ChartCard title="People at a glance" subtitle="Snapshot of active staff">
            <div className="grid grid-cols-2 gap-3 pt-2">
              {[
                { l: "Average tenure", v: `${k.avg_tenure ?? 0} yrs`, i: Briefcase, t: "text-sky-600 bg-sky-500/10" },
                { l: "Average age", v: `${k.avg_age ?? 0} yrs`, i: Activity, t: "text-violet-600 bg-violet-500/10" },
                { l: "Leave days taken", v: (k.leave_days ?? 0).toLocaleString(), i: CalendarOff, t: "text-amber-600 bg-amber-500/10" },
                { l: "Training hours", v: (k.training_hours ?? 0).toLocaleString(), i: GraduationCap, t: "text-emerald-600 bg-emerald-500/10" },
                { l: "Claims paid", v: short(k.claims_paid ?? 0), i: Receipt, t: "text-indigo-600 bg-indigo-500/10" },
                { l: "Loans & advances due", v: short(k.advances_outstanding ?? 0), i: HandCoins, t: "text-rose-600 bg-rose-500/10" },
              ].map((x) => (
                <div key={x.l} className="rounded-xl border p-3 transition hover:shadow-sm dark:border-white/10">
                  <span className={cn("mb-2 inline-flex h-8 w-8 items-center justify-center rounded-lg", x.t)}><x.i className="h-4 w-4" /></span>
                  <p className="text-lg font-semibold tabular-nums">{x.v}</p>
                  <p className="text-xs text-muted-foreground">{x.l}</p>
                </div>
              ))}
            </div>
          </ChartCard>
        </div>
      )}

      {tab === "workforce" && (
        <div className="grid gap-4 xl:grid-cols-3">
          <ChartCard className="xl:col-span-2" title="Headcount trend" subtitle="Employees on the rolls at each month end, with joiners and leavers">
            <ComboChart data={monthly} xKey="month" legend dualAxis height={300}
              series={[{ key: "joiners", label: "Joined", color: C.emerald }, { key: "leavers", label: "Left", color: C.rose },
                { key: "headcount", label: "Headcount", type: "line", axis: "right", color: C.blue }]} />
          </ChartCard>
          <ChartCard title="Employment type"><DonutChart data={(data?.employment_type ?? []).map((r, i) => ({ label: r.name, value: r.value, color: PIE[i % PIE.length] }))} innerRadius="58%" height={300} /></ChartCard>
          <ChartCard title="Staff and average basic by grade" subtitle="Bars: staff · line: average monthly basic">
            <ComboChart data={data?.grades ?? []} xKey="label" legend dualAxis height={280}
              series={[{ key: "staff", label: "Staff", color: C.violet, format: "number" }, { key: "avg_basic", label: "Avg basic", type: "line", axis: "right", format: "money", color: C.amber }]} />
          </ChartCard>
          <ChartCard title="Tenure"><BarChart data={data?.tenure ?? []} xKey="band" height={280} series={[{ key: "staff", label: "Staff", color: C.sky }]} /></ChartCard>
          <ChartCard title="Age"><BarChart data={data?.age ?? []} xKey="band" height={280} series={[{ key: "staff", label: "Staff", color: C.teal }]} /></ChartCard>
          <ChartCard title="Salary bands" subtitle="Monthly basic"><BarChart data={data?.salary_bands ?? []} xKey="band" height={280} series={[{ key: "staff", label: "Staff", color: C.blue }]} /></ChartCard>
          <ChartCard title="Gender"><DonutChart data={(data?.gender ?? []).map((r, i) => ({ label: r.name, value: r.value, color: PIE[i % PIE.length] }))} innerRadius="58%" height={280} /></ChartCard>
          <ChartCard title="Largest departments" subtitle="Staff paid this year · click to drill in">
            <DeptRank rows={[...(data?.departments ?? [])].sort((a, b) => b.staff - a.staff).slice(0, 8)} valueKey="staff" format={(v) => `${v} staff`} onPick={setDepartment} active={department} tone="bg-violet-500" />
          </ChartCard>
        </div>
      )}

      {tab === "attendance" && (
        <div className="grid gap-4 xl:grid-cols-3">
          <ChartCard className="xl:col-span-2" title="Attendance by month" subtitle="Days marked, by status">
            <BarChart data={monthly} xKey="month" stacked legend height={300}
              series={[{ key: "present", label: "Present", color: C.emerald }, { key: "half_day", label: "Half day", color: C.teal }, { key: "on_leave", label: "On leave", color: C.amber }, { key: "absent", label: "Absent", color: C.rose }]} />
          </ChartCard>
          <ChartCard title="Absent and late by weekday" subtitle="% of marked days">
            <BarChart data={data?.weekday ?? []} xKey="day" percent legend height={300} series={[{ key: "absent_pct", label: "Absent %", color: C.rose }, { key: "late_pct", label: "Late %", color: C.amber }]} />
          </ChartCard>
          <ChartCard className="xl:col-span-2" title="Attendance by shift" subtitle="Status split per shift for the year">
            {data?.by_shift?.length ? (
              <BarChart data={data.by_shift} xKey="shift" stacked legend angledLabels height={300}
                series={[{ key: "present", label: "Present", color: C.emerald }, { key: "half_day", label: "Half day", color: C.teal }, { key: "on_leave", label: "On leave", color: C.amber }, { key: "absent", label: "Absent", color: C.rose }]} />
            ) : <Empty />}
          </ChartCard>
          <ChartCard title="Shift discipline" subtitle="Late entries and average hours worked">
            <div className="space-y-2 pt-1">
              {(data?.by_shift ?? []).map((s) => {
                const total = s.present + s.half_day + s.absent + s.on_leave || 1;
                return (
                  <div key={s.shift} className="rounded-xl border p-3 dark:border-white/10">
                    <div className="flex items-center justify-between text-sm"><span className="font-medium">{s.shift}</span><span className="text-muted-foreground"><Clock3 className="me-1 inline h-3.5 w-3.5" />{s.hours ?? 0} h</span></div>
                    <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-muted">
                      <div className="bg-emerald-500" style={{ width: `${(s.present / total) * 100}%` }} />
                      <div className="bg-amber-500" style={{ width: `${(s.on_leave / total) * 100}%` }} />
                      <div className="bg-rose-500" style={{ width: `${(s.absent / total) * 100}%` }} />
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{Math.round((s.late / total) * 1000) / 10}% late · {Math.round((s.absent / total) * 1000) / 10}% absent</p>
                  </div>
                );
              })}
            </div>
          </ChartCard>
          <ChartCard title="Attendance by department" subtitle="Lowest rates first · click to drill in">
            <DeptRank rows={[...(data?.departments ?? [])].sort((a, b) => a.attendance_rate - b.attendance_rate).slice(0, 8)} valueKey="attendance_rate" format={(v) => `${v}%`} onPick={setDepartment} active={department} tone="bg-emerald-500" />
          </ChartCard>
          <ChartCard className="xl:col-span-2" title="Most absent employees" subtitle="Absent days and late entries this year">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground dark:border-white/10"><th className="py-2">Employee</th><th>Department</th><th className="text-right">Absent</th><th className="text-right">Late</th></tr></thead>
                <tbody>{(data?.top_absent ?? []).map((r) => (
                  <tr key={r.employee} className="border-b last:border-0 hover:bg-primary/5 dark:border-white/10">
                    <td className="py-2"><span className="font-medium">{title(r.employee_name)}</span> <span className="text-xs text-muted-foreground">{r.employee}</span></td>
                    <td>{title(strip(r.department))}</td><td className="text-right font-semibold text-rose-600 tabular-nums">{r.absent}</td><td className="text-right tabular-nums">{r.late}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </ChartCard>
        </div>
      )}

      {tab === "payroll" && (
        <div className="grid gap-4 xl:grid-cols-3">
          <ChartCard className="xl:col-span-2" title="What the payroll is made of" subtitle="Earnings by component, month by month">
            <BarChart data={monthly} xKey="month" stacked legend money currency="PKR" height={320}
              series={[{ key: "basic", label: "Basic", color: C.blue }, { key: "hra", label: "House rent", color: C.sky }, { key: "allowances", label: "Allowances", color: C.teal },
                { key: "bonus", label: "Attendance bonus", color: C.lime }, { key: "benefits", label: "Benefits", color: C.violet }, { key: "gratuity", label: "Gratuity", color: C.pink }]} />
          </ChartCard>
          <ChartCard title="Deductions" subtitle="Tax, EOBI and recoveries">
            <BarChart data={monthly} xKey="month" stacked legend money currency="PKR" height={320}
              series={[{ key: "tax", label: "Income tax", color: C.amber }, { key: "eobi", label: "EOBI", color: C.slate }, { key: "loans", label: "Loan recovery", color: C.rose }, { key: "advances", label: "Advance recovery", color: C.violet }]} />
          </ChartCard>
          <ChartCard title="Cost per head" subtitle="Gross pay ÷ staff paid, per month">
            <AreaChart data={monthly} xKey="month" money currency="PKR" height={280} series={[{ key: "cost_per_head", label: "Cost per head", color: C.violet }]} />
          </ChartCard>
          <ChartCard title="Departments by payroll" subtitle="Gross pay · click to drill in">
            <DeptRank rows={data?.departments ?? []} valueKey="gross" format={short} onPick={setDepartment} active={department} tone="bg-indigo-500" />
          </ChartCard>
          <ChartCard title="Salary components" subtitle="Year totals">
            <div className="max-h-[300px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-card"><tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground dark:border-white/10"><th className="py-2">Component</th><th className="text-right">Earning</th><th className="text-right">Deduction</th></tr></thead>
                <tbody>{(data?.components ?? []).map((r) => (
                  <tr key={r.component} className="border-b last:border-0 dark:border-white/10"><td className="py-1.5">{r.component}</td>
                    <td className="text-right tabular-nums">{r.earnings ? short(r.earnings) : ""}</td><td className="text-right tabular-nums text-rose-600">{r.deductions ? short(r.deductions) : ""}</td></tr>))}</tbody>
              </table>
            </div>
          </ChartCard>
        </div>
      )}

      {tab === "leave" && (
        <div className="grid gap-4 xl:grid-cols-3">
          <ChartCard className="xl:col-span-2" title="Leave taken by month" subtitle="Approved leave days by type">
            {data?.leave_types?.length ? (
              <BarChart data={data.leave_monthly} xKey="month" stacked legend height={300} series={data.leave_types.map((t, i) => ({ key: t, label: t, color: [C.sky, C.amber, C.violet, C.teal][i % 4] }))} />
            ) : <Empty />}
          </ChartCard>
          <ChartCard title="Leave balance" subtitle="Allocated vs taken, active staff">
            <BarChart data={(data?.leave_balance ?? []).map((r) => ({ ...r, left: (r.allocated || 0) - (r.taken || 0) }))} xKey="leave_type" legend height={300}
              series={[{ key: "taken", label: "Taken", color: C.rose }, { key: "left", label: "Left", color: C.emerald }]} />
          </ChartCard>
          <ChartCard title="Expense claims by type" subtitle="Approved amounts">
            <DonutChart data={(data?.claims ?? []).map((r, i) => ({ label: r.expense_type, value: r.amount, color: PIE[i % PIE.length] }))} money currency="PKR" innerRadius="58%" height={280} />
          </ChartCard>
          <ChartCard title="Loans and advances" subtitle="Paid out, recovered and still due">
            <BarChart data={data?.advances ?? []} xKey="kind" legend money currency="PKR" height={280}
              series={[{ key: "paid", label: "Paid", color: C.blue }, { key: "recovered", label: "Recovered", color: C.emerald }, { key: "outstanding", label: "Due", color: C.rose }]} />
          </ChartCard>
          <ChartCard title="Grievances" subtitle="By type and status">
            {(data?.grievances ?? []).length ? (
              <ul className="space-y-1.5 pt-1 text-sm">
                {Object.entries((data?.grievances ?? []).reduce<Record<string, Row>>((m, r) => { (m[r.grievance_type] ||= { open: 0, closed: 0 })[["Open", "Investigated"].includes(r.status) ? "open" : "closed"] += r.n; return m; }, {}))
                  .map(([t, v]) => (
                    <li key={t} className="flex items-center justify-between rounded-lg border px-3 py-2 dark:border-white/10">
                      <span className="flex items-center gap-2"><MessageSquareWarning className="h-4 w-4 text-muted-foreground" />{t}</span>
                      <span className="flex gap-1.5 text-xs">{v.open ? <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-700 dark:text-amber-400">{v.open} open</span> : null}
                        {v.closed ? <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-700 dark:text-emerald-400">{v.closed} closed</span> : null}</span>
                    </li>))}
              </ul>
            ) : <Empty />}
          </ChartCard>
          <ChartCard className="xl:col-span-3" title="Training" subtitle="Events, people trained and hours by programme">
            <BarChart data={data?.training ?? []} xKey="training_program" legend angledLabels height={260}
              series={[{ key: "trained", label: "People trained", color: C.emerald }, { key: "hours", label: "Hours", color: C.blue }]} />
          </ChartCard>
        </div>
      )}

      {tab === "ledgers" && (
        <div className="grid gap-4 xl:grid-cols-3">
          <ChartCard className="xl:col-span-2" title="Salary expense and bank payments" subtitle="From the general ledger, by month">
            <ComboChart data={monthly} xKey="month" money currency="PKR" legend height={300}
              series={[{ key: "salary_expense", label: "Salary expense (GL)", color: C.blue }, { key: "bank_paid", label: "Paid from payroll bank", type: "line", color: C.emerald }]} />
          </ChartCard>
          <ChartCard title="Payroll ledgers" subtitle={`Debits, credits and balance for ${data?.year ?? year}`}>
            <div className="space-y-2 pt-1">
              {(data?.ledgers ?? []).map((r) => (
                <div key={r.account} className="rounded-xl border p-3 dark:border-white/10">
                  <div className="flex items-center justify-between text-sm"><span className="font-medium">{r.label}</span>
                    <span className={cn("font-semibold tabular-nums", r.balance < 0 ? "text-rose-600" : "text-emerald-600")}>{short(Math.abs(r.balance))} {r.balance < 0 ? "Cr" : "Dr"}</span></div>
                  <p className="mt-0.5 text-xs text-muted-foreground">Dr {short(r.debit)} · Cr {short(r.credit)} · {r.vouchers} vouchers</p>
                </div>
              ))}
              {!data?.ledgers?.length && <Empty text="No payroll journals posted yet." />}
            </div>
          </ChartCard>
          <ChartCard className="xl:col-span-3" title="Where the money sits" subtitle="Balance by payroll account (debit balances are assets / expenses, credit balances are amounts owed)">
            <BarChart data={(data?.ledgers ?? []).map((r) => ({ ...r, dr: Math.max(0, r.balance), cr: Math.max(0, -r.balance) }))} xKey="label" legend money currency="PKR" angledLabels height={300}
              series={[{ key: "dr", label: "Debit balance", color: C.blue }, { key: "cr", label: "Credit balance", color: C.rose }]} />
          </ChartCard>
        </div>
      )}
      {!data && isLoading && <p className="py-20 text-center text-sm text-muted-foreground"><UserPlus className="me-2 inline h-4 w-4 animate-pulse" />Crunching the numbers…</p>}
    </div>
  );
}
