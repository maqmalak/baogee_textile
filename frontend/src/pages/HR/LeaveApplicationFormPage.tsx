/** /hr/leave-applications/new and /hr/leave-applications/:name — a leave application on a full page: the employee,
 * leave type tiles with live balances, the dates with a day-by-day strip (holidays, attendance already marked), the
 * checks HRMS will run, who else in the department is away, then approve / reject / cancel / print.
 * Backend: baogee_textile.leave_tools + HRMS Leave Application. */
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import useSWR from "swr";
import toast from "react-hot-toast";
import {
  AlertTriangle, CalendarDays, CalendarOff, CheckCircle2, ExternalLink, History, Info, Printer, ShieldCheck, Trash2, UserRound, Users2, XCircle, Ban,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FrappeForm } from "@/components/forms/frappe-form";
import type { FormFieldMeta } from "@/components/forms/field-primitives";
import { FormHero, HeroChip, Panel } from "@/components/hr/form-kit";
import { EmployeePhoto } from "@/components/hr/employee-photo";
import { StatusBadge } from "@/components/common/status-badge";
import { ConnectionsPanel } from "@/components/doc/connections-panel";
import { useDocMutations, useDocument, type Doc } from "@/hooks/useDoc";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError, postCall } from "@/services/frappe";
import { cn } from "@/utils/cn";
import { formatDate, todayISO } from "@/utils/dates";
import { Stepper } from "./EmployeeAdvanceFormPage";
import { printLeaveApplication } from "@/utils/leave-print";

const M = "baogee_textile.leave_tools";
const n = (v: unknown) => Number(v) || 0;
const strip = (d?: string) => (d ? d.replace(/ - [A-Z0-9]{2,6}$/, "").replace(/\s{2,}/g, " ") : "—");
const fmt = (x: number) => x.toLocaleString(undefined, { maximumFractionDigits: 1 });
const short = (d?: string) => formatDate(d, { day: "numeric", month: "short", year: undefined });

export function addDaysISO(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface Balance { total_leaves: number; expired_leaves: number; leaves_taken: number; leaves_pending_approval: number; remaining_leaves: number }
interface LeaveTypeRow { name: string; is_lwp: number; include_holiday: number; max_continuous_days_allowed: number; allow_negative: number; is_compensatory: number }
interface Ctx {
  approvers: { value: string; label: string }[];
  mandatory_approver: number;
  leave_types: LeaveTypeRow[];
  warnings: { level: "error" | "warn" | "info"; text: string }[];
  employee?: { name: string; employee_name: string; department?: string; designation?: string; branch?: string; image?: string; company?: string;
    date_of_joining?: string; relieving_date?: string; status?: string; attendance_device_id?: string; mm_urdu_name?: string };
  leave_approver?: string;
  balances?: Record<string, Balance>;
  calendar_days?: number;
  days?: number;
  holiday_list?: string;
  holidays?: { holiday_date: string; description: string; weekly_off: number }[];
  overlaps?: { name: string }[];
  attendance?: { name: string; attendance_date: string; status: string }[];
  team_away?: { name: string; employee: string; employee_name: string; leave_type: string; from_date: string; to_date: string; status: string; image?: string; designation?: string }[];
  department_size?: number;
  history?: { name: string; leave_type: string; from_date: string; to_date: string; total_leave_days: number; status: string; docstatus: number }[];
  taken_this_year?: number;
}

const WHO: FormFieldMeta[] = [
  { fieldname: "employee", label: "Employee", fieldtype: "Link", options: "Employee", reqd: true },
  { fieldname: "posting_date", label: "Posting Date", fieldtype: "Date", reqd: true },
];
const TYPE_HUE = ["sky", "amber", "violet", "emerald", "rose", "slate"];
const HUE: Record<string, { ring: string; bar: string; soft: string; text: string }> = {
  sky: { ring: "ring-sky-500", bar: "bg-sky-500", soft: "bg-sky-500/10", text: "text-sky-700 dark:text-sky-300" },
  amber: { ring: "ring-amber-500", bar: "bg-amber-500", soft: "bg-amber-500/10", text: "text-amber-700 dark:text-amber-300" },
  violet: { ring: "ring-violet-500", bar: "bg-violet-500", soft: "bg-violet-500/10", text: "text-violet-700 dark:text-violet-300" },
  emerald: { ring: "ring-emerald-500", bar: "bg-emerald-500", soft: "bg-emerald-500/10", text: "text-emerald-700 dark:text-emerald-300" },
  rose: { ring: "ring-rose-500", bar: "bg-rose-500", soft: "bg-rose-500/10", text: "text-rose-700 dark:text-rose-300" },
  slate: { ring: "ring-slate-500", bar: "bg-slate-500", soft: "bg-slate-500/10", text: "text-slate-700 dark:text-slate-300" },
};
export const leaveHue = (types: string[], t: string) => HUE[TYPE_HUE[Math.max(0, types.indexOf(t)) % TYPE_HUE.length]];

function Req() { return <span className="text-destructive"> *</span>; }

export default function LeaveApplicationFormPage() {
  const { name: routeName } = useParams();
  const isNew = !routeName || routeName === "new";
  const name = isNew ? undefined : decodeURIComponent(routeName);
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const { company } = useCompanyContext();
  const { data: doc, isLoading, error, mutate } = useDocument("Leave Application", name);
  const { createDoc, updateDoc, deleteDoc } = useDocMutations("Leave Application");

  const [v, setV] = useState<Doc>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | "delete" | "Approved" | "Rejected" | "cancel">(null);

  useEffect(() => {
    if (isNew) {
      const t = todayISO();
      setV({ company, posting_date: t, from_date: search.get("from_date") || t, to_date: search.get("to_date") || search.get("from_date") || t,
        employee: search.get("employee") || "", leave_type: search.get("leave_type") || "", status: "Open", half_day: 0, follow_via_email: 1 });
    } else if (doc) setV({ ...doc });
    setDirty(false);
    setErrors({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew, doc, company]);

  const docstatus = isNew ? 0 : n(doc?.docstatus);
  const status = isNew ? "New" : String(doc?.status ?? "Open");
  const editable = docstatus === 0;

  const ctxArgs = {
    employee: v.employee || undefined, from_date: v.from_date || undefined, to_date: v.to_date || undefined, leave_type: v.leave_type || undefined,
    half_day: v.half_day ? 1 : 0, half_day_date: v.half_day ? v.half_day_date || undefined : undefined, name,
  };
  const { data: ctx, isValidating } = useSWR<Ctx>(["leave-ctx", JSON.stringify(ctxArgs)], () => getCall<Ctx>(`${M}.leave_context`, ctxArgs), { keepPreviousData: true });

  // fill the approver from the employee (HRMS: employee → department) when the user has not picked one
  useEffect(() => {
    if (editable && ctx?.leave_approver && !v.leave_approver) setV((x) => ({ ...x, leave_approver: ctx.leave_approver }));
    if (editable && ctx?.employee && isNew && ctx.employee.company && !v.company) setV((x) => ({ ...x, company: ctx.employee!.company }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx?.leave_approver, ctx?.employee?.name]);

  const set = (field: string, value: unknown) => {
    setV((x) => {
      const next = { ...x, [field]: value };
      if (field === "employee") next.leave_approver = "";
      if (field === "from_date" && value && (!x.to_date || String(x.to_date) < String(value))) next.to_date = value;
      if (field === "half_day" && value && !x.half_day_date) next.half_day_date = x.from_date;
      return next;
    });
    setErrors((e) => { const { [field]: _, ...rest } = e; return rest; });
    setDirty(true);
  };

  const types = (ctx?.leave_types ?? []).map((t) => t.name);
  const lt = ctx?.leave_types.find((t) => t.name === v.leave_type);
  const bal = v.leave_type ? ctx?.balances?.[String(v.leave_type)] : undefined;
  const days = editable ? n(ctx?.days) : n(doc?.total_leave_days);
  const after = bal ? n(bal.remaining_leaves) - (editable || status !== "Approved" ? days : 0) : null;
  const blocking = (ctx?.warnings ?? []).filter((w) => w.level === "error");
  const approverLabel = ctx?.approvers.find((a) => a.value === v.leave_approver)?.label ?? v.leave_approver;

  const validate = () => {
    const errs: Record<string, string> = {};
    if (!v.employee) errs.employee = "Employee is required";
    if (!v.leave_type) errs.leave_type = "Choose a leave type";
    if (!v.from_date) errs.from_date = "From date is required";
    if (!v.to_date) errs.to_date = "To date is required";
    if (v.from_date && v.to_date && String(v.to_date) < String(v.from_date)) errs.to_date = "Can't be before From Date";
    if (v.half_day && v.from_date !== v.to_date && !v.half_day_date) errs.half_day_date = "Which day is the half day?";
    if (ctx?.mandatory_approver && !v.leave_approver) errs.leave_approver = "Choose the leave approver";
    if (!v.posting_date) errs.posting_date = "Posting date is required";
    setErrors(errs);
    if (Object.keys(errs).length) toast.error("Please fill in the highlighted fields");
    return !Object.keys(errs).length;
  };

  const payload = (): Doc => ({
    employee: v.employee, leave_type: v.leave_type, from_date: v.from_date, to_date: v.to_date, half_day: v.half_day ? 1 : 0,
    half_day_date: v.half_day && v.from_date !== v.to_date ? v.half_day_date : v.half_day ? v.from_date : null,
    description: v.description || null, leave_approver: v.leave_approver || null, posting_date: v.posting_date,
    follow_via_email: v.follow_via_email ? 1 : 0, company: v.company || ctx?.employee?.company || company, status: "Open",
  });

  const save = async (): Promise<string | undefined> => {
    if (!validate()) return undefined;
    setBusy("save");
    try {
      if (isNew) {
        const created = await createDoc(payload());
        toast.success("Leave application saved — waiting for approval");
        notifyDataChanged();
        setDirty(false);
        navigate(`/hr/leave-applications/${encodeURIComponent(created.name)}`, { replace: true });
        return created.name;
      }
      if (dirty) { await updateDoc(name!, payload()); toast.success("Saved"); }
      setDirty(false);
      await mutate();
      return name;
    } catch (e) {
      toast.error(humanizeError(e));
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const decide = async (st: "Approved" | "Rejected") => {
    setConfirm(null);
    if (dirty) { const ok = await save(); if (!ok) return; }
    setBusy(st);
    try {
      await postCall(`${M}.decide`, { name, status: st });
      toast.success(`Leave ${st.toLowerCase()}`);
      notifyDataChanged();
      await mutate();
    } catch (e) { toast.error(humanizeError(e)); } finally { setBusy(null); }
  };
  const cancel = async () => {
    setConfirm(null);
    setBusy("cancel");
    try {
      await postCall("frappe.client.cancel", { doctype: "Leave Application", name });
      toast.success("Leave application cancelled");
      notifyDataChanged();
      await mutate();
    } catch (e) { toast.error(humanizeError(e)); } finally { setBusy(null); }
  };
  const remove = async () => {
    setConfirm(null);
    try { await deleteDoc(name!); toast.success("Leave application deleted"); notifyDataChanged(); navigate("/hr/leave-applications?tab=applications"); }
    catch (e) { toast.error(humanizeError(e)); }
  };
  const print = () => printLeaveApplication({ doc: { ...v, name, total_leave_days: days, status }, ctx: ctx ?? null, approverLabel: String(approverLabel ?? "") });

  // the day strip: every date in the range with holiday / attendance / half-day marks
  const strip_days = useMemo(() => {
    if (!v.from_date || !v.to_date || String(v.to_date) < String(v.from_date)) return [];
    const hol = new Map((ctx?.holidays ?? []).map((h) => [h.holiday_date, h]));
    const att = new Map((ctx?.attendance ?? []).map((a) => [a.attendance_date, a]));
    const out: { date: string; holiday?: string; weekly?: boolean; att?: string; half?: boolean }[] = [];
    for (let d = String(v.from_date), i = 0; d <= String(v.to_date) && i < 62; d = addDaysISO(d, 1), i++) {
      const h = hol.get(d);
      out.push({ date: d, holiday: h ? h.description || "Holiday" : undefined, weekly: !!h?.weekly_off, att: att.get(d)?.status,
        half: !!v.half_day && (v.from_date === v.to_date || v.half_day_date === d) });
    }
    return out;
  }, [v.from_date, v.to_date, v.half_day, v.half_day_date, ctx?.holidays, ctx?.attendance]);

  if (!isNew && isLoading) return <div className="surface h-64 animate-pulse rounded-3xl" />;
  if (!isNew && (error || !doc)) return <div className="surface rounded-2xl p-6 text-sm text-destructive">{error ? humanizeError(error) : "Not found"}</div>;

  const emp = ctx?.employee;
  const steps = [
    { label: "Applied", done: !isNew, hint: isNew ? "Fill in and save" : formatDate(String(v.posting_date ?? "")) },
    { label: "Waiting for approval", done: docstatus >= 1, hint: approverLabel ? `with ${approverLabel}` : undefined },
    { label: status === "Rejected" ? "Rejected" : status === "Cancelled" ? "Cancelled" : "Approved", done: docstatus >= 1, hint: docstatus >= 1 ? formatDate(String(doc?.modified ?? "").slice(0, 10)) : undefined },
  ];
  const quick = [
    { label: "Today", f: todayISO(), t: todayISO() },
    { label: "Tomorrow", f: addDaysISO(todayISO(), 1), t: addDaysISO(todayISO(), 1) },
    { label: "2 days", f: String(v.from_date || todayISO()), t: addDaysISO(String(v.from_date || todayISO()), 1) },
    { label: "3 days", f: String(v.from_date || todayISO()), t: addDaysISO(String(v.from_date || todayISO()), 2) },
    { label: "1 week", f: String(v.from_date || todayISO()), t: addDaysISO(String(v.from_date || todayISO()), 6) },
  ];

  return (
    <div className="space-y-6 pb-4">
      <FormHero backTo="/hr/leave-applications?tab=applications" backLabel="Back to leave applications" icon={CalendarOff} hue="amber" kicker="Leave Application"
        title={isNew ? "New leave application" : `${v.employee_name || emp?.employee_name || v.employee} · ${name}`}
        urdu={emp?.mm_urdu_name}
        chips={<>
          <StatusBadge status={status} />
          {v.leave_type && <HeroChip>{String(v.leave_type)}</HeroChip>}
          {emp?.department && <HeroChip>{strip(emp.department)}</HeroChip>}
          {v.half_day ? <HeroChip>Half day</HeroChip> : null}
        </>}
        figures={[
          { label: "Leave days", value: fmt(days), tone: "text-amber-600" },
          { label: "Calendar days", value: fmt(n(ctx?.calendar_days)) },
          ...(bal ? [{ label: editable ? "Balance after" : "Balance now", value: fmt(after ?? 0), tone: (after ?? 0) < 0 ? "text-rose-600" : "text-emerald-600" }] : lt?.is_lwp ? [{ label: "Unpaid", value: "LWP", tone: "text-rose-600" }] : []),
        ]} />

      {!isNew && <Stepper steps={steps} />}

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <Panel icon={UserRound} title="Employee" description="Who is going on leave">
            <fieldset disabled={!editable} className="form-flat"><FrappeForm fields={WHO} values={v} onChange={set} errors={errors} /></fieldset>
            {emp && (
              <div className="surface-inset mt-4 flex flex-wrap items-center gap-4 rounded-2xl p-4">
                <EmployeePhoto name={emp.employee_name} src={emp.image} size="md" editable={false} />
                <div className="min-w-0 flex-1">
                  <Link to={`/hr/employees/${encodeURIComponent(emp.name)}`} className="block truncate font-semibold hover:text-primary hover:underline">{emp.employee_name}</Link>
                  <p className="truncate text-xs text-muted-foreground">{[emp.designation, strip(emp.department), emp.branch].filter(Boolean).join(" · ")}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {emp.name}{emp.attendance_device_id ? ` · Card ${emp.attendance_device_id}` : ""}{emp.date_of_joining ? ` · Joined ${formatDate(emp.date_of_joining)}` : ""}
                    {emp.status !== "Active" ? <span className="ml-1 font-medium text-rose-600">· {emp.status}</span> : null}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-bold tabular-nums">{fmt(n(ctx?.taken_this_year))}</p>
                  <p className="text-[11px] text-muted-foreground">days approved this year</p>
                </div>
              </div>
            )}
          </Panel>

          <Panel icon={CalendarOff} title="Leave type" description={v.employee ? "Balance on the start date — pick one" : "Choose the employee first to see balances"}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(ctx?.leave_types ?? []).map((t) => {
                const b = ctx?.balances?.[t.name];
                const hue = leaveHue(types, t.name);
                const on = v.leave_type === t.name;
                const used = b && n(b.total_leaves) ? Math.min(100, ((n(b.leaves_taken) + n(b.leaves_pending_approval)) / n(b.total_leaves)) * 100) : 0;
                return (
                  <button key={t.name} type="button" disabled={!editable} onClick={() => set("leave_type", t.name)}
                    className={cn("relative rounded-2xl border p-3.5 text-left transition", on ? cn("ring-2 border-transparent", hue.ring, hue.soft) : "border-border hover:border-primary/40 hover:bg-muted/40",
                      !editable && !on && "opacity-50")}>
                    <span className="flex items-center gap-2 text-sm font-semibold"><span className={cn("h-2.5 w-2.5 rounded-full", hue.bar)} /> {t.name}{on && <CheckCircle2 className={cn("ms-auto h-4 w-4", hue.text)} />}</span>
                    {t.is_lwp ? (
                      <p className="mt-2 text-xs text-rose-600">Unpaid · no balance needed</p>
                    ) : b ? (
                      <>
                        <p className="mt-2 text-2xl font-bold tabular-nums">{fmt(n(b.remaining_leaves))}<span className="text-xs font-normal text-muted-foreground"> / {fmt(n(b.total_leaves))} left</span></p>
                        <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted"><span className={cn("block h-full rounded-full", hue.bar)} style={{ width: `${used}%` }} /></span>
                        <p className="mt-1 text-[11px] text-muted-foreground">{fmt(n(b.leaves_taken))} taken{n(b.leaves_pending_approval) ? ` · ${fmt(n(b.leaves_pending_approval))} pending` : ""}</p>
                      </>
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">{v.employee ? "Not allocated" : "—"}</p>
                    )}
                    {n(t.max_continuous_days_allowed) > 0 && <p className="mt-1 text-[10px] text-muted-foreground">Max {t.max_continuous_days_allowed} days in a row</p>}
                  </button>
                );
              })}
            </div>
            {errors.leave_type && <p className="mt-2 text-[11px] text-destructive">{errors.leave_type}</p>}
            {v.employee && !Object.keys(ctx?.balances ?? {}).length && ctx && (
              <p className="mt-3 text-xs text-muted-foreground">No leave is allocated to this employee yet. <Link to="/hr/leave-allocations" className="font-medium text-primary hover:underline">Allocate leave</Link> or apply as Leave Without Pay.</p>
            )}
          </Panel>

          <Panel icon={CalendarDays} title="Dates" description={lt ? (lt.include_holiday ? "Holidays inside the range are counted as leave" : "Holidays inside the range are not counted") : "From and to, both days included"}>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">From Date<Req /></span>
                <Input type="date" value={String(v.from_date ?? "")} disabled={!editable} onChange={(e) => set("from_date", e.target.value)} className={cn(errors.from_date && "border-destructive")} />
                {errors.from_date && <span className="text-[11px] text-destructive">{errors.from_date}</span>}
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">To Date<Req /></span>
                <Input type="date" value={String(v.to_date ?? "")} min={String(v.from_date ?? "")} disabled={!editable} onChange={(e) => set("to_date", e.target.value)} className={cn(errors.to_date && "border-destructive")} />
                {errors.to_date && <span className="text-[11px] text-destructive">{errors.to_date}</span>}
              </label>
            </div>
            {editable && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {quick.map((q) => (
                  <button key={q.label} type="button" onClick={() => { set("from_date", q.f); set("to_date", q.t); }}
                    className={cn("rounded-full border px-3 py-1 text-xs font-medium transition", v.from_date === q.f && v.to_date === q.t ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted hover:text-foreground")}>
                    {q.label}
                  </button>
                ))}
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={!!v.half_day} disabled={!editable} onChange={(e) => set("half_day", e.target.checked ? 1 : 0)} />
                Half day
              </label>
              {!!v.half_day && v.from_date !== v.to_date && (
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-xs text-muted-foreground">on</span>
                  <Select value={String(v.half_day_date ?? "")} disabled={!editable} onChange={(e) => set("half_day_date", e.target.value)} aria-label="Half day date" className="h-8 w-44">
                    <option value="">Which day?</option>
                    {strip_days.map((d) => <option key={d.date} value={d.date}>{formatDate(d.date, { weekday: "short", day: "numeric", month: "short" })}</option>)}
                  </Select>
                  {errors.half_day_date && <span className="text-[11px] text-destructive">{errors.half_day_date}</span>}
                </label>
              )}
              <span className="ms-auto rounded-full bg-amber-500/10 px-3 py-1 text-sm font-semibold text-amber-700 dark:text-amber-300">
                {isValidating && editable ? "…" : `${fmt(days)} leave day${days === 1 ? "" : "s"}`}
              </span>
            </div>
            {strip_days.length > 0 && (
              <div className="mt-4">
                <div className="flex flex-wrap gap-1.5">
                  {strip_days.map((d) => {
                    const dt = new Date(`${d.date}T00:00:00`);
                    return (
                      <div key={d.date} title={[d.holiday, d.att && `Attendance: ${d.att}`, d.half && "Half day"].filter(Boolean).join(" · ") || undefined}
                        className={cn("relative flex w-12 flex-col items-center rounded-xl border px-1 py-1.5 text-center",
                          d.holiday ? "border-violet-500/40 bg-violet-500/10" : "border-amber-500/40 bg-amber-500/10",
                          d.att && ["Present", "Work From Home"].includes(d.att) && "ring-2 ring-rose-500/60")}>
                        <span className="text-[9px] uppercase tracking-wide text-muted-foreground">{dt.toLocaleDateString("en-US", { weekday: "short" })}</span>
                        <span className="text-sm font-bold tabular-nums">{dt.getDate()}</span>
                        <span className="text-[9px] text-muted-foreground">{dt.toLocaleDateString("en-US", { month: "short" })}</span>
                        {d.half && <span className="absolute -right-1 -top-1 rounded-full bg-amber-500 px-1 text-[9px] font-bold text-white">½</span>}
                      </div>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap gap-4 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-amber-500/40" /> Leave day</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-violet-500/40" /> Holiday{ctx?.holiday_list ? ` (${ctx.holiday_list})` : ""}</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded ring-2 ring-rose-500/60" /> Attendance already marked present</span>
                </div>
                {(ctx?.holidays ?? []).length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                    {ctx!.holidays!.filter((h) => !h.weekly_off).map((h) => <li key={h.holiday_date}>{formatDate(h.holiday_date, { weekday: "short", day: "numeric", month: "short" })} — {h.description}</li>)}
                  </ul>
                )}
              </div>
            )}
          </Panel>

          <Panel icon={ShieldCheck} title="Reason & approval" description="Why, and who decides">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5 sm:col-span-2">
                <span className="text-xs font-medium text-muted-foreground">Reason</span>
                <Textarea rows={3} value={String(v.description ?? "")} disabled={!editable} onChange={(e) => set("description", e.target.value)} placeholder="e.g. Family wedding in Lahore" />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">Leave Approver{ctx?.mandatory_approver ? <Req /> : null}</span>
                <Select value={String(v.leave_approver ?? "")} disabled={!editable} onChange={(e) => set("leave_approver", e.target.value)} aria-label="Leave approver" className={cn(errors.leave_approver && "border-destructive")}>
                  <option value="">Select approver</option>
                  {(ctx?.approvers ?? []).map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                  {v.leave_approver && !ctx?.approvers.some((a) => a.value === v.leave_approver) && <option value={String(v.leave_approver)}>{String(v.leave_approver)}</option>}
                </Select>
                {errors.leave_approver && <span className="text-[11px] text-destructive">{errors.leave_approver}</span>}
                <span className="block text-[11px] text-muted-foreground">From the employee or department when set; users with Leave Approver or HR Manager role</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 self-center text-sm">
                <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={!!v.follow_via_email} disabled={!editable} onChange={(e) => set("follow_via_email", e.target.checked ? 1 : 0)} />
                Email the employee and approver on changes
              </label>
            </div>
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel icon={blocking.length ? AlertTriangle : CheckCircle2} title="Checks" description={editable ? "What HRMS will check when you save" : "At the time of decision"}>
            {!v.employee || !v.leave_type ? (
              <p className="text-sm text-muted-foreground">Choose the employee and the leave type.</p>
            ) : (ctx?.warnings ?? []).length ? (
              <ul className="space-y-2">
                {ctx!.warnings.map((w, i) => {
                  const Icon = w.level === "error" ? XCircle : w.level === "warn" ? AlertTriangle : Info;
                  return (
                    <li key={i} className={cn("flex gap-2 rounded-xl px-3 py-2 text-xs",
                      w.level === "error" ? "bg-rose-500/10 text-rose-700 dark:text-rose-300" : w.level === "warn" ? "bg-amber-500/10 text-amber-800 dark:text-amber-300" : "bg-sky-500/10 text-sky-800 dark:text-sky-300")}>
                      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {w.text}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="h-4 w-4" /> All checks pass</p>
            )}
            {bal && (
              <div className="mt-4 grid grid-cols-2 gap-2 text-center">
                {[["Allocated", bal.total_leaves], ["Taken", bal.leaves_taken], ["Pending", bal.leaves_pending_approval], ["Left now", bal.remaining_leaves]].map(([l, x]) => (
                  <div key={String(l)} className="surface-inset rounded-xl py-2"><p className="text-base font-bold tabular-nums">{fmt(n(x))}</p><p className="text-[10px] uppercase tracking-wide text-muted-foreground">{l}</p></div>
                ))}
              </div>
            )}
          </Panel>

          <Panel icon={Users2} title="Who else is away" description={emp?.department ? `${strip(emp.department)}${ctx?.department_size ? ` · ${ctx.department_size} active` : ""} · same dates` : "Same department, same dates"}>
            {(ctx?.team_away ?? []).length ? (
              <ul className="divide-y divide-border">
                {ctx!.team_away!.map((p) => (
                  <li key={p.name} className="flex items-center gap-2.5 py-2">
                    <EmployeePhoto name={p.employee_name} src={p.image} size="sm" editable={false} className="ring-0" />
                    <div className="min-w-0 flex-1">
                      <Link to={`/hr/leave-applications/${encodeURIComponent(p.name)}`} className="block truncate text-sm font-medium hover:text-primary">{p.employee_name}</Link>
                      <p className="truncate text-[11px] text-muted-foreground">{p.leave_type} · {short(p.from_date)}{p.to_date !== p.from_date ? ` – ${short(p.to_date)}` : ""}</p>
                    </div>
                    <StatusBadge status={p.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-4 text-center text-sm text-muted-foreground">{v.employee ? "Nobody else from the department is away." : "—"}</p>
            )}
            {ctx?.department_size && (ctx.team_away ?? []).length / ctx.department_size >= 0.2 ? (
              <p className="mt-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">{Math.round(((ctx.team_away ?? []).length / ctx.department_size) * 100)}% of the department is already away.</p>
            ) : null}
          </Panel>

          <Panel icon={History} title="Recent leave" description="This employee's last applications">
            {(ctx?.history ?? []).length ? (
              <ul className="divide-y divide-border">
                {ctx!.history!.map((h) => (
                  <li key={h.name}>
                    <Link to={`/hr/leave-applications/${encodeURIComponent(h.name)}`} className="flex items-center gap-3 py-2 hover:bg-muted/30">
                      <span className={cn("h-8 w-1 rounded-full", leaveHue(types, h.leave_type).bar)} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{h.leave_type} · {fmt(n(h.total_leave_days))} d</p>
                        <p className="text-[11px] text-muted-foreground">{short(h.from_date)}{h.to_date !== h.from_date ? ` – ${formatDate(h.to_date)}` : `, ${new Date(`${h.from_date}T00:00:00`).getFullYear()}`}</p>
                      </div>
                      <StatusBadge status={h.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-4 text-center text-sm text-muted-foreground">{v.employee ? "No earlier leave." : "—"}</p>
            )}
          </Panel>
        </div>
      </div>

      {!isNew && name && <ConnectionsPanel doctype="Leave Application" name={name} />}

      <div className="sticky bottom-0 z-30 -mx-3 border-t border-border bg-background/90 backdrop-blur sm:-mx-5 lg:-mx-6 dark:border-white/10">
        <div className="flex flex-wrap items-center gap-2 px-6 py-3">
          <span className="text-xs text-muted-foreground">
            {isNew ? "Fill in and save — it goes to the approver as Open"
              : dirty ? "Unsaved changes"
              : docstatus === 0 ? `Open — waiting for ${approverLabel || "the approver"}`
              : status === "Approved" ? "Approved — counted in the leave balance and attendance"
              : status}
            {editable && blocking.length > 0 && v.leave_type ? <span className="ml-2 font-medium text-rose-600">· {blocking.length} problem{blocking.length > 1 ? "s" : ""} to fix</span> : null}
          </span>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            {!isNew && <Button variant="ghost" size="sm" onClick={() => window.open(`/desk/leave-application/${encodeURIComponent(name!)}`, "_blank")}><ExternalLink className="h-4 w-4" /> Desk</Button>}
            {!isNew && <Button variant="outline" onClick={print}><Printer className="h-4 w-4" /> Print</Button>}
            {docstatus === 0 && !isNew && <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setConfirm("delete")}><Trash2 className="h-4 w-4" /> Delete</Button>}
            {docstatus === 1 && <Button variant="danger" loading={busy === "cancel"} onClick={() => setConfirm("cancel")}><Ban className="h-4 w-4" /> Cancel leave</Button>}
            {editable && <Button variant={isNew ? "create" : "outline"} onClick={() => void save()} loading={busy === "save"} disabled={!isNew && !dirty}>{isNew ? "Apply for leave" : "Save"}</Button>}
            {!isNew && docstatus === 0 && (
              <>
                <Button variant="danger" loading={busy === "Rejected"} onClick={() => setConfirm("Rejected")}><XCircle className="h-4 w-4" /> Reject</Button>
                <Button variant="submit" loading={busy === "Approved"} onClick={() => setConfirm("Approved")}><CheckCircle2 className="h-4 w-4" /> Approve</Button>
              </>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog open={confirm === "delete"} onClose={() => setConfirm(null)} destructive onConfirm={() => void remove()}
        title="Delete this leave application?" description="It is removed completely. This cannot be undone." confirmLabel="Delete" />
      <ConfirmDialog open={confirm === "cancel"} onClose={() => setConfirm(null)} destructive onConfirm={() => void cancel()}
        title="Cancel this leave?" description={status === "Approved" ? `${fmt(days)} day(s) go back to the ${v.leave_type} balance and the leave attendance is cancelled.` : "The application is marked Cancelled."} confirmLabel="Cancel leave" />
      <ConfirmDialog open={confirm === "Approved" || confirm === "Rejected"} onClose={() => setConfirm(null)} destructive={confirm === "Rejected"}
        onConfirm={() => void decide(confirm as "Approved" | "Rejected")}
        title={confirm === "Approved" ? "Approve this leave?" : "Reject this leave?"}
        description={confirm === "Approved"
          ? `${fmt(days)} day(s) of ${v.leave_type} for ${v.employee_name || emp?.employee_name || v.employee}, ${short(String(v.from_date))}${v.to_date !== v.from_date ? ` – ${short(String(v.to_date))}` : ""}. Attendance is marked On Leave for these days.${blocking.length ? ` Note: ${blocking.map((b) => b.text).join(" ")}` : ""}`
          : "The application is closed as Rejected; nothing is taken from the balance."}
        confirmLabel={confirm === "Approved" ? "Approve" : "Reject"} />
    </div>
  );
}
