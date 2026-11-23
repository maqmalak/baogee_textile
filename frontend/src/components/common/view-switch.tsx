import { useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { LayoutGrid, List } from "lucide-react";
import { cn } from "@/utils/cn";

export interface PageTab { value: string; label: string; icon?: ReactNode; badge?: ReactNode }

/** Page-level tabs (e.g. Insights | List), kept in the URL as `?tab=` so links and refresh keep the place. */
export function usePageTab(tabs: PageTab[], fallback = tabs[0]?.value) {
  const [params, setParams] = useSearchParams();
  const current = tabs.some((t) => t.value === params.get("tab")) ? params.get("tab")! : fallback;
  const set = (v: string) => {
    const next = new URLSearchParams(params);
    if (v === fallback) next.delete("tab"); else next.set("tab", v);
    setParams(next, { replace: true });
  };
  return [current, set] as const;
}

export function PageTabs({ tabs, value, onChange, right }: { tabs: PageTab[]; value: string; onChange: (v: string) => void; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="tablist" className="inline-flex rounded-2xl border border-border bg-card/80 p-1 shadow-sm backdrop-blur">
        {tabs.map((t) => {
          const on = t.value === value;
          return (
            <button key={t.value} type="button" role="tab" aria-selected={on} onClick={() => onChange(t.value)}
              className={cn("flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-all",
                on ? "bg-primary text-primary-foreground shadow-md shadow-primary/25" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
              {t.icon}
              {t.label}
              {t.badge !== undefined && t.badge !== null && (
                <span className={cn("rounded-full px-1.5 text-[11px] tabular-nums", on ? "bg-primary-foreground/20" : "bg-muted")}>{t.badge}</span>
              )}
            </button>
          );
        })}
      </div>
      {right}
    </div>
  );
}

export type ListView = "list" | "cards";

/** List / card view, remembered per page in this browser. */
export function useListView(key: string, fallback: ListView = "list") {
  const storeKey = `list-view:${key}`;
  const [view, setView] = useState<ListView>(() => {
    try {
      const v = localStorage.getItem(storeKey);
      return v === "cards" || v === "list" ? v : fallback;
    } catch {
      return fallback;
    }
  });
  const set = (v: ListView) => {
    setView(v);
    try {
      localStorage.setItem(storeKey, v);
    } catch {
      /* not remembered */
    }
  };
  return [view, set] as const;
}

export function ViewToggle({ value, onChange }: { value: ListView; onChange: (v: ListView) => void }) {
  const btn = (v: ListView, icon: ReactNode, label: string) => (
    <button type="button" onClick={() => onChange(v)} aria-pressed={value === v} title={`${label} view`}
      className={cn("flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
        value === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
      {icon} {label}
    </button>
  );
  return (
    <div className="inline-flex rounded-xl bg-muted p-0.5">
      {btn("list", <List className="h-3.5 w-3.5" />, "List")}
      {btn("cards", <LayoutGrid className="h-3.5 w-3.5" />, "Cards")}
    </div>
  );
}

/** Simple pager for card grids (server-side pages). */
export function CardPager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3 pt-2 text-xs text-muted-foreground">
      <span>{page * pageSize + 1}–{Math.min(total, (page + 1) * pageSize)} of {total.toLocaleString()}</span>
      <div className="flex gap-1">
        <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)} className="rounded-lg border px-2.5 py-1 hover:bg-muted disabled:opacity-40">Previous</button>
        <span className="px-2 py-1 tabular-nums">{page + 1} / {pages}</span>
        <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className="rounded-lg border px-2.5 py-1 hover:bg-muted disabled:opacity-40">Next</button>
      </div>
    </div>
  );
}
