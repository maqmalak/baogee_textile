/** /hr/letters — the company's HR letters and prints (BGT print formats in Frappe): pick a letter, pick the
 * document, preview it and print or download the PDF. Backend baogee_textile.letters. */
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import {
  Award, BadgeCheck, CalendarOff, ClipboardList, Download, ExternalLink, FileSignature, FileText, IdCard, LogOut, Mail, Printer,
  ReceiptText, Search, Shuffle, TrendingUp, UserPlus, Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebounced } from "@/hooks/useHrInsights";
import { getCall } from "@/services/frappe";
import { cn } from "@/utils/cn";

interface Letter { format: string; doctype: string; group: string; count: number }
interface Doc { name: string; label: string }

const ICONS: Record<string, typeof FileText> = {
  "BGT Offer Letter": FileSignature, "BGT Appointment Letter": BadgeCheck, "BGT Interview Call Letter": Mail, "BGT Application Status Letter": UserPlus,
  "BGT Manpower Requisition": ClipboardList, "BGT Experience Certificate": Award, "BGT Salary Certificate": Wallet, "BGT Relieving Letter": LogOut,
  "BGT Employee ID Card": IdCard, "BGT Promotion Letter": TrendingUp, "BGT Transfer Order": Shuffle, "BGT Leave Application": CalendarOff,
  "BGT Payslip": ReceiptText, "BGT Clearance Form": ClipboardList,
};
const label = (f: string) => f.replace(/^BGT /, "");
const q = (doctype: string, name: string, format: string) =>
  new URLSearchParams({ doctype, name, format, no_letterhead: "1" }).toString();

export default function LettersPage() {
  const { data: letters } = useSWR<Letter[]>("bgt-letters", () => getCall<Letter[]>("baogee_textile.letters.catalog"));
  const [pick, setPick] = useState<Letter | null>(null);
  const [doc, setDoc] = useState<string>("");
  const [txt, setTxt] = useState("");
  const search = useDebounced(txt);
  useEffect(() => { if (!pick && letters?.length) setPick(letters[0]); }, [letters, pick]);
  const { data: docs, isLoading } = useSWR<Doc[]>(pick ? ["bgt-letter-docs", pick.doctype, search] : null,
    () => getCall<Doc[]>("baogee_textile.letters.documents", { doctype: pick!.doctype, txt: search }));
  useEffect(() => { setDoc(docs?.[0]?.name ?? ""); }, [docs]);
  const groups = useMemo(() => {
    const m: Record<string, Letter[]> = {};
    for (const l of letters ?? []) (m[l.group] ||= []).push(l);
    return Object.entries(m);
  }, [letters]);
  const query = pick && doc ? q(pick.doctype, doc, pick.format) : "";

  return (
    <div className="space-y-5">
      <PageHeader title="Letters & Prints" icon={<Printer className="h-5 w-5" />}
        subtitle="Company letters, certificates and forms — designed print formats from ERPNext, ready to print or save as PDF" />
      <div className="grid gap-5 xl:grid-cols-[300px_320px_minmax(0,1fr)]">
        {/* letters */}
        <section className="surface rounded-2xl p-3">
          {groups.map(([g, items]) => (
            <div key={g} className="mb-3">
              <p className="mb-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{g}</p>
              <div className="space-y-1">
                {items.map((l) => {
                  const Icon = ICONS[l.format] ?? FileText;
                  const on = pick?.format === l.format;
                  return (
                    <button key={l.format} type="button" onClick={() => { setPick(l); setTxt(""); }}
                      className={cn("flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-start text-sm transition",
                        on ? "bg-primary text-primary-foreground shadow-md shadow-primary/25" : "hover:bg-primary/10")}>
                      <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", on ? "bg-white/20" : "bg-primary/10 text-primary")}><Icon className="h-4 w-4" /></span>
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{label(l.format)}</span>
                        <span className={cn("block truncate text-[11px]", on ? "text-primary-foreground/80" : "text-muted-foreground")}>{l.doctype}</span></span>
                      <span className={cn("rounded-full px-1.5 text-[10px] tabular-nums", on ? "bg-white/20" : "bg-muted text-muted-foreground")}>{l.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {!letters && <p className="p-4 text-sm text-muted-foreground">Loading…</p>}
        </section>

        {/* documents */}
        <section className="surface flex max-h-[78vh] flex-col rounded-2xl">
          <div className="border-b p-3 dark:border-white/10">
            <p className="mb-2 text-sm font-semibold">{pick ? `${pick.doctype} records` : "Records"}</p>
            <div className="relative">
              <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input className="h-9 ps-8" placeholder="Search name or ID" value={txt} onChange={(e) => setTxt(e.target.value)} />
            </div>
          </div>
          <div className="flex-1 overflow-auto p-2">
            {isLoading && <p className="p-3 text-sm text-muted-foreground">Loading…</p>}
            {docs && !docs.length && <p className="p-3 text-sm text-muted-foreground">No {pick?.doctype} records yet.</p>}
            {docs?.map((d) => (
              <button key={d.name} type="button" onClick={() => setDoc(d.name)}
                className={cn("mb-1 w-full rounded-lg border px-3 py-2 text-start text-sm transition dark:border-white/10",
                  doc === d.name ? "border-primary bg-primary/10" : "border-transparent hover:bg-accent/50")}>
                <span className="block truncate font-medium">{d.label || d.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{d.name}</span>
              </button>
            ))}
          </div>
        </section>

        {/* preview */}
        <section className="surface flex min-h-[78vh] flex-col rounded-2xl">
          <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3 dark:border-white/10">
            <p className="flex-1 truncate text-sm font-semibold">{pick ? label(pick.format) : "Preview"}{doc ? <span className="font-normal text-muted-foreground"> · {doc}</span> : null}</p>
            <Button variant="outline" size="sm" disabled={!query} onClick={() => window.open(`/printview?${query}`, "_blank")} title="Open in a new tab"><ExternalLink className="h-4 w-4" /></Button>
            <Button variant="outline" size="sm" disabled={!query} onClick={() => window.open(`/api/method/frappe.utils.print_format.download_pdf?${query}`, "_blank")}><Download className="h-4 w-4" /> PDF</Button>
            <Button variant="primary" size="sm" disabled={!query} onClick={() => window.open(`/printview?${query}&trigger_print=1`, "_blank")}><Printer className="h-4 w-4" /> Print</Button>
          </header>
          <div className="flex-1 overflow-hidden rounded-b-2xl bg-white">
            {query ? <iframe key={query} title="Letter preview" src={`/printview?${query}`} className="h-full min-h-[70vh] w-full" />
              : <p className="p-6 text-sm text-muted-foreground">Pick a letter and a record to preview it.</p>}
          </div>
        </section>
      </div>
    </div>
  );
}
