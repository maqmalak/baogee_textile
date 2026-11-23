import { useState } from "react";
import { useNavigate } from "react-router-dom";
import useSWR from "swr";
import toast from "react-hot-toast";
import { Ban, FilePlus2, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SectionCard } from "@/components/common/section-card";
import type { ExtraContext } from "@/components/doc/doc-config";
import { getCall, humanizeError, postCall } from "@/services/frappe";
import { notifyDataChanged } from "@/hooks/useRealtime";
import { formatMoney } from "@/utils/currency";

interface Je { name: string; voucher_type: string; posting_date: string; amount: number }
interface Impact {
  docstatus: number; status: string; draft_slips: number; submitted_slips: number; net: number;
  journal_entries: Je[]; bank_entries: Je[]; can_cancel: boolean; can_delete: boolean; queued: boolean;
}
type Kind = "cancel" | "delete" | "slips" | "recreate";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Cancel / delete for a payroll run, with what each one touches spelled out first (payroll_actions.run_impact). */
export function PayrollRunActions({ ctx }: { ctx: ExtraContext }) {
  const navigate = useNavigate();
  const name = ctx.name!;
  const { data: im, mutate } = useSWR(["run-impact", name, ctx.docstatus, ctx.values.modified],
    () => getCall<Impact>("baogee_textile.payroll_actions.run_impact", { name }));
  const [ask, setAsk] = useState<Kind | null>(null);
  const [busy, setBusy] = useState(false);
  if (!im) return null;
  const slips = im.draft_slips + im.submitted_slips;
  const cur = ctx.values.currency as string | undefined;
  const jes = im.journal_entries.map((j) => `${j.name} (${j.voucher_type})`).join(", ");

  const text: Record<Kind, { title: string; body: string; label: string }> = {
    cancel: {
      title: "Cancel this payroll run?",
      body: [
        slips ? `${plural(slips, "salary slip")} (${im.submitted_slips} submitted, ${im.draft_slips} draft, net ${formatMoney(im.net, cur)}) will be cancelled and deleted.` : "It has no salary slips.",
        im.journal_entries.length ? `Journal entries cancelled: ${jes}.` : "",
        im.bank_entries.length ? "Salaries already paid through the bank entry will show as unpaid." : "",
        im.queued ? "With more than 50 slips this runs in the background — refresh in a few minutes." : "",
        "You can then amend or delete the run.",
      ].filter(Boolean).join(" "),
      label: "Cancel payroll run",
    },
    delete: { title: "Delete this payroll run?", body: "The payroll entry is removed permanently. This cannot be undone.", label: "Delete payroll run" },
    slips: {
      title: `Delete ${plural(im.draft_slips, "draft salary slip")}?`,
      body: `The draft slips of this run are removed so you can fix attendance, salaries or additional salary and create them again. Submitted slips are not touched.`,
      label: "Delete draft slips",
    },
    recreate: { title: "Create the salary slips again?", body: "A draft salary slip is made for every employee in this run, with today's attendance and salary data.", label: "Create slips" },
  };

  const go = async () => {
    if (!ask) return;
    setBusy(true);
    try {
      if (ask === "cancel") {
        await postCall("frappe.client.cancel", { doctype: "Payroll Entry", name });
        toast.success(im.queued ? "Cancellation queued" : "Payroll run cancelled");
      } else if (ask === "delete") {
        await postCall("frappe.client.delete", { doctype: "Payroll Entry", name });
        toast.success("Payroll run deleted");
        notifyDataChanged();
        navigate("/payroll/entries");
        return;
      } else if (ask === "slips") {
        const r = await postCall<{ deleted: number }>("baogee_textile.payroll_actions.delete_draft_slips", { payroll_entry: name });
        toast.success(`${plural(r?.deleted ?? 0, "draft slip")} deleted`);
      } else {
        await postCall("baogee_textile.payroll_actions.recreate_slips", { payroll_entry: name });
        toast.success("Salary slips are being created");
      }
      notifyDataChanged();
      void mutate();
      ctx.reload();
      setAsk(null);
    } catch (e) {
      toast.error(humanizeError(e));
    } finally {
      setBusy(false);
    }
  };

  const showSlips = im.docstatus === 1 && im.draft_slips > 0;
  const showRecreate = im.docstatus === 1 && slips === 0;
  if (!im.can_cancel && !im.can_delete && !showSlips && !showRecreate) return null;

  return (
    <SectionCard title="Cancel or delete" description="Each action says what it will change before anything happens.">
      <div className="flex flex-wrap gap-2">
        {showSlips && (
          <Button size="sm" variant="outline" onClick={() => setAsk("slips")} disabled={busy}>
            <Trash2 className="h-4 w-4" /> Delete {plural(im.draft_slips, "draft slip")}
          </Button>
        )}
        {showRecreate && (
          <Button size="sm" variant="outline" onClick={() => setAsk("recreate")} disabled={busy}>
            <FilePlus2 className="h-4 w-4" /> Create salary slips again
          </Button>
        )}
        {im.can_cancel && (
          <Button size="sm" variant="danger" onClick={() => setAsk("cancel")} disabled={busy}>
            {busy && ask === "cancel" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />} Cancel payroll run
          </Button>
        )}
        {im.can_delete && (
          <Button size="sm" variant="danger" onClick={() => setAsk("delete")} disabled={busy}>
            <Trash2 className="h-4 w-4" /> Delete payroll run
          </Button>
        )}
      </div>
      {im.docstatus === 1 && (
        <p className="mt-3 text-xs text-muted-foreground">
          {slips ? `${plural(slips, "slip")} · ${im.submitted_slips} submitted · ${im.draft_slips} draft` : "No salary slips"}
          {im.journal_entries.length ? ` · journal entries: ${jes}` : ""}
        </p>
      )}
      <ConfirmDialog open={!!ask} title={ask ? text[ask].title : ""} description={ask ? text[ask].body : ""}
        confirmLabel={ask ? text[ask].label : ""} destructive={ask !== "recreate"} loading={busy}
        onConfirm={() => void go()} onClose={() => !busy && setAsk(null)} />
    </SectionCard>
  );
}
