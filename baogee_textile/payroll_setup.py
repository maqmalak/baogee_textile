"""Salary structure fixes, idempotent:
	bench --site baogee execute baogee_textile.payroll_setup.set_basic_formula

Basic Salary is kept on the Employee (mm_basic_salary, monthly). Assignments were made with Base 0, so the Basic
formula reads the assignment's Base when set, else the employee's basic, and pays a daily rate (monthly / 30) for
each paid day. depends_on_payment_days is off on that row because the formula already multiplies by paid days."""

import frappe

BASIC_FORMULA = "(base or mm_basic_salary) / 30 * payment_days"


def set_basic_formula(structures=("Labour Fortnightly",), resave_drafts=True):
	out = []
	for ss in structures:
		rows = frappe.get_all("Salary Detail", filters={"parent": ss, "parenttype": "Salary Structure",
			"parentfield": "earnings", "salary_component": "Basic"}, pluck="name")
		for r in rows:  # submitted structure: edit the row in place, assignments keep linking to it
			frappe.db.set_value("Salary Detail", r, {"amount_based_on_formula": 1, "formula": BASIC_FORMULA,
				"amount": 0, "depends_on_payment_days": 0}, update_modified=False)
		frappe.clear_document_cache("Salary Structure", ss)
		out.append((ss, len(rows)))
	if resave_drafts:  # recalculate draft slips on these structures
		for name in frappe.get_all("Salary Slip", filters={"docstatus": 0, "salary_structure": ("in", structures)}, pluck="name"):
			frappe.get_doc("Salary Slip", name).save()
	frappe.db.commit()
	return out


# ---- payroll defaults: PKR, Payroll Payable, a (non-group) cost centre — filled whenever left blank ----

def _company_defaults(company):
	c = frappe.get_cached_value("Company", company, ["default_currency", "default_payroll_payable_account", "cost_center"], as_dict=True) or {}
	cc = c.get("cost_center")
	if not cc or frappe.get_cached_value("Cost Center", cc, "is_group"):
		cc = frappe.db.get_value("Cost Center", {"company": company, "is_group": 0, "disabled": 0}, "name", order_by="creation asc")
	return frappe._dict(currency=c.get("default_currency") or "PKR",
		payable=c.get("default_payroll_payable_account") or frappe.db.get_value("Account", {"company": company, "account_name": "Payroll Payable", "is_group": 0}),
		cost_center=cc)


def _bad_cc(cc):
	return not cc or frappe.get_cached_value("Cost Center", cc, "is_group")


def payroll_defaults(doc, method=None):
	"""before_validate on Payroll Entry, Salary Structure, Salary Structure Assignment, Salary Slip and Employee."""
	company = doc.get("company") or frappe.defaults.get_user_default("Company")
	if not company:
		return
	d = _company_defaults(company)
	cur_field = "salary_currency" if doc.doctype == "Employee" else "currency"
	if doc.meta.has_field(cur_field) and not doc.get(cur_field):
		doc.set(cur_field, d.currency)
	if doc.meta.has_field("payroll_payable_account") and not doc.get("payroll_payable_account"):
		doc.payroll_payable_account = d.payable
	for f in ("cost_center", "payroll_cost_center"):  # a group cost centre can't take GL entries
		if doc.meta.has_field(f) and _bad_cc(doc.get(f)):
			doc.set(f, d.cost_center)


def backfill_payroll_defaults(company="Bao Gee Textile"):
	"""One-off: employees and departments with no salary currency / payroll cost centre get the company's."""
	d = _company_defaults(company)
	out = {}
	frappe.db.sql("""update tabEmployee set salary_currency = %s where company = %s and ifnull(salary_currency, '') = ''""", (d.currency, company))
	out["employee_currency"] = frappe.db.sql("select row_count()")[0][0]
	frappe.db.sql("""update tabEmployee set payroll_cost_center = %s where company = %s and ifnull(payroll_cost_center, '') = ''""", (d.cost_center, company))
	out["employee_cost_center"] = frappe.db.sql("select row_count()")[0][0]
	frappe.db.sql("""update tabDepartment set payroll_cost_center = %s where company = %s and ifnull(payroll_cost_center, '') = ''""", (d.cost_center, company))
	out["department_cost_center"] = frappe.db.sql("select row_count()")[0][0]
	frappe.db.commit()
	return out
