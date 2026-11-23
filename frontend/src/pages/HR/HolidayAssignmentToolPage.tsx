/** Holiday List Assignment Tool (React only; HRMS has no bulk tool for this): give many employees a holiday list from a
 * date. Each gets a submitted Holiday List Assignment; people without one follow the company's holiday list.
 * Backend: baogee_textile.bulk_tools.holiday_*. */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { CalendarHeart, Filter, Search, UsersRound } from "lucide-react";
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
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError, postCall } from "@/services/frappe";
import { formatDate, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";

const M = "baogee_textile.bulk_tools";
interface Row {
  employee: string; employee_name: string; branch?: string; department?: string; designation?: string;
  current?: string | null; current_from?: string | null; source: "Employee" | "Company"; same_day?: number; already?: number;
}
interface Info { from_date?: string; to_date?: string; weekly_off?: string; holidays?: number; weekly_offs?: number }

export default function HolidayAssignmentToolPage() {
  const { company } = useCompanyContext();
  const [v, setV] = useState({ holiday_list: "", from_date: "", branch: "", department: "", designation: "", grade: "", employment_type: "" });
  const [updateEmployee, setUpdateEmployee] = useState(true);
  const [info, setInfo] = useState<Info | null>(null);
  const [more, setMore] = useState<FilterRow[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [onlyCompany, setOnlyCompany] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [reload, setReload] = useState(0);
  const sel = useSelection();
  const runner = useBatchRun<string>(`${M}.holiday_assign`);
  const set = (k: keyof typeof v) => (val: string) => setV((s) => ({ ...s, [k]: val }));

  // list → its dates; start date defaults to today when inside the list, else the list's first day
  useEffect(() => {
    if (!v.holiday_list) { setInfo(null); return; }
    getCall<Info>(`${M}.holiday_list_info`, { holiday_list: v.holiday_list }).then((i) => {
      setInfo(i);
      const t = todayISO();
      setV((s) => (s.from_date && i.from_date && s.from_date >= i.from_date && s.from_date <= (i.to_date ?? "") ? s
        : { ...s, from_date: i.from_date && t >= i.from_date && t <= (i.to_date ?? "") ? t : i.from_date ?? t }));
    }).catch(() => setInfo(null));
  }, [v.holiday_list]);

  const values = useMemo(() => ({ ...v, company, update_employee: updateEmployee ? 1 : 0 }), [v, company, updateEmployee]);
  const filters = activeFilters(more);
  const outside = Boolean(info?.from_date && v.from_date && (v.from_date < info.from_date || v.from_date > (info.to_date ?? "")));
  const ready = Boolean(company && v.holiday_list && v.from_date && !outside);
  const key = JSON.stringify([{ ...values, update_employee: 0 }, filters, reload]);

  useEffect(() => {
    if (!ready) { setRows([]); return; }
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      postCall<Row[]>(`${M}.holiday_employees`, { values, filters })
        .then((r) => { if (live) { setRows(r ?? []); sel.clear(); } })
        .catch((e) => live && toast.error(humanizeError(e)))
        .finally(() => live && setLoading(false));
    }, 350);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);

  const blocked = (r: Row) => Boolean(r.already || r.same_day);
  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => (!q || `${r.employee} ${r.employee_name}`.toLowerCase().includes(q)) && (!onlyCompany || r.source === "Company"));
  const selectable = shown.filter((r) => !blocked(r)).map((r) => r.employee);
  const allOn = selectable.length > 0 && selectable.every(sel.has);
  const picked = rows.filter((r) => sel.has(r.employee)).map((r) => r.employee);
  const names = Object.fromEntries(rows.map((r) => [r.employee, r.employee_name]));
  const busy = Boolean(runner.progress);
  const companyCount = rows.filter((r) => r.source === "Company").length;

  async function run() {
    setConfirm(false);
    const r = await runner.run(picked, (batch) => ({ values, employees: batch }), (e) => e);
    if (r.success.length) toast.success(`${r.success.length} × holiday list assigned`);
    if (r.failure.length) toast.error(`${r.failure.length} not done — see the reasons below`);
    notifyDataChanged();
    setReload((n) => n + 1);
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Holiday List Assignment Tool" icon={<CalendarHeart className="h-5 w-5" />}
        subtitle="Give many employees a holiday list from a date; the rest keep following the company's list"
        actions={<>
          <Link to="/hr/holiday-lists"><Button variant="outline" size="sm">Holiday lists</Button></Link>
          <Link to="/hr/holiday-list-assignments"><Button variant="outline" size="sm">Assignments</Button></Link>
        </>} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel icon={CalendarHeart} title="Which holiday list" description={company ? `Company: ${company}` : "Pick a company at the top first"}>
          <div className="grid gap-4 sm:grid-cols-2">
            <LinkSelect doctype="Holiday List" label="Holiday list" required value={v.holiday_list} onChange={set("holiday_list")}
              hint={info ? `${formatDate(info.from_date)} – ${formatDate(info.to_date)} · ${info.holidays ?? 0} holidays · ${info.weekly_offs ?? 0} weekly offs${info.weekly_off ? ` (${info.weekly_off})` : ""}` : undefined} />
            <Field label="From date" required hint={outside ? "Must be inside the holiday list's dates." : "The list applies from this day until a later assignment."}>
              <Input type="date" value={v.from_date} min={info?.from_date} max={info?.to_date} onChange={(e) => set("from_date")(e.target.value)} />
            </Field>
          </div>
          <div className="mt-4">
            <ToggleTile checked={updateEmployee} onChange={setUpdateEmployee} tone="border-primary/50 bg-primary/5"
              title="Also set it on the employee record"
              hint="Fills the Holiday List field on each Employee so older reports show the same list. Attendance and payroll use the assignment either way." />
          </div>
        </Panel>

        <Panel icon={Filter} title="Which employees" description="Active employees; leave empty for everyone in the company">
          <div className="grid gap-4 sm:grid-cols-3">
            <LinkSelect doctype="Branch" label="Branch" value={v.branch} onChange={set("branch")} />
            <LinkSelect doctype="Department" label="Department" filters={company ? [["company", "=", company]] : undefined} value={v.department} onChange={set("department")} />
            <LinkSelect doctype="Designation" label="Designation" value={v.designation} onChange={set("designation")} />
            <LinkSelect doctype="Employee Grade" label="Grade" value={v.grade} onChange={set("grade")} />
            <LinkSelect doctype="Employment Type" label="Employment type" value={v.employment_type} onChange={set("employment_type")} />
          </div>
          <div className="mt-4 border-t pt-4 dark:border-white/10">
            <p className="mb-2 text-xs font-medium text-muted-foreground">More filters</p>
            <MoreFilters rows={more} onChange={setMore} />
          </div>
        </Panel>
      </div>

      {runner.progress && <RunProgress progress={runner.progress} label="Assigning the holiday list" onCancel={runner.cancel} />}
      {runner.result && !runner.progress && <RunResults result={runner.result} names={names} verb="assigned" onClose={() => runner.setResult(null)} />}

      <section className="surface rounded-2xl">
        <header className="flex flex-col gap-3 border-b px-5 py-4 lg:flex-row lg:items-center dark:border-white/10">
          <div className="flex flex-1 items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary"><UsersRound className="h-4.5 w-4.5" /></span>
            <div>
              <h2 className="text-sm font-semibold">Employees <Badge variant="primary" className="ms-1">{rows.length}</Badge>
                {picked.length > 0 && <Badge variant="success" className="ms-1">{picked.length} selected</Badge>}</h2>
              <p className="text-xs text-muted-foreground">
                {ready ? `With the holiday list that applies to them on ${formatDate(v.from_date)}` : "Choose the holiday list and the start date"}
              </p>
            </div>
          </div>
          {rows.length > 0 && (
            <Checkbox label={`Only on the company list (${companyCount})`} checked={onlyCompany} onChange={(e) => setOnlyCompany(e.target.checked)} className="text-sm" />
          )}
          <div className="relative lg:w-60">
            <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="h-9 ps-8" placeholder="Search name or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Button variant="primary" size="sm" disabled={!picked.length || busy} loading={busy} onClick={() => setConfirm(true)}>
            <CalendarHeart className="h-4 w-4" /> Assign to {picked.length || ""} {picked.length === 1 ? "employee" : "employees"}
          </Button>
        </header>

        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted/60 text-xs text-muted-foreground backdrop-blur">
              <tr>
                <th className="w-10 px-4 py-2.5"><Checkbox aria-label="Select all" checked={allOn} disabled={!selectable.length} onChange={(e) => sel.setAll(selectable, e.target.checked)} /></th>
                <th className="px-3 py-2.5 text-start font-medium">Employee</th>
                <th className="px-3 py-2.5 text-start font-medium">Department</th>
                <th className="px-3 py-2.5 text-start font-medium">Branch</th>
                <th className="px-3 py-2.5 text-start font-medium">Holiday list on that day</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>}
              {!loading && shown.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">{!company ? "Select a company first." : !ready ? "Nothing to show yet." : "No active employees match these filters."}</td></tr>
              )}
              {!loading && shown.map((r) => {
                const off = blocked(r);
                return (
                  <tr key={r.employee} className={cn("border-t dark:border-white/5", off ? "opacity-50" : "cursor-pointer hover:bg-accent/40", sel.has(r.employee) && "bg-primary/5")}
                    onClick={() => !off && sel.toggle(r.employee)}>
                    <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}><Checkbox aria-label={`Select ${r.employee_name}`} checked={sel.has(r.employee)} disabled={off} onChange={() => sel.toggle(r.employee)} /></td>
                    <td className="px-3 py-2"><div className="font-medium">{r.employee_name}</div>
                      <Link to={`/hr/employees/${encodeURIComponent(r.employee)}`} onClick={(e) => e.stopPropagation()} className="text-xs text-muted-foreground hover:text-primary hover:underline">{r.employee}</Link></td>
                    <td className="px-3 py-2">{strip(r.department) || "—"}</td>
                    <td className="px-3 py-2">{strip(r.branch) || "—"}</td>
                    <td className="px-3 py-2">
                      {r.current ? <span>{r.current} <span className="text-xs text-muted-foreground">since {formatDate(r.current_from ?? undefined)}</span></span> : <span className="text-rose-600">None</span>}
                      <Badge variant={r.source === "Company" ? "secondary" : "info"} className="ms-1">{r.source === "Company" ? "company list" : "own"}</Badge>
                      {r.already ? <Badge variant="secondary" className="ms-1">already on it</Badge> : r.same_day ? <Badge variant="warning" className="ms-1">assignment on this date exists</Badge> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => void run()}
        title={`Assign ${v.holiday_list} to ${picked.length} employee${picked.length === 1 ? "" : "s"}?`}
        description={`From ${formatDate(v.from_date)} until a later assignment. Each Holiday List Assignment is submitted${updateEmployee ? " and the employee's Holiday List field is updated" : ""}. Attendance already marked is not changed.`}
        confirmLabel="Assign" />
    </div>
  );
}
