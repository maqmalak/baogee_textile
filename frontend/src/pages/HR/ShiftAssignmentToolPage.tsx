/** Shift Assignment Tool in React: assign a shift or a shift schedule to many employees at once, or approve / reject
 * draft shift requests in bulk. Same rules as the HRMS desk tool (backend: baogee_textile.bulk_tools). */
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { Link, useSearchParams } from "react-router-dom";
import toast from "react-hot-toast";
import { CalendarClock, CalendarRange, Check, Filter, Inbox, Repeat, Search, UsersRound, X } from "lucide-react";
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
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { getCall, humanizeError, postCall } from "@/services/frappe";
import { formatDate, todayISO } from "@/utils/dates";
import { cn } from "@/utils/cn";

const M = "baogee_textile.bulk_tools";

const count = (doctype: string, filters: Record<string, unknown> = {}) =>
  getCall<number>("frappe.client.get_count", { doctype, filters: JSON.stringify(filters) });

/** The three actions as tiles in the selected theme colour: the chosen one filled, the others tinted. */
function ActionTabs({ value, onChange }: { value: Action; onChange: (a: Action) => void }) {
  const { data: n } = useSWR("shift-tool-counts", async () => {
    const [types, schedules, requests] = await Promise.all([
      count("Shift Type"), count("Shift Schedule"), count("Shift Request", { docstatus: 0, status: "Draft" }),
    ]);
    return { types, schedules, requests };
  }, { revalidateOnFocus: false });
  const tabs: { key: Action; icon: typeof CalendarClock; title: string; text: string; badge?: string }[] = [
    { key: "Assign Shift", icon: CalendarClock, title: "Assign shift", text: "One shift type for many employees from a date", badge: n ? `${n.types} shift types` : undefined },
    { key: "Assign Shift Schedule", icon: CalendarRange, title: "Assign shift schedule", text: "A rotating pattern of shifts for each day of a period", badge: n ? `${n.schedules} schedules` : undefined },
    { key: "Process Shift Requests", icon: Repeat, title: "Process shift requests", text: "Approve or reject the requests waiting for a decision", badge: n ? `${n.requests} waiting` : undefined },
  ];
  return (
    <div role="tablist" className="grid gap-3 sm:grid-cols-3">
      {tabs.map((tb) => {
        const on = value === tb.key;
        return (
          <button key={tb.key} type="button" role="tab" aria-selected={on} onClick={() => onChange(tb.key)}
            className={cn("group relative flex items-start gap-3 overflow-hidden rounded-2xl border p-4 text-left transition",
              on ? "border-primary bg-primary text-primary-foreground shadow-lg shadow-primary/25"
                : "border-primary/15 bg-primary/5 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-primary/10 hover:shadow-md")}>
            {on && <span aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/20 via-transparent to-black/10" />}
            <span className={cn("relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl ring-1 ring-inset transition",
              on ? "bg-white/20 ring-white/30" : "bg-primary text-primary-foreground shadow-md ring-white/25 group-hover:scale-105")}>
              <span aria-hidden className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/30 to-white/0" />
              <tb.icon className="relative h-5 w-5" />
            </span>
            <span className="relative min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate font-semibold">{tb.title}</span>
                {tb.badge && <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums",
                  on ? "bg-white/20" : tb.key === "Process Shift Requests" && n?.requests ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-primary/10 text-primary")}>{tb.badge}</span>}
              </span>
              <span className={cn("mt-0.5 block text-xs", on ? "text-primary-foreground/80" : "text-muted-foreground")}>{tb.text}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
type Action = "Assign Shift" | "Assign Shift Schedule" | "Process Shift Requests";
interface EmpRow { employee: string; employee_name: string; branch?: string; department?: string; default_shift?: string; current_shift?: string; current_from?: string; current_to?: string }
interface ReqRow { name: string; employee: string; employee_name: string; shift_type: string; from_date: string; to_date?: string }

export default function ShiftAssignmentToolPage() {
  const { company } = useCompanyContext();
  // ?action=schedule / ?action=requests (menu links) open that tab; ?shift_type= preselects the shift
  const [params] = useSearchParams();
  const [action, setAction] = useState<Action>(() => {
    const a = params.get("action");
    return a === "schedule" ? "Assign Shift Schedule" : a === "requests" ? "Process Shift Requests" : "Assign Shift";
  });
  const [v, setV] = useState({
    shift_type: params.get("shift_type") ?? "", shift_schedule: "", status: "Active", start_date: todayISO(), end_date: "", shift_location: "",
    branch: "", department: "", designation: "", grade: "", employment_type: "",
    shift_type_filter: "", approver: "", from_date: "", to_date: "",
  });
  const [changeShift, setChangeShift] = useState(true);
  const [more, setMore] = useState<FilterRow[]>([]);
  const [rows, setRows] = useState<(EmpRow | ReqRow)[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState<null | "assign" | "Approved" | "Rejected">(null);
  const [reload, setReload] = useState(0);
  const sel = useSelection();
  const assignRun = useBatchRun<string>(`${M}.shift_assign`);
  const reqRun = useBatchRun<string>(`${M}.shift_process_requests`);
  const set = (k: keyof typeof v) => (val: string) => setV((s) => ({ ...s, [k]: val }));
  const isReq = action === "Process Shift Requests";
  const change = !isReq && v.status === "Active" && changeShift;

  const values = useMemo(() => ({ ...v, action, company, change_shift: change ? 1 : 0 }), [v, action, company, change]);
  const filters = activeFilters(more);
  const key = JSON.stringify([values, filters, reload]);
  const ready = isReq || (Boolean(v.start_date) && Boolean(action === "Assign Shift" ? v.shift_type : v.shift_schedule));

  useEffect(() => {
    if (!company || !ready) { setRows([]); return; }
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      postCall<(EmpRow | ReqRow)[]>(`${M}.shift_employees`, { values, filters })
        .then((r) => { if (live) { setRows(r ?? []); sel.clear(); } })
        .catch((e) => live && toast.error(humanizeError(e)))
        .finally(() => live && setLoading(false));
    }, 350);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready]);

  const rowKey = (r: EmpRow | ReqRow) => (isReq ? (r as ReqRow).name : r.employee);
  const sameShift = (r: EmpRow) => action === "Assign Shift" && r.current_shift === v.shift_type;
  const shown = rows.filter((r) => !search || `${r.employee} ${r.employee_name}`.toLowerCase().includes(search.toLowerCase()));
  const selectable = shown.filter((r) => isReq || !sameShift(r as EmpRow)).map(rowKey);
  const allOn = selectable.length > 0 && selectable.every(sel.has);
  const picked = rows.filter((r) => sel.has(rowKey(r)));
  const names = Object.fromEntries(rows.map((r) => [r.employee, r.employee_name]));
  const busy = Boolean(assignRun.progress || reqRun.progress);
  const willEnd = change ? (picked as EmpRow[]).filter((r) => r.current_shift).length : 0;

  async function doAssign() {
    setConfirm(null);
    const r = await assignRun.run(picked.map((p) => p.employee), (batch) => ({ values, employees: batch }), (e) => e);
    finish(r.success.length, r.failure.length, action === "Assign Shift" ? "shift assignment" : "schedule assignment");
  }
  async function doRequests(status: "Approved" | "Rejected") {
    setConfirm(null);
    const r = await reqRun.run(picked.map((p) => (p as ReqRow).name), (batch) => ({ requests: batch, status }), (n) => n);
    finish(r.success.length, r.failure.length, status === "Approved" ? "request approved" : "request rejected");
  }
  function finish(ok: number, bad: number, what: string) {
    if (ok) toast.success(`${ok} × ${what}`);
    if (bad) toast.error(`${bad} not done — see the reasons below`);
    notifyDataChanged();
    setReload((n) => n + 1);
  }

  const result = isReq ? reqRun.result : assignRun.result;
  const progress = isReq ? reqRun.progress : assignRun.progress;

  return (
    <div className="space-y-5">
      <PageHeader title="Shift Assignment Tool" icon={<CalendarClock className="h-5 w-5" />}
        subtitle="Give many employees a shift or a rotating schedule in one go, or clear the shift requests waiting for a decision"
        actions={<Link to="/hr/shifts"><Button variant="outline" size="sm">Shifts overview</Button></Link>} />

      <ActionTabs value={action} onChange={(a) => { setAction(a); sel.clear(); setRows([]); }} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {!isReq ? (
          <Panel icon={CalendarClock} title="What to assign" description={company ? `Company: ${company}` : "Pick a company at the top first"}>
            <div className="grid gap-4 sm:grid-cols-2">
              {action === "Assign Shift"
                ? <LinkSelect doctype="Shift Type" label="Shift type" required value={v.shift_type} onChange={set("shift_type")} />
                : <LinkSelect doctype="Shift Schedule" label="Shift schedule" required filters={[["docstatus", "=", 1]]} value={v.shift_schedule} onChange={set("shift_schedule")}
                    hint="A schedule repeats a shift on chosen weekdays; create one under Shift Schedules." />}
              <Field label="Status">
                <Select value={v.status} onChange={(e) => set("status")(e.target.value)} aria-label="Status">
                  <option>Active</option><option>Inactive</option>
                </Select>
              </Field>
              <Field label="Start date" required><Input type="date" value={v.start_date} onChange={(e) => set("start_date")(e.target.value)} /></Field>
              <Field label="End date" hint="Leave empty for an open-ended assignment"><Input type="date" value={v.end_date} min={v.start_date} onChange={(e) => set("end_date")(e.target.value)} /></Field>
              <LinkSelect doctype="Shift Location" label="Shift location" placeholder="None (check-in from anywhere)" value={v.shift_location} onChange={set("shift_location")} />
            </div>
            {v.status === "Active" && (
              <div className="mt-4">
                <ToggleTile checked={changeShift} onChange={setChangeShift} tone="border-primary/50 bg-primary/5"
                  title="Change shift: include people who already have one"
                  hint={`Their current shift ends on the day before ${v.start_date ? formatDate(v.start_date) : "the start date"}, then the ${action === "Assign Shift" ? "new shift starts. Off: only people with no active shift on these dates are listed (HRMS default)." : "schedule's shifts start. Off: anyone who already has an open shift will fail with \"already has an active Shift Assignment\"."}`} />
              </div>
            )}
          </Panel>
        ) : (
          <Panel icon={Inbox} title="Which requests" description="Draft shift requests only; approving one creates its shift assignment">
            <div className="grid gap-4 sm:grid-cols-2">
              <LinkSelect doctype="Shift Type" label="Shift type" value={v.shift_type_filter} onChange={set("shift_type_filter")} />
              <LinkSelect doctype="User" label="Approver" filters={[["enabled", "=", 1], ["user_type", "=", "System User"]]} value={v.approver} onChange={set("approver")} />
              <Field label="From date"><Input type="date" value={v.from_date} onChange={(e) => set("from_date")(e.target.value)} /></Field>
              <Field label="To date"><Input type="date" value={v.to_date} onChange={(e) => set("to_date")(e.target.value)} /></Field>
            </div>
          </Panel>
        )}

        <Panel icon={Filter} title="Which employees" description="Narrow the list; leave empty for everyone in the company">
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

      {progress && <RunProgress progress={progress} label={isReq ? "Processing requests" : "Creating assignments"} onCancel={isReq ? reqRun.cancel : assignRun.cancel} />}
      {result && !progress && (
        <RunResults result={result} names={names} verb={isReq ? "processed" : "created"} onClose={() => (isReq ? reqRun.setResult(null) : assignRun.setResult(null))} />
      )}

      <section className="surface rounded-2xl">
        <header className="flex flex-col gap-3 border-b px-5 py-4 sm:flex-row sm:items-center dark:border-white/10">
          <div className="flex flex-1 items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary"><UsersRound className="h-4.5 w-4.5" /></span>
            <div>
              <h2 className="text-sm font-semibold">{isReq ? "Shift requests" : "Employees"} <Badge variant="primary" className="ms-1">{rows.length}</Badge>
                {picked.length > 0 && <Badge variant="success" className="ms-1">{picked.length} selected</Badge>}</h2>
              <p className="text-xs text-muted-foreground">
                {!ready ? `Choose the ${action === "Assign Shift" ? "shift type" : "shift schedule"} and start date to see who can get it`
                  : isReq ? "Tick requests, then approve or reject them"
                  : change ? "Everyone active on these dates, with the shift they are on now"
                  : "Active employees with no overlapping active shift on these dates"}
              </p>
            </div>
          </div>
          <div className="relative sm:w-64">
            <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="h-9 ps-8" placeholder="Search name or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {isReq ? (
            <div className="flex gap-2">
              <Button variant="danger" size="sm" disabled={!picked.length || busy} onClick={() => setConfirm("Rejected")}><X className="h-4 w-4" /> Reject</Button>
              <Button variant="submit" size="sm" disabled={!picked.length || busy} onClick={() => setConfirm("Approved")}><Check className="h-4 w-4" /> Approve</Button>
            </div>
          ) : (
            <Button variant="primary" size="sm" disabled={!picked.length || busy} loading={busy} onClick={() => setConfirm("assign")}>
              <CalendarClock className="h-4 w-4" /> Assign to {picked.length || ""} {picked.length === 1 ? "employee" : "employees"}
            </Button>
          )}
        </header>

        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted/60 text-xs text-muted-foreground backdrop-blur">
              <tr className="text-start">
                <th className="w-10 px-4 py-2.5"><Checkbox aria-label="Select all" checked={allOn} disabled={!selectable.length} onChange={(e) => sel.setAll(selectable, e.target.checked)} /></th>
                <th className="px-3 py-2.5 text-start font-medium">Employee</th>
                {isReq ? (<>
                  <th className="px-3 py-2.5 text-start font-medium">Requested shift</th>
                  <th className="px-3 py-2.5 text-start font-medium">From</th>
                  <th className="px-3 py-2.5 text-start font-medium">To</th>
                  <th className="px-3 py-2.5 text-start font-medium">Request</th>
                </>) : (<>
                  <th className="px-3 py-2.5 text-start font-medium">Branch</th>
                  <th className="px-3 py-2.5 text-start font-medium">Department</th>
                  <th className="px-3 py-2.5 text-start font-medium">Current shift</th>
                  <th className="px-3 py-2.5 text-start font-medium">Default shift</th>
                </>)}
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>}
              {!loading && shown.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                  {!company ? "Select a company first." : !ready ? "Nothing to show yet." : isReq ? "No draft shift requests match." :
                    change ? "No active employees match these filters." : "Nobody matches: everyone in these filters already has an active shift on these dates. Turn on “Change shift” to move them."}
                </td></tr>
              )}
              {!loading && shown.map((r) => {
                const k = rowKey(r);
                const same = !isReq && sameShift(r as EmpRow);
                const e = r as EmpRow; const q = r as ReqRow;
                return (
                  <tr key={k} className={cn("border-t dark:border-white/5", same ? "opacity-50" : "hover:bg-accent/40", sel.has(k) && "bg-primary/5")}
                    onClick={() => !same && sel.toggle(k)}>
                    <td className="px-4 py-2" onClick={(ev) => ev.stopPropagation()}><Checkbox aria-label={`Select ${r.employee_name}`} checked={sel.has(k)} disabled={same} onChange={() => sel.toggle(k)} /></td>
                    <td className="px-3 py-2"><div className="font-medium">{r.employee_name}</div><div className="text-xs text-muted-foreground">{r.employee}</div></td>
                    {isReq ? (<>
                      <td className="px-3 py-2">{q.shift_type}</td>
                      <td className="px-3 py-2">{formatDate(q.from_date)}</td>
                      <td className="px-3 py-2">{q.to_date ? formatDate(q.to_date) : "Open"}</td>
                      <td className="px-3 py-2" onClick={(ev) => ev.stopPropagation()}><Link className="text-primary hover:underline" to={`/hr/shift-requests/${encodeURIComponent(q.name)}`}>{q.name}</Link></td>
                    </>) : (<>
                      <td className="px-3 py-2">{strip(e.branch) || "—"}</td>
                      <td className="px-3 py-2">{strip(e.department) || "—"}</td>
                      <td className="px-3 py-2">
                        {e.current_shift ? (<span>{e.current_shift} <span className="text-xs text-muted-foreground">since {formatDate(e.current_from)}{e.current_to ? ` to ${formatDate(e.current_to)}` : ""}</span>
                          {same && <Badge variant="secondary" className="ms-1">already on it</Badge>}</span>) : <span className="text-muted-foreground">None</span>}
                      </td>
                      <td className="px-3 py-2">{e.default_shift || "—"}</td>
                    </>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog open={confirm === "assign"} onClose={() => setConfirm(null)} onConfirm={doAssign}
        title={`Assign ${action === "Assign Shift" ? v.shift_type : v.shift_schedule} to ${picked.length} employee${picked.length === 1 ? "" : "s"}?`}
        description={[
          `From ${formatDate(v.start_date)}${v.end_date ? ` to ${formatDate(v.end_date)}` : ", open-ended"} · status ${v.status}${v.shift_location ? ` · location ${v.shift_location}` : ""}.`,
          willEnd ? `${willEnd} of them have a current shift: it will end on the day before.` : "",
          action === "Assign Shift Schedule" ? "Shift assignments are created for each scheduled day in the period." : "",
        ].filter(Boolean).join(" ")}
        confirmLabel="Assign" />
      <ConfirmDialog open={confirm === "Approved" || confirm === "Rejected"} onClose={() => setConfirm(null)}
        onConfirm={() => doRequests(confirm as "Approved" | "Rejected")} destructive={confirm === "Rejected"}
        title={`${confirm === "Approved" ? "Approve" : "Reject"} ${picked.length} shift request${picked.length === 1 ? "" : "s"}?`}
        description={confirm === "Approved" ? "Each approved request is submitted and creates its shift assignment." : "Each rejected request is submitted as Rejected; the employee keeps their current shift."}
        confirmLabel={confirm === "Approved" ? "Approve" : "Reject"} />
    </div>
  );
}
