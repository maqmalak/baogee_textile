/** Holiday Lists: each calendar with its weekly offs, holidays, the next holiday and who follows it. */
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import useSWR from "swr";
import { CalendarDays, CalendarHeart, Plus, Search, Users2 } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getCall } from "@/services/frappe";
import { formatDate } from "@/utils/dates";
import { cn } from "@/utils/cn";

export interface HolidayListSummary {
  name: string; from_date: string; to_date: string; total_holidays: number; color?: string; country?: string;
  weekly_offs: number; holidays: number; next_holiday?: string; next_description?: string; weekly_days: string[];
  companies: string[]; employees: number; shifts: string[]; current: boolean;
}

export default function HolidayListsPage() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const { data, isLoading } = useSWR("baogee.holiday_lists_overview", () => getCall<HolidayListSummary[]>("baogee_textile.bulk_tools.holiday_lists_overview"));
  const rows = useMemo(() => (data ?? []).filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase())), [data, q]);

  return (
    <div className="space-y-5">
      <PageHeader title="Holiday Lists" icon={<CalendarDays className="h-5 w-5" />}
        subtitle="Company holiday calendars used by attendance, leave and payroll"
        actions={<>
          <Link to="/hr/holiday-list-assignment-tool"><Button variant="outline" size="sm"><Users2 className="h-4 w-4" /> Assign to employees</Button></Link>
          <Link to="/hr/holiday-lists/new"><Button variant="create" size="sm"><Plus className="h-4 w-4" /> New holiday list</Button></Link>
        </>} />

      <div className="relative max-w-sm">
        <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input className="h-9 ps-8" placeholder="Search holiday lists" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {isLoading && !data && <p className="text-sm text-muted-foreground">Loading…</p>}
      {data && rows.length === 0 && (
        <div className="surface rounded-2xl p-10 text-center text-sm text-muted-foreground">
          No holiday lists yet. <Link to="/hr/holiday-lists/new" className="text-primary hover:underline">Create the first one</Link>.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => (
          <button key={r.name} type="button" onClick={() => navigate(`/hr/holiday-lists/${encodeURIComponent(r.name)}`)}
            className="surface group rounded-2xl p-5 text-start transition hover:-translate-y-px hover:shadow-md">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow" style={{ background: r.color || "hsl(var(--primary))" }}>
                <CalendarHeart className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold group-hover:text-primary">{r.name}</p>
                <p className="text-xs text-muted-foreground">{formatDate(r.from_date)} – {formatDate(r.to_date)}</p>
              </div>
              {r.current && <Badge variant="success">Current</Badge>}
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <Figure label="Total" value={r.total_holidays} />
              <Figure label="Holidays" value={r.holidays} tone="text-rose-600" />
              <Figure label={`Weekly off${r.weekly_days.length ? ` (${r.weekly_days.map((d) => d.slice(0, 3)).join(", ")})` : ""}`} value={r.weekly_offs} tone="text-sky-600" />
            </div>
            {r.next_holiday && (
              <p className="mt-3 truncate text-xs"><span className="text-muted-foreground">Next:</span> <b>{formatDate(r.next_holiday)}</b> · {r.next_description}</p>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
              {r.companies.map((c) => <Badge key={c} variant="primary">Company: {c}</Badge>)}
              {r.employees > 0 && <Badge variant="info">{r.employees} employee{r.employees === 1 ? "" : "s"}</Badge>}
              {r.shifts.map((s) => <Badge key={s} variant="secondary">Shift: {s}</Badge>)}
              {!r.companies.length && !r.employees && !r.shifts.length && <span className="text-muted-foreground">Not used yet</span>}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="surface-inset rounded-xl px-2 py-2">
      <p className={cn("text-xl font-bold tabular-nums", tone)}>{value}</p>
      <p className="truncate text-[11px] text-muted-foreground">{label}</p>
    </div>
  );
}
