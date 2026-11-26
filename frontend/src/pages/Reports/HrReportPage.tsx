/** /hr/reports — the HR & Payroll report hub, and /hr/reports/:slug — runs one HRMS script report with its filters:
 * summary figures, chart, a searchable / sortable table, Excel export and print. The numbers come from the same
 * report code the desk uses (frappe.desk.query_report.run). */
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, BarChart3, ExternalLink, Play, RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FrappeLinkField } from "@/components/forms/field-primitives";
import { FrappeDataTable, type ColumnDef } from "@/components/tables/data-table";
import { ChartCard } from "@/components/charts/chart-card";
import { BarChart } from "@/components/charts/charts";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { fetchReportResult } from "@/hooks/useAccounting";
import { humanizeError } from "@/services/frappe";
import type { QueryReportColumn, QueryReportResult } from "@/types/frappe";
import { formatMoney } from "@/utils/currency";
import { formatDate } from "@/utils/dates";
import { cn } from "@/utils/cn";
import { HR_REPORTS, REPORT_GROUPS, reportBySlug, type HrReport, type ReportFilter } from "./hr-reports";

type Row = Record<string, unknown> & { __k: string };

/** Columns can come as objects or as desk strings "Label:Fieldtype/Options:Width". */
function normCols(cols: (QueryReportColumn | string)[]): QueryReportColumn[] {
  return cols.map((c, i) => {
    if (typeof c !== "string") return { ...c, fieldname: c.fieldname || `col${i}`, label: c.label || c.fieldname };
    const [label, type = "Data", width] = c.split(":");
    const [fieldtype, options] = type.split("/");
    return { label, fieldname: label.toLowerCase().replace(/[^a-z0-9]+/g, "_") || `col${i}`, fieldtype, options, width: Number(width) || undefined };
  });
}

function fmtCell(c: QueryReportColumn, v: unknown, currency = "PKR") {
  if (v === null || v === undefined || v === "") return "";
  switch (c.fieldtype) {
    case "Currency": return formatMoney(Number(v), currency);
    case "Float": case "Percent": return Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }) + (c.fieldtype === "Percent" ? "%" : "");
    case "Int": return Number(v).toLocaleString();
    case "Date": return formatDate(String(v));
    case "Check": return Number(v) ? "Yes" : "No";
    default: return String(v).replace(/<[^>]+>/g, "");
  }
}
const NUM = new Set(["Currency", "Float", "Int", "Percent"]);
const LINK_ROUTES: Record<string, string> = {
  Employee: "/hr/employees/", "Salary Slip": "/payroll/salary-slips/", "Leave Application": "/hr/leave-applications/", "Expense Claim": "/hr/expense-claims/",
  "Employee Advance": "/hr/advances/", "Payroll Entry": "/payroll/entries/", Attendance: "/hr/attendance/",
};

function defaults(r: HrReport, company?: string) {
  const out: Record<string, any> = {};
  for (const f of r.filters) {
    const d = typeof f.default === "function" ? f.default({ company }) : f.default;
    if (d !== undefined) out[f.fieldname] = d;
  }
  return out;
}

function FilterInput({ f, value, onChange }: { f: ReportFilter; value: any; onChange: (v: any) => void }) {
  if (f.type === "Check") {
    return (
      <label className="flex h-9 cursor-pointer items-center gap-2 self-end rounded-lg border border-dashed border-border px-3 text-xs">
        <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={!!Number(value)} onChange={(e) => onChange(e.target.checked ? 1 : 0)} />
        {f.label}
      </label>
    );
  }
  const label = <span className="text-[11px] font-medium text-muted-foreground">{f.label}{f.reqd && <span className="text-destructive"> *</span>}</span>;
  if (f.type === "Link") {
    return (
      <label className="block space-y-1">{label}
        <FrappeLinkField meta={{ fieldname: f.fieldname, label: f.label, fieldtype: "Link", options: String(f.options) }} value={value ?? ""} onChange={onChange} allowCreate={false} />
      </label>
    );
  }
  if (f.type === "Select") {
    const opts = Array.isArray(f.options) ? f.options : String(f.options ?? "").split("\n").map((s) => ({ value: s, label: s }));
    return (
      <label className="block space-y-1">{label}
        <Select value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} aria-label={f.label}>
          {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      </label>
    );
  }
  return (
    <label className="block space-y-1">{label}
      <Input type={f.type === "Date" ? "date" : "text"} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function HrReportsHubPage() {
  const [q, setQ] = useState("");
  const list = HR_REPORTS.filter((r) => !q || `${r.name} ${r.description}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-6">
      <PageHeader title="HR & Payroll Reports" subtitle={`${HR_REPORTS.length} reports — payroll sheets, bank letters, attendance muster, leave balances and more`} icon={<BarChart3 className="h-5 w-5" />}
        actions={<div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a report…" className="w-64 pl-8" /></div>} />
      {REPORT_GROUPS.map((g) => {
        const items = list.filter((r) => r.group === g);
        if (!items.length) return null;
        return (
          <section key={g} className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{g}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((r) => (
                <Link key={r.slug} to={`/hr/reports/${r.slug}`} className="group surface relative flex gap-4 overflow-hidden rounded-2xl p-4 transition hover:-translate-y-0.5 hover:shadow-lg">
                  <span className={cn("relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-b text-white shadow-lg ring-1 ring-inset ring-white/25", r.tone)}>
                    <span aria-hidden className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/35 to-white/0" />
                    <r.icon className="relative h-6 w-6" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-semibold group-hover:text-primary">{r.name}</p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{r.description}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
      {!list.length && <p className="py-16 text-center text-sm text-muted-foreground">No report matches “{q}”.</p>}
    </div>
  );
}

export default function HrReportPage() {
  const { slug } = useParams();
  const report = reportBySlug(slug);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { company } = useCompanyContext();
  const [filters, setFilters] = useState<Record<string, any>>({});
  const [data, setData] = useState<QueryReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [ranWith, setRanWith] = useState<string>("");

  useEffect(() => {
    if (!report) return;
    const f = defaults(report, company);
    params.forEach((v, k) => { if (report.filters.some((x) => x.fieldname === k)) f[k] = v; });
    setFilters(f);
    setData(null);
    setRanWith("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, company]);

  const visible = report?.filters.filter((f) => !f.showIf || f.showIf(filters)) ?? [];
  const missing = visible.filter((f) => f.reqd && (filters[f.fieldname] === undefined || filters[f.fieldname] === ""));
  const payload = useMemo(() => {
    const out: Record<string, any> = {};
    for (const f of visible) {
      const v = filters[f.fieldname];
      if (v === undefined || v === "" || (f.type === "Check" && !Number(v) && f.default === undefined)) continue;
      out[f.fieldname] = f.type === "Check" ? Number(v) : v;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, report]);

  const run = async () => {
    if (!report || missing.length) return;
    setLoading(true);
    setError(null);
    try {
      const r = await fetchReportResult(report.name, payload);
      setData(r);
      setRanWith(JSON.stringify(payload));
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };
  // run once when the defaults are complete
  useEffect(() => {
    if (report && Object.keys(filters).length && !missing.length && !ranWith && !loading) void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  const cols = useMemo(() => normCols((data?.columns ?? []) as (QueryReportColumn | string)[]).filter((c) => !c.hidden), [data]);
  const rows: Row[] = useMemo(() => (data?.result ?? []).map((r, i) => {
    if (Array.isArray(r)) return Object.fromEntries([...cols.map((c, j) => [c.fieldname, (r as unknown[])[j]]), ["__k", String(i)]]) as Row;
    return { ...(r as Record<string, unknown>), __k: String(i) };
  }).filter((r) => Object.keys(r).length > 1), [data, cols]);
  const currency = String(filters.currency || "PKR");
  const columns: ColumnDef<Row>[] = cols.map((c) => ({
    key: c.fieldname,
    label: c.label,
    sortable: true,
    align: NUM.has(String(c.fieldtype)) ? "right" : "left",
    getValue: (r) => {
      const v = r[c.fieldname];
      return NUM.has(String(c.fieldtype)) ? Number(v) || 0 : v === null || v === undefined ? "" : String(v).replace(/<[^>]+>/g, "");
    },
    render: (r) => {
      const v = r[c.fieldname];
      const text = fmtCell(c, v, currency);
      const bold = typeof r[cols[0]?.fieldname] === "string" && /total/i.test(String(r[cols[0].fieldname]));
      if (c.fieldtype === "Link" && c.options && LINK_ROUTES[c.options] && v) {
        return <Link to={`${LINK_ROUTES[c.options]}${encodeURIComponent(String(v))}`} onClick={(e) => e.stopPropagation()} className="text-primary hover:underline">{text}</Link>;
      }
      return <span className={cn("whitespace-nowrap", NUM.has(String(c.fieldtype)) && "tabular-nums", bold && "font-semibold", c.fieldtype === "Currency" && Number(v) < 0 && "text-rose-600")}>{text}</span>;
    },
  }));
  const chart = useMemo(() => {
    const d = data?.chart?.data;
    if (!d?.labels?.length || !d.datasets?.length) return null;
    const series = d.datasets.slice(0, 4).map((s, i) => ({ key: `s${i}`, label: s.name || `Series ${i + 1}`, color: ["hsl(173 80% 36%)", "hsl(38 92% 50%)", "hsl(262 83% 58%)", "hsl(350 80% 55%)"][i] }));
    return { series, rows: d.labels.map((l, j) => ({ label: l, ...Object.fromEntries(d.datasets.slice(0, 4).map((s, i) => [`s${i}`, Number(s.values[j]) || 0])) })) };
  }, [data]);

  if (!report) {
    return <div className="surface rounded-2xl p-6 text-sm">Unknown report. <Link className="text-primary hover:underline" to="/hr/reports">All reports</Link></div>;
  }
  const stale = !!data && ranWith !== JSON.stringify(payload);
  const fileBase = `${report.slug}-${filters.from_date || filters.month || filters.date || ""}`.replace(/-$/, "");
  const subtitle = [filters.from_date && filters.to_date ? `${formatDate(filters.from_date)} – ${formatDate(filters.to_date)}` : "", filters.department, filters.branch].filter(Boolean).join(" · ");

  return (
    <div className="space-y-5">
      <div className="surface relative overflow-hidden rounded-3xl p-5">
        <div aria-hidden className={cn("pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-gradient-to-br opacity-25 blur-3xl", report.tone)} />
        <div className="relative flex flex-wrap items-center gap-4">
          <button type="button" onClick={() => navigate("/hr/reports")} aria-label="All reports" className="flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-background/60 text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /></button>
          <span className={cn("relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-[18px] bg-gradient-to-b text-white shadow-xl ring-1 ring-inset ring-white/25", report.tone)}>
            <span aria-hidden className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/35 to-white/0" /><report.icon className="relative h-7 w-7" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{report.group} report</p>
            <h1 className="truncate text-2xl font-bold">{report.name}</h1>
            <p className="text-xs text-muted-foreground">{report.description}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => window.open(`/desk/query-report/${encodeURIComponent(report.name)}`, "_blank")}><ExternalLink className="h-4 w-4" /> Desk</Button>
        </div>
      </div>

      <section className="surface rounded-2xl p-4">
        <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-muted-foreground"><SlidersHorizontal className="h-4 w-4" /> Filters</div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
          {visible.map((f) => <FilterInput key={f.fieldname} f={f} value={filters[f.fieldname]} onChange={(v) => setFilters((x) => ({ ...x, [f.fieldname]: v }))} />)}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="save" onClick={() => void run()} loading={loading} disabled={!!missing.length}><Play className="h-4 w-4" /> {data ? "Run again" : "Run report"}</Button>
          <Button variant="ghost" size="sm" onClick={() => setFilters(defaults(report, company))}><RotateCcw className="h-4 w-4" /> Reset</Button>
          {missing.length > 0 && <span className="text-xs text-destructive">Fill in: {missing.map((m) => m.label).join(", ")}</span>}
          {stale && !loading && <span className="text-xs text-amber-600">Filters changed — run again to refresh</span>}
        </div>
      </section>

      {(data?.report_summary ?? []).length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {data!.report_summary!.map((s, i) => (
            <div key={i} className="surface rounded-2xl p-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{s.label}</p>
              <p className={cn("mt-1 text-2xl font-bold tabular-nums", s.indicator === "Red" ? "text-rose-600" : s.indicator === "Green" ? "text-emerald-600" : s.indicator === "Orange" ? "text-amber-600" : "")}>
                {s.datatype === "Currency" ? formatMoney(Number(s.value), s.currency || currency) : typeof s.value === "number" ? s.value.toLocaleString() : String(s.value)}
              </p>
            </div>
          ))}
        </div>
      )}

      {chart && (
        <ChartCard title="Chart" subtitle={report.name}>
          <BarChart data={chart.rows} xKey="label" height={260} series={chart.series} />
        </ChartCard>
      )}

      <FrappeDataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.__k}
        loading={loading}
        error={error ? humanizeError(error) : undefined}
        onRetry={() => void run()}
        searchable
        searchPlaceholder="Search in results…"
        title={report.name}
        subtitle={data ? `${rows.length.toLocaleString()} rows${subtitle ? ` · ${subtitle}` : ""}` : "Set the filters and run the report"}
        exportFilename={fileBase}
        printTitle={report.name}
        printSubtitle={subtitle}
        pageSizeOptions={[50, 100, 250, 500]}
        initialPageSize={100}
        frozenColumns={report.slug === "monthly-attendance-sheet" ? 2 : 1}
        emptyTitle={data ? "No rows" : "Not run yet"}
        emptyDescription={data ? "Nothing matches these filters." : "Fill in the filters and press Run report."}
      />
    </div>
  );
}
