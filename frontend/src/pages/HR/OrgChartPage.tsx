/** /hr/org-chart — organisation tree: company → leadership → employee groups → departments → staff by grade.
 * Chart view (top-down cards with connectors) and Outline view (collapsible tree with search).
 * Backend hr_insights.org_tree (grades and groups from baogee_textile.org_setup). */
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Building2, ChevronDown, ChevronRight, Crown, Factory, Layers, ListTree, Network, Paintbrush, PackageCheck, Search, ShieldCheck, Users, Wrench, X,
} from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { ThemeTabs } from "@/components/hr/theme-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCompanyContext } from "@/hooks/useCompanyContext";
import { useHrInsights } from "@/hooks/useHrInsights";
import { cn } from "@/utils/cn";

interface Person { employee: string; employee_name: string; designation?: string; grade?: string; department?: string; image?: string; employment_type?: string }
interface Dept { department: string; label: string; head: Person; count: number; by_grade: Record<string, number>; members: Person[] }
interface Group { group: string; count: number; departments: Dept[]; lead: Person | null }
interface Tree { company: string; total: number; leaders: Person[]; groups: Group[]; grades: Record<string, number>; with_manager: number }

/** Fixed colours (Tailwind needs whole class names). */
const PALETTE = [
  { card: "from-emerald-500 to-teal-600", soft: "bg-emerald-500/10", text: "text-emerald-700 dark:text-emerald-300", ring: "ring-emerald-500/40", bar: "bg-emerald-500" },
  { card: "from-sky-500 to-indigo-600", soft: "bg-sky-500/10", text: "text-sky-700 dark:text-sky-300", ring: "ring-sky-500/40", bar: "bg-sky-500" },
  { card: "from-violet-500 to-fuchsia-600", soft: "bg-violet-500/10", text: "text-violet-700 dark:text-violet-300", ring: "ring-violet-500/40", bar: "bg-violet-500" },
  { card: "from-amber-500 to-orange-600", soft: "bg-amber-500/10", text: "text-amber-700 dark:text-amber-300", ring: "ring-amber-500/40", bar: "bg-amber-500" },
  { card: "from-rose-500 to-pink-600", soft: "bg-rose-500/10", text: "text-rose-700 dark:text-rose-300", ring: "ring-rose-500/40", bar: "bg-rose-500" },
  { card: "from-cyan-500 to-blue-600", soft: "bg-cyan-500/10", text: "text-cyan-700 dark:text-cyan-300", ring: "ring-cyan-500/40", bar: "bg-cyan-500" },
  { card: "from-slate-500 to-slate-700", soft: "bg-slate-500/10", text: "text-slate-700 dark:text-slate-300", ring: "ring-slate-500/40", bar: "bg-slate-500" },
];
const GROUP_ICON: Record<string, typeof Factory> = {
  "Dyeing & Processing": Factory, "Printing (Digital & Rotary)": Paintbrush, "Finishing, Checking & Packing": PackageCheck,
  "Security & General Services": ShieldCheck, "Engineering & Utilities": Wrench, "Management & Office": Building2,
};
const GRADE_TONE: Record<string, string> = {
  "G-1": "bg-amber-500", "G-2": "bg-orange-500", "G-3": "bg-violet-500", "G-4": "bg-sky-500",
  "G-5": "bg-teal-500", "G-6": "bg-emerald-500", "G-7": "bg-slate-400", "G-8": "bg-stone-400",
};
const gradeTone = (g?: string) => GRADE_TONE[(g || "").slice(0, 3)] ?? "bg-muted-foreground/40";
const shortGrade = (g?: string) => (g || "").slice(0, 3) || "—";
const title = (s?: string) => (s || "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

function Avatar({ p, size = "md", className }: { p: Person; size?: "sm" | "md" | "lg"; className?: string }) {
  const s = size === "lg" ? "h-14 w-14 text-base" : size === "sm" ? "h-7 w-7 text-[10px]" : "h-10 w-10 text-xs";
  return p.image
    ? <img src={p.image} alt="" className={cn("shrink-0 rounded-full object-cover ring-2 ring-white dark:ring-white/10", s, className)} />
    : <span className={cn("flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary/80 to-primary font-semibold text-primary-foreground ring-2 ring-white dark:ring-white/10", s, className)}>{initials(p.employee_name)}</span>;
}

function GradeBar({ by }: { by: Record<string, number> }) {
  const total = Object.values(by).reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
      {Object.entries(by).sort().map(([g, n]) => <div key={g} title={`${g}: ${n}`} className={gradeTone(g)} style={{ width: `${(n / total) * 100}%` }} />)}
    </div>
  );
}

/** Child slot in a top-down tree: draws the elbow from the parent's line to this child. */
const BRANCH = "relative px-2 pt-6 before:absolute before:top-0 before:right-1/2 before:w-1/2 before:border-t-2 before:border-primary/25 "
  + "after:absolute after:top-0 after:left-1/2 after:h-6 after:w-1/2 after:border-l-2 after:border-t-2 after:border-primary/25 "
  + "first:before:border-t-0 last:after:border-t-0";
const Stem = () => <div className="mx-auto h-6 w-0.5 bg-primary/25" />;

export default function OrgChartPage() {
  const { company } = useCompanyContext();
  const { data, isLoading } = useHrInsights<Tree>("org_tree", { company }, Boolean(company));
  const [view, setView] = useState<"chart" | "outline">("chart");
  const [group, setGroup] = useState<string | null>(null);
  const [dept, setDept] = useState<Dept | null>(null);
  const [search, setSearch] = useState("");
  const groups = data?.groups ?? [];
  const colour = useMemo(() => Object.fromEntries(groups.map((g, i) => [g.group, PALETTE[Math.min(i, PALETTE.length - 1)]])), [groups]);
  const open = groups.find((g) => g.group === group) ?? null;

  return (
    <div className="space-y-5">
      <PageHeader title="Organization Tree" icon={<Network className="h-5 w-5" />}
        subtitle={data ? `${data.total} people · ${groups.length} groups · ${groups.reduce((n, g) => n + g.departments.length, 0)} departments` : "Company structure by group, department and grade"}
        actions={<>
          <Link to="/hr/departments"><Button variant="outline" size="sm"><Building2 className="h-4 w-4" /> Departments</Button></Link>
          <Link to="/hr/employee-groups"><Button variant="outline" size="sm"><Users className="h-4 w-4" /> Groups</Button></Link>
        </>} />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <ThemeTabs value={view} onChange={setView} className="flex-1" tabs={[
          { key: "chart", icon: Network, title: "Chart", text: "Top-down tree of groups and departments" },
          { key: "outline", icon: ListTree, title: "Outline", text: "Everyone, folded by group, department and grade" },
        ]} />
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          {Object.entries(data?.grades ?? {}).map(([g, n]) => (
            <span key={g} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5" title={g}>
              <span className={cn("h-2 w-2 rounded-full", gradeTone(g))} />{g.replace(/^G-\d+ /, `${shortGrade(g)} `)} <b className="tabular-nums text-foreground">{n}</b>
            </span>
          ))}
        </div>
      </div>

      {isLoading && !data && <div className="surface rounded-2xl p-10 text-center text-muted-foreground">Loading…</div>}

      {data && view === "chart" && (
        <section className="surface overflow-x-auto rounded-2xl p-6">
          <div className="mx-auto w-max min-w-full text-center">
            {/* company */}
            <div className="mx-auto inline-flex items-center gap-3 rounded-2xl bg-gradient-to-br from-primary to-primary/80 px-6 py-4 text-start text-primary-foreground shadow-lg shadow-primary/25">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/20 ring-1 ring-white/30"><Building2 className="h-6 w-6" /></span>
              <div><p className="text-lg font-bold leading-tight">{data.company}</p><p className="text-xs opacity-85">{data.total} active employees</p></div>
            </div>
            <Stem />
            {/* leadership */}
            <div className="mx-auto max-w-5xl rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3">
              <p className="mb-2 flex items-center justify-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300"><Crown className="h-3.5 w-3.5" /> Leadership</p>
              <div className="flex flex-wrap justify-center gap-2">
                {data.leaders.map((p) => <PersonCard key={p.employee} p={p} />)}
              </div>
            </div>
            <Stem />
            {/* groups */}
            <div className="flex justify-center">
              {groups.map((g) => {
                const c = colour[g.group];
                const Icon = GROUP_ICON[g.group] ?? Layers;
                const on = group === g.group;
                return (
                  <div key={g.group} className={BRANCH}>
                    <button type="button" onClick={() => { setGroup(on ? null : g.group); setDept(null); }}
                      className={cn("w-52 overflow-hidden rounded-2xl border bg-card text-start shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:border-white/10",
                        on && cn("ring-2 ring-offset-2 ring-offset-card", c.ring))}>
                      <div className={cn("flex items-center gap-2 bg-gradient-to-br px-3 py-2.5 text-white", c.card)}>
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="flex-1 truncate text-sm font-semibold">{g.group}</span>
                        <span className="rounded-full bg-white/20 px-2 text-xs font-bold tabular-nums">{g.count}</span>
                      </div>
                      <div className="space-y-2 p-3">
                        {g.lead && <div className="flex items-center gap-2"><Avatar p={g.lead} size="sm" />
                          <div className="min-w-0"><p className="truncate text-xs font-medium">{title(g.lead.employee_name)}</p><p className="truncate text-[10px] text-muted-foreground">{title(g.lead.designation)}</p></div></div>}
                        <GradeBar by={g.departments.reduce<Record<string, number>>((acc, d) => { for (const [k, v] of Object.entries(d.by_grade)) acc[k] = (acc[k] || 0) + v; return acc; }, {})} />
                        <p className={cn("flex items-center justify-between text-[11px] font-medium", c.text)}>
                          {g.departments.length} departments {on ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </p>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* departments of the chosen group */}
          {open && (
            <div className="mt-2">
              <Stem />
              <div className={cn("rounded-2xl p-4", colour[open.group].soft)}>
                <p className={cn("mb-3 text-sm font-semibold", colour[open.group].text)}>{open.group} · {open.departments.length} departments · {open.count} people</p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {open.departments.map((d) => (
                    <button key={d.department || "none"} type="button" onClick={() => setDept(dept?.department === d.department ? null : d)}
                      className={cn("rounded-xl border bg-card p-3 text-start shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:border-white/10",
                        dept?.department === d.department && cn("ring-2", colour[open.group].ring))}>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold">{d.label}</span>
                        <span className={cn("rounded-full px-2 text-xs font-bold tabular-nums", colour[open.group].soft, colour[open.group].text)}>{d.count}</span>
                      </div>
                      <div className="mb-2 flex items-center gap-2">
                        <Avatar p={d.head} size="sm" />
                        <div className="min-w-0"><p className="truncate text-xs font-medium">{title(d.head.employee_name)}</p>
                          <p className="truncate text-[10px] text-muted-foreground">{title(d.head.designation)} · {shortGrade(d.head.grade)}</p></div>
                      </div>
                      <GradeBar by={d.by_grade} />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
          {!open && <p className="mt-6 text-center text-xs text-muted-foreground">Click a group to open its departments, then a department to see its people.</p>}
        </section>
      )}

      {data && view === "outline" && <Outline data={data} colour={colour} search={search} setSearch={setSearch} />}

      {dept && view === "chart" && <DeptPanel d={dept} onClose={() => setDept(null)} />}

      {data && data.with_manager === 0 && (
        <p className="text-center text-xs text-muted-foreground">
          Built from grades and employee groups. Department heads are each department's highest grade. Set "Reports To" on employees to record exact reporting lines.
        </p>
      )}
    </div>
  );
}

function PersonCard({ p }: { p: Person }) {
  return (
    <Link to={`/hr/employees/${encodeURIComponent(p.employee)}`}
      className={cn("flex w-56 items-center gap-2.5 rounded-xl border bg-card p-2.5 text-start shadow-sm transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md dark:border-white/10")}>
      <Avatar p={p} />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{title(p.employee_name)}</p>
        <p className="truncate text-xs text-muted-foreground">{title(p.designation)}</p>
        <p className="truncate text-[10px] text-muted-foreground">{p.department ? p.department.replace(/ - [^-]+$/, "") : ""}</p>
      </div>
    </Link>
  );
}

function byGrade(members: Person[]) {
  const m: Record<string, Person[]> = {};
  for (const p of members) (m[p.grade || "No grade"] ||= []).push(p);
  return Object.entries(m).sort(([a], [b]) => a.localeCompare(b));
}

function DeptPanel({ d, onClose }: { d: Dept; onClose: () => void }) {
  return (
    <section className="surface rounded-2xl">
      <header className="flex items-center gap-3 border-b px-5 py-3 dark:border-white/10">
        <Avatar p={d.head} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">{d.label}</p>
          <p className="text-xs text-muted-foreground">Head: {title(d.head.employee_name)} · {title(d.head.designation)} · {d.count} people</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}><X className="h-4 w-4" /></Button>
      </header>
      <div className="space-y-4 p-5">
        {byGrade(d.members).map(([g, people]) => (
          <div key={g}>
            <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-muted-foreground"><span className={cn("h-2.5 w-2.5 rounded-full", gradeTone(g))} />{g} · {people.length}</p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {people.map((p) => <PersonCard key={p.employee} p={p} />)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Fold({ label, count, depth, open, onToggle, icon, tone, children }: {
  label: ReactNode; count?: number; depth: number; open: boolean; onToggle: () => void; icon?: ReactNode; tone?: string; children: ReactNode;
}) {
  return (
    <div className={cn(depth > 0 && "ms-4 border-s-2 border-primary/15 ps-3")}>
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm hover:bg-accent/50">
        {open ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
        {icon}
        <span className={cn("flex-1 truncate font-medium", tone)}>{label}</span>
        {count !== undefined && <span className="rounded-full bg-muted px-2 text-xs tabular-nums text-muted-foreground">{count}</span>}
      </button>
      {open && <div className="pb-1">{children}</div>}
    </div>
  );
}

function Outline({ data, colour, search, setSearch }: { data: Tree; colour: Record<string, (typeof PALETTE)[number]>; search: string; setSearch: (s: string) => void }) {
  const [openKeys, setOpen] = useState<Set<string>>(new Set(["root", "leaders"]));
  const q = search.trim().toLowerCase();
  const hit = (p: Person) => !q || `${p.employee} ${p.employee_name} ${p.designation ?? ""}`.toLowerCase().includes(q);
  const isOpen = (k: string) => Boolean(q) || openKeys.has(k);
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const allKeys = () => ["root", "leaders", ...data.groups.flatMap((g) => [g.group, ...g.departments.flatMap((d) => [`${g.group}|${d.department}`, ...byGrade(d.members).map(([gr]) => `${g.group}|${d.department}|${gr}`)])])];
  const Row = ({ p }: { p: Person }) => (
    <Link to={`/hr/employees/${encodeURIComponent(p.employee)}`} className="ms-4 flex items-center gap-2 border-s-2 border-primary/15 py-1 ps-5 text-sm hover:bg-accent/40">
      <Avatar p={p} size="sm" />
      <span className="truncate font-medium">{title(p.employee_name)}</span>
      <span className="truncate text-xs text-muted-foreground">{title(p.designation)}</span>
      <span className="ms-auto me-2 text-[10px] text-muted-foreground">{p.employee}</span>
    </Link>
  );
  return (
    <section className="surface rounded-2xl">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3 dark:border-white/10">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="h-9 ps-8" placeholder="Find a person or designation" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button variant="outline" size="sm" onClick={() => setOpen(new Set(allKeys()))}>Expand all</Button>
        <Button variant="ghost" size="sm" onClick={() => setOpen(new Set(["root"]))}>Collapse</Button>
      </header>
      <div className="max-h-[70vh] overflow-auto p-3">
        <Fold label={data.company} count={data.total} depth={0} open={isOpen("root")} onToggle={() => toggle("root")} icon={<Building2 className="h-4 w-4 text-primary" />}>
          {data.leaders.some(hit) && (
            <Fold label="Leadership" count={data.leaders.length} depth={1} open={isOpen("leaders")} onToggle={() => toggle("leaders")}
              icon={<Crown className="h-4 w-4 text-amber-500" />} tone="text-amber-700 dark:text-amber-300">
              {data.leaders.filter(hit).map((p) => <Row key={p.employee} p={p} />)}
            </Fold>
          )}
          {data.groups.map((g) => {
            const depts = g.departments.filter((d) => d.members.some(hit));
            if (!depts.length) return null;
            const Icon = GROUP_ICON[g.group] ?? Layers;
            return (
              <Fold key={g.group} label={g.group} count={g.count} depth={1} open={isOpen(g.group)} onToggle={() => toggle(g.group)}
                icon={<Icon className={cn("h-4 w-4", colour[g.group]?.text)} />} tone={colour[g.group]?.text}>
                {depts.map((d) => {
                  const dk = `${g.group}|${d.department}`;
                  return (
                    <Fold key={dk} depth={2} count={d.count} open={isOpen(dk)} onToggle={() => toggle(dk)}
                      label={<>{d.label} <span className="text-xs font-normal text-muted-foreground">· head {title(d.head.employee_name)}</span></>}>
                      {byGrade(d.members.filter(hit)).map(([gr, people]) => {
                        const gk = `${dk}|${gr}`;
                        return (
                          <Fold key={gk} depth={3} count={people.length} open={isOpen(gk)} onToggle={() => toggle(gk)} label={gr}
                            icon={<span className={cn("h-2.5 w-2.5 rounded-full", gradeTone(gr))} />}>
                            {people.map((p) => <Row key={p.employee} p={p} />)}
                          </Fold>
                        );
                      })}
                    </Fold>
                  );
                })}
              </Fold>
            );
          })}
        </Fold>
      </div>
    </section>
  );
}
