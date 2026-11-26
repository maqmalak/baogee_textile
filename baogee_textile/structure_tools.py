"""Helpers for the React salary structure pages (pages/Payroll/SalaryStructuresPage.tsx, SalaryStructureFormPage.tsx):
an overview of every structure, who is assigned to one, the variables a formula may use, a formula check, and a
salary slip preview for one employee (HRMS make_salary_slip with for_preview, never saved)."""

import ast

import frappe
from frappe import _
from frappe.utils import flt, getdate, today

SLIP_VARS = ["base", "variable", "payment_days", "total_working_days", "absent_days", "leave_without_pay", "gross_pay",
	"net_pay", "start_date", "end_date", "posting_date", "payroll_frequency", "hour_rate", "total_working_hours"]
HELPERS = ["flt", "cint", "round", "min", "max", "abs", "int", "float", "getdate", "date_diff", "rounded", "ceil", "floor"]


def _latest_ssa_sql(cond="", extra=""):
	return f"""select a.employee, a.salary_structure, a.base, e.employee_name, e.department, e.designation, e.image,
		e.mm_basic_salary, a.from_date, a.name ssa
		from `tabSalary Structure Assignment` a join tabEmployee e on e.name=a.employee
		where a.docstatus=1 and e.status='Active' {cond}
		and a.from_date = (select max(b.from_date) from `tabSalary Structure Assignment` b
			where b.employee=a.employee and b.docstatus=1 and b.from_date<=%(d)s) {extra}"""


@frappe.whitelist()
def structures_overview(company: str | None = None) -> dict:
	frappe.has_permission("Salary Structure", "read", throw=True)
	filters = {"company": company} if company else {}
	rows = frappe.get_all("Salary Structure", filters=filters, fields=["name", "docstatus", "is_active", "is_default", "payroll_frequency",
		"currency", "company", "net_pay", "total_earning", "total_deduction", "salary_slip_based_on_timesheet", "modified"], order_by="modified desc")
	if not rows:
		return {"rows": [], "totals": {}}
	names = tuple(r.name for r in rows)
	lines = frappe.db.sql("""select parent, parentfield, count(*) n, sum(amount_based_on_formula) f from `tabSalary Detail`
		where parenttype='Salary Structure' and parent in %s group by parent, parentfield""", [names], as_dict=True)
	assigned = frappe.db.sql(f"""select x.salary_structure, count(*) n, avg(coalesce(nullif(x.base,0), x.mm_basic_salary)) avg_base,
		sum(coalesce(nullif(x.base,0), x.mm_basic_salary)) total_base
		from ({_latest_ssa_sql()}) x group by x.salary_structure""", {"d": today()}, as_dict=True)
	slips = frappe.db.sql("""select salary_structure, count(*) n, max(end_date) last_end, sum(net_pay) net from `tabSalary Slip`
		where docstatus<2 and salary_structure in %s group by salary_structure""", [names], as_dict=True)
	by_lines, by_ass, by_slip = {}, {a.salary_structure: a for a in assigned}, {s.salary_structure: s for s in slips}
	for ln in lines:
		by_lines.setdefault(ln.parent, {})[ln.parentfield] = ln
	for r in rows:
		ln = by_lines.get(r.name, {})
		r.earnings = int((ln.get("earnings") or {}).get("n") or 0)
		r.deductions = int((ln.get("deductions") or {}).get("n") or 0)
		r.formulas = int(sum(flt((v or {}).get("f")) for v in ln.values()))
		a = by_ass.get(r.name) or {}
		r.employees, r.avg_base, r.total_base = int(a.get("n") or 0), flt(a.get("avg_base")), flt(a.get("total_base"))
		s = by_slip.get(r.name) or {}
		r.slips, r.last_slip, r.slip_net = int(s.get("n") or 0), s.get("last_end"), flt(s.get("net"))
	active_emps = frappe.db.count("Employee", {"status": "Active", **({"company": company} if company else {})})
	totals = {"structures": len(rows), "active": sum(1 for r in rows if r.is_active == "Yes" and r.docstatus == 1),
		"drafts": sum(1 for r in rows if r.docstatus == 0), "assigned": sum(r.employees for r in rows), "active_employees": active_emps}
	totals["unassigned"] = max(0, active_emps - totals["assigned"])
	return {"rows": rows, "totals": totals}


def _variables():
	"""Names a formula may use: component abbreviations, slip fields, assignment fields and employee fields."""
	abbrs = frappe.get_all("Salary Component", fields=["salary_component_abbr as abbr", "name", "type"], filters={"disabled": 0})
	meta_fields = lambda dt: [df.fieldname for df in frappe.get_meta(dt).fields if df.fieldtype in ("Currency", "Float", "Int", "Data", "Select", "Link", "Date", "Check", "Percent")]
	return {
		"abbrs": [{"abbr": a.abbr, "component": a.name, "type": a.type} for a in abbrs if a.abbr],
		"slip": SLIP_VARS,
		"assignment": [f for f in meta_fields("Salary Structure Assignment") if f not in ("employee_name", "naming_series")],
		"employee": [f for f in meta_fields("Employee") if f.startswith(("mm_", "date_of", "employment_type", "department", "designation", "grade", "branch", "gender", "status"))],
	}


@frappe.whitelist()
def structure_context(name: str | None = None) -> dict:
	frappe.has_permission("Salary Structure", "read", throw=True)
	comps = frappe.get_all("Salary Component", filters={"disabled": 0}, fields=["name", "salary_component_abbr", "type", "description",
		"depends_on_payment_days", "is_tax_applicable", "statistical_component", "do_not_include_in_total", "amount_based_on_formula",
		"formula", "condition", "amount", "variable_based_on_taxable_salary", "is_flexible_benefit", "remove_if_zero_valued"], order_by="type, name")
	out = {"components": comps, "variables": _variables(), "employees": [], "by_department": [], "assigned": 0, "slips": {}}
	if not name or not frappe.db.exists("Salary Structure", name):
		return out
	d = {"d": today(), "s": name}
	emps = frappe.db.sql(f"select * from ({_latest_ssa_sql()}) x where x.salary_structure=%(s)s order by x.employee_name", d, as_dict=True)
	out["assigned"] = len(emps)
	dept = {}
	for e in emps:
		k = e.department or "Not set"
		g = dept.setdefault(k, {"department": k, "employees": 0, "base": 0.0})
		g["employees"] += 1
		g["base"] += flt(e.base) or flt(e.mm_basic_salary)
	out["by_department"] = sorted(dept.values(), key=lambda g: -g["employees"])
	out["employees"] = emps
	out["no_basic"] = sum(1 for e in emps if not flt(e.base) and not flt(e.mm_basic_salary))
	s = frappe.db.sql("""select count(*) n, sum(gross_pay) gross, sum(net_pay) net, max(end_date) last_end,
		count(distinct payroll_entry) runs from `tabSalary Slip` where salary_structure=%s and docstatus<2""", name, as_dict=True)[0]
	out["slips"] = s
	out["recent_runs"] = frappe.db.sql("""select payroll_entry, min(start_date) start_date, max(end_date) end_date, count(*) slips, sum(net_pay) net,
		min(docstatus) docstatus from `tabSalary Slip` where salary_structure=%s and docstatus<2 and ifnull(payroll_entry,'')!=''
		group by payroll_entry order by max(end_date) desc limit 6""", name, as_dict=True)
	return out


@frappe.whitelist(methods=["POST"])
def check_formula(expr: str, kind: str = "formula") -> dict:
	"""Syntax check plus names a formula uses that HRMS will not know (likely typos)."""
	expr = (expr or "").strip().replace("\n", " ")
	if not expr:
		return {"ok": True, "unknown": []}
	try:
		tree = ast.parse(expr, mode="eval")
	except SyntaxError as e:
		return {"ok": False, "error": _("Syntax error: {0}").format(e.msg), "unknown": []}
	v = _variables()
	known = {a["abbr"] for a in v["abbrs"]} | set(v["slip"]) | set(v["assignment"]) | set(v["employee"]) | set(HELPERS) | {"True", "False", "None"}
	known |= {df.fieldname for df in frappe.get_meta("Employee").fields} | {df.fieldname for df in frappe.get_meta("Salary Slip").fields}
	names = sorted({n.id for n in ast.walk(tree) if isinstance(n, ast.Name)})
	unknown = [n for n in names if n not in known]
	return {"ok": not unknown, "unknown": unknown, "names": names,
		"error": _("Unknown name(s): {0}").format(", ".join(unknown)) if unknown else None}


@frappe.whitelist(methods=["POST"])
def preview_slip(name: str, employee: str, posting_date: str | None = None) -> dict:
	"""What one employee's slip would look like on this structure. Built in memory and rolled back; nothing is saved."""
	frappe.has_permission("Salary Slip", "read", throw=True)
	from hrms.payroll.doctype.salary_structure.salary_structure import make_salary_slip

	frappe.db.savepoint("preview_slip")
	try:
		slip = make_salary_slip(name, employee=employee, posting_date=posting_date or today(), for_preview=1)
		line = lambda r: {"component": r.salary_component, "abbr": r.abbr, "amount": flt(r.amount, 2), "statistical": r.statistical_component,
			"do_not_include_in_total": r.do_not_include_in_total, "depends_on_payment_days": r.depends_on_payment_days}
		return {
			"employee": slip.employee, "employee_name": slip.employee_name, "start_date": slip.start_date, "end_date": slip.end_date,
			"total_working_days": flt(slip.total_working_days), "payment_days": flt(slip.payment_days), "absent_days": flt(slip.absent_days),
			"leave_without_pay": flt(slip.leave_without_pay), "gross_pay": flt(slip.gross_pay, 2), "total_deduction": flt(slip.total_deduction, 2),
			"net_pay": flt(slip.net_pay, 2), "currency": slip.currency,
			"earnings": [line(r) for r in slip.earnings], "deductions": [line(r) for r in slip.deductions],
		}
	finally:
		frappe.db.rollback(save_point="preview_slip")


@frappe.whitelist()
def components_overview() -> list:
	"""Every salary component with how many structures use it and what it paid on slips in the last 90 days."""
	frappe.has_permission("Salary Component", "read", throw=True)
	rows = frappe.get_all("Salary Component", fields=["name", "salary_component_abbr", "type", "description", "disabled", "depends_on_payment_days",
		"is_tax_applicable", "statistical_component", "do_not_include_in_total", "amount_based_on_formula", "formula", "condition", "amount",
		"remove_if_zero_valued", "round_to_the_nearest_integer", "is_income_tax_component", "variable_based_on_taxable_salary", "modified"], order_by="name")
	used = {r.salary_component: r for r in frappe.db.sql("""select salary_component, count(distinct parent) structures,
		group_concat(distinct parent separator ', ') names from `tabSalary Detail` where parenttype='Salary Structure' group by salary_component""", as_dict=True)}
	paid = {r.salary_component: r for r in frappe.db.sql("""select d.salary_component, count(*) n, sum(d.amount) amount from `tabSalary Detail` d
		join `tabSalary Slip` s on s.name=d.parent where d.parenttype='Salary Slip' and s.docstatus=1 and s.end_date>=%s
		group by d.salary_component""", frappe.utils.add_days(today(), -90), as_dict=True)}
	for r in rows:
		u, p = used.get(r.name) or {}, paid.get(r.name) or {}
		r.structures, r.structure_names = int(u.get("structures") or 0), u.get("names") or ""
		r.slips_90d, r.amount_90d = int(p.get("n") or 0), flt(p.get("amount"))
	return rows
