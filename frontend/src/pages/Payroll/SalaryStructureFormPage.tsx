/** /payroll/salary-structures/new and /payroll/salary-structures/:name — a salary structure on a full page: details,
 * earnings and deductions editors (fixed amount or formula, live formula check, variables palette, row order),
 * a slip preview for any assigned employee, the employees on the structure by department, recent payroll runs,
 * and save / submit / duplicate / activate / cancel / delete. Backend: baogee_textile.structure_tools + HRMS. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import useSWR from "swr";
import toast from "react-hot-toast";
import {
  AlertTriangle, ArrowDown, ArrowUp, Ban, Calculator, CheckCircle2, ChevronDown, Copy, ExternalLink, FileSignature, FileSpreadsheet, Info, MinusCircle,
  PlayCircle, PlusCircle, Power, Search, Send, Settings2, Trash2, Users2, Variable, XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FrappeForm } from "@/components/forms/frappe-form";
import type { FormFieldMeta } from "@/components/forms/field-primitives";
import { FormHero, HeroChip, Panel } from "@/components/hr/form-kit";
import { EmployeePhoto } from "@/components/hr/employee-photo";
import { BarList } from "@/components/doc/dashboard-kit";
import { useDocMutations, useDocument, type Doc } from "@/hooks/useDoc";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError, postCall } from "@/services/frappe";
import { formatMoney } from "@/utils/currency";
import { formatDate, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";
import { STATE_TONE, structureState } from "./SalaryStructuresPage";

const M = "baogee_textile.structure_tools";
const n = (v: unknown) => Number(v) || 0;
const strip = (d?: string) => (d ? d.replace(/ - [A-Z0-9]{2,6}$/, "").replace(/\s{2,}/g, " ") : "Not set");
let seq = 0;
const key = () => `l${++seq}`;

interface Comp { name: string; salary_component_abbr: string; type: "Earning" | "Deduction"; description?: string; depends_on_payment_days: number; statistical_component: number;
  do_not_include_in_total: number; amount_based_on_formula: number; formula?: string; condition?: string; amount?: number; is_tax_applicable?: number }
interface Ctx {
  components: Comp[];
  variables: { abbrs: { abbr: string; component: string; type: string }[]; slip: string[]; assignment: string[]; employee: string[] };
  employees: { employee: string; employee_name: string; department?: string; designation?: string; image?: string; base: number; mm_basic_salary: number; from_date: string; ssa: string }[];
  by_department: { department: string; employees: number; base: number }[];
  assigned: number; no_basic?: number;
  slips: { n?: number; gross?: number; net?: number; last_end?: string; runs?: number };
  recent_runs?: { payroll_entry: string; start_date: string; end_date: string; slips: number; net: number; docstatus: number }[];
}
interface Line { _k: string; salary_component: string; abbr: string; amount_based_on_formula: number; formula: string; amount: number | string; condition: string;
  depends_on_payment_days: number; statistical_component: number; do_not_include_in_total: number; _open?: boolean }
interface Preview { employee: string; start_date: string; end_date: string; total_working_days: number; payment_days: number; absent_days: number; leave_without_pay: number;
  gross_pay: number; total_deduction: number; net_pay: number; currency: string; earnings: { component: string; abbr: string; amount: number }[]; deductions: { component: string; abbr: string; amount: number }[] }
type Check = { ok: boolean; error?: string | null };
const TONE: Record<string, { chip: string; border: string; title: string }> = {
  emerald: { chip: "bg-emerald-500/10 text-emerald-700 hover:ring-emerald-500/50 dark:text-emerald-300", border: "border-emerald-500/20", title: "text-emerald-700 dark:text-emerald-300" },
  rose: { chip: "bg-rose-500/10 text-rose-700 hover:ring-rose-500/50 dark:text-rose-300", border: "border-rose-500/20", title: "text-rose-700 dark:text-rose-300" },
  sky: { chip: "bg-sky-500/10 text-sky-700 hover:ring-sky-500/50 dark:text-sky-300", border: "border-sky-500/20", title: "text-sky-700 dark:text-sky-300" },
  violet: { chip: "bg-violet-500/10 text-violet-700 hover:ring-violet-500/50 dark:text-violet-300", border: "border-violet-500/20", title: "text-violet-700 dark:text-violet-300" },
};

const DETAILS: FormFieldMeta[] = [
  { fieldname: "company", label: "Company", fieldtype: "Link", options: "Company", reqd: true },
  { fieldname: "currency", label: "Currency", fieldtype: "Link", options: "Currency", reqd: true },
  { fieldname: "payroll_frequency", label: "Payroll Frequency", fieldtype: "Select", options: "\nMonthly\nFortnightly\nBimonthly\nWeekly\nDaily" },
  { fieldname: "is_active", label: "Is Active", fieldtype: "Select", options: "Yes\nNo", reqd: true },
  { fieldname: "is_default", label: "Is Default", fieldtype: "Select", options: "No\nYes" },
  { fieldname: "letter_head", label: "Letter Head", fieldtype: "Link", options: "Letter Head" },
];
const PAYMENT: FormFieldMeta[] = [
  { fieldname: "mode_of_payment", label: "Mode of Payment", fieldtype: "Link", options: "Mode of Payment" },
  { fieldname: "payment_account", label: "Payment Account", fieldtype: "Link", options: "Account" },
  { fieldname: "leave_encashment_amount_per_day", label: "Leave Encashment per Day", fieldtype: "Currency" },
  { fieldname: "max_benefits", label: "Max Benefits (Amount)", fieldtype: "Currency" },
];
const TIMESHEET: FormFieldMeta[] = [
  { fieldname: "salary_component", label: "Timesheet Salary Component", fieldtype: "Link", options: "Salary Component", reqd: true },
  { fieldname: "hour_rate", label: "Hour Rate", fieldtype: "Currency", reqd: true },
];

const toLines = (rows?: Doc[]): Line[] => (rows ?? []).map((r) => ({
  _k: key(), salary_component: String(r.salary_component ?? ""), abbr: String(r.abbr ?? ""), amount_based_on_formula: n(r.amount_based_on_formula),
  formula: String(r.formula ?? ""), amount: n(r.amount), condition: String(r.condition ?? ""), depends_on_payment_days: n(r.depends_on_payment_days),
  statistical_component: n(r.statistical_component), do_not_include_in_total: n(r.do_not_include_in_total),
}));
const fromComp = (c: Comp): Line => ({
  _k: key(), salary_component: c.name, abbr: c.salary_component_abbr, amount_based_on_formula: n(c.amount_based_on_formula), formula: c.formula ?? "",
  amount: n(c.amount), condition: c.condition ?? "", depends_on_payment_days: n(c.depends_on_payment_days), statistical_component: n(c.statistical_component),
  do_not_include_in_total: n(c.do_not_include_in_total), _open: true,
});

/** Live formula / condition check, debounced. */
function useCheck(expr: string) {
  const [res, setRes] = useState<Check | null>(null);
  useEffect(() => {
    if (!expr.trim()) { setRes(null); return; }
    const t = setTimeout(() => { postCall<Check>(`${M}.check_formula`, { expr }).then(setRes).catch(() => setRes(null)); }, 450);
    return () => clearTimeout(t);
  }, [expr]);
  return res;
}

function CheckMark({ expr }: { expr: string }) {
  const r = useCheck(expr);
  if (!expr.trim() || !r) return null;
  return r.ok
    ? <span className="flex items-center gap-1 text-[11px] text-emerald-600"><CheckCircle2 className="h-3 w-3" /> OK</span>
    : <span className="flex items-center gap-1 text-[11px] text-rose-600"><XCircle className="h-3 w-3" /> {r.error}</span>;
}

function LineRow({ l, i, last, earn, editable, comps, used, onChange, onMove, onRemove, onFocusField }: {
  l: Line; i: number; last: boolean; earn: boolean; editable: boolean; comps: Comp[]; used: Set<string>;
  onChange: (p: Partial<Line>) => void; onMove: (d: -1 | 1) => void; onRemove: () => void; onFocusField: (f: "formula" | "condition") => void;
}) {
  const tone = earn ? "emerald" : "rose";
  return (
    <div className={cn("rounded-2xl border bg-card transition", l._open ? "shadow-md" : "", earn ? "border-emerald-500/20" : "border-rose-500/20")}>
      <div className="flex flex-wrap items-center gap-2 p-3">
        <span className="w-5 text-center text-xs text-muted-foreground">{i + 1}</span>
        <span className={cn("flex h-9 min-w-[3rem] items-center justify-center rounded-lg px-2 font-mono text-xs font-bold", TONE[tone].chip)}>{l.abbr || "—"}</span>
        <div className="min-w-[180px] flex-1">
          <Select value={l.salary_component} disabled={!editable} aria-label="Component" onChange={(e) => {
            const c = comps.find((x) => x.name === e.target.value);
            if (c) onChange({ ...fromComp(c), _k: l._k, _open: l._open });
          }}>
            <option value="">Choose component</option>
            {comps.map((c) => <option key={c.name} value={c.name} disabled={used.has(c.name) && c.name !== l.salary_component}>{c.name} ({c.salary_component_abbr})</option>)}
          </Select>
        </div>
        <div className="inline-flex rounded-lg bg-muted p-0.5 text-xs">
          {[["Amount", 0], ["Formula", 1]].map(([lab, v]) => (
            <button key={String(lab)} type="button" disabled={!editable} onClick={() => onChange({ amount_based_on_formula: Number(v) })}
              className={cn("rounded-md px-2.5 py-1 font-medium", l.amount_based_on_formula === v ? "bg-background shadow-sm" : "text-muted-foreground")}>{lab}</button>
          ))}
        </div>
        {l.amount_based_on_formula ? (
          <Input className="h-9 min-w-[220px] flex-[2] font-mono text-xs" value={l.formula} disabled={!editable} placeholder="e.g. B * 0.10" onFocus={() => onFocusField("formula")} onChange={(e) => onChange({ formula: e.target.value })} />
        ) : (
          <Input type="number" className="h-9 w-36 text-end" value={l.amount} disabled={!editable} onChange={(e) => onChange({ amount: e.target.value })} />
        )}
        <label className="flex items-center gap-1.5 text-xs" title="Pro-rata by payment days">
          <input type="checkbox" className="h-4 w-4" checked={!!l.depends_on_payment_days} disabled={!editable} onChange={(e) => onChange({ depends_on_payment_days: e.target.checked ? 1 : 0 })} /> Pro-rata
        </label>
        <div className="ms-auto flex items-center gap-0.5">
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="More options" onClick={() => onChange({ _open: !l._open })}><ChevronDown className={cn("h-4 w-4 transition", l._open && "rotate-180")} /></Button>
          {editable && <>
            <Button variant="ghost" size="icon" className="h-8 w-8" disabled={i === 0} aria-label="Move up" onClick={() => onMove(-1)}><ArrowUp className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" className="h-8 w-8" disabled={last} aria-label="Move down" onClick={() => onMove(1)}><ArrowDown className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" aria-label="Remove" onClick={onRemove}><Trash2 className="h-4 w-4" /></Button>
          </>}
        </div>
      </div>
      {l.amount_based_on_formula ? <div className="-mt-1 px-3 pb-2 ps-[5.5rem]"><CheckMark expr={l.formula} /></div> : null}
      {l._open && (
        <div className="grid gap-3 border-t border-border/60 p-3 sm:grid-cols-2">
          <label className="block space-y-1 sm:col-span-2">
            <span className="text-[11px] font-medium text-muted-foreground">Condition — the line applies only when this is true (optional)</span>
            <Input className="h-9 font-mono text-xs" value={l.condition} disabled={!editable} placeholder="e.g. payment_days > 0 and employment_type == 'Permanent'" onFocus={() => onFocusField("condition")} onChange={(e) => onChange({ condition: e.target.value })} />
            <CheckMark expr={l.condition} />
          </label>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="h-4 w-4" checked={!!l.statistical_component} disabled={!editable} onChange={(e) => onChange({ statistical_component: e.target.checked ? 1 : 0 })} /> Statistical only (calculated and usable in formulas, not paid)</label>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="h-4 w-4" checked={!!l.do_not_include_in_total} disabled={!editable} onChange={(e) => onChange({ do_not_include_in_total: e.target.checked ? 1 : 0 })} /> Do not include in total</label>
          {!!l.amount_based_on_formula && !!l.depends_on_payment_days && /payment_days/.test(l.formula) && (
            <p className="flex gap-1.5 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-300 sm:col-span-2"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> The formula already uses payment_days; with Pro-rata ticked the amount is reduced twice.</p>
          )}
        </div>
      )}
    </div>
  );
}

export default function SalaryStructureFormPage() {
  const { name: routeName } = useParams();
  const isNew = !routeName || routeName === "new";
  const name = isNew ? undefined : decodeURIComponent(routeName);
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const copyFrom = isNew ? search.get("copy") : null;
  const { company } = useCompanyContext();
  const { data: doc, isLoading, error, mutate } = useDocument("Salary Structure", name);
  const { data: copyDoc } = useDocument("Salary Structure", copyFrom ?? undefined);
  const { createDoc, updateDoc, deleteDoc, submitDoc } = useDocMutations("Salary Structure");
  const { data: ctx, mutate: reloadCtx } = useSWR<Ctx>(["structure-ctx", name ?? ""], () => getCall<Ctx>(`${M}.structure_context`, { name }));

  const [v, setV] = useState<Doc>({});
  const [earnings, setEarnings] = useState<Line[]>([]);
  const [deductions, setDeductions] = useState<Line[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | "submit" | "cancel" | "delete" | "toggle">(null);
  const [newName, setNewName] = useState("");
  const focus = useRef<{ k: string; f: "formula" | "condition" } | null>(null);
  const [empQ, setEmpQ] = useState("");
  const [pv, setPv] = useState<{ employee: string; date: string }>({ employee: "", date: todayISO() });
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    const src = isNew ? copyDoc : doc;
    if (isNew && !copyDoc) {
      setV({ company, currency: "PKR", is_active: "Yes", is_default: "No", payroll_frequency: "Monthly", salary_slip_based_on_timesheet: 0 });
      setEarnings([]); setDeductions([]);
    } else if (src) {
      const { name: _n, docstatus: _d, amended_from: _a, ...rest } = src as Doc;
      setV(isNew ? { ...rest, is_active: "Yes", is_default: "No" } : { ...src });
      setEarnings(toLines(src.earnings as Doc[]));
      setDeductions(toLines(src.deductions as Doc[]));
      if (isNew) setNewName(`${src.name} (copy)`);
    }
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew, doc, copyDoc, company]);

  const docstatus = isNew ? 0 : n(doc?.docstatus);
  const state = isNew ? "New" : structureState({ docstatus, is_active: String(doc?.is_active ?? "") });
  const editable = docstatus === 0;
  const comps = ctx?.components ?? [];
  const earnComps = comps.filter((c) => c.type === "Earning");
  const dedComps = comps.filter((c) => c.type === "Deduction");
  const used = new Set([...earnings, ...deductions].map((l) => l.salary_component));
  const cur = String(v.currency || "PKR");

  const set = (f: string, val: unknown) => { setV((x) => ({ ...x, [f]: val })); setDirty(true); };
  const editLines = (earn: boolean, fn: (ls: Line[]) => Line[]) => { (earn ? setEarnings : setDeductions)(fn); setDirty(true); };
  const insertVar = (token: string) => {
    const f = focus.current;
    if (!f || !editable) { void navigator.clipboard?.writeText(token); toast.success(`Copied ${token}`); return; }
    const upd = (ls: Line[]) => ls.map((l) => (l._k === f.k ? { ...l, [f.f]: `${String(l[f.f] ?? "")}${String(l[f.f] ?? "").trim() ? " " : ""}${token}` } : l));
    setEarnings(upd); setDeductions(upd); setDirty(true);
  };

  const validate = () => {
    if (isNew && !newName.trim()) { toast.error("Give the structure a name"); return false; }
    if (!v.company || !v.currency) { toast.error("Company and currency are required"); return false; }
    if (v.salary_slip_based_on_timesheet && (!v.salary_component || !n(v.hour_rate))) { toast.error("Timesheet structures need the salary component and hour rate"); return false; }
    if (!v.salary_slip_based_on_timesheet && !v.payroll_frequency) { toast.error("Choose the payroll frequency"); return false; }
    const all = [...earnings, ...deductions];
    if (!earnings.length) { toast.error("Add at least one earning"); return false; }
    if (all.some((l) => !l.salary_component)) { toast.error("Every line needs a component"); return false; }
    if (all.some((l) => l.amount_based_on_formula && !l.formula.trim())) { toast.error("A line set to Formula has no formula"); return false; }
    return true;
  };
  const lineOut = (l: Line) => ({
    salary_component: l.salary_component, abbr: l.abbr, amount_based_on_formula: l.amount_based_on_formula, formula: l.amount_based_on_formula ? l.formula : "",
    amount: l.amount_based_on_formula ? 0 : n(l.amount), condition: l.condition || "", depends_on_payment_days: l.depends_on_payment_days,
    statistical_component: l.statistical_component, do_not_include_in_total: l.do_not_include_in_total,
  });
  const payload = (): Doc => ({
    company: v.company, currency: v.currency, payroll_frequency: v.salary_slip_based_on_timesheet ? "" : v.payroll_frequency, is_active: v.is_active || "Yes",
    is_default: v.is_default || "No", letter_head: v.letter_head || null, salary_slip_based_on_timesheet: v.salary_slip_based_on_timesheet ? 1 : 0,
    salary_component: v.salary_slip_based_on_timesheet ? v.salary_component : null, hour_rate: v.salary_slip_based_on_timesheet ? n(v.hour_rate) : 0,
    mode_of_payment: v.mode_of_payment || null, payment_account: v.payment_account || null, leave_encashment_amount_per_day: n(v.leave_encashment_amount_per_day),
    max_benefits: n(v.max_benefits), earnings: earnings.map(lineOut), deductions: deductions.map(lineOut),
  });

  const save = async (): Promise<string | undefined> => {
    if (!validate()) return undefined;
    setBusy("save");
    try {
      if (isNew) {
        const created = await createDoc({ ...payload(), __newname: newName.trim(), name: newName.trim() });
        toast.success("Salary structure saved as draft");
        notifyDataChanged();
        setDirty(false);
        navigate(`/payroll/salary-structures/${encodeURIComponent(created.name)}`, { replace: true });
        return created.name;
      }
      if (docstatus === 1) {
        // only the allow-on-submit fields can change after submit
        await updateDoc(name!, { is_active: v.is_active, letter_head: v.letter_head || null, leave_encashment_amount_per_day: n(v.leave_encashment_amount_per_day) });
      } else await updateDoc(name!, payload());
      toast.success("Saved");
      setDirty(false);
      await mutate();
      return name;
    } catch (e) { toast.error(humanizeError(e)); return undefined; } finally { setBusy(null); }
  };
  const submit = async () => {
    setConfirm(null);
    if (dirty) { const ok = await save(); if (!ok) return; }
    setBusy("submit");
    try { await submitDoc(name!); toast.success("Submitted — you can now assign employees"); notifyDataChanged(); await mutate(); await reloadCtx(); }
    catch (e) { toast.error(humanizeError(e)); } finally { setBusy(null); }
  };
  const toggleActive = async () => {
    setConfirm(null);
    setBusy("toggle");
    try {
      await postCall("frappe.client.set_value", { doctype: "Salary Structure", name, fieldname: "is_active", value: doc?.is_active === "Yes" ? "No" : "Yes" });
      toast.success(doc?.is_active === "Yes" ? "Deactivated" : "Activated");
      await mutate();
    } catch (e) { toast.error(humanizeError(e)); } finally { setBusy(null); }
  };
  const cancel = async () => {
    setConfirm(null);
    setBusy("cancel");
    try { await postCall("frappe.client.cancel", { doctype: "Salary Structure", name }); toast.success("Cancelled"); notifyDataChanged(); await mutate(); }
    catch (e) { toast.error(humanizeError(e)); } finally { setBusy(null); }
  };
  const remove = async () => {
    setConfirm(null);
    try { await deleteDoc(name!); toast.success("Deleted"); notifyDataChanged(); navigate("/payroll/salary-structures"); }
    catch (e) { toast.error(humanizeError(e)); }
  };
  const runPreview = async () => {
    if (!pv.employee) return toast.error("Choose an employee");
    setBusy("preview");
    try { setPreview(await postCall<Preview>(`${M}.preview_slip`, { name, employee: pv.employee, posting_date: pv.date })); }
    catch (e) { toast.error(humanizeError(e)); setPreview(null); } finally { setBusy(null); }
  };

  const emps = useMemo(() => (ctx?.employees ?? []).filter((e) => !empQ || `${e.employee} ${e.employee_name} ${e.department ?? ""}`.toLowerCase().includes(empQ.toLowerCase())), [ctx, empQ]);

  if (!isNew && isLoading) return <div className="surface h-64 animate-pulse rounded-3xl" />;
  if (!isNew && (error || !doc)) return <div className="surface rounded-2xl p-6 text-sm text-destructive">{error ? humanizeError(error) : "Not found"}</div>;

  const linesPanel = (earn: boolean) => {
    const lines = earn ? earnings : deductions;
    const list = earn ? earnComps : dedComps;
    const free = list.filter((c) => !used.has(c.name));
    return (
      <section className={cn("surface overflow-hidden rounded-2xl ring-1", earn ? "ring-emerald-500/15" : "ring-rose-500/15")}>
        <header className={cn("flex flex-wrap items-center gap-3 border-b px-5 py-4 dark:border-white/10", earn ? "bg-emerald-500/5" : "bg-rose-500/5")}>
          <span className={cn("flex h-10 w-10 items-center justify-center rounded-xl text-white shadow-md bg-gradient-to-b", earn ? "from-emerald-500 to-emerald-600" : "from-rose-500 to-rose-600")}>
            {earn ? <PlusCircle className="h-5 w-5" /> : <MinusCircle className="h-5 w-5" />}
          </span>
          <div className="flex-1">
            <h2 className="font-semibold">{earn ? "Earnings" : "Deductions"} <span className="ml-1 rounded-full bg-muted px-2 text-xs font-normal text-muted-foreground">{lines.length}</span></h2>
            <p className="text-xs text-muted-foreground">{earn ? "Added to gross pay, in this order" : "Taken from gross pay; advance and loan recovery are filled by payroll"}</p>
          </div>
          {editable && (
            <div className="flex flex-wrap gap-1.5">
              {free.slice(0, 4).map((c) => (
                <button key={c.name} type="button" onClick={() => editLines(earn, (ls) => [...ls, fromComp(c)])}
                  className="rounded-full border border-dashed border-border px-2.5 py-1 text-xs text-muted-foreground hover:border-primary hover:text-primary">+ {c.name}</button>
              ))}
              <Button variant="outline" size="sm" onClick={() => editLines(earn, (ls) => [...ls, { ...fromComp({ name: "", salary_component_abbr: "", type: earn ? "Earning" : "Deduction", depends_on_payment_days: 0, statistical_component: 0, do_not_include_in_total: 0, amount_based_on_formula: 0 }), salary_component: "" }])}>
                <PlusCircle className="h-4 w-4" /> Add line
              </Button>
            </div>
          )}
        </header>
        <div className="space-y-2 p-4">
          {lines.map((l, i) => (
            <LineRow key={l._k} l={l} i={i} last={i === lines.length - 1} earn={earn} editable={editable} comps={list} used={used}
              onChange={(p) => editLines(earn, (ls) => ls.map((x) => (x._k === l._k ? { ...x, ...p } : x)))}
              onMove={(d) => editLines(earn, (ls) => { const a = [...ls]; [a[i], a[i + d]] = [a[i + d], a[i]]; return a; })}
              onRemove={() => editLines(earn, (ls) => ls.filter((x) => x._k !== l._k))}
              onFocusField={(f) => { focus.current = { k: l._k, f }; }} />
          ))}
          {!lines.length && <p className="py-8 text-center text-sm text-muted-foreground">No {earn ? "earnings" : "deductions"} yet{editable ? " — add a line or click a suggestion above." : "."}</p>}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-6 pb-4">
      <FormHero backTo="/payroll/salary-structures" backLabel="Back to salary structures" icon={FileSpreadsheet} hue="teal" kicker="Salary Structure"
        title={isNew ? (copyFrom ? `Copy of ${copyFrom}` : "New salary structure") : String(name)}
        chips={<>
          <span className={cn("rounded-full px-2 py-0.5 font-medium", STATE_TONE[state] ?? "border border-border")}>{state}</span>
          <HeroChip>{v.salary_slip_based_on_timesheet ? "Timesheet based" : String(v.payroll_frequency || "—")}</HeroChip>
          <HeroChip>{cur}</HeroChip>
          {v.is_default === "Yes" && <HeroChip>Default</HeroChip>}
        </>}
        figures={[
          { label: "Earnings", value: earnings.length, tone: "text-emerald-600" },
          { label: "Deductions", value: deductions.length, tone: "text-rose-600" },
          { label: "Employees", value: (ctx?.assigned ?? 0).toLocaleString(), tone: "text-sky-600" },
        ]} />

      {docstatus === 1 && <p className="flex items-center gap-2 rounded-2xl bg-sky-500/10 px-4 py-2.5 text-sm text-sky-800 dark:text-sky-300"><Info className="h-4 w-4 shrink-0" /> Submitted structures are locked. To change components or formulas, use <b>Duplicate</b>, edit the copy, submit it and assign employees to it from a new date.</p>}

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel icon={Settings2} title="Details" description="Company, currency and how often it is paid" className="xl:col-span-2">
          {isNew && (
            <label className="mb-4 block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Structure Name <span className="text-destructive">*</span></span>
              <Input value={newName} onChange={(e) => { setNewName(e.target.value); setDirty(true); }} placeholder="e.g. Staff Monthly" />
            </label>
          )}
          <fieldset disabled={!editable && docstatus !== 1} className="form-flat"><FrappeForm fields={DETAILS.map((f) => ({ ...f, read_only: docstatus === 1 && !["is_active", "letter_head"].includes(f.fieldname) }))} values={v} onChange={set} /></fieldset>
          <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={!!v.salary_slip_based_on_timesheet} disabled={!editable} onChange={(e) => set("salary_slip_based_on_timesheet", e.target.checked ? 1 : 0)} />
            Salary slip based on timesheet (pay by hours)
          </label>
          {!!v.salary_slip_based_on_timesheet && <fieldset disabled={!editable} className="form-flat mt-3"><FrappeForm fields={TIMESHEET} values={v} onChange={set} /></fieldset>}
        </Panel>
        <Panel icon={FileSignature} title="Payment & extras" description="Defaults copied to slips">
          <fieldset className="form-flat form-single"><FrappeForm fields={PAYMENT.map((f) => ({ ...f, read_only: docstatus === 1 && f.fieldname !== "leave_encashment_amount_per_day" || docstatus === 2 }))} values={v} onChange={set} /></fieldset>
        </Panel>
      </div>

      <div className="grid gap-5 2xl:grid-cols-2">
        {linesPanel(true)}
        {linesPanel(false)}
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel icon={Variable} title="Formula variables" description={editable ? "Click to insert into the formula or condition you last clicked" : "Click to copy"} className="xl:col-span-1">
          <div className="space-y-3 text-xs">
            {[
              ["Components (abbreviations)", (ctx?.variables.abbrs ?? []).map((a) => ({ t: a.abbr, hint: a.component, tone: a.type === "Earning" ? "emerald" : "rose" }))],
              ["Slip", (ctx?.variables.slip ?? []).map((t) => ({ t, hint: "", tone: "sky" }))],
              ["Employee", (ctx?.variables.employee ?? []).slice(0, 14).map((t) => ({ t, hint: "", tone: "violet" }))],
            ].map(([title, items]) => (
              <div key={String(title)}>
                <p className="mb-1.5 font-medium text-muted-foreground">{String(title)}</p>
                <div className="flex flex-wrap gap-1">
                  {(items as { t: string; hint: string; tone: string }[]).map((x) => (
                    <button key={x.t} type="button" title={x.hint} onMouseDown={(e) => e.preventDefault()} onClick={() => insertVar(x.t)}
                      className={cn("rounded-md px-1.5 py-0.5 font-mono text-[11px] transition hover:ring-1", TONE[x.tone].chip)}>{x.t}</button>
                  ))}
                </div>
              </div>
            ))}
            <div className="rounded-xl bg-muted/50 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
              <p className="mb-1 font-sans font-medium text-foreground">Examples</p>
              <p>(base or mm_basic_salary) / 30 * payment_days</p>
              <p>B * 0.10 <span className="font-sans">— 10% of Basic</span></p>
              <p>2000 if payment_days {">"}= 26 else 0 <span className="font-sans">— attendance bonus</span></p>
              <p>round(B / 26 / 8 * 2 * 10) <span className="font-sans">— 10 h overtime at 2×</span></p>
            </div>
          </div>
        </Panel>

        <Panel icon={Calculator} title="Slip preview" description={docstatus === 1 ? "What one employee's slip comes to on this structure — calculated, not saved" : "Available once the structure is submitted and assigned"} className="xl:col-span-2">
          {docstatus === 1 ? (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <label className="block min-w-[260px] flex-1 space-y-1"><span className="text-[11px] font-medium text-muted-foreground">Employee (assigned to this structure)</span>
                  <Select value={pv.employee} onChange={(e) => setPv((x) => ({ ...x, employee: e.target.value }))} aria-label="Employee">
                    <option value="">Choose employee</option>
                    {(ctx?.employees ?? []).map((e) => <option key={e.employee} value={e.employee}>{e.employee_name} · {e.employee}</option>)}
                  </Select>
                </label>
                <label className="block space-y-1"><span className="text-[11px] font-medium text-muted-foreground">Pay date</span>
                  <Input type="date" value={pv.date} onChange={(e) => setPv((x) => ({ ...x, date: e.target.value }))} />
                </label>
                <Button variant="save" onClick={() => void runPreview()} loading={busy === "preview"}><PlayCircle className="h-4 w-4" /> Calculate</Button>
              </div>
              {preview && (
                <div className="mt-4 space-y-3">
                  <p className="text-xs text-muted-foreground">{formatDate(preview.start_date)} – {formatDate(preview.end_date)} · <b className="text-foreground">{preview.payment_days}</b> paid of {preview.total_working_days} working days{preview.absent_days ? ` · ${preview.absent_days} absent` : ""}{preview.leave_without_pay ? ` · ${preview.leave_without_pay} LWP` : ""}</p>
                  <div className="grid gap-3 md:grid-cols-2">
                    {([["Earnings", preview.earnings, "emerald"], ["Deductions", preview.deductions, "rose"]] as const).map(([t, rows, tone]) => (
                      <div key={t} className={cn("rounded-xl border p-3", TONE[tone].border)}>
                        <p className={cn("mb-2 text-xs font-semibold", TONE[tone].title)}>{t}</p>
                        {rows.length ? rows.map((r) => (
                          <div key={r.component} className="flex justify-between border-b border-dashed border-border/60 py-1 text-sm last:border-0">
                            <span>{r.component} <span className="font-mono text-[10px] text-muted-foreground">{r.abbr}</span></span><span className="tabular-nums">{formatMoney(r.amount, preview.currency)}</span>
                          </div>
                        )) : <p className="text-xs text-muted-foreground">None</p>}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-gradient-to-r from-teal-500/10 to-emerald-500/10 p-3 text-center">
                    <div><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Gross</p><p className="text-lg font-bold tabular-nums">{formatMoney(preview.gross_pay, preview.currency)}</p></div>
                    <div><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Deductions</p><p className="text-lg font-bold tabular-nums text-rose-600">{formatMoney(preview.total_deduction, preview.currency)}</p></div>
                    <div><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Net pay</p><p className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{formatMoney(preview.net_pay, preview.currency)}</p></div>
                  </div>
                </div>
              )}
            </>
          ) : <p className="py-6 text-center text-sm text-muted-foreground">Submit the structure, assign employees, then preview their slips here.</p>}
        </Panel>
      </div>

      {!isNew && (
        <div className="grid gap-5 xl:grid-cols-3">
          <Panel icon={Users2} title="Employees on this structure" description={`${(ctx?.assigned ?? 0).toLocaleString()} active employees whose latest assignment is this structure`} className="xl:col-span-2">
            {ctx?.no_basic ? <p className="mb-3 flex items-center gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"><AlertTriangle className="h-4 w-4" /> {ctx.no_basic} of them have no basic salary (base 0 and no Basic on the employee) — their slips will be 0.</p> : null}
            <div className="mb-3 flex items-center gap-2">
              <div className="relative flex-1"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={empQ} onChange={(e) => setEmpQ(e.target.value)} placeholder="Search name, ID or department…" className="pl-8" /></div>
              {docstatus === 1 && <Link to={`/payroll/bulk-salary-structure-assignment?salary_structure=${encodeURIComponent(name!)}`}><Button variant="outline" size="sm"><FileSignature className="h-4 w-4" /> Assign more</Button></Link>}
            </div>
            <div className="max-h-[420px] divide-y divide-border overflow-y-auto">
              {emps.slice(0, 100).map((e) => {
                const basic = n(e.base) || n(e.mm_basic_salary);
                return (
                  <div key={e.employee} className="flex items-center gap-3 py-2">
                    <EmployeePhoto name={e.employee_name} src={e.image} size="sm" editable={false} className="ring-0" />
                    <div className="min-w-0 flex-1">
                      <Link to={`/hr/employees/${encodeURIComponent(e.employee)}`} className="block truncate text-sm font-medium hover:text-primary">{e.employee_name}</Link>
                      <p className="truncate text-[11px] text-muted-foreground">{e.employee} · {[e.designation, strip(e.department)].filter(Boolean).join(" · ")} · from {formatDate(e.from_date)}</p>
                    </div>
                    <div className="text-right">
                      <p className={cn("text-sm font-semibold tabular-nums", !basic && "text-rose-600")}>{basic ? formatMoney(basic, cur) : "No basic"}</p>
                      <p className="text-[10px] text-muted-foreground">{n(e.base) ? "Assignment base" : basic ? "Employee basic" : ""}</p>
                    </div>
                  </div>
                );
              })}
              {!emps.length && <p className="py-8 text-center text-sm text-muted-foreground">{ctx?.assigned ? "No match." : "Nobody is assigned yet."}</p>}
              {emps.length > 100 && <p className="py-2 text-center text-[11px] text-muted-foreground">Showing 100 of {emps.length} — search to narrow down</p>}
            </div>
          </Panel>
          <div className="space-y-5">
            <Panel icon={Users2} title="By department" description="Employees and monthly basic">
              {(ctx?.by_department ?? []).length
                ? <BarList rows={ctx!.by_department.slice(0, 10).map((d) => ({ label: strip(d.department), value: d.employees, hint: d.base ? formatMoney(d.base, cur, { compact: true }) : "no basic" }))} format={(x) => `${x}`} tone="bg-teal-500" />
                : <p className="py-4 text-center text-sm text-muted-foreground">—</p>}
            </Panel>
            <Panel icon={PlayCircle} title="Payroll runs" description={ctx?.slips?.n ? `${ctx.slips.n} slips · ${formatMoney(n(ctx.slips.net), cur, { compact: true })} net` : "No slips yet"}>
              {(ctx?.recent_runs ?? []).length ? (
                <ul className="divide-y divide-border">
                  {ctx!.recent_runs!.map((r) => (
                    <li key={r.payroll_entry}><Link to={`/payroll/entries/${encodeURIComponent(r.payroll_entry)}`} className="flex items-center justify-between py-2 text-sm hover:text-primary">
                      <span><span className="font-medium">{r.payroll_entry}</span><span className="block text-[11px] text-muted-foreground">{formatDate(r.start_date)} – {formatDate(r.end_date)} · {r.slips} slips</span></span>
                      <span className="tabular-nums">{formatMoney(r.net, cur, { compact: true })}</span>
                    </Link></li>
                  ))}
                </ul>
              ) : <p className="py-4 text-center text-sm text-muted-foreground">Not used in a payroll run yet.</p>}
            </Panel>
          </div>
        </div>
      )}

      <div className="sticky bottom-0 z-30 -mx-3 border-t border-border bg-background/90 backdrop-blur sm:-mx-5 lg:-mx-6 dark:border-white/10">
        <div className="flex flex-wrap items-center gap-2 px-6 py-3">
          <span className="text-xs text-muted-foreground">
            {isNew ? "Name it, add the earnings and deductions, then save" : dirty ? "Unsaved changes" : docstatus === 0 ? "Draft — submit it to assign employees" : docstatus === 1 ? `${state} · ${(ctx?.assigned ?? 0).toLocaleString()} employees` : "Cancelled"}
          </span>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            {!isNew && <Button variant="ghost" size="sm" onClick={() => window.open(`/desk/salary-structure/${encodeURIComponent(name!)}`, "_blank")}><ExternalLink className="h-4 w-4" /> Desk</Button>}
            {!isNew && <Button variant="outline" onClick={() => navigate(`/payroll/salary-structures/new?copy=${encodeURIComponent(name!)}`)}><Copy className="h-4 w-4" /> Duplicate</Button>}
            {docstatus === 0 && !isNew && <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setConfirm("delete")}><Trash2 className="h-4 w-4" /> Delete</Button>}
            {docstatus === 1 && <Button variant="outline" loading={busy === "toggle"} onClick={() => setConfirm("toggle")}><Power className="h-4 w-4" /> {doc?.is_active === "Yes" ? "Deactivate" : "Activate"}</Button>}
            {docstatus === 1 && <Button variant="danger" loading={busy === "cancel"} onClick={() => setConfirm("cancel")}><Ban className="h-4 w-4" /> Cancel</Button>}
            {(editable || (docstatus === 1 && dirty)) && <Button variant={isNew ? "create" : "save"} onClick={() => void save()} loading={busy === "save"} disabled={!isNew && !dirty}>{isNew ? "Save draft" : "Save"}</Button>}
            {docstatus === 0 && !isNew && <Button variant="submit" loading={busy === "submit"} onClick={() => setConfirm("submit")}><Send className="h-4 w-4" /> Submit</Button>}
          </div>
        </div>
      </div>

      <ConfirmDialog open={confirm === "submit"} onClose={() => setConfirm(null)} onConfirm={() => void submit()} title="Submit this salary structure?"
        description={`${earnings.length} earnings and ${deductions.length} deductions. After submitting, components and formulas are locked; employees can then be assigned to it.`} confirmLabel="Submit" />
      <ConfirmDialog open={confirm === "toggle"} onClose={() => setConfirm(null)} onConfirm={() => void toggleActive()}
        title={doc?.is_active === "Yes" ? "Deactivate this structure?" : "Activate this structure?"}
        description={doc?.is_active === "Yes" ? "It can no longer be chosen for new assignments. Existing assignments and slips are not changed." : "It can be chosen for new assignments again."} confirmLabel={doc?.is_active === "Yes" ? "Deactivate" : "Activate"} />
      <ConfirmDialog open={confirm === "cancel"} onClose={() => setConfirm(null)} destructive onConfirm={() => void cancel()} title="Cancel this salary structure?"
        description={ctx?.assigned ? `${ctx.assigned} employees are assigned to it — HRMS will refuse until their assignments are cancelled. Deactivate it instead to stop new use.` : "It is cancelled and can no longer be assigned."} confirmLabel="Cancel structure" />
      <ConfirmDialog open={confirm === "delete"} onClose={() => setConfirm(null)} destructive onConfirm={() => void remove()} title="Delete this draft?" description="This cannot be undone." confirmLabel="Delete" />
    </div>
  );
}
