/** /payroll/salary-structures — every salary structure with its components, employees assigned, average basic and
 * last slip; list or card view, and a full page per structure (SalaryStructureFormPage). */
import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import useSWR from "swr";
import { AlertTriangle, CheckCircle2, FileSignature, FileSpreadsheet, Layers, MinusCircle, Plus, PlusCircle, Sigma, Users2 } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { KpiGrid } from "@/components/doc/dashboard-kit";
import { FrappeDataTable, type ColumnDef } from "@/components/tables/data-table";
import { ViewToggle, useListView } from "@/components/common/view-switch";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { getCall } from "@/services/frappe";
import { formatMoney } from "@/utils/currency";
import { formatDate } from "@/utils/dates";
import { cn } from "@/utils/cn";

export interface StructureRow {
  name: string; docstatus: number; is_active: string; is_default: string; payroll_frequency: string; currency: string; company: string;
  salary_slip_based_on_timesheet: number; modified: string; earnings: number; deductions: number; formulas: number; employees: number;
  avg_base: number; total_base: number; slips: number; last_slip?: string; slip_net: number;
}
interface Overview { rows: StructureRow[]; totals: { structures: number; active: number; drafts: number; assigned: number; active_employees: number; unassigned: number } }

export const structureState = (r: { docstatus: number; is_active?: string }) =>
  r.docstatus === 2 ? "Cancelled" : r.docstatus === 0 ? "Draft" : r.is_active === "Yes" ? "Active" : "Inactive";
export const STATE_TONE: Record<string, string> = {
  Active: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", Inactive: "bg-slate-500/15 text-slate-700 dark:text-slate-300",
  Draft: "bg-amber-500/15 text-amber-700 dark:text-amber-300", Cancelled: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

function StructureCard({ r, onOpen }: { r: StructureRow; onOpen: () => void }) {
  const st = structureState(r);
  return (
    <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className="group surface relative flex cursor-pointer flex-col overflow-hidden rounded-2xl transition hover:-translate-y-0.5 hover:shadow-lg">
      <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-teal-500/15 to-transparent" />
      <div className="relative flex items-start gap-3 p-5 pb-3">
        <span className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-b from-teal-500 to-emerald-600 text-white shadow-lg ring-1 ring-inset ring-white/25">
          <span aria-hidden className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/35 to-white/0" /><FileSpreadsheet className="relative h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold group-hover:text-primary">{r.name}</p>
          <p className="text-xs text-muted-foreground">{r.salary_slip_based_on_timesheet ? "Timesheet based" : r.payroll_frequency} · {r.currency}{r.is_default === "Yes" ? " · Default" : ""}</p>
        </div>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", STATE_TONE[st])}>{st}</span>
      </div>
      <div className="relative mx-5 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-emerald-500/10 py-2"><p className="text-lg font-bold text-emerald-700 dark:text-emerald-300">{r.earnings}</p><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Earnings</p></div>
        <div className="rounded-xl bg-rose-500/10 py-2"><p className="text-lg font-bold text-rose-700 dark:text-rose-300">{r.deductions}</p><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Deductions</p></div>
        <div className="rounded-xl bg-teal-500/10 py-2"><p className="text-lg font-bold text-teal-700 dark:text-teal-300">{r.formulas}</p><p className="text-[10px] uppercase tracking-wide text-muted-foreground">Formulas</p></div>
      </div>
      <div className="relative grid grid-cols-2 gap-3 px-5 py-4 text-sm">
        <div><p className="text-[11px] text-muted-foreground">Employees</p><p className="font-semibold tabular-nums">{r.employees.toLocaleString()}</p></div>
        <div><p className="text-[11px] text-muted-foreground">Avg basic</p><p className="font-semibold tabular-nums">{r.avg_base ? formatMoney(r.avg_base, r.currency, { compact: true }) : "—"}</p></div>
        <div><p className="text-[11px] text-muted-foreground">Monthly basic</p><p className="font-semibold tabular-nums">{r.total_base ? formatMoney(r.total_base, r.currency, { compact: true }) : "—"}</p></div>
        <div><p className="text-[11px] text-muted-foreground">Last slip</p><p className="font-semibold">{r.last_slip ? formatDate(r.last_slip, { day: "numeric", month: "short", year: "numeric" }) : "—"}</p></div>
      </div>
      <div className="relative mt-auto flex items-center justify-between border-t border-border/60 px-5 py-2.5 text-xs">
        <span className="text-muted-foreground">{r.slips ? `${r.slips} slips` : "No slips yet"}</span>
        {r.docstatus === 1 && (
          <Link to={`/payroll/bulk-salary-structure-assignment?salary_structure=${encodeURIComponent(r.name)}`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium text-primary hover:bg-primary/10">
            <FileSignature className="h-3.5 w-3.5" /> Assign employees
          </Link>
        )}
      </div>
    </div>
  );
}

export default function SalaryStructuresPage() {
  const navigate = useNavigate();
  const { company } = useCompanyContext();
  const { data, isLoading, error, mutate } = useSWR<Overview>(["structures-overview", company], () => getCall<Overview>("baogee_textile.structure_tools.structures_overview", { company }));
  const [view, setView] = useListView("salary-structures", "cards");
  const t = data?.totals;
  const open = (name: string) => navigate(`/payroll/salary-structures/${encodeURIComponent(name)}`);

  const columns: ColumnDef<StructureRow>[] = useMemo(() => [
    { key: "name", label: "Structure", sortable: true, render: (r) => <span className="font-medium">{r.name}</span> },
    { key: "state", label: "Status", getValue: (r) => structureState(r), render: (r) => <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", STATE_TONE[structureState(r)])}>{structureState(r)}</span> },
    { key: "payroll_frequency", label: "Frequency", sortable: true },
    { key: "earnings", label: "Earnings", align: "right", sortable: true },
    { key: "deductions", label: "Deductions", align: "right", sortable: true },
    { key: "employees", label: "Employees", align: "right", sortable: true, render: (r) => <span className="tabular-nums">{r.employees.toLocaleString()}</span> },
    { key: "avg_base", label: "Avg basic", align: "right", sortable: true, render: (r) => <span className="tabular-nums">{r.avg_base ? formatMoney(r.avg_base, r.currency) : "—"}</span> },
    { key: "last_slip", label: "Last slip", sortable: true, render: (r) => (r.last_slip ? formatDate(r.last_slip) : "—") },
  ], []);

  return (
    <div className="space-y-5">
      <PageHeader title="Salary Structures" subtitle="Templates of earnings and deductions; each employee is assigned one with their basic" icon={<FileSpreadsheet className="h-5 w-5" />}
        actions={<div className="flex gap-2">
          <Link to="/payroll/salary-components"><Button variant="outline" size="sm"><Layers className="h-4 w-4" /> Components</Button></Link>
          <Link to="/payroll/bulk-salary-structure-assignment"><Button variant="outline" size="sm"><FileSignature className="h-4 w-4" /> Bulk assign</Button></Link>
          <Button variant="create" size="sm" onClick={() => navigate("/payroll/salary-structures/new")}><Plus className="h-4 w-4" /> New Salary Structure</Button>
        </div>} />

      <KpiGrid items={[
        { label: "Structures", value: t ? String(t.structures) : "…", icon: <FileSpreadsheet className="h-4 w-4" />, tone: "teal", valueSuffix: t?.drafts ? `${t.drafts} draft` : undefined },
        { label: "Active", value: t ? String(t.active) : "…", icon: <CheckCircle2 className="h-4 w-4" />, tone: "emerald" },
        { label: "Employees assigned", value: t ? t.assigned.toLocaleString() : "…", icon: <Users2 className="h-4 w-4" />, tone: "sky", valueSuffix: t ? `of ${t.active_employees.toLocaleString()}` : undefined },
        { label: "Not assigned", value: t ? t.unassigned.toLocaleString() : "…", icon: <AlertTriangle className="h-4 w-4" />, tone: t?.unassigned ? "amber" : "slate", valueSuffix: t?.unassigned ? "left out of payroll" : undefined },
        { label: "Monthly basic", value: data ? formatMoney(data.rows.reduce((s, r) => s + r.total_base, 0), "PKR", { compact: true }) : "…", icon: <Sigma className="h-4 w-4" />, tone: "indigo" },
      ]} />

      <div className="flex items-center justify-between">
        <p className="flex items-center gap-3 text-xs text-muted-foreground"><span className="flex items-center gap-1"><PlusCircle className="h-3.5 w-3.5 text-emerald-600" /> earnings</span><span className="flex items-center gap-1"><MinusCircle className="h-3.5 w-3.5 text-rose-600" /> deductions</span></p>
        <ViewToggle value={view} onChange={setView} />
      </div>

      {view === "cards" ? (
        isLoading && !data ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-72 animate-pulse rounded-2xl bg-muted" />)}</div>
        : (data?.rows ?? []).length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data!.rows.map((r) => <StructureCard key={r.name} r={r} onOpen={() => open(r.name)} />)}
            <button type="button" onClick={() => navigate("/payroll/salary-structures/new")} className="flex min-h-[18rem] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border text-sm text-muted-foreground transition hover:border-primary/50 hover:text-primary">
              <Plus className="h-6 w-6" /> New salary structure
            </button>
          </div>
        ) : <div className="surface rounded-2xl py-16 text-center text-sm text-muted-foreground">No salary structures yet.</div>
      ) : (
        <FrappeDataTable columns={columns} rows={data?.rows ?? []} rowKey={(r) => r.name} loading={isLoading} error={error} onRetry={() => void mutate()}
          onRowClick={(r) => open(r.name)} title="Salary structures" exportFilename="salary-structures" printTitle="Salary Structures" />
      )}
    </div>
  );
}
