/** /hr/holiday-lists/new and /hr/holiday-lists/:name — the Holiday List form in React: dates, "Add weekly holidays",
 * "Add local holidays" (the desk's own controller methods, run on the unsaved form), a year calendar and the
 * holidays table. */
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import useSWR from "swr";
import { CalendarDays, CalendarHeart, CalendarPlus, Eraser, Globe2, Plus, Repeat, Trash2 } from "lucide-react";
import { FormHero, HeroChip, Panel, SaveBar } from "@/components/hr/form-kit";
import { Field } from "@/components/hr/bulk-tool-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useDocMutations, useDocument, type Doc } from "@/hooks/useDoc";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { humanizeError, postCall, postCallForDoc, stripHtml } from "@/services/frappe";
import { formatDate } from "@/utils/dates";
import { cn } from "@/utils/cn";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
interface Hol { key: string; holiday_date: string; description: string; weekly_off: number; is_half_day: number }
interface Countries { countries: { value: string; label: string }[]; subdivisions_by_country: Record<string, string[]> }

let seq = 0;
const newKey = () => `h${++seq}`;
const toRows = (list: Doc[] | undefined): Hol[] => (list ?? []).map((h) => ({
  key: newKey(), holiday_date: String(h.holiday_date ?? ""), description: stripHtml(String(h.description ?? "")),
  weekly_off: h.weekly_off ? 1 : 0, is_half_day: h.is_half_day ? 1 : 0,
}));
const sortRows = (rows: Hol[]) => [...rows].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default function HolidayListFormPage() {
  const { name: routeName } = useParams();
  const isNew = !routeName || routeName === "new";
  const name = isNew ? undefined : decodeURIComponent(routeName);
  const navigate = useNavigate();
  const { data: doc, isLoading, mutate } = useDocument("Holiday List", name);
  const { createDoc, updateDoc, deleteDoc } = useDocMutations("Holiday List");

  const year = new Date().getFullYear();
  const [v, setV] = useState({ holiday_list_name: "", from_date: `${year}-01-01`, to_date: `${year}-12-31`, color: "", weekly_off: "Sunday", is_half_day: 0, country: "", subdivision: "" });
  const [rows, setRows] = useState<Hol[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<"" | "weekly" | "local">("");
  const [show, setShow] = useState<"all" | "holidays" | "weekly">("all");
  const [focus, setFocus] = useState("");
  const [confirm, setConfirm] = useState<"" | "clear" | "delete">("");

  useEffect(() => {
    if (isNew) { setRows([]); setDirty(false); return; }
    if (!doc) return;
    setV((s) => ({ ...s, holiday_list_name: String(doc.holiday_list_name ?? doc.name), from_date: String(doc.from_date ?? ""), to_date: String(doc.to_date ?? ""),
      color: String(doc.color ?? ""), weekly_off: String(doc.weekly_off || s.weekly_off), country: String(doc.country ?? ""), subdivision: String(doc.subdivision ?? "") }));
    setRows(sortRows(toRows(doc.holidays as Doc[])));
    setDirty(false);
  }, [isNew, doc]);

  const set = (k: keyof typeof v, val: string | number) => { setV((s) => ({ ...s, [k]: val })); setDirty(true); };
  const editRows = (fn: (r: Hol[]) => Hol[]) => { setRows((r) => fn(r)); setDirty(true); };
  const datesOk = Boolean(v.from_date && v.to_date && v.from_date <= v.to_date);

  const { data: countries } = useSWR<Countries>("holiday.countries", () =>
    postCall<Countries>("run_doc_method", { method: "get_supported_countries", docs: JSON.stringify({ doctype: "Holiday List", holiday_list_name: "draft", __islocal: 1 }) }));
  const countryOpts = useMemo(() => [...(countries?.countries ?? [])].sort((a, b) => a.label.localeCompare(b.label)), [countries]);
  const subdivisions = (v.country && countries?.subdivisions_by_country?.[v.country]) || [];

  /** Run one of the desk form's buttons (a Holiday List controller method) on the unsaved form and take its rows. */
  async function runDesk(method: "get_weekly_off_dates" | "get_local_holidays", what: "weekly" | "local") {
    if (!datesOk) return toast.error("Set the From and To dates first.");
    setBusy(what);
    try {
      const before = rows.length;
      const out = await postCallForDoc<Doc>(method, {
        doctype: "Holiday List", __islocal: 1, holiday_list_name: v.holiday_list_name || "draft", from_date: v.from_date, to_date: v.to_date,
        weekly_off: v.weekly_off, is_half_day: v.is_half_day, country: v.country, subdivision: v.subdivision,
        holidays: rows.map(({ key: _k, ...h }) => h),
      });
      const next = sortRows(toRows(out?.holidays as Doc[]));
      setRows(next);
      setDirty(true);
      const added = next.length - before;
      toast.success(added ? `${added} day${added === 1 ? "" : "s"} added — save to keep them` : "Nothing new: those days are already in the list");
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy("");
    }
  }

  function addDay(date: string) {
    if (rows.some((r) => r.holiday_date === date)) { setFocus(date); return; }
    editRows((r) => sortRows([...r, { key: newKey(), holiday_date: date, description: "Holiday", weekly_off: 0, is_half_day: 0 }]));
    setFocus(date);
  }

  async function save() {
    if (!v.holiday_list_name.trim()) return toast.error("Enter the holiday list name.");
    if (!datesOk) return toast.error("To Date cannot be before From Date.");
    const outside = rows.find((r) => r.holiday_date < v.from_date || r.holiday_date > v.to_date);
    if (outside) return toast.error(`The holiday on ${formatDate(outside.holiday_date)} is outside the list's dates.`);
    const dup = rows.find((r, i) => rows.findIndex((x) => x.holiday_date === r.holiday_date) !== i);
    if (dup) return toast.error(`${formatDate(dup.holiday_date)} is in the list twice.`);
    if (rows.some((r) => !r.holiday_date || !r.description.trim())) return toast.error("Every holiday needs a date and a description.");
    setSaving(true);
    const payload: Doc = {
      holiday_list_name: v.holiday_list_name.trim(), from_date: v.from_date, to_date: v.to_date, color: v.color || null,
      weekly_off: v.weekly_off, country: v.country || null, subdivision: v.subdivision || null,
      holidays: rows.map(({ key: _k, ...h }) => h),
    };
    try {
      if (isNew) {
        const created = await createDoc(payload);
        toast.success("Holiday list created");
        notifyDataChanged();
        navigate(`/hr/holiday-lists/${encodeURIComponent(created.name)}`, { replace: true });
      } else {
        await updateDoc(name!, payload);
        toast.success("Holiday list saved");
        notifyDataChanged();
        await mutate();
      }
      setDirty(false);
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setConfirm("");
    try {
      await deleteDoc(name!);
      toast.success("Holiday list deleted");
      notifyDataChanged();
      navigate("/hr/holiday-lists");
    } catch (e) {
      toast.error(humanizeError(e));
    }
  }

  const holidays = rows.filter((r) => !r.weekly_off).length;
  const weekly = rows.length - holidays;
  const shown = rows.filter((r) => show === "all" || (show === "weekly" ? r.weekly_off : !r.weekly_off));
  const byDate = useMemo(() => new Map(rows.map((r) => [r.holiday_date, r])), [rows]);

  if (!isNew && isLoading && !doc) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="space-y-5 pb-4">
      <FormHero backTo="/hr/holiday-lists" backLabel="Back to holiday lists" icon={CalendarHeart} hue="red" kicker="Holiday List"
        title={isNew ? (v.holiday_list_name || "New holiday list") : v.holiday_list_name}
        chips={datesOk ? <><HeroChip>{formatDate(v.from_date)} – {formatDate(v.to_date)}</HeroChip>{v.country && <HeroChip>{v.country}</HeroChip>}</> : undefined}
        figures={[
          { label: "Total", value: rows.length },
          { label: "Holidays", value: holidays, tone: "text-rose-600" },
          { label: "Weekly offs", value: weekly, tone: "text-sky-600" },
        ]} />

      <div className="grid gap-5 xl:grid-cols-3">
        <Panel icon={CalendarDays} title="Details" description={isNew ? "The name is the list's ID and cannot change later" : "Holidays outside these dates are not allowed"}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Holiday list name" required className="sm:col-span-2">
              <Input value={v.holiday_list_name} readOnly={!isNew} onChange={(e) => set("holiday_list_name", e.target.value)} placeholder={`e.g. BGT ${year}`} />
            </Field>
            <Field label="From date" required><Input type="date" value={v.from_date} onChange={(e) => set("from_date", e.target.value)} /></Field>
            <Field label="To date" required><Input type="date" value={v.to_date} min={v.from_date} onChange={(e) => set("to_date", e.target.value)} /></Field>
            <Field label="Colour" hint="Shown on calendars">
              <div className="flex items-center gap-2">
                <input type="color" value={v.color || "#e11d48"} onChange={(e) => set("color", e.target.value)} className="h-9 w-12 cursor-pointer rounded-md border border-input bg-transparent" aria-label="Colour" />
                {v.color && <Button variant="ghost" size="xs" onClick={() => set("color", "")}>Clear</Button>}
              </div>
            </Field>
          </div>
        </Panel>

        <Panel icon={Repeat} title="Add weekly holidays" description="Adds every chosen weekday between the dates">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Weekly off">
              <Select value={v.weekly_off} onChange={(e) => set("weekly_off", e.target.value)} aria-label="Weekly off">
                {WEEKDAYS.map((d) => <option key={d}>{d}</option>)}
              </Select>
            </Field>
            <div className="flex items-end pb-2">
              <Checkbox label="Is half day" checked={Boolean(v.is_half_day)} onChange={(e) => set("is_half_day", e.target.checked ? 1 : 0)} className="text-sm" />
            </div>
          </div>
          <Button className="mt-4" variant="primary" size="sm" disabled={!datesOk || !!busy} loading={busy === "weekly"} onClick={() => void runDesk("get_weekly_off_dates", "weekly")}>
            <CalendarPlus className="h-4 w-4" /> Add to holidays
          </Button>
        </Panel>

        <Panel icon={Globe2} title="Add local holidays" description="Public holidays of a country (Eid dates are estimates — check them)">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Country">
              <Select value={v.country} onChange={(e) => { set("country", e.target.value); set("subdivision", ""); }} aria-label="Country">
                <option value="">Select country</option>
                {countryOpts.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </Select>
            </Field>
            <Field label="Subdivision">
              <Select value={v.subdivision} onChange={(e) => set("subdivision", e.target.value)} disabled={!subdivisions.length} aria-label="Subdivision">
                <option value="">{subdivisions.length ? "Whole country" : "None"}</option>
                {subdivisions.map((s) => <option key={s}>{s}</option>)}
              </Select>
            </Field>
          </div>
          <Button className="mt-4" variant="primary" size="sm" disabled={!datesOk || !v.country || !!busy} loading={busy === "local"} onClick={() => void runDesk("get_local_holidays", "local")}>
            <CalendarPlus className="h-4 w-4" /> Add local holidays
          </Button>
        </Panel>
      </div>

      {datesOk && <YearCalendar from={v.from_date} to={v.to_date} byDate={byDate} focus={focus} onDay={addDay} />}

      <section className="surface rounded-2xl">
        <header className="flex flex-col gap-3 border-b px-5 py-4 sm:flex-row sm:items-center dark:border-white/10">
          <h2 className="flex-1 text-sm font-semibold">Holidays <Badge variant="primary" className="ms-1">{rows.length}</Badge></h2>
          <div className="flex gap-1 rounded-lg bg-muted p-1 text-xs">
            {([["all", `All ${rows.length}`], ["holidays", `Holidays ${holidays}`], ["weekly", `Weekly offs ${weekly}`]] as const).map(([k, l]) => (
              <button key={k} type="button" onClick={() => setShow(k)} className={cn("rounded-md px-2.5 py-1 font-medium", show === k ? "bg-background shadow-sm" : "text-muted-foreground")}>{l}</button>
            ))}
          </div>
          <Button variant="outline" size="sm" disabled={!datesOk} onClick={() => addDay(nextFree(v.from_date, v.to_date, byDate))}><Plus className="h-4 w-4" /> Add holiday</Button>
          <Button variant="ghost" size="sm" disabled={!rows.length} onClick={() => setConfirm("clear")}><Eraser className="h-4 w-4" /> Clear table</Button>
        </header>
        <div className="max-h-[520px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-muted/60 text-xs text-muted-foreground backdrop-blur">
              <tr>
                <th className="px-4 py-2.5 text-start font-medium">Date</th>
                <th className="px-3 py-2.5 text-start font-medium">Day</th>
                <th className="px-3 py-2.5 text-start font-medium">Description</th>
                <th className="px-3 py-2.5 text-center font-medium">Weekly off</th>
                <th className="px-3 py-2.5 text-center font-medium">Half day</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 && <tr><td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">No holidays yet — add weekly offs, local holidays, or click a day on the calendar.</td></tr>}
              {shown.map((r) => {
                const out = r.holiday_date && (r.holiday_date < v.from_date || r.holiday_date > v.to_date);
                const upd = (patch: Partial<Hol>) => editRows((all) => all.map((x) => (x.key === r.key ? { ...x, ...patch } : x)));
                return (
                  <tr key={r.key} className={cn("border-t dark:border-white/5", focus === r.holiday_date && "bg-primary/10", out && "bg-destructive/5")}>
                    <td className="px-4 py-1.5"><Input type="date" className="h-8 w-40" value={r.holiday_date} min={v.from_date} max={v.to_date}
                      onChange={(e) => upd({ holiday_date: e.target.value })} onBlur={() => editRows(sortRows)} /></td>
                    <td className="px-3 py-1.5 text-muted-foreground">{r.holiday_date ? WEEKDAYS[new Date(`${r.holiday_date}T00:00`).getDay()].slice(0, 3) : ""}</td>
                    <td className="px-3 py-1.5"><Input className="h-8" value={r.description} onChange={(e) => upd({ description: e.target.value })} /></td>
                    <td className="px-3 py-1.5 text-center"><Checkbox aria-label="Weekly off" checked={Boolean(r.weekly_off)} onChange={(e) => upd({ weekly_off: e.target.checked ? 1 : 0 })} /></td>
                    <td className="px-3 py-1.5 text-center"><Checkbox aria-label="Half day" checked={Boolean(r.is_half_day)} onChange={(e) => upd({ is_half_day: e.target.checked ? 1 : 0 })} /></td>
                    <td className="px-2 py-1.5"><Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" aria-label="Remove"
                      onClick={() => editRows((all) => all.filter((x) => x.key !== r.key))}><Trash2 className="h-4 w-4" /></Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <SaveBar isNew={isNew} dirty={dirty} saving={saving} createLabel="Create holiday list" onSave={() => void save()}
        onCancel={() => navigate("/hr/holiday-lists")} onDelete={isNew ? undefined : () => setConfirm("delete")} />

      <ConfirmDialog open={confirm === "clear"} onClose={() => setConfirm("")} destructive
        onConfirm={() => { editRows(() => []); setConfirm(""); }}
        title="Clear all holidays?" description="Removes every row from the table. Nothing is saved until you press Save." confirmLabel="Clear table" />
      <ConfirmDialog open={confirm === "delete"} onClose={() => setConfirm("")} destructive onConfirm={() => void remove()}
        title={`Delete ${name}?`} description="This cannot be undone. A list used by a company, shift or assignment cannot be deleted." confirmLabel="Delete" />
    </div>
  );
}

function nextFree(from: string, to: string, byDate: Map<string, Hol>) {
  const d = new Date(`${from}T00:00`);
  const end = new Date(`${to}T00:00`);
  while (d <= end && byDate.has(iso(d))) d.setDate(d.getDate() + 1);
  return iso(d <= end ? d : new Date(`${from}T00:00`));
}

/** Every month between the dates; holidays in rose, weekly offs in sky, half days dashed. Click a free day to add it. */
function YearCalendar({ from, to, byDate, focus, onDay }: { from: string; to: string; byDate: Map<string, Hol>; focus: string; onDay: (d: string) => void }) {
  const months: Date[] = [];
  const start = new Date(`${from.slice(0, 7)}-01T00:00`);
  const end = new Date(`${to}T00:00`);
  for (const m = new Date(start); m <= end && months.length < 36; m.setMonth(m.getMonth() + 1)) months.push(new Date(m));
  return (
    <section className="surface rounded-2xl p-5">
      <div className="mb-4 flex flex-wrap items-center gap-4 text-xs">
        <h2 className="flex-1 text-sm font-semibold">Calendar</h2>
        <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded bg-rose-500" /> Holiday</span>
        <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded bg-sky-500" /> Weekly off</span>
        <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border-2 border-dashed border-amber-500" /> Half day</span>
        <span className="text-muted-foreground">Click a free day to add a holiday</span>
      </div>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {months.map((m) => {
          const first = (m.getDay() + 6) % 7;
          const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
          return (
            <div key={m.toISOString()}>
              <p className="mb-1.5 text-xs font-semibold">{m.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</p>
              <div className="grid grid-cols-7 gap-0.5 text-center text-[10px]">
                {DOW.map((d) => <span key={d} className="text-muted-foreground">{d.slice(0, 2)}</span>)}
                {Array.from({ length: first }, (_, i) => <span key={`b${i}`} />)}
                {Array.from({ length: days }, (_, i) => {
                  const d = iso(new Date(m.getFullYear(), m.getMonth(), i + 1));
                  const h = byDate.get(d);
                  const outside = d < from || d > to;
                  return (
                    <button key={d} type="button" disabled={outside} onClick={() => onDay(d)}
                      title={h ? `${formatDate(d)} · ${h.description}${h.is_half_day ? " (half day)" : ""}` : formatDate(d)}
                      className={cn("aspect-square rounded text-[11px] tabular-nums transition",
                        outside ? "opacity-25" : h ? (h.weekly_off ? "bg-sky-500 text-white" : "bg-rose-500 font-semibold text-white") : "hover:bg-accent",
                        h?.is_half_day && "border-2 border-dashed border-amber-400",
                        focus === d && "ring-2 ring-primary ring-offset-1")}>
                      {i + 1}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
