/** Bulk Salary Structure Assignment in React: one salary structure for many employees from a date, with each
 * person's base and variable pay editable in the list. Same rules as the HRMS desk tool (backend: baogee_textile.bulk_tools). */
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { Copy, FileSignature, Filter, Search, UsersRound, Wand2 } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/hr/form-kit";
import {
  Field, LinkSelect, MoreFilters, RunProgress, RunResults, activeFilters, strip, useBatchRun, useSelection, type FilterRow,
} from "@/components/hr/bulk-tool-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError, postCall } from "@/services/frappe";
import { formatMoney } from "@/utils/currency";
import { formatDate, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";

const M = "baogee_textile.bulk_tools";
interface Row {
  employee: string; employee_name: string; grade?: string; base: number; variable: number | string;
  current_structure?: string | null; current_base?: number | null; department?: string; designation?: string; branch?: string;
}
interface Defaults { currency: string; company: string; payroll_frequency?: string; payroll_payable_account?: string; income_tax_slabs: string[] }
type Pay = { base: string; variable: string };

export default function BulkSalaryStructureAssignmentPage() {
  const { company } = useCompanyContext();
  const [urlParams] = useSearchParams();
  const [v, setV] = useState({
    salary_structure: urlParams.get("salary_structure") || "", from_date: todayISO(), income_tax_slab: "", payroll_payable_account: "",
    branch: "", department: "", designation: "", grade: "", employment_type: "",
  });
  const [defs, setDefs] = useState<Defaults | null>(null);
  const [more, setMore] = useState<FilterRow[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [pay, setPay] = useState<Record<string, Pay>>({});
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [bulk, setBulk] = useState<Pay>({ base: "", variable: "" });
  const [confirm, setConfirm] = useState(false);
  const [reload, setReload] = useState(0);
  const sel = useSelection();
  const runner = useBatchRun<{ employee: string; base: number; variable: number }>(`${M}.structure_assign`);
  const set = (k: keyof typeof v) => (val: string) => setV((s) => ({ ...s, [k]: val }));

  // structure → currency, payroll payable account and the tax slabs in that currency
  useEffect(() => {
    if (!v.salary_structure) { setDefs(null); return; }
    getCall<Defaults>(`${M}.structure_defaults`, { salary_structure: v.salary_structure, company })
      .then((d) => {
        setDefs(d);
        setV((s) => ({ ...s, payroll_payable_account: s.payroll_payable_account || d.payroll_payable_account || "",
          income_tax_slab: d.income_tax_slabs.includes(s.income_tax_slab) ? s.income_tax_slab : "" }));
      })
      .catch((e) => toast.error(humanizeError(e)));
  }, [v.salary_structure, company]);

  const values = useMemo(() => ({ ...v, company, currency: defs?.currency }), [v, company, defs?.currency]);
  const filters = activeFilters(more);
  const listKey = JSON.stringify([company, v.from_date, v.branch, v.department, v.designation, v.grade, v.employment_type, filters, reload]);

  useEffect(() => {
    if (!company || !v.from_date) { setRows([]); return; }
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      postCall<Row[]>(`${M}.structure_employees`, { values, filters })
        .then((r) => {
          if (!live) return;
          setRows(r ?? []);
          setPay(Object.fromEntries((r ?? []).map((x) => [x.employee, { base: x.base ? String(x.base) : "", variable: "" }])));
          sel.clear();
        })
        .catch((e) => live && toast.error(humanizeError(e)))
        .finally(() => live && setLoading(false));
    }, 350);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey]);

  const shown = rows.filter((r) => !search || `${r.employee} ${r.employee_name} ${r.department ?? ""} ${r.designation ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const shownKeys = shown.map((r) => r.employee);
  const allOn = shownKeys.length > 0 && shownKeys.every(sel.has);
  const picked = rows.filter((r) => sel.has(r.employee));
  const num = (s?: string) => Number(String(s ?? "").replace(/,/g, "")) || 0;
  const zeroBase = picked.filter((r) => !num(pay[r.employee]?.base));
  const total = picked.reduce((t, r) => t + num(pay[r.employee]?.base) + num(pay[r.employee]?.variable), 0);
  const names = Object.fromEntries(rows.map((r) => [r.employee, r.employee_name]));
  const cur = defs?.currency;

  const edit = (emp: string, k: keyof Pay, val: string) => {
    setPay((p) => ({ ...p, [emp]: { ...(p[emp] ?? { base: "", variable: "" }), [k]: val } }));
    if (!sel.has(emp) && val) sel.toggle(emp);
  };
  const applyToSelected = (k: keyof Pay) => {
    if (!picked.length) return toast.error("Tick the employees first");
    setPay((p) => { const n = { ...p }; picked.forEach((r) => { n[r.employee] = { ...(n[r.employee] ?? { base: "", variable: "" }), [k]: bulk[k] }; }); return n; });
  };
  const copyCurrent = () => {
    const with_ = picked.filter((r) => r.current_base);
    if (!with_.length) return toast.error("None of the selected employees has a current base to copy");
    setPay((p) => { const n = { ...p }; with_.forEach((r) => { n[r.employee] = { ...(n[r.employee] ?? { base: "", variable: "" }), base: String(r.current_base) }; }); return n; });
    toast.success(`Copied the current base for ${with_.length}`);
  };

  const missing = !v.salary_structure ? "Choose a salary structure" : !v.from_date ? "Choose the from date" : !company ? "Select a company at the top" : "";
  async function run() {
    setConfirm(false);
    const items = picked.map((r) => ({ employee: r.employee, base: num(pay[r.employee]?.base), variable: num(pay[r.employee]?.variable) }));
    const r = await runner.run(items, (batch) => ({ values, employees: batch }), (i) => i.employee);
    if (r.success.length) toast.success(`${r.success.length} salary structure assignment${r.success.length === 1 ? "" : "s"} created`);
    if (r.failure.length) toast.error(`${r.failure.length} not done — see the reasons`);
    notifyDataChanged();
    setReload((n) => n + 1);
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Bulk Salary Structure Assignment" icon={<FileSignature className="h-5 w-5" />}
        subtitle="Put many employees on a salary structure from a date, each with their own base and variable pay"
        actions={<Link to="/payroll/salary-structure-assignments"><Button variant="outline" size="sm">All assignments</Button></Link>} />

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel icon={FileSignature} title="Assignment details" description={company ? `Company: ${company}` : "Pick a company at the top first"}>
          <div className="grid gap-4 sm:grid-cols-2">
            <LinkSelect doctype="Salary Structure" label="Salary structure" required value={v.salary_structure} onChange={set("salary_structure")}
              filters={[["docstatus", "=", 1], ["is_active", "=", "Yes"], ...(company ? [["company", "=", company]] : [])]}
              hint={defs ? `${defs.currency}${defs.payroll_frequency ? ` · paid ${defs.payroll_frequency.toLowerCase()}` : ""}` : "Only submitted, active structures"} />
            <Field label="From date" required hint="Employees already assigned on exactly this date are not listed">
              <Input type="date" value={v.from_date} onChange={(e) => set("from_date")(e.target.value)} />
            </Field>
            <Field label="Income tax slab" hint={defs && !defs.income_tax_slabs.length ? `No submitted tax slab in ${defs.currency}` : "Needed when the structure has tax components"}>
              <Select value={v.income_tax_slab} onChange={(e) => set("income_tax_slab")(e.target.value)} aria-label="Income tax slab" disabled={!defs?.income_tax_slabs.length}>
                <option value="">None</option>
                {(defs?.income_tax_slabs ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            </Field>
            <LinkSelect doctype="Account" label="Payroll payable account" placeholder="Company default" value={v.payroll_payable_account} onChange={set("payroll_payable_account")}
              filters={[["is_group", "=", 0], ["root_type", "=", "Liability"], ...(company ? [["company", "=", company]] : [])]} />
          </div>
        </Panel>

        <Panel icon={Filter} title="Which employees" description="Active employees who joined by the from date">
          <div className="grid gap-4 sm:grid-cols-3">
            <LinkSelect doctype="Branch" label="Branch" value={v.branch} onChange={set("branch")} />
            <LinkSelect doctype="Department" label="Department" filters={company ? [["company", "=", company]] : undefined} value={v.department} onChange={set("department")} />
            <LinkSelect doctype="Designation" label="Designation" value={v.designation} onChange={set("designation")} />
            <LinkSelect doctype="Employee Grade" label="Grade" value={v.grade} onChange={set("grade")} hint="A grade's default base pay fills Base" />
            <LinkSelect doctype="Employment Type" label="Employment type" value={v.employment_type} onChange={set("employment_type")} />
          </div>
          <div className="mt-4 border-t pt-4 dark:border-white/10">
            <p className="mb-2 text-xs font-medium text-muted-foreground">More filters</p>
            <MoreFilters rows={more} onChange={setMore} />
          </div>
        </Panel>
      </div>

      {runner.progress && <RunProgress progress={runner.progress} label="Creating assignments" onCancel={runner.cancel} />}
      {runner.result && !runner.progress && <RunResults result={runner.result} names={names} verb="created" onClose={() => runner.setResult(null)} />}

      <section className="surface rounded-2xl">
        <header className="flex flex-col gap-3 border-b px-5 py-4 lg:flex-row lg:items-center dark:border-white/10">
          <div className="flex flex-1 items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary"><UsersRound className="h-4.5 w-4.5" /></span>
            <div>
              <h2 className="text-sm font-semibold">Employees <Badge variant="primary" className="ms-1">{rows.length}</Badge>
                {picked.length > 0 && <Badge variant="success" className="ms-1">{picked.length} selected · {formatMoney(total, cur)}</Badge>}</h2>
              <p className="text-xs text-muted-foreground">Tick people and set their pay. Typing a base ticks the row.</p>
            </div>
          </div>
          <div className="relative lg:w-60">
            <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="h-9 ps-8" placeholder="Search name, ID, department" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Button variant="primary" size="sm" disabled={!picked.length || Boolean(missing) || Boolean(runner.progress)} loading={Boolean(runner.progress)}
            title={missing || undefined} onClick={() => setConfirm(true)}>
            <FileSignature className="h-4 w-4" /> Assign to {picked.length || ""} {picked.length === 1 ? "employee" : "employees"}
          </Button>
        </header>

        <div className="flex flex-wrap items-end gap-2 border-b bg-muted/30 px-5 py-3 text-sm dark:border-white/10">
          <span className="me-1 self-center text-xs font-medium text-muted-foreground"><Wand2 className="me-1 inline h-3.5 w-3.5" />For the selected rows:</span>
          <div className="w-32"><Input className="h-8" inputMode="decimal" placeholder="Base" value={bulk.base} onChange={(e) => setBulk((b) => ({ ...b, base: e.target.value }))} /></div>
          <Button variant="outline" size="xs" onClick={() => applyToSelected("base")}>Set base</Button>
          <div className="w-32"><Input className="h-8" inputMode="decimal" placeholder="Variable" value={bulk.variable} onChange={(e) => setBulk((b) => ({ ...b, variable: e.target.value }))} /></div>
          <Button variant="outline" size="xs" onClick={() => applyToSelected("variable")}>Set variable</Button>
          <Button variant="outline" size="xs" onClick={copyCurrent}><Copy className="h-3.5 w-3.5" /> Copy current base</Button>
          {missing && <span className="ms-auto self-center text-xs text-amber-600">{missing}</span>}
        </div>

        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted/60 text-xs text-muted-foreground backdrop-blur">
              <tr>
                <th className="w-10 px-4 py-2.5"><Checkbox aria-label="Select all" checked={allOn} disabled={!shownKeys.length} onChange={(e) => sel.setAll(shownKeys, e.target.checked)} /></th>
                <th className="px-3 py-2.5 text-start font-medium">Employee</th>
                <th className="px-3 py-2.5 text-start font-medium">Department · designation</th>
                <th className="px-3 py-2.5 text-start font-medium">Grade</th>
                <th className="px-3 py-2.5 text-start font-medium">On now</th>
                <th className="px-3 py-2.5 text-end font-medium">Base</th>
                <th className="px-3 py-2.5 text-end font-medium">Variable</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>}
              {!loading && shown.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                  {!company ? "Select a company first." : "No active employees without an assignment on this date match these filters."}
                </td></tr>
              )}
              {!loading && shown.map((r) => {
                const p = pay[r.employee] ?? { base: "", variable: "" };
                const on = sel.has(r.employee);
                return (
                  <tr key={r.employee} className={cn("border-t dark:border-white/5", on ? "bg-primary/5" : "hover:bg-accent/40")}>
                    <td className="px-4 py-2"><Checkbox aria-label={`Select ${r.employee_name}`} checked={on} onChange={() => sel.toggle(r.employee)} /></td>
                    <td className="cursor-pointer px-3 py-2" onClick={() => sel.toggle(r.employee)}><div className="font-medium">{r.employee_name}</div><div className="text-xs text-muted-foreground">{r.employee}</div></td>
                    <td className="px-3 py-2"><div>{strip(r.department) || "—"}</div><div className="text-xs text-muted-foreground">{r.designation || ""}</div></td>
                    <td className="px-3 py-2">{r.grade || "—"}</td>
                    <td className="px-3 py-2">{r.current_structure
                      ? <span>{r.current_structure} <span className="block text-xs text-muted-foreground">base {formatMoney(r.current_base ?? 0, cur)}</span></span>
                      : <span className="text-muted-foreground">No structure</span>}</td>
                    <td className="px-3 py-2"><div className="ms-auto w-32"><Input className={cn("h-8 text-end", on && !num(p.base) && "border-amber-500")} inputMode="decimal" placeholder="0"
                      value={p.base} onChange={(e) => edit(r.employee, "base", e.target.value)} aria-label={`Base for ${r.employee_name}`} /></div></td>
                    <td className="px-3 py-2"><div className="ms-auto w-28"><Input className="h-8 text-end" inputMode="decimal" placeholder="0"
                      value={p.variable} onChange={(e) => edit(r.employee, "variable", e.target.value)} aria-label={`Variable for ${r.employee_name}`} /></div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={run}
        title={`Assign ${v.salary_structure} to ${picked.length} employee${picked.length === 1 ? "" : "s"}?`}
        description={[
          `From ${formatDate(v.from_date)} · ${defs?.currency ?? ""}${v.income_tax_slab ? ` · tax slab ${v.income_tax_slab}` : ""}. Each assignment is submitted.`,
          zeroBase.length ? `${zeroBase.length} of them have a base of 0: ${zeroBase.slice(0, 5).map((r) => r.employee_name).join(", ")}${zeroBase.length > 5 ? "…" : ""}. Continue only if that is intended.` : "",
        ].filter(Boolean).join(" ")}
        confirmLabel={zeroBase.length ? "Assign anyway" : "Assign"} destructive={zeroBase.length > 0} />
    </div>
  );
}
