/** Compact tabs as small tiles in the selected theme colour: the chosen one filled, the others tinted.
 * Used by the Attendance Tool and the Attendance page (Insights / Attendance list). */
import type { ComponentType } from "react";
import { cn } from "@/utils/cn";

export interface ThemeTab<K extends string> {
  key: K;
  icon: ComponentType<{ className?: string }>;
  title: string;
  /** one short line under the title (hidden on small screens) */
  text?: string;
  badge?: string;
  /** amber badge: something waiting */
  warn?: boolean;
}

export function ThemeTabs<K extends string>({ tabs, value, onChange, className }: {
  tabs: ThemeTab<K>[]; value: K; onChange: (k: K) => void; className?: string;
}) {
  return (
    <div role="tablist" className={cn("flex flex-wrap gap-2", className)}>
      {tabs.map((tb) => {
        const on = value === tb.key;
        const Icon = tb.icon;
        return (
          <button key={tb.key} type="button" role="tab" aria-selected={on} onClick={() => onChange(tb.key)} title={tb.text}
            className={cn("group relative flex min-w-0 items-center gap-2.5 overflow-hidden rounded-xl border py-1.5 ps-1.5 pe-3 text-left transition",
              on ? "border-primary bg-primary text-primary-foreground shadow-md shadow-primary/25"
                : "border-primary/15 bg-primary/5 hover:-translate-y-px hover:border-primary/40 hover:bg-primary/10 hover:shadow-sm")}>
            {on && <span aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/20 via-transparent to-black/10" />}
            <span className={cn("relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg ring-1 ring-inset transition",
              on ? "bg-white/20 ring-white/30" : "bg-primary text-primary-foreground shadow-sm ring-white/25 group-hover:scale-105")}>
              <span aria-hidden className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/30 to-white/0" />
              <Icon className="relative h-4 w-4" />
            </span>
            <span className="relative min-w-0">
              <span className="flex items-center gap-2">
                <span className="truncate text-sm font-semibold leading-tight">{tb.title}</span>
                {tb.badge && <span className={cn("shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium tabular-nums",
                  on ? "bg-white/20" : tb.warn ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-primary/10 text-primary")}>{tb.badge}</span>}
              </span>
              {tb.text && <span className={cn("hidden truncate text-[11px] leading-tight md:block", on ? "text-primary-foreground/80" : "text-muted-foreground")}>{tb.text}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
