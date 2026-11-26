/** /payroll/salary-components — salary components in two sections, Earnings and Deductions: each component's abbreviation,
 * rules (payment days, tax, statistical, formula), the structures that use it and what it paid on slips in the last
 * 90 days; add / edit / disable / delete in a dialog. Backend: baogee_textile.structure_tools.components_overview. */
import { useMemo, useState } from "react";
import useSWR from "swr";
import toast from "react-hot-toast";
import { Coins, Edit3, MinusCircle, PlusCircle, Search, Sigma, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FrappeForm } from "@/components/forms/frappe-form";
import type { FormFieldMeta } from "@/components/forms/field-primitives";
import { useDocMutations } from "@/hooks/useDoc";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError } from "@/services/frappe";
import { formatMoney } from "@/utils/currency";
import { cn } from "@/utils/cn";

export interface Component {
  name: string; salary_component_abbr: string; type: "Earning" | "Deduction"; description?: string; disabled: number; depends_on_payment_days: number;
  is_tax_applicable: number; statistical_component: number; do_not_include_in_total: number; amount_based_on_formula: number; formula?: string;
  condition?: string; amount?: number; remove_if_zero_valued: number; round_to_the_nearest_integer: number; is_income_tax_component?: number;
  variable_based_on_taxable_salary?: number; structures: number; structure_names: string; slips_90d: number; amount_90d: number;
}

const FIELDS = (type: string, isNew: boolean): FormFieldMeta[] => [
  { fieldname: "salary_component", label: "Component Name", fieldtype: "Data", reqd: true, read_only: !isNew },
  { fieldname: "salary_component_abbr", label: "Abbreviation (used in formulas)", fieldtype: "Data", reqd: true },
  { fieldname: "type", label: "Type", fieldtype: "Select", options: "Earning\nDeduction", reqd: true },
  { fieldname: "cb1", fieldtype: "Column Break" },
  { fieldname: "description", label: "Description", fieldtype: "Text" },
  { fieldname: "sb1", label: "Rules", fieldtype: "Section Break" },
  { fieldname: "depends_on_payment_days", label: "Depends on payment days (pro-rata for absence)", fieldtype: "Check" },
  { fieldname: "is_tax_applicable", label: type === "Deduction" ? "Is income tax component" : "Taxable", fieldtype: "Check" },
  { fieldname: "statistical_component", label: "Statistical only (shown, not paid)", fieldtype: "Check" },
  { fieldname: "cb2", fieldtype: "Column Break" },
  { fieldname: "do_not_include_in_total", label: "Do not include in total", fieldtype: "Check" },
  { fieldname: "remove_if_zero_valued", label: "Hide on slip when zero", fieldtype: "Check" },
  { fieldname: "round_to_the_nearest_integer", label: "Round to nearest rupee", fieldtype: "Check" },
  { fieldname: "disabled", label: "Disabled", fieldtype: "Check" },
  { fieldname: "sb2", label: "Default amount (copied into new structures)", fieldtype: "Section Break" },
  { fieldname: "amount_based_on_formula", label: "Amount based on formula", fieldtype: "Check" },
  { fieldname: "amount", label: "Fixed amount", fieldtype: "Currency" },
  { fieldname: "cb3", fieldtype: "Column Break" },
  { fieldname: "formula", label: "Formula, e.g. B * 0.10", fieldtype: "Text" },
  { fieldname: "condition", label: "Condition, e.g. payment_days > 0", fieldtype: "Data" },
];

function Flag({ on, children, tone }: { on: unknown; children: string; tone: string }) {
  if (!Number(on)) return null;
  return <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", tone)}>{children}</span>;
}

function ComponentCard({ c, onEdit }: { c: Component; onEdit: () => void }) {
  const earn = c.type === "Earning";
  return (
    <button type="button" onClick={onEdit} className={cn("group relative w-full overflow-hidden rounded-2xl border bg-card p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md",
      c.disabled ? "opacity-60" : "", earn ? "border-emerald-500/20 hover:border-emerald-500/50" : "border-rose-500/20 hover:border-rose-500/50")}>
      <span className={cn("absolute inset-y-0 left-0 w-1", earn ? "bg-emerald-500" : "bg-rose-500")} />
      <div className="flex items-start gap-3">
        <span className={cn("flex h-11 min-w-11 items-center justify-center rounded-xl px-2 font-mono text-xs font-bold", earn ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/10 text-rose-700 dark:text-rose-300")}>
          {c.salary_component_abbr || "—"}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 truncate font-semibold">{c.name}{c.disabled ? <span className="rounded bg-muted px-1.5 text-[10px] font-normal text-muted-foreground">Disabled</span> : null}</p>
          <p className="line-clamp-1 text-xs text-muted-foreground">{c.description || "No description"}</p>
        </div>
        <Edit3 className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100" />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Flag on={c.depends_on_payment_days} tone="bg-sky-500/10 text-sky-700 dark:text-sky-300">Pro-rata days</Flag>
        <Flag on={c.is_tax_applicable} tone="bg-violet-500/10 text-violet-700 dark:text-violet-300">{earn ? "Taxable" : "Income tax"}</Flag>
        <Flag on={c.statistical_component} tone="bg-slate-500/10 text-slate-700 dark:text-slate-300">Statistical</Flag>
        <Flag on={c.do_not_include_in_total} tone="bg-amber-500/10 text-amber-700 dark:text-amber-300">Not in total</Flag>
        <Flag on={c.amount_based_on_formula} tone="bg-teal-500/10 text-teal-700 dark:text-teal-300">Formula</Flag>
      </div>
      {c.amount_based_on_formula && c.formula ? <p className="mt-2 truncate rounded-lg bg-muted/50 px-2 py-1 font-mono text-[11px]">{c.formula}</p> : null}
      <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
        <span title={c.structure_names}>{c.structures ? `In ${c.structures} structure${c.structures > 1 ? "s" : ""}` : "Not in any structure"}</span>
        <span className="tabular-nums">{c.slips_90d ? <><b className="text-foreground">{formatMoney(c.amount_90d, "PKR", { compact: true })}</b> · {c.slips_90d} slips / 90 d</> : "No slips in 90 days"}</span>
      </div>
    </button>
  );
}

export default function SalaryComponentsPage() {
  const { data, isLoading, mutate } = useSWR<Component[]>(["components-overview"], () => getCall<Component[]>("baogee_textile.structure_tools.components_overview"));
  const { createDoc, updateDoc, deleteDoc } = useDocMutations("Salary Component");
  const [q, setQ] = useState("");
  const [showDisabled, setShowDisabled] = useState(false);
  const [edit, setEdit] = useState<null | { isNew: boolean; values: Record<string, any> }>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  const list = useMemo(() => (data ?? []).filter((c) => (showDisabled || !c.disabled) && (!q || `${c.name} ${c.salary_component_abbr} ${c.description ?? ""}`.toLowerCase().includes(q.toLowerCase()))), [data, q, showDisabled]);
  const earnings = list.filter((c) => c.type === "Earning");
  const deductions = list.filter((c) => c.type === "Deduction");
  const sum = (xs: Component[]) => xs.reduce((s, c) => s + (c.amount_90d || 0), 0);

  const open = (c?: Component, type?: string) => setEdit(c
    ? { isNew: false, values: { ...c, salary_component: c.name } }
    : { isNew: true, values: { type: type ?? "Earning", remove_if_zero_valued: 1, depends_on_payment_days: type === "Earning" ? 1 : 0 } });

  const save = async () => {
    if (!edit) return;
    const v = edit.values;
    if (!v.salary_component || !v.salary_component_abbr || !v.type) return toast.error("Name, abbreviation and type are required");
    if (v.amount_based_on_formula && !String(v.formula ?? "").trim()) return toast.error("Write the formula, or untick Amount based on formula");
    const payload = {
      salary_component: v.salary_component, salary_component_abbr: String(v.salary_component_abbr).trim(), type: v.type, description: v.description || null,
      depends_on_payment_days: v.depends_on_payment_days ? 1 : 0, is_tax_applicable: v.is_tax_applicable ? 1 : 0, statistical_component: v.statistical_component ? 1 : 0,
      do_not_include_in_total: v.do_not_include_in_total ? 1 : 0, remove_if_zero_valued: v.remove_if_zero_valued ? 1 : 0,
      round_to_the_nearest_integer: v.round_to_the_nearest_integer ? 1 : 0, disabled: v.disabled ? 1 : 0,
      amount_based_on_formula: v.amount_based_on_formula ? 1 : 0, formula: v.amount_based_on_formula ? v.formula : null, amount: v.amount_based_on_formula ? 0 : Number(v.amount) || 0,
      condition: v.condition || null,
    };
    setSaving(true);
    try {
      if (edit.isNew) await createDoc(payload); else await updateDoc(v.name, payload);
      toast.success(edit.isNew ? "Component added" : "Component saved");
      notifyDataChanged();
      setEdit(null);
      await mutate();
    } catch (e) { toast.error(humanizeError(e)); } finally { setSaving(false); }
  };
  const remove = async () => {
    setConfirmDel(false);
    try { await deleteDoc(edit!.values.name); toast.success("Component deleted"); setEdit(null); await mutate(); }
    catch (e) { toast.error(humanizeError(e)); }
  };

  const section = (title: string, rows: Component[], earn: boolean) => (
    <section className={cn("surface overflow-hidden rounded-2xl", earn ? "ring-1 ring-emerald-500/15" : "ring-1 ring-rose-500/15")}>
      <header className={cn("flex items-center gap-3 border-b px-5 py-4 dark:border-white/10", earn ? "bg-emerald-500/5" : "bg-rose-500/5")}>
        <span className={cn("flex h-10 w-10 items-center justify-center rounded-xl text-white shadow-md", earn ? "bg-gradient-to-b from-emerald-500 to-emerald-600" : "bg-gradient-to-b from-rose-500 to-rose-600")}>
          {earn ? <PlusCircle className="h-5 w-5" /> : <MinusCircle className="h-5 w-5" />}
        </span>
        <div className="flex-1">
          <h2 className="font-semibold">{title} <span className="ml-1 rounded-full bg-muted px-2 text-xs font-normal tabular-nums text-muted-foreground">{rows.length}</span></h2>
          <p className="text-xs text-muted-foreground">{earn ? "Added to gross pay" : "Taken from gross pay"}{sum(rows) ? ` · ${formatMoney(sum(rows), "PKR", { compact: true })} on slips in the last 90 days` : ""}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => open(undefined, earn ? "Earning" : "Deduction")}><PlusCircle className="h-4 w-4" /> Add {earn ? "earning" : "deduction"}</Button>
      </header>
      <div className="grid gap-3 p-4 sm:grid-cols-2">
        {isLoading && !data ? Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-36 animate-pulse rounded-2xl bg-muted" />)
          : rows.map((c) => <ComponentCard key={c.name} c={c} onEdit={() => open(c)} />)}
        {!isLoading && !rows.length && <p className="py-10 text-center text-sm text-muted-foreground sm:col-span-2">No {earn ? "earnings" : "deductions"}{q ? ` match “${q}”` : " yet"}.</p>}
      </div>
    </section>
  );

  const ev = edit?.values ?? {};
  return (
    <div className="space-y-5">
      <PageHeader title="Salary Components" subtitle="The earnings and deductions salary structures and slips are built from" icon={<Coins className="h-5 w-5" />}
        actions={<Button variant="create" size="sm" onClick={() => open()}><PlusCircle className="h-4 w-4" /> New Component</Button>} />
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or abbreviation…" className="w-72 pl-8" /></div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" className="h-4 w-4" checked={showDisabled} onChange={(e) => setShowDisabled(e.target.checked)} /> Show disabled</label>
        <span className="ms-auto flex items-center gap-1.5 text-xs text-muted-foreground"><Sigma className="h-3.5 w-3.5" /> {(data ?? []).length} components · abbreviations are what formulas use</span>
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        {section("Earnings", earnings, true)}
        {section("Deductions", deductions, false)}
      </div>

      <Dialog open={!!edit} onClose={() => setEdit(null)} size="lg" title={edit?.isNew ? `New ${ev.type === "Deduction" ? "deduction" : "earning"}` : `${ev.name}`}
        description={edit?.isNew ? "A new salary component" : ev.structure_names ? `Used in: ${ev.structure_names}. Changing defaults here does not change existing structures.` : "Not used in any structure yet"}>
        {edit && <FrappeForm fields={FIELDS(String(ev.type), edit.isNew)} values={ev} onChange={(f, v) => setEdit((x) => x && ({ ...x, values: { ...x.values, [f]: v } }))} />}
        <div className="mt-5 flex items-center gap-2">
          {!edit?.isNew && <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setConfirmDel(true)} disabled={!!ev.structures}><Trash2 className="h-4 w-4" /> Delete</Button>}
          {!edit?.isNew && ev.structures ? <span className="text-[11px] text-muted-foreground">In use — disable it instead of deleting</span> : null}
          <div className="ms-auto flex gap-2">
            <Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button>
            <Button variant="save" onClick={() => void save()} loading={saving}>{edit?.isNew ? "Add component" : "Save"}</Button>
          </div>
        </div>
      </Dialog>
      <ConfirmDialog open={confirmDel} onClose={() => setConfirmDel(false)} destructive onConfirm={() => void remove()} title={`Delete ${ev.name}?`} description="This cannot be undone." confirmLabel="Delete" />
    </div>
  );
}
