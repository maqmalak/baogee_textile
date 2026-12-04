/** /hr/shift-types — every shift type as a card (timing on a 24-hour track, grace periods, overtime, auto attendance,
 * who works it and how today went) or as a table. Each opens the config form at /hr/shift-types/:name. Data comes from
 * hr_insights.shift_overview, the same source as the Shifts dashboard. */
import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlarmClock, CalendarClock, CalendarDays, Clock3, Fingerprint, Hourglass, LogIn, LogOut, Moon, Plus, Search, Sun, Sunrise, Timer,
  UserCheck, Users2, Zap, ZapOff,
} from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KpiGrid } from "@/components/doc/dashboard-kit";
import { FrappeDataTable, type ColumnDef } from "@/components/tables/data-table";
import { ViewToggle, useListView } from "@/components/common/view-switch";
import { useHrInsights } from "@/hooks/useHrInsights";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { formatDate, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";
import { shiftHours } from "./hr-configs";

interface ShiftRow {
  name: string; start_time: string; end_time: string; color?: string; holiday_list?: string;
  enable_auto_attendance?: number; enable_late_entry_marking?: number; late_entry_grace_period?: number;
  enable_early_exit_marking?: number; early_exit_grace_period?: number; allow_overtime?: number; overtime_type?: string;
  begin_check_in_before_shift_start_time?: number; allow_check_out_after_shift_end_time?: number; last_sync_of_checkin?: string | null;
  assigned: number; departments: Record<string, number>; attendance: Record<string, number>;
  late: number; early: number; early_in: number; checkins: number; checked_in: number;
}
interface Overview { date: string; shifts: ShiftRow[]; headcount: number; on_shift: number; unassigned: number; pending_requests: number }

/** Frappe's shift colours → fixed Tailwind classes (dynamic class names are not generated). */
const HUES: Record<string, { bar: string; soft: string; text: string; ring: string; grad: string; glow: string }> = {
  Blue: { bar: "bg-blue-500", soft: "bg-blue-500/10", text: "text-blue-700 dark:text-blue-300", ring: "ring-blue-500/30", glow: "from-blue-500/15", grad: "from-blue-500 to-indigo-600" },
  Cyan: { bar: "bg-cyan-500", soft: "bg-cyan-500/10", text: "text-cyan-700 dark:text-cyan-300", ring: "ring-cyan-500/30", glow: "from-cyan-500/15", grad: "from-cyan-500 to-sky-600" },
  Fuchsia: { bar: "bg-fuchsia-500", soft: "bg-fuchsia-500/10", text: "text-fuchsia-700 dark:text-fuchsia-300", ring: "ring-fuchsia-500/30", glow: "from-fuchsia-500/15", grad: "from-fuchsia-500 to-purple-600" },
  Green: { bar: "bg-emerald-500", soft: "bg-emerald-500/10", text: "text-emerald-700 dark:text-emerald-300", ring: "ring-emerald-500/30", glow: "from-emerald-500/15", grad: "from-emerald-500 to-teal-600" },
  Lime: { bar: "bg-lime-500", soft: "bg-lime-500/10", text: "text-lime-700 dark:text-lime-300", ring: "ring-lime-500/30", glow: "from-lime-500/15", grad: "from-lime-500 to-green-600" },
  Orange: { bar: "bg-orange-500", soft: "bg-orange-500/10", text: "text-orange-700 dark:text-orange-300", ring: "ring-orange-500/30", glow: "from-orange-500/15", grad: "from-orange-500 to-amber-600" },
  Pink: { bar: "bg-pink-500", soft: "bg-pink-500/10", text: "text-pink-700 dark:text-pink-300", ring: "ring-pink-500/30", glow: "from-pink-500/15", grad: "from-pink-500 to-rose-600" },
  Red: { bar: "bg-rose-500", soft: "bg-rose-500/10", text: "text-rose-700 dark:text-rose-300", ring: "ring-rose-500/30", glow: "from-rose-500/15", grad: "from-rose-500 to-red-600" },
  Violet: { bar: "bg-violet-500", soft: "bg-violet-500/10", text: "text-violet-700 dark:text-violet-300", ring: "ring-violet-500/30", glow: "from-violet-500/15", grad: "from-violet-500 to-purple-600" },
  Yellow: { bar: "bg-amber-400", soft: "bg-amber-400/15", text: "text-amber-700 dark:text-amber-300", ring: "ring-amber-400/30", glow: "from-amber-400/15", grad: "from-amber-400 to-orange-500" },
};
const FALLBACK = ["Blue", "Green", "Violet", "Orange", "Cyan", "Pink", "Lime", "Fuchsia"];
/** Each shift's own colour; when every shift has the same one (Frappe defaults to Blue) give each its own hue. */
let SAME_COLOUR = false;
const hueOf = (s: ShiftRow, i: number) => (!SAME_COLOUR && HUES[s.color ?? ""]) || HUES[FALLBACK[i % FALLBACK.length]];

const toMin = (t: string) => {
  const [h, m] = String(t).split(":").map(Number);
  return h * 60 + (m || 0);
};
const hhmm = (t?: string) => (t ? String(t).padStart(8, "0").slice(0, 5) : "—");
const ampm = (t?: string) => {
  if (!t) return "—";
  const m = toMin(t);
  const h = Math.floor(m / 60) % 24;
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const crossesMidnight = (s: ShiftRow) => toMin(s.end_time) <= toMin(s.start_time);
const isNight = (s: ShiftRow) => crossesMidnight(s) || toMin(s.start_time) >= 18 * 60 || toMin(s.start_time) < 4 * 60;
const strip = (d?: string) => (d ? d.replace(/ - [A-Z0-9]{2,6}$/, "") : "Not set");
const topDept = (s: ShiftRow) => {
  const top = Object.entries(s.departments ?? {}).filter(([d]) => d).sort((a, b) => b[1] - a[1])[0];
  return top ? strip(top[0]) : "";
};
const present = (s: ShiftRow) => (s.attendance?.Present ?? 0) + (s.attendance?.["Work From Home"] ?? 0);
const marked = (s: ShiftRow) => Object.values(s.attendance ?? {}).reduce((a, b) => a + b, 0);

function ShiftIcon({ s, className }: { s: ShiftRow; className?: string }) {
  const m = toMin(s.start_time);
  const Icon = isNight(s) ? Moon : m < 8 * 60 ? Sunrise : Sun;
  return <Icon className={className} />;
}

/** A shift on a 24-hour track — one segment, or two when it crosses midnight; the line marks now. */
function Track({ s, hue }: { s: ShiftRow; hue: (typeof HUES)[string] }) {
  const a = toMin(s.start_time);
  const b = toMin(s.end_time);
  const pct = (m: number) => (m / 1440) * 100;
  const segs = b > a ? [{ l: pct(a), w: pct(b - a) }] : [{ l: pct(a), w: pct(1440 - a) }, { l: 0, w: pct(b) }];
  const now = new Date();
  const nowPct = pct(now.getHours() * 60 + now.getMinutes());
  return (
    <div>
      <div className="relative h-2.5 overflow-hidden rounded-full bg-muted">
        {segs.map((g, i) => <span key={i} className={cn("absolute inset-y-0 rounded-full", hue.bar)} style={{ left: `${g.l}%`, width: `${g.w}%` }} />)}
        <span className="absolute inset-y-[-2px] w-px bg-foreground/60" style={{ left: `${nowPct}%` }} title="Now" />
      </div>
      <div className="mt-1 flex justify-between text-[9px] tabular-nums text-muted-foreground"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
    </div>
  );
}

function Rule({ on, icon, label, value }: { on: boolean; icon: ReactNode; label: string; value: string }) {
  return (
    <div className={cn("flex items-center gap-2 rounded-lg px-2.5 py-1.5", on ? "bg-muted/60" : "bg-muted/30 text-muted-foreground")}>
      <span className={cn("shrink-0", on ? "text-foreground/70" : "opacity-50")}>{icon}</span>
      <span className="min-w-0 flex-1 truncate text-[11px]">{label}</span>
      <span className={cn("text-xs font-semibold tabular-nums", !on && "font-normal")}>{value}</span>
    </div>
  );
}

function ShiftCard({ s, i, total, onOpen }: { s: ShiftRow; i: number; total: number; onOpen: () => void }) {
  const hue = hueOf(s, i);
  const hrs = shiftHours(s.start_time, s.end_time);
  const share = total ? Math.round((s.assigned / total) * 100) : 0;
  const pres = present(s);
  return (
    <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className="group surface relative flex cursor-pointer flex-col overflow-hidden rounded-2xl transition hover:-translate-y-0.5 hover:shadow-lg">
      <div className={cn("absolute inset-x-0 top-0 h-1", hue.bar)} />
      <div className={cn("pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b to-transparent opacity-60", hue.glow)} />
      <div className="relative flex items-start gap-3 p-5 pb-3">
        <span className={cn("relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-b text-white shadow-lg ring-1 ring-inset ring-white/25", hue.grad)}>
          <span aria-hidden className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/35 to-white/0" /><ShiftIcon s={s} className="relative h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold group-hover:text-primary">{s.name}</p>
          <p className="text-xs text-muted-foreground">{isNight(s) ? "Night shift" : "Day shift"}{crossesMidnight(s) ? " · ends next day" : ""}</p>
        </div>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
          s.enable_auto_attendance ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-slate-500/15 text-slate-600 dark:text-slate-300")}
          title={s.enable_auto_attendance ? "Attendance is marked from check-ins" : "Attendance is marked by hand"}>
          {s.enable_auto_attendance ? <Zap className="h-3 w-3" /> : <ZapOff className="h-3 w-3" />} {s.enable_auto_attendance ? "Auto" : "Manual"}
        </span>
      </div>

      <div className="relative px-5">
        <div className="flex items-end justify-between gap-2">
          <p className="text-2xl font-bold tabular-nums tracking-tight">{ampm(s.start_time)} <span className="text-muted-foreground">–</span> {ampm(s.end_time)}</p>
          <span className={cn("rounded-lg px-2 py-0.5 text-sm font-semibold tabular-nums", hue.soft, hue.text)}>{hrs.toFixed(hrs % 1 ? 1 : 0)} h</span>
        </div>
        <div className="mt-3"><Track s={s} hue={hue} /></div>
      </div>

      <div className="relative grid grid-cols-2 gap-1.5 px-5 pt-4">
        <Rule on={Boolean(s.enable_late_entry_marking)} icon={<LogIn className="h-3.5 w-3.5" />} label="Late grace" value={s.enable_late_entry_marking ? `${s.late_entry_grace_period ?? 0} min` : "Off"} />
        <Rule on={Boolean(s.enable_early_exit_marking)} icon={<LogOut className="h-3.5 w-3.5" />} label="Early-exit grace" value={s.enable_early_exit_marking ? `${s.early_exit_grace_period ?? 0} min` : "Off"} />
        <Rule on={Boolean(s.allow_overtime)} icon={<Hourglass className="h-3.5 w-3.5" />} label="Overtime" value={s.allow_overtime ? s.overtime_type || "Allowed" : "Off"} />
        <Rule on icon={<Fingerprint className="h-3.5 w-3.5" />} label="Punch window" value={`−${s.begin_check_in_before_shift_start_time ?? 0} / +${s.allow_check_out_after_shift_end_time ?? 0}`} />
      </div>

      <div className="relative mt-4 grid grid-cols-3 gap-2 px-5 text-center">
        <div className="rounded-xl bg-sky-500/10 py-2">
          <p className="text-lg font-bold tabular-nums text-sky-700 dark:text-sky-300">{s.assigned.toLocaleString()}</p>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Staff · {share}%</p>
        </div>
        <div className="rounded-xl bg-emerald-500/10 py-2">
          <p className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{pres.toLocaleString()}</p>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Present today</p>
        </div>
        <div className={cn("rounded-xl py-2", s.late ? "bg-amber-500/10" : "bg-muted/50")}>
          <p className={cn("text-lg font-bold tabular-nums", s.late ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>{s.late.toLocaleString()}</p>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Late today</p>
        </div>
      </div>

      <div className="relative mt-auto flex items-center justify-between gap-2 border-t border-border/60 px-5 py-2.5 text-xs">
        <span className="flex min-w-0 items-center gap-1 truncate text-muted-foreground" title="Holiday list">
          <CalendarDays className="h-3.5 w-3.5 shrink-0" /> {s.holiday_list || "Company default"}
        </span>
        <Link to={`/hr/shift-assignment-tool?shift_type=${encodeURIComponent(s.name)}`} onClick={(e) => e.stopPropagation()}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-medium text-primary hover:bg-primary/10">
          <CalendarClock className="h-3.5 w-3.5" /> Assign staff
        </Link>
      </div>
    </div>
  );
}

type Filter = "all" | "day" | "night" | "manual" | "empty";

export default function ShiftTypesPage() {
  const navigate = useNavigate();
  const { company } = useCompanyContext();
  const { data, isLoading, error, mutate } = useHrInsights<Overview>("shift_overview", { date: todayISO(), company });
  const [view, setView] = useListView("shift-types", "cards");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const open = (name: string) => navigate(`/hr/shift-types/${encodeURIComponent(name)}`);

  const all = data?.shifts ?? [];
  SAME_COLOUR = all.length > 1 && new Set(all.map((s) => s.color || "")).size === 1;
  const idx = useMemo(() => new Map(all.map((s, i) => [s.name, i])), [all]);
  const totalAssigned = all.reduce((a, s) => a + s.assigned, 0);
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return all.filter((s) => {
      if (term && !`${s.name} ${s.holiday_list ?? ""} ${s.overtime_type ?? ""}`.toLowerCase().includes(term)) return false;
      if (filter === "day") return !isNight(s);
      if (filter === "night") return isNight(s);
      if (filter === "manual") return !s.enable_auto_attendance;
      if (filter === "empty") return !s.assigned;
      return true;
    });
  }, [all, q, filter]);

  const presentToday = all.reduce((a, s) => a + present(s), 0);
  const markedToday = all.reduce((a, s) => a + marked(s), 0);
  const lateToday = all.reduce((a, s) => a + s.late, 0);
  const chips: { key: Filter; label: string; n: number; icon: ReactNode }[] = [
    { key: "all", label: "All", n: all.length, icon: <Clock3 className="h-3.5 w-3.5" /> },
    { key: "day", label: "Day", n: all.filter((s) => !isNight(s)).length, icon: <Sun className="h-3.5 w-3.5" /> },
    { key: "night", label: "Night", n: all.filter(isNight).length, icon: <Moon className="h-3.5 w-3.5" /> },
    { key: "manual", label: "Manual attendance", n: all.filter((s) => !s.enable_auto_attendance).length, icon: <ZapOff className="h-3.5 w-3.5" /> },
    { key: "empty", label: "No staff", n: all.filter((s) => !s.assigned).length, icon: <Users2 className="h-3.5 w-3.5" /> },
  ];

  const columns: ColumnDef<ShiftRow>[] = useMemo(() => [
    { key: "name", label: "Shift", sortable: true, render: (s) => {
      const h = hueOf(s, idx.get(s.name) ?? 0);
      return <span className="flex items-center gap-2"><span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", h.bar)} /><span className="font-medium">{s.name}</span>{isNight(s) && <Moon className="h-3.5 w-3.5 text-muted-foreground" />}</span>;
    } },
    { key: "start_time", label: "Timing", sortable: true, render: (s) => <span className="tabular-nums">{hhmm(s.start_time)} – {hhmm(s.end_time)}</span> },
    { key: "hours", label: "Hours", align: "right", sortable: true, getValue: (s) => shiftHours(s.start_time, s.end_time), render: (s) => <span className="tabular-nums">{shiftHours(s.start_time, s.end_time).toFixed(1)}</span> },
    { key: "late_entry_grace_period", label: "Late grace", align: "right", render: (s) => (s.enable_late_entry_marking ? `${s.late_entry_grace_period ?? 0} min` : <span className="text-muted-foreground">off</span>) },
    { key: "early_exit_grace_period", label: "Early-exit grace", align: "right", render: (s) => (s.enable_early_exit_marking ? `${s.early_exit_grace_period ?? 0} min` : <span className="text-muted-foreground">off</span>) },
    { key: "allow_overtime", label: "Overtime", render: (s) => (s.allow_overtime ? s.overtime_type || "Allowed" : <span className="text-muted-foreground">off</span>) },
    { key: "enable_auto_attendance", label: "Attendance", render: (s) => (
      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", s.enable_auto_attendance ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-slate-500/15 text-slate-600 dark:text-slate-300")}>
        {s.enable_auto_attendance ? "Auto" : "Manual"}</span>) },
    { key: "assigned", label: "Staff", align: "right", sortable: true, render: (s) => <span className="tabular-nums">{s.assigned.toLocaleString()}</span> },
    { key: "present", label: "Present today", align: "right", sortable: true, getValue: present, render: (s) => <span className="tabular-nums">{present(s).toLocaleString()}</span> },
    { key: "late", label: "Late today", align: "right", sortable: true, render: (s) => <span className={cn("tabular-nums", s.late && "font-medium text-amber-700 dark:text-amber-300")}>{s.late}</span> },
    { key: "holiday_list", label: "Holiday list", render: (s) => s.holiday_list || <span className="text-muted-foreground">Company default</span> },
  ], [idx]);

  return (
    <div className="space-y-5">
      <PageHeader title="Shift Types" subtitle={`Timings, grace periods, overtime and auto attendance · today ${formatDate(todayISO(), { day: "numeric", month: "short" })}`}
        icon={<Clock3 className="h-5 w-5" />}
        actions={<div className="flex flex-wrap gap-2">
          <Link to="/hr/shifts"><Button variant="outline" size="sm"><Timer className="h-4 w-4" /> Shifts today</Button></Link>
          <Link to="/hr/shift-assignment-tool"><Button variant="outline" size="sm"><CalendarClock className="h-4 w-4" /> Assignment tool</Button></Link>
          <Button variant="create" size="sm" onClick={() => navigate("/hr/shift-types/new")}><Plus className="h-4 w-4" /> New Shift Type</Button>
        </div>} />

      <KpiGrid items={[
        { label: "Shift types", value: data ? String(all.length) : "…", icon: <Clock3 className="h-4 w-4" />, tone: "teal", valueSuffix: data ? `${all.filter(isNight).length} night` : undefined },
        { label: "Staff on a shift", value: data ? data.on_shift.toLocaleString() : "…", icon: <Users2 className="h-4 w-4" />, tone: "sky", valueSuffix: data ? `of ${data.headcount.toLocaleString()}` : undefined },
        { label: "No shift", value: data ? data.unassigned.toLocaleString() : "…", icon: <AlarmClock className="h-4 w-4" />, tone: data?.unassigned ? "amber" : "slate" },
        { label: "Present today", value: data ? presentToday.toLocaleString() : "…", icon: <UserCheck className="h-4 w-4" />, tone: "emerald", valueSuffix: markedToday ? `${Math.round((presentToday / Math.max(1, markedToday)) * 100)}% of marked` : undefined },
        { label: "Late today", value: data ? lateToday.toLocaleString() : "…", icon: <LogIn className="h-4 w-4" />, tone: lateToday ? "rose" : "slate" },
      ]} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search shifts…" className="pl-8" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <button key={c.key} type="button" onClick={() => setFilter(c.key)} aria-pressed={filter === c.key}
              className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition",
                filter === c.key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground")}>
              {c.icon} {c.label} <span className={cn("rounded-full px-1.5 tabular-nums", filter === c.key ? "bg-white/20" : "bg-muted")}>{c.n}</span>
            </button>
          ))}
        </div>
        <div className="ml-auto"><ViewToggle value={view} onChange={setView} /></div>
      </div>

      {view === "cards" ? (
        isLoading && !data ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-[26rem] animate-pulse rounded-2xl bg-muted" />)}</div>
        : error && !data ? <div className="surface rounded-2xl py-16 text-center text-sm text-muted-foreground">Could not load shift types. <button type="button" className="text-primary underline" onClick={() => void mutate()}>Retry</button></div>
        : rows.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((s) => <ShiftCard key={s.name} s={s} i={idx.get(s.name) ?? 0} total={totalAssigned} onOpen={() => open(s.name)} />)}
            {filter === "all" && !q && (
              <button type="button" onClick={() => navigate("/hr/shift-types/new")} className="flex min-h-[20rem] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border text-sm text-muted-foreground transition hover:border-primary/50 hover:text-primary">
                <Plus className="h-6 w-6" /> New shift type
              </button>
            )}
          </div>
        ) : <div className="surface rounded-2xl py-16 text-center text-sm text-muted-foreground">{all.length ? "No shift types match." : "No shift types yet."}</div>
      ) : (
        <FrappeDataTable columns={columns} rows={rows} rowKey={(s) => s.name} loading={isLoading} error={error} onRetry={() => void mutate()}
          onRowClick={(s) => open(s.name)} title="Shift types" exportFilename="shift-types" printTitle="Shift Types" />
      )}

      {data && all.some((s) => s.assigned) && (
        <div className="surface rounded-2xl p-5">
          <p className="mb-3 text-sm font-semibold">Staff by shift</p>
          <div className="flex h-3 overflow-hidden rounded-full bg-muted">
            {all.filter((s) => s.assigned).map((s) => (
              <span key={s.name} className={cn("h-full", hueOf(s, idx.get(s.name) ?? 0).bar)} style={{ width: `${(s.assigned / Math.max(1, totalAssigned)) * 100}%` }} title={`${s.name}: ${s.assigned}`} />
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
            {all.filter((s) => s.assigned).sort((a, b) => b.assigned - a.assigned).map((s) => (
              <button key={s.name} type="button" onClick={() => open(s.name)} className="flex items-center gap-1.5 hover:text-primary">
                <span className={cn("h-2.5 w-2.5 rounded-full", hueOf(s, idx.get(s.name) ?? 0).bar)} />
                {s.name} <span className="tabular-nums text-muted-foreground">{s.assigned.toLocaleString()} · {Math.round((s.assigned / Math.max(1, totalAssigned)) * 100)}%</span>
                {topDept(s) && <span className="text-muted-foreground">· most from {topDept(s)}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
