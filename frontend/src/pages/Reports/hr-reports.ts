/** The HRMS script reports the React app runs (pages/Reports/HrReportPage.tsx), with their filters written out here
 * because Frappe keeps report filters in desk JavaScript that the API does not return. */
import type { LucideIcon } from "lucide-react";
import {
  Banknote, BarChart3, CalendarCheck, CalendarClock, CalendarDays, CalendarOff, Cake, DoorOpen, FileSpreadsheet, Landmark, Percent, Receipt, ScrollText, Sun, Wallet, Wallet2, PieChart,
} from "lucide-react";
import { todayISO } from "@/utils/dates";

export type FilterType = "Link" | "Date" | "Select" | "Check" | "Data";
export interface ReportFilter {
  fieldname: string;
  label: string;
  type: FilterType;
  options?: string | { value: string; label: string }[];
  reqd?: boolean;
  /** default value; "company" is filled from the company switcher */
  default?: string | number | ((ctx: { company?: string }) => string | number | undefined);
  /** show only when another filter has this value */
  showIf?: (f: Record<string, any>) => boolean;
}
export interface HrReport {
  slug: string;
  name: string;
  group: "Payroll" | "Attendance & Leave" | "Employees & Claims";
  description: string;
  icon: LucideIcon;
  tone: string;
  filters: ReportFilter[];
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const monthStart = () => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth(), 1)); };
const monthEnd = () => { const d = new Date(); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
const yearStart = () => `${new Date().getFullYear()}-01-01`;
const yearEnd = () => `${new Date().getFullYear()}-12-31`;
const monthsAgo = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() - n); return iso(d); };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sep", "Oct", "Nov", "Dec"].map((l, i) => ({ value: String(i + 1), label: l }));
const YEARS = () => { const y = new Date().getFullYear(); return [y + 1, y, y - 1, y - 2, y - 3].map((v) => ({ value: String(v), label: String(v) })); };
const STATUS = [{ value: "", label: "All" }, ...["Active", "Inactive", "Suspended", "Left"].map((s) => ({ value: s, label: s }))];

const company: ReportFilter = { fieldname: "company", label: "Company", type: "Link", options: "Company", reqd: true, default: ({ company: c }) => c };
const department: ReportFilter = { fieldname: "department", label: "Department", type: "Link", options: "Department" };
const branch: ReportFilter = { fieldname: "branch", label: "Branch", type: "Link", options: "Branch" };
const employee: ReportFilter = { fieldname: "employee", label: "Employee", type: "Link", options: "Employee" };
const from = (def: () => string, reqd = true): ReportFilter => ({ fieldname: "from_date", label: "From Date", type: "Date", reqd, default: def });
const to = (def: () => string, reqd = true): ReportFilter => ({ fieldname: "to_date", label: "To Date", type: "Date", reqd, default: def });
const month: ReportFilter = { fieldname: "month", label: "Month", type: "Select", options: MONTHS, reqd: true, default: () => String(new Date().getMonth() + 1) };
const year: ReportFilter = { fieldname: "year", label: "Year", type: "Select", options: YEARS(), reqd: true, default: () => String(new Date().getFullYear()) };

export const HR_REPORTS: HrReport[] = [
  // ---------------------------------------------------------------- Payroll
  {
    slug: "salary-register", name: "Salary Register", group: "Payroll", icon: FileSpreadsheet, tone: "from-teal-500 to-emerald-600",
    description: "Every slip in the period with each earning and deduction as a column — the monthly payroll sheet.",
    filters: [from(monthStart), to(monthEnd), company, { fieldname: "currency", label: "Currency", type: "Link", options: "Currency", default: "PKR" },
      employee, department, { fieldname: "designation", label: "Designation", type: "Link", options: "Designation" }, branch,
      { fieldname: "docstatus", label: "Slip Status", type: "Select", options: ["Draft", "Submitted", "Cancelled"].map((s) => ({ value: s, label: s })), default: "Submitted" }],
  },
  {
    slug: "bank-remittance", name: "Bank Remittance", group: "Payroll", icon: Landmark, tone: "from-sky-500 to-indigo-600",
    description: "Net pay per employee with bank and account number, for the salary transfer letter to the bank.",
    filters: [company, from(monthStart, false), to(monthEnd, false)],
  },
  {
    slug: "salary-payments-based-on-payment-mode", name: "Salary Payments Based On Payment Mode", group: "Payroll", icon: Wallet, tone: "from-amber-500 to-orange-600",
    description: "Net salary split by cash, cheque and bank transfer, per branch, for one month.",
    filters: [company, month, year, department, branch],
  },
  {
    slug: "income-tax-deductions", name: "Income Tax Deductions", group: "Payroll", icon: Percent, tone: "from-rose-500 to-pink-600",
    description: "Income tax deducted from each employee's salary in the month.",
    filters: [company, month, year, department, branch],
  },
  {
    slug: "income-tax-computation", name: "Income Tax Computation", group: "Payroll", icon: PieChart, tone: "from-violet-500 to-purple-600",
    description: "Projected annual taxable income and tax per employee for a payroll period.",
    filters: [company, { fieldname: "payroll_period", label: "Payroll Period", type: "Link", options: "Payroll Period", reqd: true }, employee, department,
      { fieldname: "employee_status", label: "Employee Status", type: "Select", options: STATUS, default: "Active" },
      { fieldname: "consider_tax_exemption_declaration", label: "Consider tax exemption declaration", type: "Check" }],
  },
  {
    slug: "employee-ctc-break-up", name: "Employee CTC Break-up", group: "Payroll", icon: Wallet2, tone: "from-cyan-500 to-teal-600",
    description: "Monthly and yearly cost of one employee, component by component, from their salary structure assignment.",
    filters: [company, { ...employee, reqd: true }, { fieldname: "salary_structure_assignment", label: "Salary Structure Assignment", type: "Link", options: "Salary Structure Assignment", reqd: true }],
  },
  // ---------------------------------------------------------------- Attendance & leave
  {
    slug: "monthly-attendance-sheet", name: "Monthly Attendance Sheet", group: "Attendance & Leave", icon: CalendarCheck, tone: "from-emerald-500 to-green-600",
    description: "One row per employee, one column per day (P, A, L, HD, WFH, H) with totals — the muster roll.",
    filters: [
      { fieldname: "filter_based_on", label: "Based On", type: "Select", options: [{ value: "Month", label: "Month" }, { value: "Date Range", label: "Date Range" }], reqd: true, default: "Month" },
      { ...month, showIf: (f) => f.filter_based_on !== "Date Range" }, { ...year, showIf: (f) => f.filter_based_on !== "Date Range" },
      { fieldname: "start_date", label: "Start Date", type: "Date", default: monthStart, showIf: (f) => f.filter_based_on === "Date Range" },
      { fieldname: "end_date", label: "End Date", type: "Date", default: monthEnd, showIf: (f) => f.filter_based_on === "Date Range" },
      company, department, branch, employee,
      { fieldname: "status", label: "Employee Status", type: "Select", options: STATUS, default: "Active" },
      { fieldname: "group_by", label: "Group By", type: "Select", options: ["", "Branch", "Grade", "Department", "Designation"].map((s) => ({ value: s, label: s || "None" })) },
      { fieldname: "summarized_view", label: "Summary only (totals, no days)", type: "Check", default: 0 },
      { fieldname: "include_company_descendants", label: "Include child companies", type: "Check", default: 1 },
    ],
  },
  {
    slug: "shift-attendance", name: "Shift Attendance", group: "Attendance & Leave", icon: CalendarClock, tone: "from-indigo-500 to-blue-600",
    description: "Each shift worked with in and out times, hours, late entry and early exit.",
    filters: [from(monthStart), to(monthEnd), company, employee, { fieldname: "shift", label: "Shift", type: "Link", options: "Shift Type" }, department,
      { fieldname: "late_entry", label: "Late entry only", type: "Check" }, { fieldname: "early_exit", label: "Early exit only", type: "Check" },
      { fieldname: "consider_grace_period", label: "Consider grace period", type: "Check", default: 1 },
      { fieldname: "include_attendance_without_checkins", label: "Include attendance without check-ins", type: "Check", default: 0 }],
  },
  {
    slug: "employees-working-on-a-holiday", name: "Employees working on a holiday", group: "Attendance & Leave", icon: Sun, tone: "from-yellow-500 to-amber-600",
    description: "Who was present on a holiday — for holiday pay or compensatory leave.",
    filters: [from(yearStart), to(yearEnd), company, { fieldname: "holiday_list", label: "Holiday List", type: "Link", options: "Holiday List" }, department],
  },
  {
    slug: "employee-leave-balance", name: "Employee Leave Balance", group: "Attendance & Leave", icon: CalendarOff, tone: "from-orange-500 to-red-500",
    description: "Opening, allocated, taken, expired and closing leave per employee and type.",
    filters: [from(yearStart), to(yearEnd), company, department, employee,
      { fieldname: "employee_status", label: "Employee Status", type: "Select", options: STATUS, default: "Active" },
      { fieldname: "consolidate_leave_types", label: "One row per employee", type: "Check", default: 1 }],
  },
  {
    slug: "employee-leave-balance-summary", name: "Employee Leave Balance Summary", group: "Attendance & Leave", icon: CalendarDays, tone: "from-fuchsia-500 to-pink-600",
    description: "Leave balance of every leave type on one date, one row per employee.",
    filters: [{ fieldname: "date", label: "As On", type: "Date", reqd: true, default: () => todayISO() }, company, employee, department,
      { fieldname: "employee_status", label: "Employee Status", type: "Select", options: STATUS, default: "Active" }],
  },
  {
    slug: "leave-ledger", name: "Leave Ledger", group: "Attendance & Leave", icon: ScrollText, tone: "from-slate-500 to-slate-700",
    description: "Every allocation, leave taken, encashment and expiry entry behind the leave balances.",
    filters: [from(yearStart), to(yearEnd), { fieldname: "leave_type", label: "Leave Type", type: "Link", options: "Leave Type" }, employee,
      { fieldname: "status", label: "Employee Status", type: "Select", options: STATUS, default: "Active" }, { ...company, reqd: false }, department,
      { fieldname: "transaction_type", label: "Transaction Type", type: "Select", options: ["", "Leave Allocation", "Leave Application", "Leave Encashment"].map((s) => ({ value: s, label: s || "All" })) }],
  },
  // ---------------------------------------------------------------- Employees & claims
  {
    slug: "employee-advance-summary", name: "Employee Advance Summary", group: "Employees & Claims", icon: Banknote, tone: "from-lime-500 to-green-600",
    description: "Advances paid, claimed and returned, with what is still outstanding.",
    filters: [employee, from(() => yearStart(), false), to(() => todayISO(), false), company,
      { fieldname: "status", label: "Status", type: "Select", options: ["", "Draft", "Paid", "Partially Paid", "Unpaid", "Claimed", "Cancelled"].map((s) => ({ value: s, label: s || "All" })) },
      { fieldname: "group_by", label: "Group By", type: "Select", options: ["", "Employee", "Department", "Branch"].map((s) => ({ value: s, label: s || "None" })) }],
  },
  {
    slug: "unpaid-expense-claim", name: "Unpaid Expense Claim", group: "Employees & Claims", icon: Receipt, tone: "from-amber-500 to-yellow-600",
    description: "Approved expense claims not yet reimbursed.",
    filters: [{ ...company, reqd: false }, department, branch, employee,
      { fieldname: "group_by", label: "Group By", type: "Select", options: ["", "Employee", "Department", "Branch"].map((s) => ({ value: s, label: s || "None" })) }],
  },
  {
    slug: "employee-analytics", name: "Employee Analytics", group: "Employees & Claims", icon: BarChart3, tone: "from-blue-500 to-cyan-600",
    description: "Headcount by branch, grade, department, designation or employment type.",
    filters: [company, { fieldname: "parameter", label: "Group By", type: "Select", reqd: true, default: "Department",
      options: ["Branch", "Grade", "Department", "Designation", "Employment Type"].map((s) => ({ value: s, label: s })) }],
  },
  {
    slug: "employee-exits", name: "Employee Exits", group: "Employees & Claims", icon: DoorOpen, tone: "from-red-500 to-rose-600",
    description: "Employees who left in the period, with exit interview and final settlement status.",
    filters: [from(() => monthsAgo(1), false), to(() => todayISO(), false), { ...company, reqd: false }, department,
      { fieldname: "designation", label: "Designation", type: "Link", options: "Designation" }, employee,
      { fieldname: "fnf_pending", label: "Final settlement pending", type: "Check" }, { fieldname: "exit_interview_pending", label: "Exit interview pending", type: "Check" }],
  },
  {
    slug: "employee-birthday", name: "Employee Birthday", group: "Employees & Claims", icon: Cake, tone: "from-pink-500 to-rose-500",
    description: "Employees with a birthday in the month.",
    filters: [{ ...month, options: MONTHS.map((m) => ({ value: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m.value) - 1], label: m.label })),
      default: () => ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][new Date().getMonth()] }, { ...company, reqd: false }],
  },
];

export const REPORT_GROUPS = ["Payroll", "Attendance & Leave", "Employees & Claims"] as const;
export const reportBySlug = (slug?: string) => HR_REPORTS.find((r) => r.slug === slug);
