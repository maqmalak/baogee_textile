import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import {
  BarChart3, CalendarCheck, CalendarClock, List, Clock3, ExternalLink, Hourglass, LogIn, LogOut, Percent, Plus, Timer, UserCheck, UserX, Users2,
} from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { ChartCard } from "@/components/charts/chart-card";
import { BarChart, DonutChart } from "@/components/charts/charts";
import { SectionCard } from "@/components/common/section-card";
import { StatusBadge } from "@/components/common/status-badge";
import { KpiGrid, BarList } from "@/components/doc/dashboard-kit";
import { FrappeDataTable, type ColumnDef } from "@/components/tables/data-table";
import { FrappeForm } from "@/components/forms/frappe-form";
import type { FormFieldMeta } from "@/components/forms/field-primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { EmployeePhoto } from "@/components/hr/employee-photo";
import { HrFilterBar, NameSelect, usePeriod, useHrDimensions, type Period } from "@/components/hr/period-filter";
import { Select } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useHrInsights, useDebounced } from "@/hooks/useHrInsights";
import { useDocMutations } from "@/hooks/useDoc";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { useEmployeeQueryFilter } from "@/hooks/useEmployeeQueryFilter";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { humanizeError, postCall } from "@/services/frappe";
import { formatDate, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";

interface Holiday { date: string; description: string; weekly_off: boolean; kind: "WO" | "Holiday" }
interface LiveRow {
  name: string; employee: string; employee_name: string; in_time: string; out_time?: string | null; working_hours?: number | null;
  punches: number; now_in: boolean; shift?: string; department?: string; designation?: string; image?: string;
}

interface DayRow { date: string; present: number; absent: number; on_leave: number; half_day: number; wfh: number; late?: number; early_out?: number; early_in?: number; ot_hours?: number }
interface Overview {
  by_status: Record<string, number>;
  records: number;
  employees: number;
  late: number;
  early: number;
  early_in: number;
  avg_late_minutes: number;
  avg_early_minutes: number;
  overtime: {
    enabled_shifts: number;
    hours: number;
    records: number;
    employees: number;
    by_department: { department: string; hours: number; records: number; employees: number }[];
    top: { employee: string; employee_name: string; department: string; designation?: string; image?: string; ot_hours: number; ot_days: number; days: number }[];
  };
  present_levels: Record<string, number>;
  absence_levels: Record<string, number>;
  top_late: { employee: string; employee_name: string; department: string; designation?: string; image?: string; days: number; late: number; early_out: number; late_minutes: number }[];
  avg_hours: number;
  headcount: number | null;
  active_marked: number | null;
  daily: DayRow[];
  /** Weekly off (Friday) and public holidays of the period — no attendance record exists for them. */
  holidays?: Holiday[];
  /** Days tagged for HR review: {"Check-out Missing": n, "Half Day": n}. */
  review?: Record<string, number>;
  /** Employees checked in on a day with no Attendance yet (HRMS marks it after the shift): {date: count}. */
  pending?: Record<string, number>;
  by_department: { department: string; total: number; present: number; absent: number; on_leave: number; late: number }[];
  top_absentees: { employee: string; employee_name: string; department: string; designation?: string; image?: string; days: number; absent: number; on_leave: number; late: number }[];
}
interface Rec {
  name: string; employee: string; employee_name: string; attendance_date: string; status: string; leave_type?: string; shift?: string;
  late_entry?: number; early_exit?: number; in_time?: string; out_time?: string; working_hours?: number; docstatus: number;
  department?: string; designation?: string; image?: string;
  /** a WO / Holiday row (no attendance record) or a "Checked In" row (punches, attendance not marked yet) */
  is_holiday?: number; holiday?: string; is_pending?: number; punches?: number; now_in?: boolean;
  late_checkin?: number; early_checkout?: number; early_checkin?: number; late_by?: number | null; early_by?: number | null; overtime_hours?: number;
  shift_start?: string | null; shift_end?: string | null;
  /** Frappe tags (",Check-out Missing") and whether HR has reviewed the day. */
  tags?: string | null; reviewed?: number;
}

/** Review tags set when attendance is marked from punches (baogee_textile.attendance): anyone who punched is
 * Present, HR decides here whether the day should be Half Day or Absent. */
export const reviewTags = (h: number) => [
  { tag: "Check-out Missing", label: "Check-out missing", hint: "Only one punch: no check-out recorded." },
  { tag: "Half Day", label: `Under ${h} hours`, hint: `Checked in and out, but worked under ${h} hours.` },
];
const SHORT_KEY = "baogee.attendance.shortHours";
function savedShortHours() {
  try {
    const v = Number(localStorage.getItem(SHORT_KEY));
    return v > 0 && v <= 24 ? v : 4;
  } catch {
    return 4;
  }
}
const tagsOf = (r: Rec) => (r.tags || "").split(",").filter(Boolean);
const REVIEW_ACTIONS = [
  { action: "present", label: "Keep Present", tone: "emerald" },
  { action: "half_day", label: "Mark Half Day", tone: "amber" },
  { action: "absent", label: "Mark Absent", tone: "rose" },
] as const;

const STATUSES = ["Present", "Absent", "On Leave", "Half Day", "Work From Home"];
const strip = (d?: string) => (d ? d.replace(/ - [A-Z0-9]{2,6}$/, "").replace(/\s{2,}/g, " ") : "Not set");
const presentOf = (d: Omit<DayRow, "date">) => d.present + d.wfh + d.half_day / 2;
const markedOf = (d: Omit<DayRow, "date">) => d.present + d.wfh + d.half_day + d.absent + d.on_leave;
const pct = (n: number, d: number) => (d ? (n / d) * 100 : 0);
const time = (dt?: string) => (dt ? String(dt).slice(11, 16) : "");
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekdayIdx = (iso: string) => (new Date(iso).getDay() + 6) % 7;
/** Every date of the period (so a weekly off with no attendance still gets a calendar cell). */
function fillDays(days: DayRow[], from: string, to: string): DayRow[] {
  const by = Object.fromEntries(days.map((d) => [d.date, d]));
  const out: DayRow[] = [];
  const end = new Date(`${to}T00:00:00`);
  for (let d = new Date(`${from}T00:00:00`); d <= end; d.setDate(d.getDate() + 1)) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    out.push(by[iso] ?? { date: iso, present: 0, absent: 0, on_leave: 0, half_day: 0, wfh: 0 });
  }
  return out.length ? out : days;
}

const PRESENT_LEVELS = ["Excellent", "Good", "Fair", "Poor"];
const ABSENCE_LEVELS = ["Very Low", "Low", "Moderate", "High"];
/** "9:00:00" / "09:00:00" → "09:00". */
const hhmm = (t?: string | null) => (t ? String(t).padStart(8, "0").slice(0, 5) : "");

function PlainSelect({ value, onChange, placeholder, options }: { value: string; onChange: (v: string) => void; placeholder: string; options: string[] }) {
  return (
    <div className="w-full sm:w-40">
      <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={placeholder}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </Select>
    </div>
  );
}

/**
 * Late check-ins, early check-outs and early check-ins (beyond each shift's grace period), with a daily chart.
 * Clicking a tile filters the records table below to those records.
 */
function PunctualityStrip({ ov, flag, setFlag }: { ov?: Overview; flag: string; setFlag: (f: string) => void }) {
  const tiles = [
    { key: "late", label: "Late check-ins", value: ov?.late ?? 0, hint: ov?.avg_late_minutes ? `avg ${ov.avg_late_minutes} min late` : "beyond grace", tone: "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-400", icon: <Timer className="h-4 w-4" /> },
    { key: "early_out", label: "Early check-outs", value: ov?.early ?? 0, hint: ov?.avg_early_minutes ? `avg ${ov.avg_early_minutes} min early` : "before shift end − grace", tone: "border-orange-500/40 bg-orange-500/5 text-orange-700 dark:text-orange-400", icon: <LogOut className="h-4 w-4" /> },
    { key: "early_in", label: "Early check-ins", value: ov?.early_in ?? 0, hint: "arrived before shift start", tone: "border-sky-500/40 bg-sky-500/5 text-sky-700 dark:text-sky-400", icon: <LogIn className="h-4 w-4" /> },
  ];
  const daily = (ov?.daily ?? []).map((d) => ({ label: formatDate(d.date, { day: "numeric", month: "short", year: undefined }), late: d.late ?? 0, early_out: d.early_out ?? 0, early_in: d.early_in ?? 0 }));
  return (
    <Card className="grid gap-4 p-4 lg:grid-cols-3">
      <div className="space-y-2">
        <div>
          <h3 className="text-sm font-semibold">Punctuality</h3>
          <p className="text-xs text-muted-foreground">Against each shift's start / end and its grace period · click to filter the records</p>
        </div>
        {tiles.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setFlag(flag === t.key ? "" : t.key)}
            className={cn("flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-all hover:shadow-sm", flag === t.key ? t.tone + " ring-2 ring-current/30" : "border-border hover:bg-accent/40")}
          >
            <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg", t.tone)}>{t.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-muted-foreground">{t.label}</span>
              <span className="block text-[11px] text-muted-foreground">{t.hint}</span>
            </span>
            <span className="text-xl font-bold tabular-nums">{t.value.toLocaleString()}</span>
          </button>
        ))}
      </div>
      <div className="lg:col-span-2">
        {daily.length > 1 ? (
          <BarChart
            data={daily}
            xKey="label"
            legend
            height={240}
            series={[
              { key: "late", label: "Late check-in", color: "hsl(38 92% 50%)" },
              { key: "early_out", label: "Early check-out", color: "hsl(25 95% 53%)" },
              { key: "early_in", label: "Early check-in", color: "hsl(199 89% 48%)" },
            ]}
          />
        ) : (
          <p className="flex h-full items-center justify-center py-10 text-sm text-muted-foreground">Pick a month or range to see punctuality day by day.</p>
        )}
      </div>
    </Card>
  );
}

/**
 * Overtime on shifts that allow it — department-wise and employee-wise. HRMS's own overtime duration when auto
 * attendance recorded it, otherwise time checked out after the shift ended.
 */
function OvertimeSection({ ov, flag, setFlag, onDepartment }: { ov?: Overview; flag: string; setFlag: (f: string) => void; onDepartment: (d: string) => void }) {
  const ot = ov?.overtime;
  if (!ot) return null;
  if (!ot.enabled_shifts) {
    return (
      <Card className="flex flex-col items-start gap-3 border-dashed p-4 sm:flex-row sm:items-center">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600"><Hourglass className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Overtime is off</p>
          <p className="text-xs text-muted-foreground">No shift allows overtime yet. Tick <b>Allow Overtime</b> (and pick an Overtime Type) on a shift — overtime insights by department and employee then appear here.</p>
        </div>
        <Link to="/hr/shift-types"><Button variant="outline" size="sm">Shift Types</Button></Link>
      </Card>
    );
  }
  const daily = (ov?.daily ?? []).map((d) => ({ label: formatDate(d.date, { day: "numeric", month: "short", year: undefined }), hours: d.ot_hours ?? 0 }));
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="space-y-4 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Overtime</h3>
            <p className="text-xs text-muted-foreground">{ot.enabled_shifts} shift{ot.enabled_shifts === 1 ? "" : "s"} allow overtime</p>
          </div>
          <button
            type="button"
            onClick={() => setFlag(flag === "overtime" ? "" : "overtime")}
            className={cn("rounded-md px-2 py-1 text-xs font-medium", flag === "overtime" ? "bg-violet-500/15 text-violet-700 dark:text-violet-300" : "text-primary hover:bg-primary/10")}
          >
            {flag === "overtime" ? "Showing OT records" : "Show records"}
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[
            ["Hours", ot.hours.toLocaleString(undefined, { maximumFractionDigits: 1 })],
            ["Employees", ot.employees.toLocaleString()],
            ["Avg / employee", ot.employees ? `${(ot.hours / ot.employees).toFixed(1)} h` : "—"],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-violet-500/5 px-2.5 py-2">
              <p className="text-[11px] text-muted-foreground">{k}</p>
              <p className="text-lg font-bold tabular-nums text-violet-700 dark:text-violet-300">{v}</p>
            </div>
          ))}
        </div>
        {daily.length > 1 && <BarChart data={daily} xKey="label" height={150} series={[{ key: "hours", label: "Overtime hours", color: "hsl(262 83% 58%)" }]} />}
      </Card>
      <SectionCard title="Overtime by department" description="Hours, and employees who worked overtime — click to filter">
        {ot.by_department.length ? (
          <BarList
            rows={ot.by_department.slice(0, 8).map((d) => ({
              label: strip(d.department),
              value: d.hours,
              hint: (
                <button type="button" onClick={() => d.department && onDepartment(d.department)} className="hover:text-primary">
                  {d.employees} employees · {d.records} shifts · filter
                </button>
              ),
            }))}
            format={(v) => `${v.toLocaleString(undefined, { maximumFractionDigits: 1 })} h`}
            tone="bg-violet-500"
          />
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">No overtime in this period.</p>
        )}
      </SectionCard>
      <SectionCard title="Most overtime" description="Employees by overtime hours in the period">
        <ul className="max-h-[300px] divide-y divide-border overflow-y-auto">
          {ot.top.map((p) => (
            <li key={p.employee} className="flex items-center gap-2.5 py-2">
              <EmployeePhoto name={p.employee_name || p.employee} src={p.image} size="sm" editable={false} className="ring-0" />
              <div className="min-w-0 flex-1">
                <Link to={`/hr/employees/${encodeURIComponent(p.employee)}`} className="block truncate text-sm font-medium hover:text-primary hover:underline">{p.employee_name || p.employee}</Link>
                <p className="truncate text-xs text-muted-foreground">{strip(p.department)} · {p.ot_days} day{p.ot_days === 1 ? "" : "s"} · avg {(p.ot_hours / Math.max(1, p.ot_days)).toFixed(1)} h</p>
              </div>
              <span className="shrink-0 rounded-full bg-violet-500/10 px-2 py-0.5 text-xs font-semibold text-violet-700 dark:text-violet-300">{p.ot_hours.toFixed(1)} h</span>
            </li>
          ))}
          {!ot.top.length && <li className="py-10 text-center text-sm text-muted-foreground">No overtime in this period.</li>}
        </ul>
      </SectionCard>
    </div>
  );
}

/** Today: who has checked in and is not marked yet (HRMS marks attendance after the shift ends). */
function LiveToday({ company, department, branch, search }: { company?: string; department?: string; branch?: string; search?: string }) {
  const { data, isLoading } = useHrInsights<{ date: string; rows: LiveRow[]; in_now: number; total: number }>(
    "attendance_live", { company, department, branch, search },
  );
  const [all, setAll] = useState(false);
  if (isLoading && !data) return null;
  const rows = data?.rows ?? [];
  const shown = all ? rows : rows.slice(0, 12);
  return (
    <SectionCard
      title={`Checked in today · ${rows.length}`}
      description={`From the gate punches, live. ${data?.in_now ?? 0} inside now · ${rows.length - (data?.in_now ?? 0)} checked out. Their attendance is marked automatically after the shift ends.`}
    >
      {!rows.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No one has checked in today yet (or today's attendance is already marked).</p>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {shown.map((r) => (
              <Link key={r.name} to={`/hr/employees/${encodeURIComponent(r.employee)}`} className="flex items-center gap-3 rounded-xl border border-border p-2.5 transition-colors hover:bg-muted/50">
                <EmployeePhoto name={r.employee_name} src={r.image} size="sm" editable={false} className="ring-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{r.employee_name}</p>
                  <p className="truncate text-[11px] text-muted-foreground">{strip(r.department)}{r.shift ? ` · ${r.shift}` : ""}</p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-xs"><LogIn className="mr-0.5 inline h-3 w-3" />{time(r.in_time)}{r.out_time ? <> <LogOut className="mx-0.5 inline h-3 w-3" />{time(r.out_time)}</> : null}</p>
                  <span className={cn("mt-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                    r.now_in ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-slate-500/15 text-slate-600 dark:text-slate-300")}>
                    <span className={cn("h-1.5 w-1.5 rounded-full", r.now_in ? "bg-emerald-500" : "bg-slate-400")} />{r.now_in ? "Inside" : "Out"}
                  </span>
                </div>
              </Link>
            ))}
          </div>
          {rows.length > 12 && <button type="button" className="mt-3 text-sm font-medium text-primary hover:underline" onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${rows.length}`}</button>}
        </>
      )}
    </SectionCard>
  );
}

/** Attendance-rate colour for a calendar cell. */
function rateTone(rate: number | null) {
  if (rate === null) return "bg-muted/40 text-muted-foreground";
  if (rate >= 90) return "bg-emerald-500/80 text-white";
  if (rate >= 75) return "bg-emerald-500/45 text-emerald-950 dark:text-emerald-50";
  if (rate >= 60) return "bg-amber-400/60 text-amber-950 dark:text-amber-50";
  if (rate >= 40) return "bg-orange-500/60 text-white";
  return "bg-rose-500/70 text-white";
}

/** Calendar of the period, each day coloured by its attendance rate; click a day to drill into it. */
function RateCalendar({ days, period, holidays = [], pending = {} }: { days: DayRow[]; period: Period; holidays?: Holiday[]; pending?: Record<string, number> }) {
  const lead = days.length ? weekdayIdx(days[0].date) : 0;
  const today = todayISO();
  const off = Object.fromEntries(holidays.map((h) => [h.date, h]));
  return (
    <div>
      <div className="mb-1.5 grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-muted-foreground">
        {WEEKDAYS.map((w) => <span key={w}>{w}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {Array.from({ length: lead }).map((_, i) => <span key={`b${i}`} />)}
        {days.map((d) => {
          const marked = markedOf(d);
          const rate = marked ? pct(presentOf(d), marked) : null;
          const hol = off[d.date];
          const waiting = pending[d.date] || 0;
          const tip = [
            formatDate(d.date),
            hol ? `${hol.kind === "WO" ? "Weekly off" : "Holiday"}: ${hol.description}` : "",
            marked ? `${rate!.toFixed(1)}% · ${d.present + d.wfh} present, ${d.half_day} half day, ${d.absent} absent, ${d.on_leave} on leave` : "",
            waiting ? `${waiting} checked in, attendance not marked yet` : "",
          ].filter(Boolean).join(" — ") || `${formatDate(d.date)} — nothing marked`;
          return (
            <button
              key={d.date}
              type="button"
              onClick={() => {
                period.setDay(d.date);
                period.setMode("day");
              }}
              title={tip}
              className={cn(
                "relative flex aspect-square flex-col items-center justify-center rounded-lg text-xs transition-transform hover:scale-105 hover:shadow-md",
                hol && rate === null ? (hol.kind === "WO" ? "bg-slate-500/20 text-slate-700 dark:text-slate-200" : "bg-violet-500/25 text-violet-800 dark:text-violet-200") : rateTone(rate),
                d.date === today && "ring-2 ring-primary ring-offset-1 ring-offset-background",
              )}
            >
              <span className="font-semibold">{Number(d.date.slice(8))}</span>
              {rate !== null ? <span className="text-[10px] opacity-90">{Math.round(rate)}%</span>
                : hol ? <span className="text-[10px] font-semibold">{hol.kind === "WO" ? "WO" : "Hol"}</span>
                : waiting ? <span className="text-[10px] font-medium text-sky-700 dark:text-sky-300">{waiting} in</span> : null}
              {hol && rate !== null && <span className="absolute right-1 top-0.5 text-[8px] font-bold opacity-80">{hol.kind === "WO" ? "WO" : "H"}</span>}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <span>Rate:</span>
        {[["< 40", 30], ["40–60", 50], ["60–75", 65], ["75–90", 80], ["90 +", 95]].map(([l, r]) => (
          <span key={l} className="inline-flex items-center gap-1"><span className={cn("h-3 w-3 rounded", rateTone(Number(r)))} />{l}%</span>
        ))}
        <span className="inline-flex items-center gap-1"><span className={cn("h-3 w-3 rounded", rateTone(null))} />not marked</span>
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-slate-500/20" />WO (weekly off)</span>
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-violet-500/25" />Holiday</span>
      </div>
    </div>
  );
}

const MARK_FIELDS: FormFieldMeta[] = [
  { fieldname: "employee", label: "Employee", fieldtype: "Link", options: "Employee", reqd: true },
  { fieldname: "attendance_date", label: "Attendance Date", fieldtype: "Date", reqd: true },
  { fieldname: "status", label: "Status", fieldtype: "Select", options: STATUSES.join("\n"), reqd: true },
  { fieldname: "cb", fieldtype: "Column Break" },
  { fieldname: "leave_type", label: "Leave Type (if On Leave)", fieldtype: "Link", options: "Leave Type" },
  { fieldname: "shift", label: "Shift", fieldtype: "Link", options: "Shift Type" },
  { fieldname: "late_entry", label: "Late Entry", fieldtype: "Check" },
  { fieldname: "early_exit", label: "Early Exit", fieldtype: "Check" },
];

const RULES_KEY = "baogee.attendance.hourRules";
const hoursOk = (v: string) => { const n = Number(v); return v !== "" && n >= 0 && n <= 24; };

/** HR's hour rules for the days with a check-in and a check-out not reviewed yet: under A hours → Absent, under H
 * hours → Half Day, the rest stay Present. Shows how many days each rule hits before applying. */
export function HourRules({ filters, periodLabel, onDone }: { filters: Record<string, unknown>; periodLabel: string; onDone: () => void }) {
  const saved = (() => { try { return JSON.parse(localStorage.getItem(RULES_KEY) || "null"); } catch { return null; } })();
  const [absentH, setAbsentH] = useState<string>(String(saved?.absent ?? 2));
  const [halfH, setHalfH] = useState<string>(String(saved?.half ?? 4));
  const a = useDebounced(absentH), h = useDebounced(halfH);
  const valid = hoursOk(a) && hoursOk(h) && Number(a) <= Number(h);
  const [preview, setPreview] = useState<{ absent: number; half_day: number } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const key = JSON.stringify({ ...filters, a, h, tick });
  useEffect(() => {
    if (!valid) { setPreview(null); return; }
    try { localStorage.setItem(RULES_KEY, JSON.stringify({ absent: Number(a), half: Number(h) })); } catch { /* private mode */ }
    let live = true;
    postCall<{ absent: number; half_day: number }>("baogee_textile.hr_insights.review_rules", { ...filters, absent_hours: a, half_day_hours: h, dry_run: 1 })
      .then((r) => live && setPreview(r)).catch(() => live && setPreview(null));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    setBusy(true);
    try {
      const r = await postCall<{ absent: number; half_day: number }>("baogee_textile.hr_insights.review_rules", { ...filters, absent_hours: a, half_day_hours: h, dry_run: 0 });
      toast.success(`Rules applied: ${r.absent} Absent, ${r.half_day} Half Day`);
      setConfirm(false);
      setTick((t) => t + 1);
      onDone();
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy(false);
    }
  };
  const num = "h-8 w-16 rounded-md border border-input bg-background px-2 text-center font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/40";
  const total = (preview?.absent ?? 0) + (preview?.half_day ?? 0);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/70 px-3 py-2">
      <span className="font-semibold">Hour rules:</span>
      <label className="flex items-center gap-1.5">under <input type="number" min={0} max={24} step={0.5} value={absentH} onChange={(e) => setAbsentH(e.target.value)} className={num} aria-label="Absent below hours" /> h → <b className="text-rose-600">Absent</b>
        {preview && <span className="rounded-full bg-rose-500/10 px-2 text-xs font-semibold tabular-nums text-rose-700 dark:text-rose-300">{preview.absent}</span>}</label>
      <span className="text-muted-foreground">·</span>
      <label className="flex items-center gap-1.5">under <input type="number" min={0} max={24} step={0.5} value={halfH} onChange={(e) => setHalfH(e.target.value)} className={num} aria-label="Half day below hours" /> h → <b className="text-amber-600">Half Day</b>
        {preview && <span className="rounded-full bg-amber-500/10 px-2 text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">{preview.half_day}</span>}</label>
      <span className="text-muted-foreground">· {h || "?"} h or more stays Present</span>
      <span className="flex-1" />
      {!valid && <span className="text-xs text-rose-600">The Absent limit must be at or below the Half Day limit.</span>}
      <Button size="sm" variant="primary" disabled={!valid || !total || busy} onClick={() => setConfirm(true)}>Apply rules ({total})</Button>
      <ConfirmDialog
        open={confirm}
        title={`Apply the hour rules to ${total} days?`}
        description={`${periodLabel}, current filters, days with a check-in and a check-out not reviewed yet: ${preview?.absent ?? 0} worked under ${a} h → Absent, ${preview?.half_day ?? 0} worked ${a}–${h} h → Half Day. They are marked HR reviewed; you can still change a single day from its record.`}
        confirmLabel={`Yes, apply to ${total}`}
        destructive
        loading={busy}
        onConfirm={() => void apply()}
        onClose={() => setConfirm(false)}
      />
    </div>
  );
}

/** Mark one attendance record and (by default) submit it straight away. */
function MarkAttendanceDialog({ open, onClose, onDone, company, employee }: { open: boolean; onClose: () => void; onDone: () => void; company?: string; employee?: string | null }) {
  const [values, setValues] = useState<Record<string, any>>({});
  const [submit, setSubmit] = useState(true);
  const [saving, setSaving] = useState(false);
  const { createDoc, submitDoc } = useDocMutations("Attendance");
  const [seeded, setSeeded] = useState(false);
  if (open && !seeded) {
    setSeeded(true);
    setValues({ attendance_date: todayISO(), status: "Present", company, employee: employee ?? undefined });
  }
  if (!open && seeded) setSeeded(false);

  const save = async () => {
    const missing = MARK_FIELDS.filter((f) => f.reqd && !values[f.fieldname]).map((f) => f.label);
    if (missing.length) return toast.error(`Fill in: ${missing.join(", ")}`);
    if (values.status === "On Leave" && !values.leave_type) return toast.error("Choose the leave type for On Leave.");
    setSaving(true);
    try {
      const doc = await createDoc({ ...values, company });
      if (submit) await submitDoc(doc.name);
      toast.success(submit ? "Attendance marked" : "Attendance saved as draft");
      notifyDataChanged();
      onDone();
      onClose();
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Mark Attendance" description="One employee, one day." size="lg">
      <FrappeForm fields={MARK_FIELDS} values={values} onChange={(f, v) => setValues((s) => ({ ...s, [f]: v }))} />
      <div className="mt-5 flex items-center justify-between gap-3">
        <Checkbox label="Submit now" checked={submit} onChange={(e) => setSubmit(e.target.checked)} className="text-sm" />
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} loading={saving}>{submit ? "Mark & Submit" : "Save Draft"}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export default function AttendancePage() {
  const { company } = useCompanyContext();
  const { employee } = useEmployeeQueryFilter();
  const period = usePeriod("month");
  const dims = useHrDimensions();
  const search = useDebounced(dims.search);
  // ?status=review:… (links from the Employee Attendance Tool) opens that review list
  const [status, setStatus] = useState(() => new URLSearchParams(window.location.search).get("status") || "");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "attendance_date", dir: "desc" });
  const [marking, setMarking] = useState(false);
  const [flag, setFlag] = useState("");
  const [shift, setShift] = useState("");
  const [gender, setGender] = useState("");
  const [marital, setMarital] = useState("");
  const [etype, setEtype] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // "Under N hours" review: HR types N; the list and counts follow it (remembered in this browser).
  const [shortInput, setShortInput] = useState(() => String(savedShortHours()));
  const shortDebounced = useDebounced(shortInput);
  const shortHours = (() => { const v = Number(shortDebounced); return v > 0 && v <= 24 ? v : 4; })();
  if (shortDebounced && Number(shortDebounced) === shortHours) {
    try { localStorage.setItem(SHORT_KEY, String(shortHours)); } catch { /* private mode */ }
  }
  const REVIEW_TAGS = reviewTags(shortHours);
  const [applyAll, setApplyAll] = useState<(typeof REVIEW_ACTIONS)[number] | null>(null);
  // Two views: insights (charts) and the attendance list; kept in the URL (?view=list) so links open the right one.
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  /** A real attendance record (not a WO / Holiday / "Checked in" row) opens its own page. */
  const recordUrl = (r: Rec) => (r.is_holiday || r.is_pending ? null : `/hr/attendance/${encodeURIComponent(r.name)}`);
  const view = params.get("view") === "list" ? "list" : "insights";
  const setView = (v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v === "list") n.set("view", "list"); else n.delete("view"); return n; }, { replace: true });
  /** Insight tiles that filter the records also switch to the list. */
  const showFlag = (f: string) => { setFlag(f); if (f) setView("list"); };

  const filters = {
    from_date: period.from, to_date: period.to, company, department: dims.department, branch: dims.branch, employee, search,
    shift, gender, marital_status: marital, employment_type: etype, short_hours: shortHours,
  };
  const { data: ov, isLoading: ovLoading, mutate: refreshOv } = useHrInsights<Overview>("attendance_overview", filters);
  const { data: recs, isLoading, error, mutate } = useHrInsights<{ rows: Rec[]; total: number }>("attendance_records", {
    ...filters,
    status,
    flag,
    start: page * pageSize,
    page_length: pageSize,
    sort_by: sort.key,
    sort_order: sort.dir,
  }, view === "list");
  // New filters → back to the first page.
  const filterKey = JSON.stringify({ ...filters, status, flag });
  const [lastKey, setLastKey] = useState(filterKey);
  if (filterKey !== lastKey) {
    setLastKey(filterKey);
    setPage(0);
    setSelected(new Set());
  }

  const reviewTab = status.startsWith("review:");
  const isShort = (r: Rec) => !r.name.startsWith("ATT-OLD-") && r.docstatus === 1 && r.status === "Present" && !r.reviewed && !!r.in_time && !!r.out_time && Number(r.working_hours ?? 0) < shortHours;
  const doReview = async (names: string[], action: string, label: string) => {
    if (!names.length) return;
    setReviewing(true);
    try {
      const r = await postCall<{ updated: number; status: string }>("baogee_textile.attendance.review", { names: JSON.stringify(names), action });
      toast.success(`${label}: ${r.updated} record${r.updated === 1 ? "" : "s"}`);
      setSelected(new Set());
      notifyDataChanged();
      void mutate();
      void refreshOv();
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setReviewing(false);
    }
  };
  /** The chosen decision for every day in the open review tab (all pages, current filters). */
  const reviewAll = async (a: (typeof REVIEW_ACTIONS)[number]) => {
    setReviewing(true);
    try {
      const r = await postCall<{ updated: number }>("baogee_textile.hr_insights.review_all", { ...filters, tag: status.slice(7), action: a.action });
      toast.success(`${a.label}: ${r.updated} record${r.updated === 1 ? "" : "s"}`);
      setSelected(new Set());
      setApplyAll(null);
      notifyDataChanged();
      void mutate();
      void refreshOv();
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setReviewing(false);
    }
  };

  const s = useMemo(() => {
    const st = ov?.by_status ?? {};
    const t = { present: st["Present"] ?? 0, absent: st["Absent"] ?? 0, on_leave: st["On Leave"] ?? 0, half_day: st["Half Day"] ?? 0, wfh: st["Work From Home"] ?? 0 };
    const marked = markedOf(t);
    const daily = (ov?.daily ?? []).map((d) => ({ ...d, label: formatDate(d.date, { day: "numeric", month: "short", year: undefined }), present_all: d.present + d.wfh }));
    const weekday = WEEKDAYS.map((w, i) => {
      const ds = (ov?.daily ?? []).filter((d) => weekdayIdx(d.date) === i);
      const m = ds.reduce((a, d) => a + markedOf(d), 0);
      return { day: w, rate: Math.round(pct(ds.reduce((a, d) => a + presentOf(d), 0), m) * 10) / 10, marked: m };
    }).filter((w) => w.marked);
    const markedDays = (ov?.daily ?? []).filter((d) => markedOf(d) > 0);
    const best = [...markedDays].sort((a, b) => pct(presentOf(b), markedOf(b)) - pct(presentOf(a), markedOf(a)))[0];
    const worst = [...markedDays].sort((a, b) => pct(presentOf(a), markedOf(a)) - pct(presentOf(b), markedOf(b)))[0];
    const depts = (ov?.by_department ?? []).filter((d) => d.total > 0).map((d) => ({ ...d, rate: pct(d.present, d.total) })).sort((a, b) => a.rate - b.rate);
    const levels = (src: Record<string, number> | undefined, order: string[], colors: string[]) =>
      order.map((label, i) => ({ label, value: src?.[label] ?? 0, color: colors[i] })).filter((x) => x.value > 0);
    const presentLevels = levels(ov?.present_levels, PRESENT_LEVELS, ["hsl(142 71% 38%)", "hsl(160 60% 52%)", "hsl(38 92% 50%)", "hsl(351 85% 55%)"]);
    const absenceLevels = levels(ov?.absence_levels, ABSENCE_LEVELS, ["hsl(142 71% 38%)", "hsl(160 60% 52%)", "hsl(38 92% 50%)", "hsl(351 85% 55%)"]);
    return { t, marked, rate: pct(presentOf(t), marked), daily, weekday, best, worst, depts, markedDays: markedDays.length, presentLevels, absenceLevels };
  }, [ov]);

  const statusData = [
    { label: "Present", value: s.t.present, color: "hsl(160 84% 39%)" },
    { label: "Work from home", value: s.t.wfh, color: "hsl(239 84% 67%)" },
    { label: "Half day", value: s.t.half_day, color: "hsl(173 80% 40%)" },
    { label: "On leave", value: s.t.on_leave, color: "hsl(38 92% 50%)" },
    { label: "Absent", value: s.t.absent, color: "hsl(351 95% 59%)" },
  ].filter((x) => x.value > 0);

  const columns: ColumnDef<Rec>[] = [
    {
      key: "employee_name",
      label: "Employee",
      sortable: true,
      render: (r) => (
        <div className="flex items-center gap-2.5">
          <EmployeePhoto name={r.employee_name || r.employee} src={r.image} size="sm" editable={false} className="ring-0" />
          <div className="min-w-0">
            {recordUrl(r) ? (
              <Link to={recordUrl(r)!} onClick={(e) => e.stopPropagation()} className="block truncate text-sm font-medium hover:text-primary hover:underline">
                {r.employee_name || r.employee}
              </Link>
            ) : (
              <span className="block truncate text-sm font-medium">{r.employee_name || r.employee}</span>
            )}
            <p className="truncate text-xs text-muted-foreground">
              <Link to={`/hr/employees/${encodeURIComponent(r.employee)}`} onClick={(e) => e.stopPropagation()} className="hover:text-primary hover:underline" title="Employee profile">{r.employee}</Link>
              {r.designation ? ` · ${r.designation}` : ""}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: "attendance_date",
      label: "Date",
      sortable: true,
      render: (r) => (
        <div className="text-sm">
          {formatDate(r.attendance_date)}
          <p className="text-xs text-muted-foreground">{formatDate(r.attendance_date, { weekday: "long", day: undefined, month: undefined, year: undefined })}</p>
        </div>
      ),
    },
    {
      key: "status",
      label: "Status",
      sortable: true,
      render: (r) =>
        r.is_holiday ? (
          <div className="flex flex-col items-start gap-0.5">
            <span className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
              r.status === "WO" ? "bg-slate-500/15 text-slate-700 dark:text-slate-200" : "bg-violet-500/15 text-violet-700 dark:text-violet-300")}>
              {r.status === "WO" ? "WO · Weekly off" : "Holiday"}
            </span>
            {r.holiday && <span className="text-[11px] text-muted-foreground">{r.holiday}</span>}
          </div>
        ) : r.is_pending ? (
          <div className="flex flex-col items-start gap-0.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
              <span className={cn("h-1.5 w-1.5 rounded-full", r.now_in ? "bg-emerald-500" : "bg-slate-400")} />Checked in
            </span>
            <span className="text-[11px] text-muted-foreground">{r.now_in ? "inside now" : "checked out"} · {r.punches} punch{r.punches === 1 ? "" : "es"} · marked after the shift</span>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-0.5">
            <StatusBadge status={r.status} />
            {r.leave_type && <span className="text-[11px] text-muted-foreground">{r.leave_type}</span>}
          </div>
        ),
    },
    { key: "department", label: "Department", sortable: true, render: (r) => <span className="text-sm">{strip(r.department)}</span>, getValue: (r) => strip(r.department) },
    { key: "shift", label: "Shift", render: (r) => <span className="text-sm">{r.shift || "—"}</span> },
    {
      key: "in_time",
      label: "In / Out",
      render: (r) =>
        r.in_time || r.out_time ? (
          <div>
            <span className="font-mono text-xs">
              <span className={r.late_checkin ? "font-semibold text-amber-600" : r.early_checkin ? "text-sky-600" : ""}>{time(r.in_time) || "--:--"}</span>
              {" → "}
              <span className={r.early_checkout ? "font-semibold text-orange-600" : ""}>{time(r.out_time) || "--:--"}</span>
            </span>
            {r.shift_start && <p className="font-mono text-[10px] text-muted-foreground">shift {hhmm(r.shift_start)}–{hhmm(r.shift_end)}</p>}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    { key: "working_hours", label: "Hours", align: "right", render: (r) => (r.working_hours ? <span className="tabular-nums">{Number(r.working_hours).toFixed(1)}</span> : <span className="text-muted-foreground">—</span>) },
    {
      key: "flags",
      label: "Flags",
      getValue: (r) =>
        [r.late_checkin ? `Late check-in${r.late_by ? ` ${r.late_by}m` : ""}` : "", r.early_checkout ? `Early check-out${r.early_by ? ` ${r.early_by}m` : ""}` : "", r.early_checkin ? "Early check-in" : "", r.docstatus === 0 ? "Draft" : "", ...tagsOf(r).filter((t) => t !== "Half Day"), isShort(r) ? `Under ${shortHours} h` : "", r.reviewed ? "HR reviewed" : ""]
          .filter(Boolean)
          .join(", "),
      render: (r) => (
        <div className="flex flex-wrap gap-1">
          {!!r.late_checkin && <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">Late{r.late_by ? ` +${r.late_by}m` : ""}</span>}
          {!!r.early_checkout && <span className="rounded bg-orange-500/10 px-1.5 py-0.5 text-[10px] font-medium text-orange-700 dark:text-orange-400">Early out{r.early_by ? ` −${r.early_by}m` : ""}</span>}
          {!!r.early_checkin && <span className="rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-400">Early in</span>}
          {!!r.overtime_hours && <span className="rounded bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-400">OT {Number(r.overtime_hours).toFixed(1)}h</span>}
          {r.docstatus === 0 && <span className="rounded bg-slate-500/10 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">Draft</span>}
          {tagsOf(r).includes("Check-out Missing") && <span className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-400">Check-out missing</span>}
          {isShort(r) && <span className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-400">Under {shortHours} h</span>}
          {!!r.reviewed && <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">HR reviewed</span>}
        </div>
      ),
    },
  ];

  // One employee: their list also shows days checked in but not marked yet, and weekly offs / holidays (no records).
  const today = todayISO();
  const pendingN = employee ? Object.values(ov?.pending ?? {}).reduce((a, b) => a + b, 0) : 0;
  const woN = employee ? (ov?.holidays ?? []).filter((h) => h.kind === "WO" && h.date <= today).length : 0;
  const holN = employee ? (ov?.holidays ?? []).filter((h) => h.kind === "Holiday" && h.date <= today).length : 0;
  const tabs = [
    { value: "", label: "All", n: (ov?.records ?? 0) + pendingN + woN + holN },
    ...REVIEW_TAGS.map((x) => ({ value: `review:${x.tag}`, label: `Review · ${x.label}`, n: ov?.review?.[x.tag] ?? 0, review: true })),
    ...STATUSES.map((x) => ({ value: x, label: x, n: ov?.by_status[x] ?? 0 })),
    { value: "Checked In", label: "Checked in", n: pendingN },
    { value: "WO", label: "WO", n: woN },
    { value: "Holiday", label: "Holiday", n: holN },
  ].filter((t) => t.value === "" || t.n || "review" in t);   // review tabs always show (their limit is set inside)
  const liveDay = period.from <= today && today <= period.to;
  const expected = ov?.headcount && period.mode === "day" ? ov.headcount : null;
  const markedActive = ov?.active_marked ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance"
        subtitle={`${period.label}${employee ? ` · ${employee}` : ""} — daily attendance, punctuality and absence patterns`}
        icon={<CalendarCheck className="h-5 w-5" />}
        actions={
          <div className="flex gap-2">
            <Link to="/hr/checkins"><Button variant="outline" size="sm"><Clock3 className="h-4 w-4" /> Checkins</Button></Link>
            <Link to={`/hr/attendance-tool?tab=employee${employee ? `&employee=${encodeURIComponent(employee)}` : ""}`}><Button variant="outline" size="sm"><CalendarClock className="h-4 w-4" /> Many days</Button></Link>
            <Button variant="primary" size="sm" onClick={() => setMarking(true)}><Plus className="h-4 w-4" /> Mark Attendance</Button>
          </div>
        }
      />

      <HrFilterBar period={period} dims={dims} company={company}>
        <NameSelect doctype="Shift Type" value={shift} onChange={setShift} placeholder="All shifts" />
        <PlainSelect value={gender} onChange={setGender} placeholder="All genders" options={["Male", "Female"]} />
        <PlainSelect value={marital} onChange={setMarital} placeholder="Any marital status" options={["Single", "Married", "Divorced", "Widowed"]} />
        <NameSelect doctype="Employment Type" value={etype} onChange={setEtype} placeholder="All employment types" />
      </HrFilterBar>

      <KpiGrid
        items={[
          { label: "Attendance rate", value: ovLoading && !ov ? "…" : `${s.rate.toFixed(1)}%`, icon: <Percent className="h-4 w-4" />, tone: s.rate >= 85 ? "emerald" : s.rate >= 70 ? "amber" : "rose", },
          { label: "Present", value: (s.t.present + s.t.wfh).toLocaleString(), icon: <UserCheck className="h-4 w-4" />, tone: "emerald", valueSuffix: s.t.wfh ? `${s.t.wfh} WFH` : s.t.half_day ? `+${s.t.half_day} half` : undefined },
          { label: "Absent", value: s.t.absent.toLocaleString(), icon: <UserX className="h-4 w-4" />, tone: "rose", valueSuffix: s.marked ? `${pct(s.t.absent, s.marked).toFixed(1)}%` : undefined },
          { label: "On leave", value: s.t.on_leave.toLocaleString(), icon: <CalendarClock className="h-4 w-4" />, tone: "amber" },
          { label: "Late check-ins", value: (ov?.late ?? 0).toLocaleString(), icon: <Timer className="h-4 w-4" />, tone: "indigo", valueSuffix: ov?.avg_late_minutes ? `avg ${ov.avg_late_minutes}m` : undefined },
          expected
            ? { label: "Unmarked staff", value: Math.max(0, expected - markedActive).toLocaleString(), icon: <Users2 className="h-4 w-4" />, tone: markedActive >= expected ? "emerald" : "amber", valueSuffix: `of ${expected}` }
            : { label: "Employees marked", value: (ov?.employees ?? 0).toLocaleString(), icon: <Users2 className="h-4 w-4" />, tone: "sky", valueSuffix: ov?.avg_hours ? `avg ${ov.avg_hours} h/day` : `${(ov?.records ?? 0).toLocaleString()} records` },
        ]}
      />

      <Tabs value={view} onValueChange={setView}>
        <TabsList className="w-auto">
          <TabsTrigger value="insights"><BarChart3 className="h-4 w-4" /> Insights</TabsTrigger>
          <TabsTrigger value="list">
            <List className="h-4 w-4" /> Attendance list
            {(ov?.review?.["Check-out Missing"] || ov?.review?.["Half Day"])
              ? <span className="ml-1 rounded-full bg-rose-500/15 px-1.5 text-[11px] font-semibold tabular-nums text-rose-700 dark:text-rose-300">{((ov?.review?.["Check-out Missing"] ?? 0) + (ov?.review?.["Half Day"] ?? 0)).toLocaleString()} to review</span>
              : null}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="insights" className="space-y-6">
      {liveDay && !employee && <LiveToday company={company} department={dims.department} branch={dims.branch} search={search} />}

      <PunctualityStrip ov={ov} flag={flag} setFlag={showFlag} />

      <OvertimeSection ov={ov} flag={flag} setFlag={showFlag} onDepartment={dims.setDepartment} />

      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Present level" subtitle="Employees by how often they were present · Excellent ≥ 95% · Good ≥ 85% · Fair ≥ 75% · Poor < 75%">
          {s.presentLevels.length ? <DonutChart data={s.presentLevels} height={260} innerRadius="58%" /> : <p className="py-16 text-center text-sm text-muted-foreground">Nothing marked.</p>}
        </ChartCard>
        <ChartCard title="Absence level" subtitle="Employees by share of days absent · Very Low < 5% · Low < 10% · Moderate < 20% · High ≥ 20%">
          {s.absenceLevels.length ? <DonutChart data={s.absenceLevels} height={260} innerRadius="58%" /> : <p className="py-16 text-center text-sm text-muted-foreground">Nothing marked.</p>}
        </ChartCard>
        <SectionCard title="Most late" description="Late check-ins (and early check-outs) in the period, beyond the shift's grace">
          <ul className="max-h-[260px] divide-y divide-border overflow-y-auto">
            {(ov?.top_late ?? []).map((p) => (
              <li key={p.employee} className="flex items-center gap-2.5 py-2">
                <EmployeePhoto name={p.employee_name || p.employee} src={p.image} size="sm" editable={false} className="ring-0" />
                <div className="min-w-0 flex-1">
                  <Link to={`/hr/employees/${encodeURIComponent(p.employee)}`} className="block truncate text-sm font-medium hover:text-primary hover:underline">{p.employee_name || p.employee}</Link>
                  <p className="truncate text-xs text-muted-foreground">{strip(p.department)}{p.late && p.late_minutes ? ` · avg ${Math.round(p.late_minutes / p.late)}m late` : ""}</p>
                </div>
                <div className="flex shrink-0 gap-1 text-xs">
                  {!!p.late && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-400">{p.late} late</span>}
                  {!!p.early_out && <span className="rounded-full bg-orange-500/10 px-2 py-0.5 text-orange-700 dark:text-orange-400">{p.early_out} early</span>}
                </div>
              </li>
            ))}
            {!(ov?.top_late ?? []).length && <li className="py-10 text-center text-sm text-muted-foreground">Everyone on time. 🎉</li>}
          </ul>
        </SectionCard>
      </div>

      {period.days > 1 ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <ChartCard title="Day by day" subtitle={`Records per day by status · best ${s.best ? formatDate(s.best.date, { day: "numeric", month: "short", year: undefined }) : "—"}, worst ${s.worst ? formatDate(s.worst.date, { day: "numeric", month: "short", year: undefined }) : "—"}`} className="lg:col-span-2">
            <BarChart
              data={s.daily}
              xKey="label"
              stacked
              legend
              height={290}
              series={[
                { key: "present_all", label: "Present", color: "hsl(160 84% 39%)" },
                { key: "half_day", label: "Half day", color: "hsl(173 80% 40%)" },
                { key: "on_leave", label: "On leave", color: "hsl(38 92% 50%)" },
                { key: "absent", label: "Absent", color: "hsl(351 95% 59%)" },
              ]}
            />
          </ChartCard>
          <ChartCard title="Status mix" subtitle={`${s.marked.toLocaleString()} records`}>
            {statusData.length ? <DonutChart data={statusData} height={290} innerRadius="62%" /> : <p className="py-20 text-center text-sm text-muted-foreground">Nothing marked in this period.</p>}
          </ChartCard>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <ChartCard title="Status mix" subtitle={`${period.label} · ${s.marked.toLocaleString()} records`}>
            {statusData.length ? <DonutChart data={statusData} height={260} innerRadius="62%" /> : <p className="py-16 text-center text-sm text-muted-foreground">Nothing marked on this day.</p>}
          </ChartCard>
          <DepartmentRates depts={s.depts} onPick={dims.setDepartment} className="lg:col-span-2" />
        </div>
      )}

      {period.days > 1 && (
        <div className="grid gap-4 lg:grid-cols-3">
          {period.days <= 62 ? (
            <SectionCard title="Attendance calendar" description="Each day's attendance rate — click a day to open it">
              <RateCalendar days={fillDays(ov?.daily ?? [], period.from, period.to)} period={period} holidays={ov?.holidays} pending={ov?.pending} />
            </SectionCard>
          ) : (
            <ChartCard title="Attendance rate trend" subtitle="Daily rate across the range">
              <BarChart data={s.daily.map((d) => ({ label: d.label, rate: Math.round(pct(presentOf(d), markedOf(d)) * 10) / 10 }))} xKey="label" percent height={260} series={[{ key: "rate", label: "Rate", color: "hsl(160 84% 39%)" }]} />
            </ChartCard>
          )}
          <DepartmentRates depts={s.depts} onPick={dims.setDepartment} />
          <ChartCard title="Weekday pattern" subtitle="Attendance rate by day of the week">
            {s.weekday.length ? (
              <BarChart data={s.weekday} xKey="day" percent height={260} series={[{ key: "rate", label: "Rate", color: "hsl(199 89% 48%)" }]} />
            ) : (
              <p className="py-16 text-center text-sm text-muted-foreground">Nothing marked yet.</p>
            )}
          </ChartCard>
        </div>
      )}

      <SectionCard title="Most absent" description="Employees with the most absences in the period — late entries and leave alongside">
        {(ov?.top_absentees ?? []).length ? (
          <div className="grid gap-x-6 gap-y-1 md:grid-cols-2">
            {(ov?.top_absentees ?? []).map((p, i) => (
              <div key={p.employee} className="flex items-center gap-3 border-b border-border/60 py-2.5 last:border-0">
                <span className="w-5 text-center text-xs font-semibold text-muted-foreground">{i + 1}</span>
                <EmployeePhoto name={p.employee_name || p.employee} src={p.image} size="sm" editable={false} className="ring-0" />
                <div className="min-w-0 flex-1">
                  <Link to={`/hr/employees/${encodeURIComponent(p.employee)}`} className="block truncate text-sm font-medium hover:text-primary hover:underline">{p.employee_name || p.employee}</Link>
                  <p className="truncate text-xs text-muted-foreground">{[p.designation, strip(p.department)].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-xs">
                  <span className="rounded-full bg-rose-500/10 px-2 py-0.5 font-semibold text-rose-600 dark:text-rose-400">{p.absent} absent</span>
                  {!!p.on_leave && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-amber-700 dark:text-amber-400">{p.on_leave} leave</span>}
                  {!!p.late && <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-indigo-600 dark:text-indigo-400">{p.late} late</span>}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">No absences in this period. 🎉</p>
        )}
      </SectionCard>
        </TabsContent>

        <TabsContent value="list">
      {flag && (
        <div className="mb-3 flex items-center gap-2 text-sm">
          <span className="rounded-full bg-primary/10 px-2.5 py-0.5 font-medium text-primary">
            Showing: {({ late: "Late check-ins", early_out: "Early check-outs", early_in: "Early check-ins", overtime: "Overtime" } as Record<string, string>)[flag] ?? flag}
          </span>
          <button type="button" className="text-muted-foreground hover:text-foreground hover:underline" onClick={() => setFlag("")}>Clear</button>
        </div>
      )}
      <Card className="p-0">
        <div className="flex flex-wrap gap-1 border-b border-border px-3 pt-3">
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => setStatus(t.value)}
              className={cn(
                "-mb-px flex items-center gap-1.5 border-b-2 px-3 pb-2.5 text-sm font-medium transition-colors",
                status === t.value ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                "review" in t && status !== t.value && "text-rose-600 dark:text-rose-400",
              )}
            >
              {t.label}
              <span className={cn("rounded-full px-1.5 text-[11px] tabular-nums", "review" in t ? "bg-rose-500/15 font-semibold text-rose-700 dark:text-rose-300" : "bg-muted text-muted-foreground")}>{(t.n ?? 0).toLocaleString()}</span>
            </button>
          ))}
        </div>
        {reviewTab && (
          <div className="space-y-3 border-b border-border bg-rose-500/5 px-4 py-3 text-sm">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
              {status === "review:Half Day" ? (
                <label className="flex items-center gap-2 font-semibold">
                  Checked in and out, but worked under
                  <input
                    type="number" min={0.5} max={24} step={0.5} value={shortInput}
                    onChange={(e) => setShortInput(e.target.value)}
                    className="h-8 w-20 rounded-md border border-input bg-background px-2 text-center font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/40"
                    aria-label="Hours limit"
                  />
                  hours.
                </label>
              ) : (
                <span className="font-semibold">{REVIEW_TAGS.find((x) => `review:${x.tag}` === status)?.hint}</span>
              )}
              <span className="text-muted-foreground">These days are marked Present. Tick rows and apply a decision, or apply it to all of them. Reviewed days leave this list.</span>
            </div>
            {status === "review:Half Day" && (
              <HourRules filters={filters} periodLabel={period.label} onDone={() => { setSelected(new Set()); notifyDataChanged(); void mutate(); void refreshOv(); }} />
            )}
            <div className="flex flex-wrap items-center gap-2">
              {selected.size ? (
                <>
                  <span className="mr-1 font-semibold tabular-nums">{selected.size} ticked row{selected.size === 1 ? "" : "s"}:</span>
                  {REVIEW_ACTIONS.map((a) => (
                    <Button key={a.action} size="sm" variant={a.action === "absent" ? "destructive" : a.action === "half_day" ? "secondary" : "primary"}
                      disabled={reviewing} loading={reviewing}
                      onClick={() => void doReview([...selected], a.action, a.label)}>
                      {a.label} ({selected.size})
                    </Button>
                  ))}
                  <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={() => setSelected(new Set())}>Clear ticks</button>
                </>
              ) : (
                <>
                  <span className="text-muted-foreground">Tick rows below to decide them.</span>
                  <span className="flex-1" />
                  <DropdownMenu
                    width="w-72"
                    trigger={<Button size="sm" variant="outline" disabled={!recs?.total || reviewing}>Apply to all {(recs?.total ?? 0).toLocaleString()} days in this tab…</Button>}
                    items={[
                      { label: `Every day in this tab (${(recs?.total ?? 0).toLocaleString()}), all pages`, heading: true },
                      ...REVIEW_ACTIONS.map((a) => ({ label: `${a.label} for all ${(recs?.total ?? 0).toLocaleString()}`, destructive: a.action === "absent", onClick: () => setApplyAll(a) })),
                    ]}
                  />
                </>
              )}
            </div>
          </div>
        )}
        <div className="p-3">
          <FrappeDataTable
            columns={columns}
            rows={recs?.rows ?? []}
            rowKey={(r) => r.name}
            loading={isLoading}
            error={error}
            onRetry={() => void mutate()}
            searchable={false}
            title="Records"
            subtitle={`${(recs?.total ?? 0).toLocaleString()} records · ${period.label}`}
            exportFilename={`attendance-${period.from}-to-${period.to}`}
            printTitle="Attendance"
            printSubtitle={period.label}
            pageSizeOptions={[25, 50, 100, 200]}
            onRowClick={(r) => { const u = recordUrl(r); if (u) navigate(u); }}
            selectable={reviewTab}
            selectedKeys={selected}
            onSelectionChange={setSelected}
            bulkActions={(sel) => REVIEW_ACTIONS.map((a) => ({
              label: `${a.label} (${sel.length})`, disabled: reviewing, destructive: a.action === "absent",
              onClick: () => void doReview(sel.map((r) => r.name), a.action, a.label),
            }))}
            rowActions={(r) => r.is_holiday ? [] : r.is_pending
              ? [{ label: "Check-ins", icon: <Clock3 className="h-4 w-4" />, onClick: () => window.open(`/desk/employee-checkin?employee=${encodeURIComponent(r.employee)}`, "_blank") }]
              : [
                  ...(r.docstatus === 1 && (reviewTab || r.reviewed || isShort(r) || tagsOf(r).includes("Check-out Missing"))
                    ? [
                        { label: "HR review", heading: true },
                        ...REVIEW_ACTIONS.map((a) => ({ label: a.label, disabled: reviewing || r.status === (a.action === "present" ? "Present" : a.action === "half_day" ? "Half Day" : "Absent") && !!r.reviewed,
                          destructive: a.action === "absent", onClick: () => void doReview([r.name], a.action, a.label) })),
                        { label: "", separator: true },
                      ]
                    : []),
                  { label: "Open attendance", icon: <CalendarCheck className="h-4 w-4" />, onClick: () => navigate(recordUrl(r)!) },
                  { label: "Open in ERPNext", icon: <ExternalLink className="h-4 w-4" />, onClick: () => window.open(`/desk/attendance/${encodeURIComponent(r.name)}`, "_blank") },
                ]}
            emptyTitle="No attendance records"
            emptyDescription="Nothing matches this period and these filters."
            serverSide={{
              total: recs?.total ?? 0,
              page,
              pageSize,
              onPageChange: setPage,
              onPageSizeChange: (n) => {
                setPageSize(n);
                setPage(0);
              },
              query: dims.search,
              onQueryChange: dims.setSearch,
              sort,
              onSortChange: setSort,
            }}
          />
        </div>
      </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={!!applyAll}
        title={`${applyAll?.label} for all ${(recs?.total ?? 0).toLocaleString()} days?`}
        description={`Every day in "${REVIEW_TAGS.find((x) => `review:${x.tag}` === status)?.label}" for ${period.label} (with the current filters) will be set to ${applyAll?.action === "present" ? "Present" : applyAll?.action === "half_day" ? "Half Day" : "Absent"} and marked HR reviewed. You can still change a single day later from its row menu.`}
        confirmLabel={`Yes, ${applyAll?.label} for all ${(recs?.total ?? 0).toLocaleString()}`}
        destructive={applyAll?.action === "absent"}
        loading={reviewing}
        onConfirm={() => applyAll && void reviewAll(applyAll)}
        onClose={() => setApplyAll(null)}
      />

      <MarkAttendanceDialog
        open={marking}
        onClose={() => setMarking(false)}
        onDone={() => {
          void mutate();
          void refreshOv();
        }}
        company={company}
        employee={employee}
      />
    </div>
  );
}

/** Departments by attendance rate, worst first; clicking one filters the page to it. */
function DepartmentRates({ depts, onPick, className }: { depts: { department: string; total: number; present: number; absent: number; late: number; rate: number }[]; onPick: (d: string) => void; className?: string }) {
  return (
    <SectionCard title="By department" description="Attendance rate, lowest first — click to filter" className={className}>
      {depts.length ? (
        <ul className="max-h-[290px] space-y-2.5 overflow-y-auto pr-1">
          {depts.map((d) => (
            <li key={d.department || "none"}>
              <button type="button" onClick={() => d.department && onPick(d.department)} className="w-full space-y-1 text-left">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate font-medium hover:text-primary">{strip(d.department)}</span>
                  <span className={cn("shrink-0 font-semibold tabular-nums", d.rate >= 85 ? "text-emerald-600" : d.rate >= 70 ? "text-amber-600" : "text-rose-600")}>{d.rate.toFixed(1)}%</span>
                </div>
                <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-emerald-500" style={{ width: `${d.rate}%` }} />
                  <div className="h-full bg-rose-500/70" style={{ width: `${pct(d.absent, d.total)}%` }} />
                </div>
                <p className="text-[11px] text-muted-foreground">{d.total.toLocaleString()} records · {d.absent.toLocaleString()} absent{d.late ? ` · ${d.late} late` : ""}</p>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-10 text-center text-sm text-muted-foreground">Nothing marked in this period.</p>
      )}
    </SectionCard>
  );
}
