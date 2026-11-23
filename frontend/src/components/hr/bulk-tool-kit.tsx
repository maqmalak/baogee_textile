/** Shared parts of the bulk tools (Shift Assignment Tool, Bulk Salary Structure Assignment): pickers, extra employee
 * filters, a runner that sends the selection in batches with a progress bar, and the result panel. */
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { useDocList } from "@/hooks/useDoc";
import { humanizeError, postCall } from "@/services/frappe";
import { cn } from "@/utils/cn";

export const BATCH = 25;
export const strip = (d?: string | null) => (d ? String(d).replace(/ - [A-Z0-9]{2,6}$/, "") : "");

export function Field({ label, hint, required, children, className }: { label: string; hint?: string; required?: boolean; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}{required && <span className="text-destructive"> *</span>}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** A full-width drop-down of a doctype's names. */
export function LinkSelect({ doctype, value, onChange, placeholder, filters, label, required, hint }: {
  doctype: string; value: string; onChange: (v: string) => void; placeholder?: string; filters?: unknown[][]; label: string; required?: boolean; hint?: string;
}) {
  const { data } = useDocList(doctype, { fields: ["name"], filters, limit: 1000, orderBy: { field: "name", order: "asc" } });
  return (
    <Field label={label} required={required} hint={hint}>
      <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value="">{placeholder ?? (required ? `Select ${label.toLowerCase()}` : "Any")}</option>
        {(data ?? []).map((d) => <option key={d.name} value={d.name}>{strip(d.name)}</option>)}
      </Select>
    </Field>
  );
}

// ---------------------------------------------------------------------------------------------- extra filters

export type FilterRow = [string, string, string];
const FIELDS: [string, string][] = [
  ["employee_name", "Name"], ["employee", "Employee ID"], ["gender", "Gender"], ["date_of_joining", "Date of joining"],
  ["default_shift", "Default shift"], ["holiday_list", "Holiday list"], ["reports_to", "Reports to (ID)"],
];
const OPS: [string, string][] = [["like", "contains"], ["=", "is"], ["!=", "is not"], [">=", "on or after"], ["<=", "on or before"]];

/** "More filters": rows of field · condition · value on the employee, sent to the server as [field, op, value]. */
export function MoreFilters({ rows, onChange }: { rows: FilterRow[]; onChange: (rows: FilterRow[]) => void }) {
  const set = (i: number, k: number, v: string) => onChange(rows.map((r, j) => (j === i ? (r.map((x, n) => (n === k ? v : x)) as FilterRow) : r)));
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <div className="w-40"><Select value={r[0]} onChange={(e) => set(i, 0, e.target.value)} aria-label="Field">{FIELDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></div>
          <div className="w-36"><Select value={r[1]} onChange={(e) => set(i, 1, e.target.value)} aria-label="Condition">{OPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></div>
          <div className="w-48"><Input className="h-9" value={r[2]} type={r[0] === "date_of_joining" ? "date" : "text"} placeholder="Value" onChange={(e) => set(i, 2, e.target.value)} /></div>
          <Button variant="ghost" size="sm" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remove filter"><X className="h-4 w-4" /></Button>
        </div>
      ))}
      <Button variant="outline" size="xs" onClick={() => onChange([...rows, ["employee_name", "like", ""]])}><Plus className="h-3.5 w-3.5" /> Add a filter</Button>
    </div>
  );
}
export const activeFilters = (rows: FilterRow[]) => rows.filter((r) => r[2].trim() !== "");

// ---------------------------------------------------------------------------------------------- batch runner

export interface RunResult { doctype: string; success: { employee: string; doc: string }[]; failure: { employee: string; error: string }[] }

/** Sends items to `method` in batches of BATCH (params built per batch) and merges the results. */
export function useBatchRun<T>(method: string) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const stop = useRef(false);
  const run = useCallback(async (items: T[], params: (batch: T[]) => Record<string, unknown>, label: (item: T) => string) => {
    stop.current = false;
    const merged: RunResult = { doctype: "", success: [], failure: [] };
    setResult(null);
    setProgress({ done: 0, total: items.length });
    for (let i = 0; i < items.length; i += BATCH) {
      if (stop.current) break;
      const batch = items.slice(i, i + BATCH);
      try {
        const r = await postCall<RunResult>(method, params(batch), { timeout: 180000 });
        merged.doctype = r.doctype;
        merged.success.push(...r.success);
        merged.failure.push(...r.failure);
      } catch (e) {  // a whole batch refused (missing field, permission): report every row in it
        const error = humanizeError(e);
        merged.failure.push(...batch.map((b) => ({ employee: label(b), error })));
        if (i === 0) break;  // the first batch failing means the form itself is wrong; don't repeat it
      }
      setProgress({ done: Math.min(i + BATCH, items.length), total: items.length });
    }
    setResult({ ...merged });
    setProgress(null);
    return merged;
  }, [method]);
  return { run, progress, result, setResult, cancel: () => { stop.current = true; } };
}

export function RunProgress({ progress, label, onCancel }: { progress: { done: number; total: number }; label: string; onCancel: () => void }) {
  const pct = progress.total ? (progress.done / progress.total) * 100 : 0;
  return (
    <div className="surface rounded-2xl p-4">
      <div className="mb-2 flex items-center justify-between text-sm">
        <span className="font-medium">{label} · {progress.done} of {progress.total}</span>
        <Button variant="ghost" size="xs" onClick={onCancel}>Stop after this batch</Button>
      </div>
      <Progress value={pct} />
    </div>
  );
}

const DOC_ROUTE: Record<string, (name: string, employee: string) => string> = {
  "Shift Assignment": (n) => `/hr/shift-assignments/${encodeURIComponent(n)}`,
  "Shift Schedule Assignment": (n) => `/hr/shift-schedule-assignments/${encodeURIComponent(n)}`,
  "Shift Request": (n) => `/hr/shift-requests/${encodeURIComponent(n)}`,
  Attendance: (n) => `/hr/attendance/${encodeURIComponent(n)}`,
  "Leave Policy Assignment": (n) => `/hr/leave-policy-assignments/${encodeURIComponent(n)}`,
  "Leave Allocation": (_n, e) => `/hr/leave-allocations?employee=${encodeURIComponent(e)}`,
  "Holiday List Assignment": (n) => `/hr/holiday-list-assignments/${encodeURIComponent(n)}`,
  "Salary Structure Assignment": (_n, e) => `/payroll/salary-structure-assignments?employee=${encodeURIComponent(e)}`,
};

/** What a run created, and what failed with the reason. */
export function RunResults({ result, names, verb, onClose }: { result: RunResult; names: Record<string, string>; verb: string; onClose: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const route = DOC_ROUTE[result.doctype];
  const ok = showAll ? result.success : result.success.slice(0, 12);
  return (
    <div className="surface space-y-4 rounded-2xl p-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn("flex h-9 w-9 items-center justify-center rounded-xl", result.failure.length ? "bg-amber-500/10 text-amber-600" : "bg-emerald-500/10 text-emerald-600")}>
          {result.failure.length ? <AlertTriangle className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
        </span>
        <div className="flex-1">
          <p className="text-sm font-semibold">{result.success.length} {verb}{result.failure.length ? ` · ${result.failure.length} failed` : ""}</p>
          <p className="text-xs text-muted-foreground">{result.doctype || "Nothing was created"}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>
      {result.failure.length > 0 && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3">
          <p className="mb-2 text-xs font-semibold text-destructive">Not done — fix the reason and run again for these</p>
          <ul className="max-h-56 space-y-1 overflow-auto text-xs">
            {result.failure.map((f, i) => (
              <li key={i}><b>{names[f.employee] ? `${names[f.employee]} (${f.employee})` : f.employee}</b>: {f.error}</li>
            ))}
          </ul>
        </div>
      )}
      {result.success.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {ok.map((s) => (
            route
              ? <Link key={s.doc} to={route(s.doc, s.employee)} className="rounded-lg border px-2 py-1 text-xs hover:bg-accent">{names[s.employee] || s.employee} · <span className="text-muted-foreground">{s.doc}</span></Link>
              : <span key={s.doc} className="rounded-lg border px-2 py-1 text-xs">{s.doc}</span>
          ))}
          {result.success.length > 12 && !showAll && <Button variant="link" size="xs" onClick={() => setShowAll(true)}>Show all {result.success.length}</Button>}
        </div>
      )}
    </div>
  );
}

/** Select-all checkbox state for a list of keys. */
export function useSelection() {
  const [sel, setSel] = useState<Set<string>>(new Set());
  return {
    sel,
    has: (k: string) => sel.has(k),
    toggle: (k: string) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; }),
    setAll: (keys: string[], on: boolean) => setSel((s) => { const n = new Set(s); keys.forEach((k) => (on ? n.add(k) : n.delete(k))); return n; }),
    clear: () => setSel(new Set()),
  };
}
