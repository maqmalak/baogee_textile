import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import useSWR from "swr";
import toast from "react-hot-toast";
import { useFrappeEventListener } from "frappe-react-sdk";
import {
  AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Database, Download, ExternalLink, FileSpreadsheet, FileUp, History, Info, Loader2,
  Play, RefreshCw, Search, Sparkles, Upload, XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { SectionCard } from "@/components/common/section-card";
import { StatusBadge } from "@/components/common/status-badge";
import { PageTabs, usePageTab } from "@/components/common/view-switch";
import { FrappeDataTable, type ColumnDef } from "@/components/tables/data-table";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getCall, humanizeError, postCall, uploadFile } from "@/services/frappe";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { docUrl } from "@/app/doc-routes";
import { formatDate } from "@/utils/dates";
import { cn } from "@/utils/cn";

const DI = "frappe.core.doctype.data_import.data_import";
const QUICK = [
  "Employee", "Attendance", "Employee Checkin", "Salary Structure Assignment", "Additional Salary", "Leave Allocation",
  "Leave Application", "Employee Advance", "Shift Assignment", "Holiday List", "Department", "Designation",
];

interface Option { value: string; label: string; group: string; reqd?: number }
interface FieldRow { fieldname: string; label: string; fieldtype?: string; reqd?: number }
interface Info { doctype: string; is_submittable: number; required: string[]; fields: FieldRow[]; children: { fieldname: string; label: string; doctype: string; required: string[]; fields: FieldRow[] }[]; options: Option[]; can_create: boolean; can_write: boolean; records: number }
interface Col { header_title?: string; skip_import?: boolean; map_to_field?: string; df?: { fieldname: string; label: string; parent: string; reqd?: number; fieldtype: string } }
interface Warning { row?: number; col?: number; message: string; type?: string }
interface Preview { columns: Col[]; data: unknown[][]; warnings: Warning[]; max_rows_exceeded?: boolean; total_number_of_rows?: number; max_rows_in_preview?: number }
interface Log { success: number; docname?: string; messages?: string; exception?: string; row_indexes?: string }
interface Status { status: string; success?: number; failed?: number; total_records?: number }
interface Hist { name: string; reference_doctype: string; import_type: string; status: string; payload_count: number; success: number; failed: number; file_name: string; owner: string; creation: string }

const STEPS = ["What to import", "Upload file", "Check & map", "Import"];
const stripHtml = (s: string) => s.replace(/<[^>]+>/g, "");
const parseMsgs = (m?: string): string[] => {
  if (!m) return [];
  try {
    const arr = JSON.parse(m) as ({ message?: string; title?: string } | string)[];
    return arr.map((x) => stripHtml(typeof x === "string" ? (() => { try { return JSON.parse(x).message ?? x; } catch { return x; } })() : x.message ?? x.title ?? ""));
  } catch {
    return [stripHtml(m)];
  }
};
const rowsOf = (s?: string) => { try { return (JSON.parse(s ?? "[]") as number[]).join(", "); } catch { return s ?? ""; } };

function Stepper({ step, onGo, maxStep }: { step: number; onGo: (n: number) => void; maxStep: number }) {
  return (
    <ol className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {STEPS.map((label, i) => {
        const state = i < step ? "done" : i === step ? "current" : "todo";
        return (
          <li key={label}>
            <button type="button" disabled={i > maxStep} onClick={() => onGo(i)}
              className={cn("flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition",
                state === "current" ? "border-primary bg-primary/10" : state === "done" ? "border-emerald-500/40 bg-emerald-500/5 hover:bg-emerald-500/10" : "border-border opacity-60")}>
              <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold",
                state === "done" ? "bg-emerald-500 text-white" : state === "current" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                {state === "done" ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
              </span>
              <span className="text-sm font-medium">{label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Step 1: DocType, insert / update, options, template download. */
function ChooseStep({ doctype, setDoctype, importType, setImportType, submit, setSubmit, mute, setMute, info }: {
  doctype: string; setDoctype: (v: string) => void; importType: string; setImportType: (v: string) => void; submit: boolean; setSubmit: (v: boolean) => void;
  mute: boolean; setMute: (v: boolean) => void; info?: Info;
}) {
  const [q, setQ] = useState("");
  const [tplWhich, setTplWhich] = useState<"required" | "all" | "custom">("required");
  // ticked template fields: "fieldname" for the record, "<table>:<fieldname>" for child-table rows
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [fq, setFq] = useState("");
  const [showFields, setShowFields] = useState(false);
  const groups = useMemo(() => !info ? [] : [
    { key: "", label: info.doctype, fields: info.fields.map((f) => ({ ...f, key: f.fieldname, locked: !!f.reqd && f.fieldname !== "naming_series" })) },
    ...info.children.map((c) => ({ key: c.fieldname, label: c.label, fields: c.fields.map((f) => ({ ...f, key: `${c.fieldname}:${f.fieldname}`, locked: false })) })),
  ], [info]);
  const allKeys = useMemo(() => groups.flatMap((g) => g.fields.map((f) => f.key)), [groups]);
  const reqKeys = useMemo(() => !info ? [] : [
    ...info.required, ...info.children.flatMap((c) => c.required.map((r) => `${c.fieldname}:${r}`)),
  ], [info]);
  const lockedKeys = useMemo(() => new Set(groups.flatMap((g) => g.fields.filter((f) => f.locked).map((f) => f.key))), [groups]);
  // preset → ticks; new doctype starts at "Required only"
  useEffect(() => { setTplWhich("required"); setPicked(new Set(reqKeys)); }, [reqKeys]);
  const preset = (w: string) => {
    setTplWhich(w as "required");
    if (w === "required") setPicked(new Set(reqKeys));
    if (w === "all") setPicked(new Set(allKeys));
    if (w === "custom") setShowFields(true);
  };
  const tick = (k: string) => {
    if (lockedKeys.has(k)) return;
    const n = new Set(picked);
    if (n.has(k)) n.delete(k); else n.add(k);
    setPicked(n); setTplWhich("custom");
  };
  const tickGroup = (keys: string[], on: boolean) => {
    const n = new Set(picked);
    keys.forEach((k) => (on ? n.add(k) : !lockedKeys.has(k) && n.delete(k)));
    setPicked(n); setTplWhich("custom");
  };
  const [tplData, setTplData] = useState<"blank_template" | "5_records" | "all">("blank_template");
  const [tplType, setTplType] = useState<"CSV" | "Excel">("Excel");
  const { data: all } = useSWR("di-doctypes", () => getCall<{ name: string; module: string }[]>("frappe.client.get_list",
    { doctype: "DocType", fields: JSON.stringify(["name", "module"]), filters: JSON.stringify([["istable", "=", 0], ["issingle", "=", 0]]), limit_page_length: 0, order_by: "name asc" }),
    { revalidateOnFocus: false });
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? (all ?? []).filter((d) => d.name.toLowerCase().includes(s)).slice(0, 12) : [];
  }, [all, q]);

  const download = async () => {
    try {
      const fields = await getCall<Record<string, string[]>>("baogee_textile.data_import_tools.template_fields",
        { doctype, which: "chosen", fields: JSON.stringify([...new Set([...picked, ...lockedKeys])]) });
      const p = new URLSearchParams({ doctype, file_type: tplType, export_records: tplData, export_fields: JSON.stringify(fields) });
      window.open(`/api/method/${DI}.download_template?${p}`, "_blank");
    } catch (e) {
      toast.error(humanizeError(e));
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <SectionCard title="Import into" description="Pick the type of record your file holds" className="lg:col-span-2">
        <div className="space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search any document type…"
              className="h-10 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
            {matches.length > 0 && (
              <div className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border bg-popover p-1 shadow-lg">
                {matches.map((d) => (
                  <button key={d.name} type="button" onClick={() => { setDoctype(d.name); setQ(""); }}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-muted">
                    <span>{d.name}</span><span className="text-[11px] text-muted-foreground">{d.module}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">Common</p>
            <div className="flex flex-wrap gap-2">
              {QUICK.map((d) => (
                <button key={d} type="button" onClick={() => setDoctype(d)}
                  className={cn("rounded-full border px-3 py-1.5 text-xs font-medium transition",
                    doctype === d ? "border-primary bg-primary text-primary-foreground shadow" : "hover:border-primary/50 hover:bg-primary/5")}>
                  {d}
                </button>
              ))}
            </div>
          </div>
          {doctype && (
            <div className="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/15 text-primary"><Database className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{doctype}</p>
                <p className="text-xs text-muted-foreground">
                  {info ? <>{info.records.toLocaleString()} existing records · required:{" "}
                    {info.required.filter((f) => f !== "naming_series").length
                      ? info.required.filter((f) => f !== "naming_series").map((f, i) => (
                          <span key={f} className="font-medium text-rose-600 dark:text-rose-400">{i ? ", " : ""}{info.fields.find((x) => x.fieldname === f)?.label ?? f}<b>*</b></span>))
                      : "none"}</> : "Loading…"}
                </p>
              </div>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { v: "Insert New Records", t: "Insert new records", d: "Every row becomes a new record.", ok: info?.can_create !== false },
              { v: "Update Existing Records", t: "Update existing records", d: "Rows are matched on the ID column; only filled columns change.", ok: info?.can_write !== false },
            ].map((o) => (
              <button key={o.v} type="button" disabled={!o.ok} onClick={() => setImportType(o.v)}
                className={cn("rounded-xl border p-3 text-left transition disabled:opacity-40",
                  importType === o.v ? "border-primary bg-primary/10 ring-1 ring-primary" : "hover:bg-muted/50")}>
                <p className="text-sm font-semibold">{o.t}</p>
                <p className="text-xs text-muted-foreground">{o.d}</p>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-5 text-sm">
            {!!info?.is_submittable && (
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={submit} onChange={(e) => setSubmit(e.target.checked)} /> Submit after import
              </label>
            )}
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={mute} onChange={(e) => setMute(e.target.checked)} /> Don't send emails
            </label>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Template" description="Start from a file with the right columns">
        {doctype ? (
          <div className="space-y-3 text-sm">
            <Choice label="Columns" value={tplWhich} onChange={preset} options={[["required", "Required"], ["all", "All fields"], ["custom", "Choose"]]} />
            <div className="rounded-xl border border-border">
              <button type="button" onClick={() => setShowFields((x) => !x)} className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium hover:bg-muted/50">
                <span><b className="text-foreground">{new Set([...picked, ...lockedKeys]).size}</b> of {allKeys.length} fields ticked</span>
                <span className="text-primary">{showFields ? "Hide fields" : "Show fields"}</span>
              </button>
              {showFields && (
                <div className="border-t border-border p-2">
                  <input value={fq} onChange={(e) => setFq(e.target.value)} placeholder="Find a field…"
                    className="mb-2 h-8 w-full rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring" />
                  <div className="max-h-80 space-y-3 overflow-auto pr-1">
                    {groups.map((g) => {
                      const s2 = fq.trim().toLowerCase();
                      const fl = g.fields.filter((f) => !s2 || `${f.label} ${f.fieldname}`.toLowerCase().includes(s2));
                      if (!fl.length) return null;
                      const on = fl.filter((f) => picked.has(f.key) || f.locked).length;
                      return (
                        <div key={g.key || "_"}>
                          <div className="sticky top-0 z-10 flex items-center justify-between bg-card py-1">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.label}{g.key ? " (table)" : ""} · {on}/{fl.length}</span>
                            <span className="flex gap-2 text-[11px]">
                              <button type="button" className="text-primary hover:underline" onClick={() => tickGroup(fl.map((f) => f.key), true)}>All</button>
                              <button type="button" className="text-muted-foreground hover:underline" onClick={() => tickGroup(fl.map((f) => f.key), false)}>None</button>
                            </span>
                          </div>
                          <ul className="space-y-0.5">
                            {fl.map((f) => {
                              const checked = f.locked || picked.has(f.key);
                              return (
                                <li key={f.key}>
                                  <label className={cn("flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-muted/60", f.locked && "cursor-default")}
                                    title={f.locked ? "Required — always in the template" : f.fieldname}>
                                    <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={checked} disabled={f.locked} onChange={() => tick(f.key)} />
                                    <span className={cn("min-w-0 flex-1 truncate", f.reqd ? "font-medium text-rose-600 dark:text-rose-400" : checked ? "text-foreground" : "text-muted-foreground")}>
                                      {f.label}{f.reqd ? <span className="ml-0.5 font-bold text-rose-600">*</span> : null}
                                    </span>
                                    <span className="shrink-0 text-[10px] text-muted-foreground/70">{f.fieldtype}</span>
                                  </label>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <Choice label="Rows" value={tplData} onChange={(v) => setTplData(v as "blank_template")} options={[["blank_template", "Blank"], ["5_records", "5 samples"], ["all", "All records"]]} />
            <Choice label="Format" value={tplType} onChange={(v) => setTplType(v as "CSV")} options={[["Excel", "Excel"], ["CSV", "CSV"]]} />
            <Button variant="outline" className="w-full" onClick={() => void download()}><Download className="h-4 w-4" /> Download template</Button>
            <p className="text-xs text-muted-foreground">
              {importType.startsWith("Update") ? "For updates, download with records — keep the ID column and change only what you need." : "Fill one row per record. Keep the header row as it is."}
            </p>
          </div>
        ) : <p className="py-8 text-center text-sm text-muted-foreground">Choose what to import first.</p>}
      </SectionCard>
    </div>
  );
}

function Choice({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      <div role="radiogroup" aria-label={label} className="inline-flex w-full gap-0.5 rounded-lg border border-border bg-muted/60 p-0.5">
        {options.map(([v, t]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
            className={cn("flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition",
              value === v ? "bg-primary text-primary-foreground shadow-sm shadow-primary/30" : "text-muted-foreground hover:bg-background hover:text-foreground")}>
            {value === v && <CheckCircle2 className="h-3.5 w-3.5" />}{t}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function DataImportPage() {
  const TABS = [
    { value: "new", label: "New import", icon: <Sparkles className="h-4 w-4" /> },
    { value: "history", label: "History", icon: <History className="h-4 w-4" /> },
  ];
  const [tab, setTab] = usePageTab(TABS, "new");
  const [params, setParams] = useSearchParams();

  const [step, setStep] = useState(0);
  const [doctype, setDoctype] = useState(params.get("doctype") ?? "");
  const [importType, setImportType] = useState("Insert New Records");
  const [submit, setSubmit] = useState(false);
  const [mute, setMute] = useState(true);
  const [importName, setImportName] = useState<string | null>(params.get("import"));
  const [fileUrl, setFileUrl] = useState<string>("");
  const [fileName, setFileName] = useState<string>("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [logs, setLogs] = useState<Log[]>([]);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const { data: info } = useSWR(doctype ? ["di-info", doctype] : null, () => getCall<Info>("baogee_textile.data_import_tools.doctype_info", { doctype }), { revalidateOnFocus: false });
  const { data: hist, mutate: refreshHist, isLoading: histLoading } = useSWR(tab === "history" || importName ? "di-history" : null,
    () => getCall<Hist[]>("baogee_textile.data_import_tools.recent_imports", { limit: 100 }));

  const reset = () => {
    setStep(0); setImportName(null); setFileUrl(""); setFileName(""); setPreview(null); setMapping({}); setStatus(null); setProgress(null); setLogs([]);
    const p = new URLSearchParams(params); p.delete("import"); setParams(p, { replace: true });
  };

  const loadStatus = useCallback(async (name: string) => {
    const [st, lg] = await Promise.all([
      getCall<Status>(`${DI}.get_import_status`, { data_import_name: name }),
      getCall<Log[]>(`${DI}.get_import_logs`, { data_import: name }),
    ]);
    setStatus(st ?? null);
    setLogs(lg ?? []);
    return st;
  }, []);

  // Opening an import from History (?import=…): show its result.
  useEffect(() => {
    const name = params.get("import");
    if (!name || name === importName && status) return;
    void (async () => {
      try {
        const d = await getCall<{ reference_doctype: string; import_type: string; import_file: string; status: string; submit_after_import: number }>("frappe.client.get", { doctype: "Data Import", name });
        if (!d) return;
        setImportName(name); setDoctype(d.reference_doctype); setImportType(d.import_type); setSubmit(!!d.submit_after_import);
        setFileUrl(d.import_file); setFileName((d.import_file || "").split("/").pop() ?? "");
        if (d.status === "Pending") {
          const pv = await getCall<Preview>(`${DI}.get_preview_from_template`, { data_import: name, import_file: d.import_file });
          setPreview(pv ?? null); setStep(2);
        } else {
          await loadStatus(name); setStep(3);
        }
      } catch (e) {
        toast.error(humanizeError(e));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  useFrappeEventListener("data_import_progress", (d: { data_import?: string; current?: number; total?: number }) => {
    if (d?.data_import && d.data_import === importName && d.total) setProgress({ current: d.current ?? 0, total: d.total });
  });
  useFrappeEventListener("data_import_refresh", (d: { data_import?: string }) => {
    if (d?.data_import && d.data_import === importName) void loadStatus(importName).then(() => setBusy(null));
  });

  const runPreview = async (name: string, url: string) => {
    const pv = await getCall<Preview>(`${DI}.get_preview_from_template`, { data_import: name, import_file: url });
    setPreview(pv ?? null);
  };

  const onFile = async (file: File) => {
    if (!doctype) return toast.error("Choose what to import first");
    if (!/\.(csv|xlsx|xls)$/i.test(file.name)) return toast.error("Use a CSV or Excel (.xlsx) file");
    setBusy("upload");
    try {
      let name = importName;
      if (!name) {
        const doc = await postCall<{ name: string }>("frappe.client.insert", { doc: { doctype: "Data Import", reference_doctype: doctype, import_type: importType, submit_after_import: submit ? 1 : 0, mute_emails: mute ? 1 : 0 } });
        name = doc!.name;
        setImportName(name);
      } else {
        await postCall("frappe.client.set_value", { doctype: "Data Import", name, fieldname: { reference_doctype: doctype, import_type: importType, submit_after_import: submit ? 1 : 0, mute_emails: mute ? 1 : 0 } });
      }
      const f = await uploadFile(file, { doctype: "Data Import", docname: name, fieldname: "import_file", isPrivate: true });
      await postCall("frappe.client.set_value", { doctype: "Data Import", name, fieldname: { import_file: f.file_url, template_options: JSON.stringify({ column_to_field_map: {} }) } });
      setFileUrl(f.file_url); setFileName(file.name); setMapping({});
      await runPreview(name, f.file_url);
      setStep(2);
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy(null);
    }
  };

  const remap = async (col: number, value: string) => {
    if (!importName) return;
    const next = { ...mapping, [String(col)]: value };
    setMapping(next);
    setBusy("remap");
    try {
      await postCall("frappe.client.set_value", { doctype: "Data Import", name: importName, fieldname: { template_options: JSON.stringify({ column_to_field_map: next }) } });
      await runPreview(importName, fileUrl);
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy(null);
    }
  };

  const start = async () => {
    if (!importName) return;
    setBusy("import"); setProgress(null); setStep(3); setLogs([]); setStatus({ status: "Pending" });
    try {
      await postCall("frappe.client.set_value", { doctype: "Data Import", name: importName, fieldname: { submit_after_import: submit ? 1 : 0, mute_emails: mute ? 1 : 0 } });
      await postCall(`${DI}.form_start_import`, { data_import: importName });
      // background job: poll until it leaves Pending (the realtime event usually arrives first)
      for (let i = 0; i < 600; i++) {
        const st = await loadStatus(importName);
        if (st && st.status !== "Pending") break;
        await new Promise((r) => setTimeout(r, 2000));
      }
      notifyDataChanged();
      void refreshHist();
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy(null);
    }
  };

  const retryFailed = async () => {
    if (!importName) return;
    window.open(`/api/method/${DI}.download_errored_template?data_import_name=${encodeURIComponent(importName)}`, "_blank");
  };

  const errors = (preview?.warnings ?? []).filter((w) => w.type !== "info");
  const infos = (preview?.warnings ?? []).filter((w) => w.type === "info");
  const cols = preview?.columns ?? [];
  const mapped = cols.slice(1).filter((c) => !c.skip_import).length;
  const missingReq = info ? info.required.filter((f) => f !== "naming_series" && !cols.some((c) => !c.skip_import && c.df?.fieldname === f && c.df?.parent === doctype)) : [];
  const failed = logs.filter((l) => !l.success);
  const ok = logs.filter((l) => l.success);
  const maxStep = importName && preview ? 3 : doctype ? 1 : 0;

  const histCols: ColumnDef<Hist>[] = [
    { key: "reference_doctype", label: "Imported into", render: (r) => <div><p className="text-sm font-medium">{r.reference_doctype}</p><p className="text-xs text-muted-foreground">{r.import_type.replace(" Records", "")} · {r.file_name || "no file"}</p></div> },
    { key: "creation", label: "When", render: (r) => <span className="text-sm">{formatDate(r.creation)}</span> },
    { key: "payload_count", label: "Rows", align: "right", render: (r) => <span className="tabular-nums">{r.payload_count || "—"}</span> },
    { key: "success", label: "Result", render: (r) => (
      <span className="text-xs tabular-nums"><span className="text-emerald-600">{r.success} ok</span>{r.failed ? <> · <span className="text-rose-600">{r.failed} failed</span></> : null}</span>
    ) },
    { key: "status", label: "Status", render: (r) => <StatusBadge status={r.status} /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Data Import" subtitle="Bring records in from Excel or CSV — check every column before anything is saved" icon={<FileUp className="h-5 w-5" />}
        actions={tab === "new" && step > 0 ? <Button variant="outline" size="sm" onClick={reset}><RefreshCw className="h-4 w-4" /> Start over</Button> : undefined} />

      <PageTabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === "history" && (
        <Card className="p-3">
          <FrappeDataTable columns={histCols} rows={hist ?? []} rowKey={(r) => r.name} loading={histLoading} title="Imports" subtitle={`${(hist ?? []).length} imports`}
            onRowClick={(r) => { const p = new URLSearchParams(); p.set("import", r.name); setParams(p); }}
            emptyTitle="No imports yet" emptyDescription="Your imports will be listed here." exportFilename="data-imports" />
        </Card>
      )}

      {tab === "new" && (
        <>
          <Stepper step={step} onGo={setStep} maxStep={maxStep} />

          {step === 0 && (
            <>
              <ChooseStep doctype={doctype} setDoctype={setDoctype} importType={importType} setImportType={setImportType} submit={submit} setSubmit={setSubmit} mute={mute} setMute={setMute} info={info} />
              <div className="flex justify-end"><Button variant="primary" disabled={!doctype} onClick={() => setStep(1)}>Next: upload file <ArrowRight className="h-4 w-4" /></Button></div>
            </>
          )}

          {step === 1 && (
            <SectionCard title={`Upload your ${doctype} file`} description={`${importType} · CSV or Excel (.xlsx), header row first`}>
              <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) void onFile(f); }}
                onClick={() => fileInput.current?.click()}
                className={cn("flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-16 text-center transition",
                  drag ? "border-primary bg-primary/10" : "border-border hover:border-primary/60 hover:bg-primary/5")}>
                {busy === "upload" ? <Loader2 className="h-10 w-10 animate-spin text-primary" /> : <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary"><Upload className="h-7 w-7" /></span>}
                <div>
                  <p className="font-semibold">{busy === "upload" ? "Reading your file…" : "Drop the file here, or click to choose"}</p>
                  <p className="text-xs text-muted-foreground">{fileName ? `Current: ${fileName} — choose another to replace it` : "Nothing is saved until you press Import."}</p>
                </div>
                <input ref={fileInput} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ""; }} />
              </div>
              <div className="mt-4 flex justify-between">
                <Button variant="outline" onClick={() => setStep(0)}><ArrowLeft className="h-4 w-4" /> Back</Button>
                {preview && <Button variant="primary" onClick={() => setStep(2)}>Next: check <ArrowRight className="h-4 w-4" /></Button>}
              </div>
            </SectionCard>
          )}

          {step === 2 && preview && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-4">
                {[
                  { k: "Rows", v: (preview.total_number_of_rows ?? preview.data.length).toLocaleString(), tone: "text-foreground" },
                  { k: "Columns imported", v: `${mapped} / ${cols.length - 1}`, tone: "text-foreground" },
                  { k: "Problems", v: errors.length, tone: errors.length ? "text-rose-600" : "text-emerald-600" },
                  { k: "Missing required", v: missingReq.length, tone: missingReq.length ? "text-amber-600" : "text-emerald-600" },
                ].map((x) => (
                  <Card key={x.k} className="p-4"><p className="text-xs uppercase tracking-wide text-muted-foreground">{x.k}</p><p className={cn("text-2xl font-bold tabular-nums", x.tone)}>{x.v}</p></Card>
                ))}
              </div>

              {(errors.length > 0 || missingReq.length > 0) && (
                <Card className="border-rose-500/30 bg-rose-500/5 p-4">
                  <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-300"><AlertTriangle className="h-4 w-4" /> Fix these before importing</p>
                  <ul className="max-h-56 space-y-1 overflow-auto text-sm">
                    {missingReq.length > 0 && <li>• Required column{missingReq.length > 1 ? "s" : ""} not in the file: <b>{missingReq.map((f) => info?.fields.find((x) => x.fieldname === f)?.label ?? f).join(", ")}</b> (unless the system fills a default)</li>}
                    {errors.slice(0, 50).map((w, i) => <li key={i}>• {w.row ? <b>Row {w.row}{w.col ? `, column ${w.col}` : ""}: </b> : w.col ? <b>Column {w.col}: </b> : null}{stripHtml(w.message)}</li>)}
                    {errors.length > 50 && <li className="text-muted-foreground">…and {errors.length - 50} more</li>}
                  </ul>
                </Card>
              )}

              <SectionCard title="Columns" description="Each column of your file and the field it fills — change any that are wrong, or skip them">
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {cols.slice(1).map((c, i) => {
                    const idx = i + 1;
                    const current = mapping[String(idx)] ?? (c.skip_import ? "Don't Import" : c.df ? (c.df.parent === doctype ? c.df.fieldname : `${c.df.parent}:${c.df.fieldname}`) : "Don't Import");
                    const req = !c.skip_import && !!(info?.options.find((o) => o.value === current)?.reqd);
                    return (
                      <div key={idx} className={cn("rounded-xl border p-2.5", c.skip_import ? "border-dashed opacity-70" : "border-emerald-500/30 bg-emerald-500/5")}>
                        <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                          <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" /> <span className={cn("truncate", req && "font-medium text-rose-600 dark:text-rose-400")} title={c.header_title}>{c.header_title || `Column ${idx}`}</span>
                          {req && <span className="font-bold text-rose-600">*</span>}
                        </p>
                        <select value={current} disabled={busy === "remap"} onChange={(e) => void remap(idx, e.target.value)}
                          className={cn("mt-1 h-8 w-full rounded-lg border bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring", req ? "border-rose-400 text-rose-700 dark:text-rose-300" : "border-input")}>
                          <option value="Don't Import">— Don't import —</option>
                          {Object.entries((info?.options ?? []).reduce<Record<string, Option[]>>((a, o) => ((a[o.group] ??= []).push(o), a), {})).map(([g, opts]) => (
                            <optgroup key={g} label={g}>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}{o.reqd ? " *" : ""}</option>)}</optgroup>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
                {infos.length > 0 && (
                  <details className="mt-3 text-xs text-muted-foreground">
                    <summary className="cursor-pointer"><Info className="mr-1 inline h-3.5 w-3.5" />{infos.length} note{infos.length > 1 ? "s" : ""} about columns</summary>
                    <ul className="mt-1 space-y-0.5">{infos.map((w, i) => <li key={i}>• {stripHtml(w.message)}</li>)}</ul>
                  </details>
                )}
              </SectionCard>

              <SectionCard title="Preview" description={preview.max_rows_exceeded ? `First ${preview.max_rows_in_preview} of ${preview.total_number_of_rows} rows` : `${preview.data.length} rows`}>
                <div className="max-h-[420px] overflow-auto rounded-xl border">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-muted/90 backdrop-blur">
                      <tr>{cols.map((c, i) => <th key={i} className={cn("whitespace-nowrap px-3 py-2 text-left font-semibold", c.skip_import && i > 0 && "text-muted-foreground line-through")}>{i === 0 ? "#" : c.df?.label ?? c.header_title}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {preview.data.slice(0, 200).map((row, r) => {
                        const bad = errors.some((w) => w.row === row[0]);
                        return (
                          <tr key={r} className={cn(bad && "bg-rose-500/5")}>
                            {row.map((v, i) => <td key={i} className={cn("whitespace-nowrap px-3 py-1.5", i === 0 && "text-muted-foreground", cols[i]?.skip_import && i > 0 && "text-muted-foreground/60")}>{v === null || v === undefined ? "" : String(v)}</td>)}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </SectionCard>

              <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="text-sm">
                  <p className="font-semibold">Ready to {importType.startsWith("Update") ? "update" : "create"} {(preview.total_number_of_rows ?? preview.data.length).toLocaleString()} {doctype} record(s)</p>
                  <p className="text-xs text-muted-foreground">{submit ? "They will be submitted after import. " : ""}Rows with errors are skipped and listed afterwards — the rest go in.</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setStep(1)}><ArrowLeft className="h-4 w-4" /> Change file</Button>
                  <Button variant="primary" onClick={() => void start()} disabled={!!busy}>{busy === "import" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Start import</Button>
                </div>
              </Card>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <Card className="relative overflow-hidden p-6">
                <div className={cn("absolute inset-0 bg-gradient-to-br to-transparent",
                  status?.status === "Success" ? "from-emerald-500/15" : status?.status === "Partial Success" ? "from-amber-500/15" : status?.status === "Error" || status?.status === "Timed Out" ? "from-rose-500/15" : "from-sky-500/10")} />
                <div className="relative flex flex-wrap items-center gap-6">
                  <span className="grid h-14 w-14 place-items-center rounded-2xl bg-background/80 shadow">
                    {status?.status === "Pending" || busy === "import" ? <Loader2 className="h-7 w-7 animate-spin text-sky-600" />
                      : status?.status === "Success" ? <CheckCircle2 className="h-7 w-7 text-emerald-600" />
                      : status?.status === "Partial Success" ? <AlertTriangle className="h-7 w-7 text-amber-600" /> : <XCircle className="h-7 w-7 text-rose-600" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold">{status?.status === "Pending" ? "Importing…" : status?.status ?? "—"}</p>
                    <p className="text-sm text-muted-foreground">{doctype} · {fileName} · {importName}</p>
                    {(status?.status === "Pending" || busy === "import") && progress && (
                      <div className="mt-2 flex items-center gap-2">
                        <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-sky-500 transition-all" style={{ width: `${(progress.current / progress.total) * 100}%` }} /></span>
                        <span className="text-xs tabular-nums">{progress.current} / {progress.total}</span>
                      </div>
                    )}
                  </div>
                  <div className="flex gap-6 text-center">
                    <div><p className="text-2xl font-bold tabular-nums text-emerald-600">{status?.success ?? ok.length}</p><p className="text-xs text-muted-foreground">imported</p></div>
                    <div><p className="text-2xl font-bold tabular-nums text-rose-600">{status?.failed ?? failed.length}</p><p className="text-xs text-muted-foreground">failed</p></div>
                    <div><p className="text-2xl font-bold tabular-nums">{status?.total_records ?? "—"}</p><p className="text-xs text-muted-foreground">rows</p></div>
                  </div>
                </div>
              </Card>

              {failed.length > 0 && (
                <SectionCard title="Rows that failed" description="Fix them in the downloaded file and import it again"
                  actions={<Button size="sm" variant="outline" onClick={() => void retryFailed()}><Download className="h-4 w-4" /> Download failed rows</Button>}>
                  <ul className="divide-y divide-border/60">
                    {failed.map((l, i) => (
                      <li key={i} className="py-2 text-sm">
                        <p className="font-medium text-rose-700 dark:text-rose-300">Row {rowsOf(l.row_indexes)}</p>
                        {(parseMsgs(l.messages).length ? parseMsgs(l.messages) : [l.exception?.split("\n").filter(Boolean).pop() ?? "Failed"]).map((m, j) => <p key={j} className="text-xs text-muted-foreground">{m}</p>)}
                      </li>
                    ))}
                  </ul>
                </SectionCard>
              )}

              {ok.length > 0 && (
                <SectionCard title={`Imported (${ok.length})`} description="Open any record">
                  <div className="flex max-h-64 flex-wrap gap-1.5 overflow-auto">
                    {ok.slice(0, 500).map((l, i) => {
                      if (!l.docname) return null;
                      const u = docUrl(doctype, l.docname);
                      return u.external
                        ? <a key={i} href={u.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs hover:border-primary hover:text-primary">{l.docname}<ExternalLink className="h-3 w-3" /></a>
                        : <Link key={i} to={u.href} className="rounded-full border px-2.5 py-1 text-xs hover:border-primary hover:text-primary">{l.docname}</Link>;
                    })}
                  </div>
                </SectionCard>
              )}

              <div className="flex justify-between">
                <Button variant="outline" onClick={() => { void setTab("history"); }}><History className="h-4 w-4" /> All imports</Button>
                <Button variant="primary" onClick={reset}><Sparkles className="h-4 w-4" /> New import</Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
