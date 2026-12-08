"""Tax & Benefits screens with real-looking data, without touching anyone's salary structure:
- Gratuity Rule per the Pakistani practice (30 days' last basic for each completed year, from one year's service);
- draft Gratuity for a few long-serving employees who have salary slips;
- Employee Tax Exemption Declarations (Zakat, children's education, donations, pension) and proof submissions.

  bench --site baogee execute baogee_textile.tax_benefits_demo.run
  bench --site baogee execute baogee_textile.tax_benefits_demo.remove

Created names are kept in the default "baogee_demo_tax_benefits" so remove() deletes exactly those.
"""
import json
import random

import frappe
from frappe.utils import add_days, getdate

KEY = "baogee_demo_tax_benefits"
RULE = "Pakistan Gratuity — 30 days per year"


def _company():
	return frappe.defaults.get_global_default("company") or frappe.db.get_value("Company", {}, "name")


def _remember(made):
	old = json.loads(frappe.db.get_default(KEY) or "{}")
	for k, v in made.items():
		old.setdefault(k, []).extend(v)
	frappe.db.set_default(KEY, json.dumps(old))


def gratuity_rule():
	if frappe.db.exists("Gratuity Rule", RULE):
		return RULE
	doc = frappe.get_doc({"doctype": "Gratuity Rule", "name": RULE, "calculate_gratuity_amount_based_on": "Current Slab",
		"work_experience_calculation_function": "Round off Work Experience", "total_working_days_per_year": 365, "minimum_year_for_gratuity": 1,
		"applicable_earnings_component": [{"salary_component": "Basic"}],
		"gratuity_rule_slabs": [{"from_year": 0, "to_year": 0, "fraction_of_applicable_earnings": 1}]})
	doc.flags.ignore_permissions = True
	doc.insert(set_name=RULE)
	return doc.name


def run(seed: int = 5):
	if frappe.db.get_default(KEY):
		return "Demo tax & benefits already there — run remove first"
	rnd = random.Random(seed)
	company = _company()
	made = {"Gratuity": [], "Employee Tax Exemption Declaration": [], "Employee Tax Exemption Proof Submission": []}
	errors = []
	rule = gratuity_rule()

	# gratuity: employees with a salary slip and over a year's service
	for emp in frappe.db.sql_list("""select distinct s.employee from `tabSalary Slip` s join tabEmployee e on e.name = s.employee
			where s.docstatus < 2 and e.date_of_joining <= %s limit 6""", add_days(getdate(), -400)):
		try:
			frappe.db.savepoint("g")
			g = frappe.get_doc({"doctype": "Gratuity", "employee": emp, "company": company, "gratuity_rule": rule, "posting_date": getdate(),
				"pay_via_salary_slip": 0})
			g.flags.ignore_permissions = True
			g.insert()
			made["Gratuity"].append(g.name)
		except Exception as e:
			frappe.db.rollback(save_point="g")
			frappe.clear_messages()
			errors.append(f"Gratuity {emp}: {str(e)[:120]}")

	# tax exemption declarations for management / officers / supervisors (the taxable earners)
	period = frappe.db.get_value("Payroll Period", {"company": company, "start_date": ("<=", getdate()), "end_date": (">=", getdate())}, "name") \
		or frappe.db.get_value("Payroll Period", {"company": company}, "name", order_by="end_date desc")
	subs = {s.name: s.exemption_category for s in frappe.get_all("Employee Tax Exemption Sub Category", {"is_active": 1}, ["name", "exemption_category"])}
	plans = [
		{"Zakat paid (s. 60)": 85000, "Children's education fee — 5%, income under Rs 1.5 m (s. 60D)": 36000},
		{"Charitable donations (s. 61)": 50000, "Voluntary pension scheme contribution (s. 63)": 120000},
		{"Zakat paid (s. 60)": 42000, "Health insurance premium (s. 62A)": 60000},
		{"Children's education fee — 5%, income under Rs 1.5 m (s. 60D)": 48000},
		{"Zakat paid (s. 60)": 120000, "Charitable donations (s. 61)": 25000},
		{"Voluntary pension scheme contribution (s. 63)": 90000},
		{"Health insurance premium (s. 62A)": 45000, "Zakat paid (s. 60)": 30000},
		{"Workers' Welfare Fund paid (s. 60A)": 15000, "Charitable donations (s. 61)": 20000},
	]
	staff = frappe.get_all("Employee", {"status": "Active", "grade": ("in", ["G-1 Management", "G-2 Officers & Professionals", "G-3 Supervisory"])},
		["name"], order_by="grade, name", limit=len(plans))
	for i, (e, plan) in enumerate(zip(staff, plans)):
		rows = [{"exemption_sub_category": s, "exemption_category": subs[s], "max_amount": 0, "amount": amt} for s, amt in plan.items() if s in subs]
		if not rows or not period:
			continue
		try:
			frappe.db.savepoint("d")
			d = frappe.get_doc({"doctype": "Employee Tax Exemption Declaration", "employee": e.name, "company": company, "payroll_period": period,
				"currency": "PKR", "declarations": rows})
			d.flags.ignore_permissions = True
			d.insert()
			d.submit()
			made["Employee Tax Exemption Declaration"].append(d.name)
			if i < 5:  # proofs for the first five; the rest still to come
				p = frappe.get_doc({"doctype": "Employee Tax Exemption Proof Submission", "employee": e.name, "company": company, "payroll_period": period,
					"currency": "PKR", "submission_date": add_days(getdate(), -rnd.randint(1, 20)),
					"tax_exemption_proofs": [{"exemption_sub_category": r["exemption_sub_category"], "exemption_category": r["exemption_category"], "max_amount": 0,
						"amount": r["amount"] if j == 0 else round(r["amount"] * 0.8, -2),
						"type_of_proof": {"Zakat": "Zakat deduction certificate (bank)", "Child": "Fee vouchers", "Chari": "Donation receipt (approved NPO)",
							"Volun": "VPS statement", "Healt": "Insurance premium receipt", "Worke": "WWF challan"}.get(r["exemption_sub_category"][:5], "Receipt")}
						for j, r in enumerate(rows)]})
				p.flags.ignore_permissions = True
				p.insert()
				if i < 3:
					p.submit()
				made["Employee Tax Exemption Proof Submission"].append(p.name)
		except Exception as ex:
			frappe.db.rollback(save_point="d")
			frappe.clear_messages()
			errors.append(f"Declaration {e.name}: {str(ex)[:160]}")
	_remember(made)
	frappe.db.commit()
	return {"gratuity_rule": rule, **{k: len(v) for k, v in made.items()}, "errors": errors[:6]}


def remove():
	data = json.loads(frappe.db.get_default(KEY) or "{}")
	n = {}
	for dt in ("Employee Tax Exemption Proof Submission", "Employee Tax Exemption Declaration", "Gratuity"):
		for name in data.get(dt, []):
			if not frappe.db.exists(dt, name):
				continue
			d = frappe.get_doc(dt, name)
			d.flags.ignore_permissions = True
			if d.docstatus == 1:
				d.cancel()
			frappe.delete_doc(dt, name, force=1, ignore_permissions=True)
			n[dt] = n.get(dt, 0) + 1
	frappe.db.set_default(KEY, "")
	frappe.db.commit()
	return n
