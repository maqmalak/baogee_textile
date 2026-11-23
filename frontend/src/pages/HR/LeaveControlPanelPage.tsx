/** Leave Control Panel in React: give many employees a leave policy (its assignment creates the allocations) or a
 * plain leave allocation in one go. Same rules and employee list as the HRMS desk tool; backend
 * baogee_textile.bulk_tools.leave_*. Unlike the desk, each failure comes back with its reason. */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { CalendarPlus2, Filter, ListChecks, ScrollText, Search, UsersRound } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Panel, ToggleTile } from "@/components/hr/form-kit";
import {
  Field, LinkSelect, MoreFilters, RunProgress, RunResults, activeFilters, strip, useBatchRun, useSelection, type FilterRow,
} from "@/components/hr/bulk-tool-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError, postCall } from "@/services/frappe";
import { formatDate, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";

const M = "baogee_textile.bulk_tools";
type Mode = "policy" | "allocation";
type Basis = "Leave Period" | "Joining Date" | "Custom Range";
interface Row {
  name: string; employee: string; employee_name: string; department?: string; date_of_joining?: string;
  current_policy?: string | null; policy_from?: string | null; policy_to?: string | null; already?: number;
}

export default function LeaveControlPanelPage() {
  const { company } = useCompanyContext();
  const [mode, setMode] = useState<Mode>("policy");
  const [v, setV] = useState({
    dates_based_on: "Leave Period" as Basis, leave_period: "", from_date: todayISO(), to_date: "",
    leave_policy: "", leave_type: "", no_of_days: "",
    branch: "", department: "", designation: "", employee_grade: "", employment_type: "",
  });
  const [carry, setCarry] = useState(true);
  const [more, setMore] = useState<FilterRow[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [reload, setReload] = useState(0);
  const [periodDates, setPeriodDates] = useState<{ from_date?: string; to_date?: string }>({});
  const sel = useSelection();
  const runner = useBatchRun<string>(`${M}.leave_allocate`);
  const set = (k: keyof typeof v) => (val: string) => setV((s) => ({ ...s, [k]: val }));
  const isPolicy = mode === "policy";

  // the company's latest active leave period, as the desk tool does
  useEffect(() => {
    if (!company) return;
    getCall<{ leave_period?: string; from_date?: string; to_date?: string }>(`${M}.leave_defaults`, { company })
      .then((d) => { if (d?.leave_period) { setV((s) => ({ ...s, leave_period: s.leave_period || d.leave_period! })); } })
      .catch(() => {});
  }, [company]);
  // dates of the chosen period, shown under the picker and in the confirmation
  useEffect(() => {
    if (!v.leave_period) { setPeriodDates({}); return; }
    getCall<{ from_date?: string; to_date?: string }>("frappe.client.get_value", { doctype: "Leave Period", filters: v.leave_period, fieldname: JSON.stringify(["from_date", "to_date"]) })
      .then((r) => setPeriodDates(r ?? {})).catch(() => setPeriodDates({}));
  }, [v.leave_period]);

  const values = useMemo(() => ({
    ...v, company, allocate_based_on_leave_policy: isPolicy ? 1 : 0, carry_forward: carry ? 1 : 0,
  }), [v, company, isPolicy, carry]);
  const filters = activeFilters(more);
  const datesReady = v.dates_based_on === "Leave Period" ? Boolean(v.leave_period) : v.dates_based_on === "Joining Date" ? Boolean(v.to_date) : Boolean(v.from_date && v.to_date);
  const whatReady = isPolicy ? Boolean(v.leave_policy) : Boolean(v.leave_type);
  const ready = Boolean(company) && datesReady && whatReady;
  // the list does not depend on the number of days or carry forward
  const listKey = JSON.stringify([{ ...values, no_of_days: "", carry_forward: 0 }, filters, reload]);

  useEffect(() => {
    if (!ready) { setRows([]); return; }
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      postCall<Row[]>(`${M}.leave_employees`, { values, filters })
        .then((r) => { if (live) { setRows(r ?? []); sel.clear(); } })
        .catch((e) => live && toast.error(humanizeError(e)))
        .finally(() => live && setLoading(false));
    }, 350);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey, ready]);

  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => !q || `${r.employee} ${r.employee_name}`.toLowerCase().includes(q));
  const selectable = shown.filter((r) => !r.already).map((r) => r.name);
  const allOn = selectable.length > 0 && selectable.every(sel.has);
  const picked = rows.filter((r) => sel.has(r.name)).map((r) => r.name);
  const names = Object.fromEntries(rows.map((r) => [r.employee, r.employee_name]));
  const daysOk = isPolicy || Number(v.no_of_days) > 0;
  const busy = Boolean(runner.progress);

  const periodText = v.dates_based_on === "Leave Period"
    ? `leave period ${v.leave_period}${periodDates.from_date ? ` (${formatDate(periodDates.from_date)} – ${formatDate(periodDates.to_date)})` : ""}`
    : v.dates_based_on === "Joining Date" ? `each person's joining date to ${formatDate(v.to_date)}` : `${formatDate(v.from_date)} – ${formatDate(v.to_date)}`;

  async function run() {
    setConfirm(false);
    const r = await runner.run(picked, (batch) => ({ values, employees: batch }), (e) => e);
    if (r.success.length) toast.success(`${r.success.length} × ${isPolicy ? "leave policy assigned" : "leave allocated"}`);
    if (r.failure.length) toast.error(`${r.failure.length} not done — see the reasons below`);
    notifyDataChanged();
    setReload((n) => n + 1);
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Leave Control Panel" icon={<CalendarPlus2 className="h-5 w-5" />}
        subtitle="Assign a leave policy or allocate leave to many employees at once"
        actions={<>
          <Link to="/hr/leave-policy-assignments"><Button variant="outline" size="sm">Policy assignments</Button></Link>
          <Link to="/hr/leave-allocations"><Button variant="outline" size="sm">Leave allocations</Button></Link>
        </>} />

      <Tabs value={mode} onValueChange={(m) => { setMode(m as Mode); sel.clear(); setRows([]); }}>
        <TabsList>
          <TabsTrigger value="policy"><ScrollText className="me-1.5 h-4 w-4" />Assign leave policy</TabsTrigger>
          <TabsTrigger value="allocation"><ListChecks className="me-1.5 h-4 w-4" />Allocate leave</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel icon={isPolicy ? ScrollText : ListChecks} title={isPolicy ? "Policy and period" : "Leave and period"}
          description={company ? `Company: ${company}` : "Pick a company at the top first"}>
          <div className="grid gap-4 sm:grid-cols-2">
            {isPolicy
              ? <LinkSelect doctype="Leave Policy" label="Leave policy" required filters={[["docstatus", "=", 1]]} value={v.leave_policy} onChange={set("leave_policy")}
                  hint="Submitted policies only. Assigning it creates an allocation for each leave type in the policy." />
              : <LinkSelect doctype="Leave Type" label="Leave type" required value={v.leave_type} onChange={set("leave_type")} />}
            {!isPolicy && (
              <Field label="Number of days" required>
                <Input type="number" min={0} step={0.5} value={v.no_of_days} onChange={(e) => set("no_of_days")(e.target.value)} />
              </Field>
            )}
            <Field label="Dates based on" required>
              <Select value={v.dates_based_on} onChange={(e) => set("dates_based_on")(e.target.value)} aria-label="Dates based on">
                <option>Leave Period</option><option>Joining Date</option><option>Custom Range</option>
              </Select>
            </Field>
            {v.dates_based_on === "Leave Period" && (
              <LinkSelect doctype="Leave Period" label="Leave period" required filters={company ? [["company", "=", company]] : undefined}
                value={v.leave_period} onChange={set("leave_period")}
                hint={periodDates.from_date ? `${formatDate(periodDates.from_date)} – ${formatDate(periodDates.to_date)}` : undefined} />
            )}
            {v.dates_based_on === "Custom Range" && (
              <Field label="From date" required><Input type="date" value={v.from_date} onChange={(e) => set("from_date")(e.target.value)} /></Field>
            )}
            {v.dates_based_on !== "Leave Period" && (
              <Field label="To date" required hint={v.dates_based_on === "Joining Date" ? "Starts from each person's joining date" : undefined}>
                <Input type="date" value={v.to_date} min={v.dates_based_on === "Custom Range" ? v.from_date : undefined} onChange={(e) => set("to_date")(e.target.value)} />
              </Field>
            )}
          </div>
          <div className="mt-4">
            <ToggleTile checked={carry} onChange={setCarry} tone="border-primary/50 bg-primary/5"
              title="Carry forward unused leave"
              hint="Adds the unused balance of the previous allocation (only for leave types that allow carry forward)." />
          </div>
        </Panel>

        <Panel icon={Filter} title="Which employees" description="Active employees; leave empty for everyone in the company">
          <div className="grid gap-4 sm:grid-cols-3">
            <LinkSelect doctype="Branch" label="Branch" value={v.branch} onChange={set("branch")} />
            <LinkSelect doctype="Department" label="Department" filters={company ? [["company", "=", company]] : undefined} value={v.department} onChange={set("department")} />
            <LinkSelect doctype="Designation" label="Designation" value={v.designation} onChange={set("designation")} />
            <LinkSelect doctype="Employee Grade" label="Grade" value={v.employee_grade} onChange={set("employee_grade")} />
            <LinkSelect doctype="Employment Type" label="Employment type" value={v.employment_type} onChange={set("employment_type")} />
          </div>
          <div className="mt-4 border-t pt-4 dark:border-white/10">
            <p className="mb-2 text-xs font-medium text-muted-foreground">More filters</p>
            <MoreFilters rows={more} onChange={setMore} />
          </div>
        </Panel>
      </div>

      {runner.progress && <RunProgress progress={runner.progress} label={isPolicy ? "Assigning the policy" : "Allocating leave"} onCancel={runner.cancel} />}
      {runner.result && !runner.progress && (
        <RunResults result={runner.result} names={names} verb={isPolicy ? "assigned" : "allocated"} onClose={() => runner.setResult(null)} />
      )}

      <section className="surface rounded-2xl">
        <header className="flex flex-col gap-3 border-b px-5 py-4 sm:flex-row sm:items-center dark:border-white/10">
          <div className="flex flex-1 items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary"><UsersRound className="h-4.5 w-4.5" /></span>
            <div>
              <h2 className="text-sm font-semibold">Employees <Badge variant="primary" className="ms-1">{rows.length}</Badge>
                {picked.length > 0 && <Badge variant="success" className="ms-1">{picked.length} selected</Badge>}</h2>
              <p className="text-xs text-muted-foreground">
                {!ready ? `Choose the ${isPolicy ? "leave policy" : "leave type"} and the dates to see who can get it`
                  : `Active employees with no ${isPolicy ? "allocation of this policy's leave types" : `${v.leave_type} allocation`} in the period`}
              </p>
            </div>
          </div>
          <div className="relative sm:w-64">
            <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="h-9 ps-8" placeholder="Search name or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Button variant="primary" size="sm" disabled={!picked.length || busy || !daysOk} loading={busy} onClick={() => setConfirm(true)}
            title={!daysOk ? "Enter the number of days" : undefined}>
            <CalendarPlus2 className="h-4 w-4" /> {isPolicy ? "Assign" : "Allocate"} to {picked.length || ""} {picked.length === 1 ? "employee" : "employees"}
          </Button>
        </header>

        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted/60 text-xs text-muted-foreground backdrop-blur">
              <tr>
                <th className="w-10 px-4 py-2.5"><Checkbox aria-label="Select all" checked={allOn} disabled={!selectable.length} onChange={(e) => sel.setAll(selectable, e.target.checked)} /></th>
                <th className="px-3 py-2.5 text-start font-medium">Employee</th>
                <th className="px-3 py-2.5 text-start font-medium">Department</th>
                <th className="px-3 py-2.5 text-start font-medium">Joined</th>
                <th className="px-3 py-2.5 text-start font-medium">Current leave policy</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>}
              {!loading && shown.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  {!company ? "Select a company first." : !ready ? "Nothing to show yet." : "Everyone in these filters already has this leave for the period."}
                </td></tr>
              )}
              {!loading && shown.map((r) => (
                <tr key={r.name} className={cn("border-t dark:border-white/5", r.already ? "opacity-50" : "cursor-pointer hover:bg-accent/40", sel.has(r.name) && "bg-primary/5")}
                  onClick={() => !r.already && sel.toggle(r.name)}>
                  <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}><Checkbox aria-label={`Select ${r.employee_name}`} checked={sel.has(r.name)} disabled={!!r.already} onChange={() => sel.toggle(r.name)} /></td>
                  <td className="px-3 py-2"><div className="font-medium">{r.employee_name}</div>
                    <Link to={`/hr/employees/${encodeURIComponent(r.employee)}`} onClick={(e) => e.stopPropagation()} className="text-xs text-muted-foreground hover:text-primary hover:underline">{r.employee}</Link></td>
                  <td className="px-3 py-2">{strip(r.department) || "—"}</td>
                  <td className="px-3 py-2">{r.date_of_joining ? formatDate(r.date_of_joining) : "—"}</td>
                  <td className="px-3 py-2">
                    {r.current_policy ? <span>{r.current_policy} <span className="text-xs text-muted-foreground">{formatDate(r.policy_from ?? undefined)} – {formatDate(r.policy_to ?? undefined)}</span></span> : <span className="text-muted-foreground">None</span>}
                    {r.already ? <Badge variant="secondary" className="ms-1">already on it</Badge> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => void run()}
        title={isPolicy ? `Assign ${v.leave_policy} to ${picked.length} employee${picked.length === 1 ? "" : "s"}?` : `Allocate ${v.no_of_days} day${Number(v.no_of_days) === 1 ? "" : "s"} of ${v.leave_type} to ${picked.length} employee${picked.length === 1 ? "" : "s"}?`}
        description={`For ${periodText}. Carry forward ${carry ? "on" : "off"}. Each ${isPolicy ? "assignment is submitted and creates the leave allocations of the policy" : "allocation is submitted straight away"}.`}
        confirmLabel={isPolicy ? "Assign" : "Allocate"} />
    </div>
  );
}
