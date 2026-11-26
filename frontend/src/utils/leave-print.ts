/** The leave application print: an A4 form (light theme, same look as the payslip) sent to the browser's print dialog. */
import { openPrintDialog } from "@/utils/print";

const esc = (v: unknown) =>
  (v === null || v === undefined ? "" : String(v)).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const date = (d?: unknown) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }) : "—");
const strip = (v?: string) => (v ? v.replace(/ - [A-Z0-9]{2,6}$/, "").replace(/\s{2,}/g, " ") : "—");
const num = (x: unknown) => (Number(x) || 0).toLocaleString(undefined, { maximumFractionDigits: 1 });

export function printLeaveApplication({ doc, ctx, approverLabel }: { doc: Record<string, any>; ctx: Record<string, any> | null; approverLabel: string }) {
  const e = ctx?.employee ?? {};
  const bal = ctx?.balances?.[doc.leave_type];
  const company = doc.company || e.company || "";
  const status = String(doc.status || "Open");
  const tone = status === "Approved" ? "#047857" : status === "Rejected" || status === "Cancelled" ? "#be123c" : "#b45309";
  const row = (k: string, v: unknown) => `<div class="kv"><span>${esc(k)}</span><b>${esc(v || "—")}</b></div>`;
  const hol = (ctx?.holidays ?? []).filter((h: any) => !h.weekly_off);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(doc.name || "Leave Application")}</title><style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: "Inter", "Segoe UI", Roboto, Arial, sans-serif; color: #1f2933; font-size: 11px; line-height: 1.5; }
  .sheet { border: 1px solid #d9e2ec; border-radius: 10px; overflow: hidden; }
  .head { display: flex; justify-content: space-between; align-items: center; padding: 18px 22px; background: #f3faf9; border-bottom: 2px solid #14595b; }
  .co { font: 700 18px/1.1 Georgia, "Times New Roman", serif; color: #0f3d3e; }
  .co-sub { font-size: 9.5px; color: #486581; letter-spacing: 1.6px; text-transform: uppercase; margin-top: 3px; }
  .title { text-align: right; } .title h1 { margin: 0; font-size: 15px; color: #14595b; letter-spacing: .5px; text-transform: uppercase; }
  .title p { margin: 2px 0 0; color: #486581; }
  .badge { display: inline-block; margin-top: 4px; padding: 2px 10px; border-radius: 999px; border: 1px solid ${tone}; color: ${tone}; font-weight: 700; font-size: 10px; text-transform: uppercase; letter-spacing: 1px; }
  .sec { padding: 14px 22px; border-bottom: 1px solid #e4e7eb; }
  .sec h2 { margin: 0 0 8px; font-size: 10px; text-transform: uppercase; letter-spacing: 1.4px; color: #14595b; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 28px; }
  .kv { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px dotted #d9e2ec; padding: 3px 0; } .kv span { color: #627d98; }
  .band { display: flex; gap: 0; margin: 4px 0 0; border: 1px solid #c6e7e1; border-radius: 8px; overflow: hidden; background: #f0fbf8; }
  .band div { flex: 1; text-align: center; padding: 10px 6px; border-right: 1px solid #c6e7e1; } .band div:last-child { border-right: 0; }
  .band b { display: block; font-size: 18px; color: #0f3d3e; } .band span { font-size: 9px; color: #486581; text-transform: uppercase; letter-spacing: 1px; }
  .reason { min-height: 46px; padding: 8px 10px; border: 1px solid #e4e7eb; border-radius: 6px; background: #fbfcfd; white-space: pre-wrap; }
  .sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 26px; padding: 40px 22px 18px; }
  .sign div { border-top: 1px solid #9fb3c8; padding-top: 5px; text-align: center; color: #486581; font-size: 10px; }
  .foot { padding: 8px 22px; font-size: 9px; color: #829ab1; display: flex; justify-content: space-between; }
  </style></head><body><div class="sheet">
  <div class="head"><div><div class="co">${esc(company)}</div><div class="co-sub">Human Resources</div></div>
    <div class="title"><h1>Leave Application</h1><p>${esc(doc.name || "Draft")} · ${date(doc.posting_date)}</p><span class="badge">${esc(status)}</span></div></div>
  <div class="sec"><h2>Employee</h2><div class="grid">
    ${row("Name", e.employee_name || doc.employee_name)}${row("Employee ID", doc.employee)}
    ${row("Department", strip(e.department || doc.department))}${row("Designation", e.designation)}
    ${row("Card no", e.attendance_device_id)}${row("Date of joining", e.date_of_joining ? date(e.date_of_joining) : "")}
  </div></div>
  <div class="sec"><h2>Leave</h2><div class="grid">
    ${row("Leave type", doc.leave_type)}${row("Half day", doc.half_day ? `Yes${doc.half_day_date ? ` — ${date(doc.half_day_date)}` : ""}` : "No")}
    ${row("From", date(doc.from_date))}${row("To", date(doc.to_date))}
  </div>
  <div class="band"><div><b>${num(doc.total_leave_days)}</b><span>Leave days</span></div><div><b>${num(ctx?.calendar_days)}</b><span>Calendar days</span></div>
    ${bal ? `<div><b>${num(bal.total_leaves)}</b><span>Allocated</span></div><div><b>${num(bal.leaves_taken)}</b><span>Taken</span></div><div><b>${num(bal.remaining_leaves)}</b><span>Balance</span></div>` : ""}</div>
  ${hol.length ? `<p style="margin:8px 0 0;color:#627d98">Holidays in range: ${hol.map((h: any) => `${esc(date(h.holiday_date))} (${esc(h.description)})`).join(", ")}</p>` : ""}
  </div>
  <div class="sec"><h2>Reason</h2><div class="reason">${esc(doc.description || "")}</div></div>
  <div class="sec"><h2>Approval</h2><div class="grid">${row("Leave approver", approverLabel || doc.leave_approver)}${row("Decision", status === "Open" ? "Pending" : status)}</div></div>
  <div class="sign"><div>Employee</div><div>Head of Department</div><div>HR Manager</div></div>
  <div class="foot"><span>${esc(company)} · Leave Application ${esc(doc.name || "")}</span><span>Printed ${esc(new Date().toLocaleString("en-GB"))}</span></div>
  </div></body></html>`;
  openPrintDialog(html);
}
