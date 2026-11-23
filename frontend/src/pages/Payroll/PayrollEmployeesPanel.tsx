import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { Link } from "react-router-dom";
import useSWR from "swr";
import { CheckSquare, FileX2, Loader2, RefreshCw, RotateCcw, Search, Square, Users2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StatusBadge } from "@/components/common/status-badge";
import { formatMoney } from "@/utils/currency";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/common/section-card";
import type { ExtraContext } from "@/components/doc/doc-config";
import { getCall, humanizeError, postCall, postCallForDoc } from "@/services/frappe";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { cn } from "@/utils/cn";

type Row = Record<string, any>;
const strip = (d?: string) => (d ? d.replace(/ - [A-Z0-9]{2,6}$/, "") : "—");

/**
 * The Payroll Entry's employees: fetch (or re-fetch) them with the filters above, then tick / untick who is in this
 * run. Ticked rows are the entry's `employees` table; unticked ones stay listed here until the page reloads, so a
 * mistake is one click to undo. Save the entry to keep the change.
 */
export function PayrollEmployeesPanel({ ctx }: { ctx: ExtraContext }) {
  const rows = (ctx.rows.employees ?? []) as Row[];
  const editable = !ctx.readOnly && (ctx.docstatus ?? 0) === 0;
  // Every fetched employee, ticked or not (the entry itself only holds the ticked ones).
  const [pool, setPool] = useState<Row[]>(rows);
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [busy, setBusy] = useState(false);

  // Submitted run: the tick boxes pick employees whose salary slips to delete / regenerate.
  const slipMode = (ctx.docstatus ?? 0) === 1 && !!ctx.name;
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<"delete" | "regenerate" | null>(null);
  const { data: slips, mutate: refreshSlips } = useSWR(slipMode ? ["run-slips", ctx.name, ctx.values.modified] : null, () =>
    getCall<Row[]>("frappe.client.get_list", { doctype: "Salary Slip", fields: JSON.stringify(["name", "employee", "docstatus", "status", "net_pay", "payment_days"]),
      filters: JSON.stringify([["payroll_entry", "=", ctx.name], ["docstatus", "<", 2]]), limit_page_length: 0 }));
  const slipOf = useMemo(() => Object.fromEntries((slips ?? []).map((x) => [x.employee, x])), [slips]);
  const rowTicked = useMemo(() => new Set(rows.map((r) => r.employee)), [rows]);
  const ticked = slipMode ? sel : rowTicked;
  // Rows arriving from outside (load, save, the run panel's "Get employees") join the pool.
  useEffect(() => {
    setPool((p) => {
      const have = new Set(p.map((r) => r.employee));
      const extra = rows.filter((r) => !have.has(r.employee));
      return extra.length ? [...p, ...extra] : p.length || !rows.length ? p : rows;
    });
  }, [rows]);

  const depts = useMemo(() => [...new Set(pool.map((r) => r.department).filter(Boolean))].sort(), [pool]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return pool.filter((r) => (!dept || r.department === dept)
      && (!s || `${r.employee} ${r.employee_name} ${r.designation ?? ""}`.toLowerCase().includes(s)));
  }, [pool, q, dept]);
  const shownTicked = shown.filter((r) => ticked.has(r.employee)).length;

  const apply = (keep: Set<string>) => ctx.patch({ employees: pool.filter((r) => keep.has(r.employee)) });
  const toggle = (emp: string) => {
    const next = new Set(ticked);
    if (next.has(emp)) next.delete(emp); else next.add(emp);
    if (slipMode) setSel(next); else apply(next);
  };
  const setShown = (on: boolean) => {
    const next = new Set(ticked);
    shown.forEach((r) => (on ? next.add(r.employee) : next.delete(r.employee)));
    if (slipMode) setSel(next); else apply(next);
  };
  const picked = [...sel];
  const pickedSubmitted = picked.filter((e) => slipOf[e]?.docstatus === 1).length;
  const pickedDraft = picked.filter((e) => slipOf[e]?.docstatus === 0).length;
  const runSlips = async () => {
    if (!ask) return;
    setBusy(true);
    try {
      const r = await postCall<{ deleted: number; created: number; skipped_submitted: string[]; failed: { employee: string; error: string }[] }>(
        "baogee_textile.payroll_actions.slips_for_employees", { payroll_entry: ctx.name, employees: JSON.stringify(picked), action: ask });
      const parts = [ask === "delete" ? `${r.deleted} slip${r.deleted === 1 ? "" : "s"} deleted` : `${r.created} slip${r.created === 1 ? "" : "s"} regenerated`];
      if (r.skipped_submitted.length) parts.push(`${r.skipped_submitted.length} submitted skipped`);
      if (r.failed.length) {
        toast.error(`${r.failed.length} failed: ${r.failed.slice(0, 3).map((f) => `${f.employee} — ${f.error}`).join("; ")}`, { duration: 9000 });
      }
      toast.success(parts.join(" · "));
      setSel(new Set());
      setAsk(null);
      notifyDataChanged();
      void refreshSlips();
      ctx.reload();
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy(false);
    }
  };

  const refetch = async () => {
    setBusy(true);
    try {
      const doc: Row = { ...ctx.values, doctype: "Payroll Entry", employees: [],
        salary_slip_based_on_timesheet: ctx.values.salary_slip_based_on_timesheet ? 1 : 0 };
      if (ctx.isNew) Object.assign(doc, { name: doc.name || "new-payroll-entry", __islocal: 1 });
      const filled = await postCallForDoc<Row>("fill_employee_details", doc);
      const list = ((filled?.employees ?? []) as Row[]).map(({ name: _n, parent: _p, idx: _i, ...r }) => r);
      const before = new Set(pool.map((r) => r.employee));
      const added = list.filter((r) => !before.has(r.employee)).length;
      const gone = pool.filter((r) => !list.some((x) => x.employee === r.employee)).length;
      setPool(list);
      if (ctx.isNew) {
        ctx.patch({ employees: list });
      } else {
        await postCall("frappe.client.save", { doc: { ...filled, employees: list } });
        notifyDataChanged();
        ctx.reload();
      }
      toast.success(`${list.length} employees${added ? ` · ${added} new` : ""}${gone ? ` · ${gone} no longer match` : ""}`);
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy(false);
    }
  };

  const unticked = pool.length - rows.length;
  return (
    <SectionCard
      title="Employees in this run"
      description={editable
        ? "Get employees with the filters above, then untick anyone to leave out. Save the entry to keep your selection."
        : slipMode ? "Tick employees to delete or regenerate their salary slips (e.g. after fixing attendance)." : "Employees included in this payroll run."}
      actions={editable ? (
        <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={busy || !ctx.values.company || !ctx.values.start_date}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : pool.length ? <RefreshCw className="h-4 w-4" /> : <Users2 className="h-4 w-4" />}
          {pool.length ? "Re-fetch employees" : "Get employees"}
        </Button>
      ) : undefined}
    >
      {!pool.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No employees yet{editable ? " — set the period and filters, then Get employees." : "."}
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, ID, designation…"
                className="h-9 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
            </div>
            {depts.length > 1 && (
              <select value={dept} onChange={(e) => setDept(e.target.value)}
                className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring">
                <option value="">All departments ({depts.length})</option>
                {depts.map((d) => <option key={d} value={d}>{strip(d)}</option>)}
              </select>
            )}
            {(editable || slipMode) && (
              <>
                <Button size="sm" variant="outline" onClick={() => setShown(true)} disabled={shownTicked === shown.length}>
                  <CheckSquare className="h-4 w-4" /> Select all{q || dept ? " shown" : ""}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setShown(false)} disabled={!shownTicked}>
                  <Square className="h-4 w-4" /> Untick all{q || dept ? " shown" : ""}
                </Button>
              </>
            )}
          </div>

          {slipMode && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2">
              <span className="text-xs text-muted-foreground">
                {sel.size ? <><b className="text-foreground">{sel.size}</b> ticked · {pickedDraft} draft slip{pickedDraft === 1 ? "" : "s"}{pickedSubmitted ? ` · ${pickedSubmitted} submitted (cancel those first)` : ""}</> : "Tick employees to delete or regenerate their salary slips."}
              </span>
              <span className="flex-1" />
              <Button size="sm" variant="outline" onClick={() => setAsk("delete")} disabled={busy || !pickedDraft}>
                <FileX2 className="h-4 w-4" /> Delete slips
              </Button>
              <Button size="sm" variant="primary" onClick={() => setAsk("regenerate")} disabled={busy || sel.size === pickedSubmitted}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Regenerate slips
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            <b className="text-foreground">{rows.length}</b> of {pool.length} employees in this run
            {unticked > 0 && <> · <span className="text-amber-600 dark:text-amber-400">{unticked} left out</span></>}
            {(q || dept) && <> · showing {shown.length}</>}
          </p>

          <div className="max-h-[480px] overflow-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-muted/80 text-left text-[11px] uppercase tracking-wide text-muted-foreground backdrop-blur">
                <tr>
                  <th className="w-10 px-3 py-2">
                    {(editable || slipMode) && (
                      <input type="checkbox" aria-label="Select all shown" className="h-4 w-4 cursor-pointer accent-primary"
                        checked={shown.length > 0 && shownTicked === shown.length}
                        ref={(el) => { if (el) el.indeterminate = shownTicked > 0 && shownTicked < shown.length; }}
                        onChange={(e) => setShown(e.target.checked)} />
                    )}
                  </th>
                  <th className="px-3 py-2">Employee</th>
                  <th className="px-3 py-2">Department</th>
                  <th className="px-3 py-2">Designation</th>
                  {slipMode && <th className="px-3 py-2">Salary slip</th>}
                  {slipMode && <th className="px-3 py-2 text-right">Net pay</th>}
                  <th className="px-3 py-2 text-center">Withheld</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {shown.map((r) => {
                  const on = ticked.has(r.employee);
                  const slip = slipOf[r.employee];
                  const can = editable || slipMode;
                  return (
                    <tr key={r.employee} onClick={can ? () => toggle(r.employee) : undefined}
                      className={cn(can && "cursor-pointer hover:bg-muted/50", editable && !on && "opacity-50", slipMode && on && "bg-primary/5")}>
                      <td className="px-3 py-2">
                        {can && (
                          <input type="checkbox" aria-label={`Include ${r.employee_name}`} className="h-4 w-4 cursor-pointer accent-primary"
                            checked={on} onClick={(e) => e.stopPropagation()} onChange={() => toggle(r.employee)} />
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span className={cn("font-medium", editable && !on && "line-through")}>{r.employee_name}</span>
                        <span className="block text-[11px] text-muted-foreground">{r.employee}</span>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{strip(r.department)}</td>
                      <td className="px-3 py-2 text-muted-foreground">{r.designation || "—"}</td>
                      {slipMode && (
                        <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                          {slip ? (
                            <Link to={`/payroll/salary-slips/${encodeURIComponent(slip.name)}`} className="inline-flex items-center gap-1.5 hover:underline">
                              <StatusBadge status={slip.status} /> <span className="text-[11px] text-muted-foreground">{slip.payment_days} d</span>
                            </Link>
                          ) : <span className="text-xs text-muted-foreground">No slip</span>}
                        </td>
                      )}
                      {slipMode && <td className="px-3 py-2 text-right tabular-nums">{slip ? formatMoney(slip.net_pay, ctx.values.currency as string) : "—"}</td>}
                      <td className="px-3 py-2 text-center">{r.is_salary_withheld ? "Yes" : ""}</td>
                    </tr>
                  );
                })}
                {!shown.length && <tr><td colSpan={slipMode ? 7 : 5} className="py-6 text-center text-muted-foreground">No employees match.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {slipMode && (
        <ConfirmDialog open={!!ask} destructive={ask === "delete"} loading={busy}
          title={ask === "delete" ? `Delete ${pickedDraft} draft salary slip${pickedDraft === 1 ? "" : "s"}?` : `Regenerate salary slips for ${sel.size - pickedSubmitted} employee${sel.size - pickedSubmitted === 1 ? "" : "s"}?`}
          description={ask === "delete"
            ? `The ticked employees' draft slips are removed from this run. Use Regenerate later to make them again.${pickedSubmitted ? ` ${pickedSubmitted} submitted slip(s) are skipped — cancel them first.` : ""}`
            : `Their draft slips are deleted and made again with the current attendance, salary and additional salary (e.g. advance recovery).${pickedSubmitted ? ` ${pickedSubmitted} submitted slip(s) are skipped — cancel them first.` : ""}`}
          confirmLabel={ask === "delete" ? "Delete slips" : "Regenerate"}
          onConfirm={() => void runSlips()} onClose={() => !busy && setAsk(null)} />
      )}
    </SectionCard>
  );
}
