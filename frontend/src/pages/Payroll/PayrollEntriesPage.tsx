import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import useSWR from "swr";
import { BarChart3, Banknote, CalendarRange, CheckCircle2, CircleDashed, FileWarning, Layers, PlayCircle, Plus, Rows3, Search, Send, Wallet } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { SectionCard } from "@/components/common/section-card";
import { StatusBadge } from "@/components/common/status-badge";
import { ChartCard } from "@/components/charts/chart-card";
import { ComboChart, DonutChart } from "@/components/charts/charts";
import { KpiGrid } from "@/components/doc/dashboard-kit";
import { FrappeDataTable, type ColumnDef } from "@/components/tables/data-table";
import { PageTabs, usePageTab, useListView, ViewToggle } from "@/components/common/view-switch";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { useDebounced } from "@/hooks/useHrInsights";
import { getCall } from "@/services/frappe";
import { formatMoney } from "@/utils/currency";
import { formatDate } from "@/utils/dates";
import { asNumber, cn } from "@/utils/cn";

interface Run {
  name: string; posting_date: string; payroll_frequency?: string; start_date: string; end_date: string; department?: string; branch?: string;
  designation?: string; status: string; docstatus: number; number_of_employees: number; currency?: string; slips: number; draft: number;
  submitted: number; gross: number; deductions: number; net: number; paid: boolean; stage: string; owner: string; modified: string;
}
interface Overview {
  runs: Run[]; stages: Record<string, number>;
  totals: { runs: number; live: number; slips: number; employees: number; gross: number; net: number; deductions: number; draft_slips: number; to_pay: number; draft_runs: number };
  trend: { month: string; gross: number; net: number; runs: number; slips: number }[];
  by_frequency: { label: string; value: number }[];
}

const STAGES = ["Draft", "Slips to submit", "Slips submitted", "Paid", "Queued", "Failed", "Cancelled"];
const STAGE_TONE: Record<string, { ring: string; dot: string; band: string }> = {
  Draft: { ring: "border-slate-400/40", dot: "bg-slate-400", band: "from-slate-500/15" },
  "Slips to submit": { ring: "border-amber-500/40", dot: "bg-amber-500", band: "from-amber-500/15" },
  "Slips submitted": { ring: "border-sky-500/40", dot: "bg-sky-500", band: "from-sky-500/15" },
  Paid: { ring: "border-emerald-500/40", dot: "bg-emerald-500", band: "from-emerald-500/15" },
  Queued: { ring: "border-violet-500/40", dot: "bg-violet-500", band: "from-violet-500/15" },
  Failed: { ring: "border-rose-500/40", dot: "bg-rose-500", band: "from-rose-500/15" },
  Cancelled: { ring: "border-border", dot: "bg-slate-300", band: "from-slate-500/10" },
};
const strip = (d?: string) => (d ? d.replace(/ - [A-Z0-9]{2,6}$/, "") : "");
const scope = (r: Run) => [strip(r.department), r.branch, r.designation].filter(Boolean).join(" · ") || "All employees";
const period = (r: Run) => `${formatDate(r.start_date, { day: "numeric", month: "short" })} – ${formatDate(r.end_date, { day: "numeric", month: "short", year: "numeric" })}`;
const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleString(undefined, { month: "short", year: "2-digit" });
};

/** Run → create slips → submit slips → paid, as four dots. */
function Steps({ r }: { r: Run }) {
  const steps = [
    { label: "Run submitted", done: r.docstatus === 1 },
    { label: "Slips created", done: r.slips > 0 },
    { label: "Slips submitted", done: r.slips > 0 && r.draft === 0 },
    { label: "Paid", done: r.paid },
  ];
  if (r.docstatus === 2) return <span className="text-[11px] text-muted-foreground">Cancelled</span>;
  return (
    <div className="flex items-center gap-1" title={steps.map((s) => `${s.done ? "✓" : "○"} ${s.label}`).join("\n")}>
      {steps.map((s, i) => (
        <span key={s.label} className="flex items-center gap-1">
          <span className={cn("h-2 w-2 rounded-full", s.done ? "bg-emerald-500" : "bg-muted-foreground/25")} />
          {i < steps.length - 1 && <span className={cn("h-px w-3", s.done ? "bg-emerald-500/60" : "bg-muted-foreground/20")} />}
        </span>
      ))}
    </div>
  );
}

function RunCard({ r, onOpen }: { r: Run; onOpen: () => void }) {
  const t = STAGE_TONE[r.stage] ?? STAGE_TONE.Draft;
  const done = r.slips ? (r.submitted / r.slips) * 100 : 0;
  return (
    <button type="button" onClick={onOpen}
      className={cn("group relative flex flex-col overflow-hidden rounded-2xl border bg-card text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg", t.ring, r.docstatus === 2 && "opacity-70")}>
      <div className={cn("absolute inset-x-0 top-0 h-24 bg-gradient-to-b to-transparent", t.band)} />
      <div className="relative flex items-start justify-between gap-3 p-4 pb-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            <CalendarRange className="h-3.5 w-3.5" /> {r.payroll_frequency || "Payroll"} run
          </p>
          <p className="mt-0.5 text-base font-semibold">{period(r)}</p>
          <p className="truncate text-xs text-muted-foreground">{scope(r)}</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-background/80 px-2 py-0.5 text-[11px] font-medium">
          <span className={cn("h-1.5 w-1.5 rounded-full", t.dot)} /> {r.stage}
        </span>
      </div>
      <div className="relative grid grid-cols-3 gap-2 px-4 py-2">
        {[["Employees", asNumber(r.number_of_employees).toLocaleString()], ["Slips", r.slips.toLocaleString()], ["Draft", r.draft.toLocaleString()]].map(([k, v]) => (
          <div key={k} className="rounded-lg bg-muted/40 px-2 py-1.5">
            <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{k}</p>
            <p className="text-sm font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      <div className="relative px-4 py-2">
        <div className="flex items-baseline justify-between">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Net pay</span>
          <span className="text-lg font-bold tabular-nums">{formatMoney(r.net, r.currency)}</span>
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${done}%` }} />
          </span>
          <span className="text-[10px] tabular-nums text-muted-foreground">{r.submitted}/{r.slips} submitted</span>
        </div>
      </div>
      <div className="relative mt-auto flex items-center justify-between border-t border-border/60 px-4 py-2.5 text-xs text-muted-foreground">
        <span className="font-mono">{r.name}</span>
        <Steps r={r} />
      </div>
    </button>
  );
}

export default function PayrollEntriesPage() {
  const navigate = useNavigate();
  const { company, companyCurrency } = useCompanyContext();
  const cur = companyCurrency ?? "PKR";
  const TABS = [
    { value: "insights", label: "Insights", icon: <BarChart3 className="h-4 w-4" /> },
    { value: "runs", label: "Payroll runs", icon: <Rows3 className="h-4 w-4" /> },
  ];
  const [tab, setTab] = usePageTab(TABS, "runs");
  const [view, setView] = useListView("payroll-entries", "cards");
  const [stage, setStage] = useState("");
  const [q, setQ] = useState("");
  const search = useDebounced(q);
  const { data: ov, isLoading, error, mutate } = useSWR(["payroll-entries-overview", company, search], () =>
    getCall<Overview>("baogee_textile.payroll_actions.payroll_entries_overview", { company, search }));
  const runs = useMemo(() => (ov?.runs ?? []).filter((r) => !stage || r.stage === stage), [ov, stage]);
  const t = ov?.totals;
  const open = (r: Run) => navigate(`/payroll/entries/${encodeURIComponent(r.name)}`);
  const attention = (ov?.runs ?? []).filter((r) => r.docstatus === 0 || r.stage === "Slips to submit" || r.stage === "Failed" || (r.stage === "Slips submitted" && !r.paid));

  const columns: ColumnDef<Run>[] = [
    { key: "start_date", label: "Period", sortable: true, render: (r) => (
      <div><p className="text-sm font-medium">{period(r)}</p><p className="text-xs text-muted-foreground">{r.payroll_frequency} · <span className="font-mono">{r.name}</span></p></div>
    ) },
    { key: "department", label: "Who", render: (r) => <span className="text-sm text-muted-foreground">{scope(r)}</span> },
    { key: "number_of_employees", label: "Employees", align: "right", sortable: true, getValue: (r) => asNumber(r.number_of_employees), render: (r) => <span className="tabular-nums">{asNumber(r.number_of_employees)}</span> },
    { key: "slips", label: "Slips", align: "right", getValue: (r) => r.slips, render: (r) => (
      <div className="flex flex-col items-end gap-0.5">
        <span className="text-sm tabular-nums">{r.submitted} / {r.slips}</span>
        <span className="h-1 w-14 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-emerald-500" style={{ width: `${r.slips ? (r.submitted / r.slips) * 100 : 0}%` }} /></span>
      </div>
    ) },
    { key: "net", label: "Net pay", align: "right", sortable: true, getValue: (r) => r.net, render: (r) => <span className="text-sm font-semibold tabular-nums">{formatMoney(r.net, r.currency)}</span> },
    { key: "progress", label: "Progress", render: (r) => <Steps r={r} /> },
    { key: "stage", label: "Stage", render: (r) => <StatusBadge status={r.stage} /> },
  ];

  const stageTabs = [{ value: "", label: "All", n: t?.runs ?? 0 }, ...STAGES.map((s) => ({ value: s, label: s, n: ov?.stages[s] ?? 0 }))].filter((x) => !x.value || x.n);

  return (
    <div className="space-y-6">
      <PageHeader title="Payroll Entries" subtitle="Payroll runs — fetch employees, create and submit salary slips, then pay" icon={<PlayCircle className="h-5 w-5" />}
        actions={<Link to="/payroll/entries/new"><Button variant="primary" size="sm"><Plus className="h-4 w-4" /> New payroll run</Button></Link>} />

      <PageTabs tabs={TABS.map((x) => x.value === "runs" ? { ...x, badge: t?.runs ?? 0 } : x)} value={tab} onChange={setTab}
        right={tab === "runs" ? <ViewToggle value={view} onChange={setView} /> : undefined} />

      {tab === "insights" && (
        <>
          <Card className="relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-emerald-500/10 via-transparent to-sky-500/10" />
            <div className="relative grid gap-6 p-6 md:grid-cols-4">
              {[
                { k: "Net pay (live runs)", v: formatMoney(t?.net ?? 0, cur, { compact: true }), d: `${t?.live ?? 0} submitted runs · ${(t?.slips ?? 0).toLocaleString()} slips`, big: true },
                { k: "Gross pay", v: formatMoney(t?.gross ?? 0, cur, { compact: true }), d: `Deductions ${formatMoney(t?.deductions ?? 0, cur, { compact: true })}` },
                { k: "Still to pay", v: formatMoney(t?.to_pay ?? 0, cur, { compact: true }), d: "Net of runs without a bank entry" },
                { k: "Employees paid", v: (t?.employees ?? 0).toLocaleString(), d: `${t?.draft_runs ?? 0} draft run${t?.draft_runs === 1 ? "" : "s"}` },
              ].map((x, i) => (
                <div key={x.k} className={cn(i && "border-t border-border/60 pt-4 md:border-l md:border-t-0 md:pl-6 md:pt-0")}>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{x.k}</p>
                  <p className={cn("mt-1 font-bold tabular-nums", x.big ? "text-3xl" : "text-2xl")}>{isLoading && !ov ? "…" : x.v}</p>
                  <p className="text-xs text-muted-foreground">{x.d}</p>
                </div>
              ))}
            </div>
          </Card>

          <KpiGrid className="xl:grid-cols-4" items={[
            { label: "Draft slips", value: (t?.draft_slips ?? 0).toLocaleString(), icon: <FileWarning className="h-4 w-4" />, tone: t?.draft_slips ? "amber" : "slate" },
            { label: "Runs to submit slips", value: ov?.stages["Slips to submit"] ?? 0, icon: <Send className="h-4 w-4" />, tone: "amber" },
            { label: "Runs waiting payment", value: ov?.stages["Slips submitted"] ?? 0, icon: <Wallet className="h-4 w-4" />, tone: "sky" },
            { label: "Paid runs", value: ov?.stages.Paid ?? 0, icon: <CheckCircle2 className="h-4 w-4" />, tone: "emerald" },
          ]} />

          <div className="grid gap-4 lg:grid-cols-3">
            <ChartCard title="Payroll by month" subtitle="Gross and net of submitted runs, with slips" className="lg:col-span-2">
              {(ov?.trend ?? []).length ? (
                <ComboChart data={(ov?.trend ?? []).map((r) => ({ ...r, month: monthLabel(r.month) }))} xKey="month" money currency={cur} legend dualAxis height={270}
                  series={[{ key: "gross", label: "Gross" }, { key: "net", label: "Net", color: "hsl(160 84% 39%)" }, { key: "slips", label: "Slips", type: "line", axis: "right", format: "number", color: "hsl(35 92% 50%)" }]} />
              ) : <p className="py-20 text-center text-sm text-muted-foreground">No submitted payroll runs yet.</p>}
            </ChartCard>
            <ChartCard title="Runs by stage" subtitle="Where each payroll run stands">
              {Object.keys(ov?.stages ?? {}).length
                ? <DonutChart data={Object.entries(ov?.stages ?? {}).map(([label, value]) => ({ label, value }))} height={270} innerRadius="60%" />
                : <p className="py-20 text-center text-sm text-muted-foreground">—</p>}
            </ChartCard>
          </div>

          <SectionCard title="Needs attention" description="Runs with a next step waiting">
            {attention.length ? (
              <ul className="divide-y divide-border/60">
                {attention.map((r) => (
                  <li key={r.name}>
                    <Link to={`/payroll/entries/${encodeURIComponent(r.name)}`} className="flex items-center gap-3 py-2.5 hover:bg-accent/30">
                      <span className={cn("h-2 w-2 shrink-0 rounded-full", (STAGE_TONE[r.stage] ?? STAGE_TONE.Draft).dot)} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{period(r)} · {scope(r)}</p>
                        <p className="text-xs text-muted-foreground">
                          {r.docstatus === 0 ? "Draft — fetch employees and submit" : r.stage === "Slips to submit" ? `${r.draft} draft slip${r.draft === 1 ? "" : "s"} to review and submit`
                            : r.stage === "Failed" ? "Failed — open to see the error" : "Slips submitted — make the bank entry"}
                        </p>
                      </div>
                      <span className="text-sm font-semibold tabular-nums">{formatMoney(r.net, r.currency, { compact: true })}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"><CircleDashed className="h-4 w-4" /> Nothing waiting — all runs are done.</p>}
          </SectionCard>
        </>
      )}

      {tab === "runs" && (
        <Card className="p-0">
          <div className="flex flex-wrap items-center gap-1 border-b border-border px-3 pt-3">
            {stageTabs.map((x) => (
              <button key={x.value} type="button" onClick={() => setStage(x.value)}
                className={cn("-mb-px flex items-center gap-1.5 border-b-2 px-3 pb-2.5 text-sm font-medium transition-colors", stage === x.value ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                {x.value && <span className={cn("h-1.5 w-1.5 rounded-full", (STAGE_TONE[x.value] ?? STAGE_TONE.Draft).dot)} />}
                {x.label}
                <span className="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">{x.n}</span>
              </button>
            ))}
          </div>
          <div className="space-y-3 p-3">
            {view === "cards" ? (
              <>
                <div className="relative max-w-sm">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search run, department, branch…"
                    className="h-9 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
                </div>
                {isLoading && !ov ? (
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-64 animate-pulse rounded-2xl bg-muted" />)}</div>
                ) : runs.length ? (
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {runs.map((r) => <RunCard key={r.name} r={r} onOpen={() => open(r)} />)}
                    <Link to="/payroll/entries/new" className="flex min-h-[16rem] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border text-sm text-muted-foreground transition hover:border-primary hover:text-primary">
                      <Layers className="h-6 w-6" /> New payroll run
                    </Link>
                  </div>
                ) : <p className="py-16 text-center text-sm text-muted-foreground">No payroll runs{stage ? ` at “${stage}”` : ""}.</p>}
              </>
            ) : (
              <FrappeDataTable columns={columns} rows={runs} rowKey={(r) => r.name} loading={isLoading} error={error} onRetry={() => void mutate()}
                onRowClick={open} title="Payroll runs" subtitle={`${runs.length} runs`} exportFilename="payroll-runs" printTitle="Payroll runs"
                rowActions={(r) => [
                  { label: "Open run", icon: <PlayCircle className="h-4 w-4" />, onClick: () => open(r) },
                  { label: "View slips", icon: <Banknote className="h-4 w-4" />, onClick: () => navigate(`/payroll/salary-slips?payroll_entry=${encodeURIComponent(r.name)}`) },
                ]}
                emptyTitle="No payroll runs" emptyDescription="Start one with New payroll run." />
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
