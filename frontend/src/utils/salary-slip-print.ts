/**
 * The payslip print: an A4 page built from salary_slip_insights (the same data as SalarySlipDetailPage) and sent
 * to the browser's print dialog — print to paper or "Save as PDF". No PDF library, no desk print format.
 */
import { openPrintDialog } from "@/utils/print";

interface Line { component: string; amount: number; statistical?: number; additional?: number; full_amount?: number; depends_on_payment_days?: number }
export interface SlipPrintData {
  slip: Record<string, any>;
  employee: Record<string, any>;
  earnings: Line[];
  deductions: Line[];
  attendance: Record<string, number>;
  basic_calc: { monthly: number; source: string; divisor: number; per_day: number; days: number; amount: number } | null;
  ytd?: { gross: number; deductions: number; net: number; slips: number } | null;
}

const esc = (v: unknown) =>
  (v === null || v === undefined ? "" : String(v)).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: unknown, dp = 2) =>
  Number(n || 0).toLocaleString("en-PK", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const date = (d?: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const month = (d?: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : "");
const strip = (v?: string) => (v ? v.replace(/ - [A-Z0-9]{2,6}$/, "").replace(/\s{2,}/g, " ") : "—");
const initials = (name: string) => name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "BG";
const mask = (ac?: string) => (ac && ac.length > 4 ? `•••• ${ac.slice(-4)}` : ac || "");

const STYLES = `
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: "Inter", "Segoe UI", Roboto, Arial, sans-serif; color: #1f2933; font-size: 10.5px; line-height: 1.45; }
  .sheet { border: 1px solid #d9e2ec; border-radius: 10px; overflow: hidden; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 22px;
    background: #f3faf9; color: #0f3d3e; border-bottom: 2px solid #14595b; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .mono { width: 44px; height: 44px; border-radius: 10px; border: 1.5px solid #14595b; color: #14595b; background: #fff; display: grid; place-items: center;
    font: 700 16px/1 Georgia, serif; letter-spacing: .5px; }
  .co { font: 700 18px/1.1 Georgia, "Times New Roman", serif; letter-spacing: .3px; }
  .co-sub { font-size: 9.5px; color: #486581; letter-spacing: 1.6px; text-transform: uppercase; margin-top: 3px; }
  .title { text-align: right; }
  .title .t { font-size: 9.5px; letter-spacing: 3px; text-transform: uppercase; color: #14595b; }
  .title .m { font: 700 17px/1.2 Georgia, serif; }
  .title .p { font-size: 9.5px; color: #486581; }
  .status { display: inline-block; margin-top: 4px; padding: 1px 8px; border-radius: 999px; font-size: 8.5px; letter-spacing: 1px;
    text-transform: uppercase; background: #fff; border: 1px solid #9fc9c5; color: #14595b; }
  .body { padding: 18px 22px 20px; }
  .who { display: grid; grid-template-columns: 1fr auto; gap: 16px; align-items: stretch; }
  .emp-name { font: 700 14px/1.2 Georgia, serif; color: #102a43; }
  .urdu { font-family: "Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", serif; font-size: 12px; color: #486581; direction: rtl; text-align: left; margin-top: 2px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px 18px; margin-top: 10px; }
  .k { font-size: 8px; letter-spacing: 1.2px; text-transform: uppercase; color: #829ab1; }
  .v { font-weight: 600; color: #243b53; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .net { min-width: 175px; border-radius: 10px; padding: 12px 14px; background: #effcf6; border: 1px solid #b8eacd; text-align: right; }
  .net .k { color: #2f8a5b; }
  .net .amt { font: 700 22px/1.15 Georgia, serif; color: #0e6b45; margin-top: 3px; }
  .net .cur { font-size: 11px; font-weight: 600; margin-right: 3px; }
  .net .sub { font-size: 9px; color: #3d7a5c; margin-top: 4px; }
  .days { display: grid; grid-template-columns: repeat(5, 1fr); margin-top: 16px; border: 1px solid #e4e7eb; border-radius: 8px; overflow: hidden; }
  .days div { padding: 7px 10px; border-right: 1px solid #e4e7eb; }
  .days div:last-child { border-right: 0; }
  .days b { display: block; font-size: 13px; color: #102a43; }
  .calc { margin-top: 12px; padding: 8px 12px; border-radius: 8px; background: #f5f7fa; border: 1px dashed #bcccdc; font-size: 10px; color: #334e68; }
  .calc b { color: #102a43; }
  .tables { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 16px; }
  table { width: 100%; border-collapse: collapse; }
  th { font-size: 8.5px; letter-spacing: 1.3px; text-transform: uppercase; text-align: left; padding: 7px 10px; }
  th.r, td.r { text-align: right; }
  .earn th { background: #e3f8ee; color: #1f7a4f; }
  .ded th { background: #fdecec; color: #a3333d; }
  td { padding: 6px 10px; border-bottom: 1px solid #eef2f6; font-variant-numeric: tabular-nums; }
  td small { display: block; font-size: 8.5px; color: #829ab1; }
  tr.total td { border-top: 1.5px solid #9fb3c8; border-bottom: 0; font-weight: 700; color: #102a43; background: #fafbfc; }
  tr.stat td { color: #9aa5b1; font-style: italic; }
  tr.none td { color: #9aa5b1; text-align: center; }
  .summary { display: grid; grid-template-columns: 1fr 1fr 1.2fr; margin-top: 16px; border-radius: 8px; overflow: hidden; border: 1px solid #d9e2ec; }
  .summary div { padding: 9px 12px; }
  .summary .g { background: #f7faf9; }
  .summary .d { background: #fdf7f7; border-left: 1px solid #e4e7eb; }
  .summary .n { background: #effcf6; color: #0e6b45; text-align: right; border-left: 1px solid #b8eacd; }
  .summary .n .k { color: #2f8a5b; }
  .summary b { font-size: 13px; font-variant-numeric: tabular-nums; }
  .words { margin-top: 10px; font-style: italic; color: #486581; font-size: 10px; }
  .pay { display: flex; justify-content: space-between; gap: 12px; margin-top: 10px; font-size: 9.5px; color: #486581; }
  .sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 28px; margin-top: 42px; }
  .sign div { border-top: 1px solid #9fb3c8; padding-top: 5px; text-align: center; font-size: 9px; letter-spacing: 1px; text-transform: uppercase; color: #627d98; }
  .foot { display: flex; justify-content: space-between; padding: 8px 22px; background: #f5f7fa; border-top: 1px solid #e4e7eb; font-size: 8.5px; color: #829ab1; }
`;

const visible = (lines: Line[]) => lines.filter((l) => l.amount || !l.statistical);
/** Table rows, padded to `min` so the earnings and deductions totals line up. */
function rows(lines: Line[], kind: "earn" | "ded", min = 0) {
  const shown = visible(lines);
  const pad = (n: number) => `<tr><td>&nbsp;</td><td></td></tr>`.repeat(Math.max(0, n));
  if (!shown.length) return `<tr class="none"><td colspan="2">No ${kind === "earn" ? "earnings" : "deductions"}</td></tr>` + pad(min - 1);
  return pad(0) + shown
    .map((l) => {
      const note = l.depends_on_payment_days && (l.full_amount ?? 0) > l.amount + 0.5
        ? `<small>of ${money(l.full_amount, 0)} full month</small>`
        : l.additional ? `<small>incl. ${money(l.additional, 0)} additional</small>` : "";
      return `<tr class="${l.statistical ? "stat" : ""}"><td>${esc(l.component)}${l.statistical ? " (statistical)" : ""}${note}</td><td class="r">${money(l.amount)}</td></tr>`;
    })
    .join("") + pad(min - shown.length);
}

export function salarySlipHtml(d: SlipPrintData, company?: string) {
  const s = d.slip;
  const e = d.employee ?? {};
  const cur = s.currency || "PKR";
  const co = company || s.company || "";
  const earnTotal = d.earnings.filter((r) => !r.statistical).reduce((a, r) => a + Number(r.amount || 0), 0);
  const dedTotal = d.deductions.filter((r) => !r.statistical).reduce((a, r) => a + Number(r.amount || 0), 0);
  const status = s.docstatus === 1 ? s.status || "Submitted" : s.docstatus === 2 ? "Cancelled" : "Draft";
  const att = d.attendance ?? {};
  const present = (att.Present ?? 0) + (att["Work From Home"] ?? 0) + 0.5 * (att["Half Day"] ?? 0);
  const c = d.basic_calc;
  const holidays = c ? Math.max(0, +(c.days - present).toFixed(2)) : 0;
  const n = Math.max(1, visible(d.earnings).length, visible(d.deductions).length);
  const field = (k: string, v: unknown) => `<div><div class="k">${esc(k)}</div><div class="v" title="${esc(v)}">${esc(v || "—")}</div></div>`;
  const paidVia = s.bank_name || e.bank_name ? `${s.bank_name || e.bank_name} ${mask(s.bank_account_no || e.bank_ac_no)}` : s.mode_of_payment || e.salary_mode || "Cash";

  return `<!doctype html><html><head><meta charset="utf-8"><title>Payslip ${esc(s.employee_name)} · ${esc(month(s.start_date))}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Noto+Nastaliq+Urdu&display=swap" rel="stylesheet">
<style>${STYLES}</style></head><body>
<div class="sheet">
  <div class="head">
    <div class="brand"><div class="mono">${esc(initials(co))}</div>
      <div><div class="co">${esc(co)}</div><div class="co-sub">Human Resources · Payroll</div></div></div>
    <div class="title"><div class="t">Payslip</div><div class="m">${esc(month(s.start_date))}</div>
      <div class="p">${date(s.start_date)} – ${date(s.end_date)}</div><span class="status">${esc(status)}</span></div>
  </div>
  <div class="body">
    <div class="who">
      <div>
        <div class="emp-name">${esc(s.employee_name)}</div>
        ${e.urdu_name ? `<div class="urdu">${esc(e.urdu_name)}</div>` : ""}
        <div class="grid">
          ${field("Employee ID", s.employee)}
          ${field("Card No.", e.card_no)}
          ${field("CNIC", e.cnic)}
          ${field("Designation", s.designation || e.designation)}
          ${field("Department", strip(s.department))}
          ${field("Branch", s.branch || e.branch)}
          ${field("Father's name", e.father_name)}
          ${field("Date of joining", date(e.date_of_joining))}
          ${field("Salary structure", s.salary_structure)}
        </div>
      </div>
      <div class="net"><div class="k">Net pay</div>
        <div class="amt"><span class="cur">${esc(cur)}</span>${money(s.rounded_total || s.net_pay, 0)}</div>
        <div class="sub">${s.payment_days} paid of ${s.total_working_days} days</div></div>
    </div>

    <div class="days">
      <div><span class="k">Working days</span><b>${s.total_working_days ?? 0}</b></div>
      <div><span class="k">Present</span><b>${present}</b></div>
      <div><span class="k">Absent</span><b>${s.absent_days ?? 0}</b></div>
      <div><span class="k">Leave w/o pay</span><b>${s.leave_without_pay ?? 0}</b></div>
      <div><span class="k">Paid days</span><b>${s.payment_days ?? 0}</b></div>
    </div>

    ${c ? `<div class="calc">Basic pay: monthly basic <b>${money(c.monthly, 0)}</b> ÷ ${c.divisor} = <b>${money(c.per_day)}</b> per day
      × <b>${c.days}</b> paid days${holidays ? ` (present ${present} + ${holidays} paid holiday${holidays === 1 ? "" : "s"})` : ""} = <b>${esc(cur)} ${money(c.amount)}</b></div>` : ""}

    <div class="tables">
      <table class="earn"><thead><tr><th>Earnings</th><th class="r">Amount (${esc(cur)})</th></tr></thead>
        <tbody>${rows(d.earnings, "earn", n)}<tr class="total"><td>Total earnings</td><td class="r">${money(earnTotal)}</td></tr></tbody></table>
      <table class="ded"><thead><tr><th>Deductions</th><th class="r">Amount (${esc(cur)})</th></tr></thead>
        <tbody>${rows(d.deductions, "ded", n)}<tr class="total"><td>Total deductions</td><td class="r">${money(dedTotal)}</td></tr></tbody></table>
    </div>

    <div class="summary">
      <div class="g"><div class="k">Gross pay</div><b>${money(s.gross_pay)}</b></div>
      <div class="d"><div class="k">Deductions</div><b>− ${money(s.total_deduction)}</b></div>
      <div class="n"><div class="k">Net pay</div><b>${esc(cur)} ${money(s.rounded_total || s.net_pay)}</b></div>
    </div>
    ${s.total_in_words ? `<div class="words">${esc(s.total_in_words)}</div>` : ""}
    <div class="pay"><span>Paid via: <b>${esc(paidVia)}</b></span>
      ${d.ytd && d.ytd.slips ? `<span>Year to date: gross ${money(d.ytd.gross, 0)} · net ${money(d.ytd.net, 0)} (${d.ytd.slips} slips)</span>` : ""}</div>

    <div class="sign"><div>Prepared by</div><div>Approved by</div><div>Employee signature / thumb</div></div>
  </div>
  <div class="foot"><span>${esc(s.name)}</span><span>Computer-generated payslip · printed ${esc(new Date().toLocaleString("en-GB"))}</span></div>
</div>
</body></html>`;
}

export function printSalarySlip(d: SlipPrintData, company?: string) {
  openPrintDialog(salarySlipHtml(d, company));
}
