/** /hr/expense-claims/new and /hr/expense-claims/:name — an expense claim on a full page: who and which approver, the
 * expense lines, open advances to adjust, the approval workflow ("Expense Claim Approval": Send for Approval →
 * Approve / Reject / Send Back → Cancel) and reimbursing in one step. Backend: baogee_textile.expenses + HRMS. */
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import useSWR from "swr";
import toast from "react-hot-toast";
import { Banknote, CheckCircle2, CornerUpLeft, FileText, Plus, Receipt, Send, Trash2, UserRound, Wallet, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FrappeForm } from "@/components/forms/frappe-form";
import type { FormFieldMeta } from "@/components/forms/field-primitives";
import { FormHero, HeroChip, Panel } from "@/components/hr/form-kit";
import { useDocList, useDocMutations, useDocument, type Doc } from "@/hooks/useDoc";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError, postCall } from "@/services/frappe";
import { cn } from "@/utils/cn";
import { formatMoney } from "@/utils/currency";
import { formatDate, todayISO } from "@/utils/dates";
import { Stat, Stepper } from "./EmployeeAdvanceFormPage";

const M = "baogee_textile.expenses";
const n = (v: unknown) => Number(v) || 0;
let seq = 0;
const key = () => `r${++seq}`;

interface Line { _k: string; expense_date: string; expense_type: string; description: string; amount: number | string; sanctioned_amount: number | string; touched?: boolean }
interface Adv { employee_advance: string; posting_date: string; advance_paid: number; unclaimed_amount: number; allocated_amount: number; purpose?: string; [k: string]: unknown }
interface Defaults { employee_name?: string; department?: string; company?: string; expense_approver?: string; approvers: { value: string; label: string }[]; payable_account?: string; cost_center?: string; currency?: string }
interface Transition { action: string; next_state: string }

const WHO: FormFieldMeta[] = [
  { fieldname: "employee", label: "Employee", fieldtype: "Link", options: "Employee", reqd: true },
  { fieldname: "employee_name", label: "Employee Name", fieldtype: "Data", read_only: true },
  { fieldname: "department", label: "Department", fieldtype: "Link", options: "Department", read_only: true },
  { fieldname: "posting_date", label: "Posting Date", fieldtype: "Date", reqd: true },
];
const ACCOUNTS: FormFieldMeta[] = [
  { fieldname: "payable_account", label: "Payable Account", fieldtype: "Link", options: "Account", reqd: true },
  { fieldname: "cost_center", label: "Cost Center", fieldtype: "Link", options: "Cost Center", reqd: true },
];
const STATE_TONE: Record<string, string> = {
  Draft: "bg-slate-500/15 text-slate-700 dark:text-slate-300", "Pending Approval": "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  Approved: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", Rejected: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  Cancelled: "bg-rose-500/15 text-rose-700 dark:text-rose-300", Paid: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
  Unpaid: "bg-amber-500/15 text-amber-700 dark:text-amber-300", "Partially Paid": "bg-amber-500/15 text-amber-700 dark:text-amber-300",
};
const ACTION_LOOK: Record<string, { variant: "create" | "submit" | "danger" | "outline"; icon: typeof Send }> = {
  "Send for Approval": { variant: "create", icon: Send }, Approve: { variant: "submit", icon: CheckCircle2 },
  Reject: { variant: "danger", icon: XCircle }, "Send Back": { variant: "outline", icon: CornerUpLeft }, Cancel: { variant: "danger", icon: XCircle },
};

const toLines = (rows: Doc[] | undefined): Line[] => (rows ?? []).map((r) => ({
  _k: key(), expense_date: String(r.expense_date ?? ""), expense_type: String(r.expense_type ?? ""), description: String(r.description ?? ""),
  amount: n(r.amount), sanctioned_amount: n(r.sanctioned_amount), touched: n(r.sanctioned_amount) !== n(r.amount),
}));
const blankLine = (): Line => ({ _k: key(), expense_date: todayISO(), expense_type: "", description: "", amount: "", sanctioned_amount: "" });

export default function ExpenseClaimFormPage() {
  const { name: routeName } = useParams();
  const isNew = !routeName || routeName === "new";
  const name = isNew ? undefined : decodeURIComponent(routeName);
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const { company } = useCompanyContext();
  const { data: doc, isLoading, error, mutate } = useDocument("Expense Claim", name);
  const { createDoc, updateDoc, deleteDoc } = useDocMutations("Expense Claim");
  const { data: types } = useDocList("Expense Claim Type", { fields: ["name"], limit: 200, orderBy: { field: "name", order: "asc" } });

  const [v, setV] = useState<Doc>({});
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [advances, setAdvances] = useState<Adv[]>([]);
  const [defs, setDefs] = useState<Defaults | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | string>(null);
  const [payMode, setPayMode] = useState("Cash");

  const loadDefaults = async (employee?: string, comp?: string, fill = true) => {
    const d = await getCall<Defaults>(`${M}.claim_defaults`, { employee, company: comp });
    setDefs(d);
    if (!fill) return;
    setV((x) => ({
      ...x, employee_name: d.employee_name ?? x.employee_name, department: d.department ?? "", company: d.company || x.company,
      expense_approver: x.expense_approver || d.expense_approver || "", payable_account: x.payable_account || d.payable_account || "",
      cost_center: x.cost_center || d.cost_center || "", currency: x.currency || d.currency || "PKR",
    }));
    if (employee && (d.company || comp)) {
      const adv = await getCall<Adv[]>(`${M}.claim_advances`, { employee, company: d.company || comp, currency: d.currency });
      setAdvances(adv ?? []);
    }
  };

  useEffect(() => {
    if (isNew) {
      const emp = search.get("employee") || "";
      setV({ company, posting_date: todayISO(), employee: emp, approval_status: "Draft", currency: "PKR" });
      setLines([blankLine()]);
      setAdvances([]);
      void loadDefaults(emp || undefined, company ?? undefined);
    } else if (doc) {
      setV({ ...doc });
      setLines(toLines(doc.expenses as Doc[]));
      setAdvances(((doc.advances as Doc[]) ?? []).map((a) => ({ ...(a as Adv) })));
      void loadDefaults(undefined, String(doc.company ?? ""), false);
    }
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNew, doc, company]);

  const docstatus = isNew ? 0 : n(doc?.docstatus);
  const state = isNew ? "New" : String(doc?.workflow_state || (docstatus === 1 ? doc?.approval_status : "Draft"));
  const editable = docstatus === 0 && (isNew || state === "Draft" || state === "Pending Approval");
  const cur = String(v.currency || "PKR");
  const money = (x: unknown) => formatMoney(n(x), cur);

  const { data: transitions, mutate: reloadTransitions } = useSWR<Transition[]>(
    name && doc ? ["wf", name, String(doc.modified)] : null,
    () => postCall<Transition[]>("baogee_textile.react_ui.workflow_transitions", { doc: JSON.stringify(doc) }),
  );
  const actions = useMemo(() => [...new Map((transitions ?? []).map((t) => [t.action, t])).values()], [transitions]);
  const { data: payments, mutate: reloadPayments } = useSWR(name && docstatus === 1 ? ["claim-pay", name] : null,
    () => getCall<{ name: string; posting_date: string; mode_of_payment?: string; amount: number }[]>(`${M}.claim_payments`, { claim: name }));

  const set = (field: string, value: unknown) => {
    setV((x) => ({ ...x, [field]: value }));
    setErrors((e) => { const { [field]: _, ...rest } = e; return rest; });
    setDirty(true);
    if (field === "employee" && value) { setAdvances([]); void loadDefaults(String(value), String(v.company || company || "")); }
  };
  const editLine = (k: string, patch: Partial<Line>) => {
    setLines((ls) => ls.map((l) => {
      if (l._k !== k) return l;
      const next = { ...l, ...patch };
      if ("amount" in patch && !l.touched) next.sanctioned_amount = patch.amount ?? "";  // sanctioned follows the claim until edited
      if ("sanctioned_amount" in patch) next.touched = true;
      return next;
    }));
    setDirty(true);
  };

  const claimed = lines.reduce((s, l) => s + n(l.amount), 0);
  const sanctioned = lines.reduce((s, l) => s + n(l.sanctioned_amount), 0);
  const advanceTotal = advances.reduce((s, a) => s + n(a.allocated_amount), 0);
  const toPay = isNew || docstatus === 0 ? Math.max(0, sanctioned - advanceTotal) : n(doc?.grand_total);
  const reimbursed = n(doc?.total_amount_reimbursed);
  const status = String(doc?.status ?? "Draft");

  const validate = () => {
    const errs: Record<string, string> = {};
    if (!v.employee) errs.employee = "Employee is required";
    if (!v.posting_date) errs.posting_date = "Posting date is required";
    if (!v.expense_approver) errs.expense_approver = "Choose the expense approver";
    if (!v.payable_account) errs.payable_account = "Payable account is required";
    if (!v.cost_center) errs.cost_center = "Cost center is required";
    setErrors(errs);
    const bad = lines.find((l) => !l.expense_type || !l.expense_date || n(l.amount) <= 0);
    if (!lines.length) { toast.error("Add at least one expense."); return false; }
    if (bad) { toast.error("Every expense needs a date, a type and an amount."); return false; }
    if (lines.some((l) => n(l.sanctioned_amount) > n(l.amount))) { toast.error("Sanctioned cannot be more than the amount claimed."); return false; }
    if (advanceTotal > sanctioned) { toast.error("Advances adjusted cannot be more than the sanctioned total."); return false; }
    if (Object.keys(errs).length) toast.error("Please fill in the highlighted fields");
    return !Object.keys(errs).length;
  };

  const payload = (): Doc => ({
    employee: v.employee, company: v.company || company, posting_date: v.posting_date, expense_approver: v.expense_approver,
    payable_account: v.payable_account, cost_center: v.cost_center, currency: v.currency || "PKR", exchange_rate: v.exchange_rate || 1,
    remark: v.remark || null,
    expenses: lines.map((l) => ({ expense_date: l.expense_date, expense_type: l.expense_type, description: l.description || l.expense_type,
      amount: n(l.amount), sanctioned_amount: n(l.sanctioned_amount), cost_center: v.cost_center })),
    advances: advances.filter((a) => n(a.allocated_amount) > 0).map(({ name: _n, parent: _p, idx: _i, purpose: _pp, ...a }) => a),
  });

  const save = async (): Promise<string | undefined> => {
    if (!validate()) return undefined;
    setBusy("save");
    try {
      if (isNew) {
        const created = await createDoc(payload());
        toast.success("Expense claim saved");
        notifyDataChanged();
        setDirty(false);
        navigate(`/hr/expense-claims/${encodeURIComponent(created.name)}`, { replace: true });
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

  const runAction = async (action: string) => {
    setConfirm(null);
    if (dirty && editable) { const ok = await save(); if (!ok) return; }
    setBusy(action);
    try {
      const fresh = await postCall<Doc>("frappe.client.get", { doctype: "Expense Claim", name });
      await postCall("frappe.model.workflow.apply_workflow", { doc: JSON.stringify(fresh), action });
      toast.success(`${action}: done`);
      notifyDataChanged();
      await Promise.all([mutate(), reloadTransitions(), reloadPayments()]);
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy(null);
    }
  };

  const reimburse = async () => {
    setBusy("pay");
    try {
      const r = await postCall<{ payment_entry: string; amount: number }>(`${M}.reimburse`, { claim: name, mode_of_payment: payMode });
      toast.success(`Reimbursed ${money(r.amount)} (${r.payment_entry})`);
      notifyDataChanged();
      await Promise.all([mutate(), reloadPayments()]);
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setConfirm(null);
    try { await deleteDoc(name!); toast.success("Draft deleted"); notifyDataChanged(); navigate("/hr/expense-claims"); }
    catch (e) { toast.error(humanizeError(e)); }
  };

  if (!isNew && isLoading) return <div className="surface h-64 animate-pulse rounded-3xl" />;
  if (!isNew && (error || !doc)) return <div className="surface rounded-2xl p-6 text-sm text-destructive">{error ? humanizeError(error) : "Not found"}</div>;

  const approverLabel = defs?.approvers.find((a) => a.value === v.expense_approver)?.label ?? v.expense_approver;
  const steps = [
    { label: "Claim", done: !isNew, hint: isNew ? "Fill in and save" : formatDate(v.posting_date) },
    { label: "Sent for approval", done: ["Pending Approval", "Approved", "Rejected"].includes(state), hint: approverLabel ? `to ${approverLabel}` : undefined },
    { label: state === "Rejected" ? "Rejected" : "Approved", done: state === "Approved" || state === "Rejected", hint: docstatus === 1 ? formatDate(String(doc?.modified ?? "").slice(0, 10)) : undefined },
    { label: "Reimbursed", done: status === "Paid", hint: state === "Approved" ? `${money(reimbursed)} of ${money(toPay + reimbursed > 0 ? n(doc?.grand_total) : 0)}` : undefined },
  ];

  return (
    <div className="space-y-6 pb-4">
      <FormHero backTo="/hr/expense-claims" backLabel="Back to expense claims" icon={Receipt} hue="amber" kicker="Expense Claim"
        title={isNew ? "New expense claim" : `${v.employee_name || v.employee} · ${name}`}
        chips={<>
          <HeroChip tone={cn("font-medium", STATE_TONE[state] ?? "border border-border bg-background/60")}>{state}</HeroChip>
          {docstatus === 1 && state === "Approved" && <HeroChip tone={cn("font-medium", STATE_TONE[status] ?? "")}>{status}</HeroChip>}
          {v.department && <HeroChip>{String(v.department).replace(/ - [A-Z0-9]+$/, "")}</HeroChip>}
        </>}
        figures={[
          { label: "Claimed", value: money(claimed) },
          { label: "Sanctioned", value: money(sanctioned), tone: "text-emerald-600" },
          ...(advanceTotal ? [{ label: "From advances", value: money(advanceTotal), tone: "text-sky-600" }] : []),
          { label: status === "Paid" ? "Paid" : "To pay", value: money(status === "Paid" ? reimbursed : toPay), tone: "text-amber-600" },
        ]} />

      {!isNew && state !== "Cancelled" && <Stepper steps={steps} />}

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel icon={UserRound} title="Who" description="The employee who paid, and who approves" className="xl:col-span-2">
          <fieldset disabled={!editable} className="form-flat"><FrappeForm fields={WHO} values={v} onChange={set} errors={errors} /></fieldset>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Expense Approver <span className="text-destructive">*</span></span>
              <Select value={String(v.expense_approver ?? "")} disabled={!editable} onChange={(e) => set("expense_approver", e.target.value)} aria-label="Expense approver">
                <option value="">Select approver</option>
                {(defs?.approvers ?? []).map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                {v.expense_approver && !defs?.approvers.some((a) => a.value === v.expense_approver) && <option value={String(v.expense_approver)}>{String(v.expense_approver)}</option>}
              </Select>
              {errors.expense_approver && <span className="text-[11px] text-destructive">{errors.expense_approver}</span>}
              <span className="block text-[11px] text-muted-foreground">Users with the Expense Approver or HR Manager role</span>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Remark</span>
              <Input value={String(v.remark ?? "")} disabled={!editable} onChange={(e) => set("remark", e.target.value)} placeholder="Optional note" />
            </label>
          </div>
        </Panel>
        <Panel icon={Wallet} title="Accounts" description="Where the claim is booked">
          <fieldset disabled={!editable} className="form-flat form-single"><FrappeForm fields={ACCOUNTS} values={v} onChange={set} errors={errors} /></fieldset>
        </Panel>
      </div>

      <section className="surface rounded-2xl">
        <header className="flex items-center gap-3 border-b px-5 py-4 dark:border-white/10">
          <FileText className="h-5 w-5 text-primary" />
          <div className="flex-1"><h2 className="text-sm font-semibold">Expenses</h2><p className="text-xs text-muted-foreground">Sanctioned follows the amount until the approver changes it</p></div>
          {editable && <Button variant="outline" size="sm" onClick={() => { setLines((ls) => [...ls, blankLine()]); setDirty(true); }}><Plus className="h-4 w-4" /> Add expense</Button>}
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="w-10 px-3 py-2.5 text-start font-medium">#</th>
                <th className="px-3 py-2.5 text-start font-medium">Date</th>
                <th className="px-3 py-2.5 text-start font-medium">Type</th>
                <th className="px-3 py-2.5 text-start font-medium">Description</th>
                <th className="px-3 py-2.5 text-end font-medium">Amount</th>
                <th className="px-3 py-2.5 text-end font-medium">Sanctioned</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l._k} className="border-t dark:border-white/5">
                  <td className="px-3 py-1.5 text-muted-foreground">{i + 1}</td>
                  <td className="px-3 py-1.5"><Input type="date" className="h-8 w-40" disabled={!editable} value={l.expense_date} onChange={(e) => editLine(l._k, { expense_date: e.target.value })} /></td>
                  <td className="px-3 py-1.5">
                    <Select value={l.expense_type} disabled={!editable} onChange={(e) => editLine(l._k, { expense_type: e.target.value })} aria-label="Expense type">
                      <option value="">Select type</option>
                      {(types ?? []).map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
                    </Select>
                  </td>
                  <td className="px-3 py-1.5"><Input className="h-8" disabled={!editable} value={l.description} placeholder="What it was for" onChange={(e) => editLine(l._k, { description: e.target.value })} /></td>
                  <td className="px-3 py-1.5"><Input type="number" min={0} className="h-8 w-32 text-end" disabled={!editable} value={l.amount} onChange={(e) => editLine(l._k, { amount: e.target.value })} /></td>
                  <td className="px-3 py-1.5"><Input type="number" min={0} className="h-8 w-32 text-end" disabled={!editable} value={l.sanctioned_amount} onChange={(e) => editLine(l._k, { sanctioned_amount: e.target.value })} /></td>
                  <td className="px-2 py-1.5">{editable && lines.length > 1 && (
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" aria-label="Remove" onClick={() => { setLines((ls) => ls.filter((x) => x._k !== l._k)); setDirty(true); }}><Trash2 className="h-4 w-4" /></Button>
                  )}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t bg-muted/30 font-semibold dark:border-white/10">
              <tr><td colSpan={4} className="px-3 py-2.5 text-end text-xs text-muted-foreground">Total</td>
                <td className="px-3 py-2.5 text-end tabular-nums">{money(claimed)}</td><td className="px-3 py-2.5 text-end tabular-nums text-emerald-600">{money(sanctioned)}</td><td /></tr>
            </tfoot>
          </table>
        </div>
      </section>

      {(advances.length > 0 || n(doc?.total_advance_amount) > 0) && (
        <Panel icon={Banknote} title="Adjust against advances" description="Paid advances of this employee; the adjusted part is not paid again">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground"><tr>
                <th className="py-2 text-start font-medium">Advance</th><th className="py-2 text-start font-medium">Date</th><th className="py-2 text-start font-medium">Purpose</th>
                <th className="py-2 text-end font-medium">Paid</th><th className="py-2 text-end font-medium">Unclaimed</th><th className="py-2 text-end font-medium">Adjust now</th>
              </tr></thead>
              <tbody>
                {advances.map((a, i) => (
                  <tr key={a.employee_advance + i} className="border-t dark:border-white/5">
                    <td className="py-1.5"><Link className="text-primary hover:underline" to={`/hr/advances/${encodeURIComponent(a.employee_advance)}`}>{a.employee_advance}</Link></td>
                    <td className="py-1.5">{formatDate(a.posting_date)}</td>
                    <td className="max-w-[240px] truncate py-1.5 text-muted-foreground">{a.purpose ?? ""}</td>
                    <td className="py-1.5 text-end tabular-nums">{money(a.advance_paid)}</td>
                    <td className="py-1.5 text-end tabular-nums">{money(a.unclaimed_amount)}</td>
                    <td className="py-1.5 text-end"><Input type="number" min={0} max={a.unclaimed_amount} className="ms-auto h-8 w-32 text-end" disabled={!editable}
                      value={a.allocated_amount} onChange={(e) => { const val = Math.min(n(e.target.value), n(a.unclaimed_amount)); setAdvances((xs) => xs.map((x, j) => (j === i ? { ...x, allocated_amount: val } : x))); setDirty(true); }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {docstatus === 1 && (payments?.length ?? 0) > 0 && (
        <Panel icon={Banknote} title="Payments" description="Payment Entries against this claim">
          <div className="grid gap-3 sm:grid-cols-3">
            {payments!.map((p) => <Stat key={p.name} label={`${formatDate(p.posting_date)} · ${p.mode_of_payment ?? ""}`} value={money(p.amount)} hint={p.name} />)}
          </div>
        </Panel>
      )}

      <div className="sticky bottom-0 z-30 -mx-3 border-t border-border bg-background/90 backdrop-blur sm:-mx-5 lg:-mx-6 dark:border-white/10">
        <div className="flex flex-wrap items-center gap-2 px-6 py-3">
          <span className="text-xs text-muted-foreground">
            {isNew ? "Fill in and save the claim, then send it for approval"
              : dirty ? "Unsaved changes"
              : state === "Draft" ? "Draft — send it for approval when ready"
              : state === "Pending Approval" ? `Waiting for ${approverLabel || "the approver"}`
              : state === "Approved" ? (status === "Paid" ? "Approved and paid" : "Approved — ready to reimburse")
              : state}
          </span>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            {docstatus === 0 && !isNew && state === "Draft" && <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setConfirm("delete")}><Trash2 className="h-4 w-4" /> Delete</Button>}
            {editable && <Button variant="outline" onClick={() => void save()} loading={busy === "save"} disabled={!isNew && !dirty}>{isNew ? "Save claim" : "Save"}</Button>}
            {!isNew && actions.map((t) => {
              const look = ACTION_LOOK[t.action] ?? { variant: "outline" as const, icon: Send };
              const Icon = look.icon;
              return <Button key={t.action} variant={look.variant} loading={busy === t.action} onClick={() => setConfirm(t.action)}><Icon className="h-4 w-4" /> {t.action}</Button>;
            })}
            {state === "Approved" && docstatus === 1 && status !== "Paid" && n(doc?.grand_total) > 0 && (
              <>
                <select value={payMode} onChange={(e) => setPayMode(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm" aria-label="Mode of payment">
                  {["Cash", "Cheque", "Wire Transfer", "Bank Draft"].map((m) => <option key={m}>{m}</option>)}
                </select>
                <Button variant="create" onClick={() => void reimburse()} loading={busy === "pay"}><Banknote className="h-4 w-4" /> Reimburse {money(n(doc?.grand_total) - reimbursed)}</Button>
              </>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog open={confirm === "delete"} onClose={() => setConfirm(null)} destructive onConfirm={() => void remove()}
        title="Delete this draft claim?" description="This cannot be undone." confirmLabel="Delete" />
      <ConfirmDialog open={!!confirm && confirm !== "delete"} onClose={() => setConfirm(null)} onConfirm={() => void runAction(confirm!)}
        destructive={confirm === "Reject" || confirm === "Cancel"}
        title={`${confirm} this claim?`}
        description={
          confirm === "Send for Approval" ? `It goes to ${approverLabel || "the approver"} for a decision; you can no longer change it unless it is sent back.`
          : confirm === "Approve" ? `${money(sanctioned)} sanctioned${advanceTotal ? `, ${money(advanceTotal)} from advances` : ""}. The claim is submitted and booked; then reimburse it.`
          : confirm === "Reject" ? "The claim is submitted as Rejected; nothing is paid."
          : confirm === "Send Back" ? "It returns to Draft so the employee's claim can be corrected."
          : confirm === "Cancel" ? "Cancels the claim and its accounting entries. A paid claim needs its payment cancelled first."
          : ""}
        confirmLabel={confirm ?? ""} />
    </div>
  );
}
