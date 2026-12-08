"""Flexible benefits and gratuity running through 2026 payroll on the (non-production) baogee site.

Benefits (HRMS 16 model): each flexible-benefit component sits on the employee's Salary Structure Assignment
(Employee Benefit Detail) and Employee Benefit Application; every salary slip accrues it into the Employee
Benefit Ledger, and an Employee Benefit Claim pays it out through the next slip (Additional Salary).
  - Medical Reimbursement           accrue each cycle, paid only against a claim (bills)
  - Fuel Reimbursement               accrue each cycle, paid in the last cycle of the payroll period
  - Mobile & Internet Reimbursement  full yearly amount claimable at any time

Gratuity: long-serving employees leaving on 30 Nov 2026 get the Pakistani 30 days' basic per completed year,
paid through their final (16–30 Nov) salary slip. HRMS takes the applicable basic from the last salary slip,
which here is a fortnight, so the rule uses 2 × that slip's basic (≈ one month's basic) per year.

  bench --site baogee execute baogee_textile.benefits_demo.run       (after year_demo.slips has finished)
  bench --site baogee execute baogee_textile.benefits_demo.remove
"""
import json
import random

import frappe
from frappe.utils import add_days, flt, getdate, now

from baogee_textile.year_demo import _periods

KEY = "baogee_benefits_demo"
PERIOD = "FY-2027"  # payroll period 1 Jan – 31 Dec 2026
UNTIL = getdate("2026-11-30")
COMPONENTS = {
	"Medical Reimbursement": ("MEDR", "Accrue per cycle, pay only on claim", 60000, 0),
	"Fuel Reimbursement": ("FUELR", "Accrue and payout at end of payroll period", 180000, 1),
	"Mobile & Internet Reimbursement": ("MOBR", "Allow claim for full benefit amount", 36000, 1),
}
PLAN = {  # yearly amounts by grade
	"G-1 Management": {"Medical Reimbursement": 60000, "Fuel Reimbursement": 180000, "Mobile & Internet Reimbursement": 36000},
	"G-2 Officers & Professionals": {"Medical Reimbursement": 48000, "Fuel Reimbursement": 96000, "Mobile & Internet Reimbursement": 24000},
	"G-3 Supervisory": {"Medical Reimbursement": 36000, "Fuel Reimbursement": 48000, "Mobile & Internet Reimbursement": 12000},
}
RULE = "Pakistan Gratuity — fortnightly payroll (30 days per year)"


def _state():
	return json.loads(frappe.db.get_default(KEY) or "{}")


def _save(s):
	frappe.db.set_default(KEY, json.dumps(s))
	frappe.db.commit()


def _company():
	return frappe.defaults.get_global_default("company")


def components():
	for name, (abbr, method, max_amt, taxable) in COMPONENTS.items():
		d = frappe.get_doc("Salary Component", name) if frappe.db.exists("Salary Component", name) else frappe.new_doc("Salary Component")
		if d.is_new():
			d.salary_component, d.salary_component_abbr = name, abbr
		d.update({"type": "Earning", "is_flexible_benefit": 1, "payout_method": method, "max_benefit_amount": max_amt,
			"is_tax_applicable": taxable, "depends_on_payment_days": 0, "accrual_component": int(method.startswith("Accrue")), "final_cycle_accrual_payout": 0, "round_to_the_nearest_integer": 1})
		d.flags.ignore_permissions = True
		d.save()
	if not frappe.db.exists("Salary Component", "Gratuity"):
		frappe.get_doc({"doctype": "Salary Component", "salary_component": "Gratuity", "salary_component_abbr": "GRAT", "type": "Earning",
			"is_tax_applicable": 0, "depends_on_payment_days": 0,
			"description": "End-of-service gratuity (30 days' basic per completed year); exempt up to Rs 300,000 under the Second Schedule"}).insert(ignore_permissions=True)
	if not frappe.db.exists("Gratuity Rule", RULE):
		frappe.get_doc({"doctype": "Gratuity Rule", "name": RULE, "calculate_gratuity_amount_based_on": "Current Slab",
			"work_experience_calculation_function": "Round off Work Experience", "total_working_days_per_year": 365, "minimum_year_for_gratuity": 1,
			"applicable_earnings_component": [{"salary_component": "Basic"}],
			"gratuity_rule_slabs": [{"from_year": 0, "to_year": 0, "fraction_of_applicable_earnings": 2}]}).insert(set_name=RULE, ignore_permissions=True)
	frappe.db.commit()


def _staff():
	emps = frappe.get_all("Employee", {"status": "Active", "date_of_joining": ("<", "2026-01-01"), "grade": ("in", list(PLAN))},
		["name", "grade", "date_of_joining"], order_by="grade, date_of_joining")
	g3 = [e for e in emps if e.grade == "G-3 Supervisory"][:20]  # supervisors on the scheme: the 20 longest-serving
	return [e for e in emps if e.grade != "G-3 Supervisory"] + g3


def _slip(emp, a, b):
	ss = frappe.get_doc({"doctype": "Salary Slip", "employee": emp, "start_date": a, "end_date": b, "posting_date": b, "payroll_frequency": "Fortnightly"})
	ss.flags.ignore_permissions = True
	ss.insert()
	ss.submit()
	return ss


def _claim(emp, component, payroll_date, share, rnd, proof):
	c = frappe.get_doc({"doctype": "Employee Benefit Claim", "employee": emp, "company": _company(), "earning_component": component,
		"payroll_date": payroll_date, "currency": "PKR", "claimed_amount": 1})
	c.get_benefit_details()
	amt = round(flt(c.max_amount_eligible) * share, -2)
	if amt <= 0:
		return None
	c.claimed_amount = amt
	c.flags.ignore_validate = True  # demo claims are back-dated; HRMS only accepts current or future payroll dates
	c.flags.ignore_permissions = True
	c.insert()
	c.submit()
	return c.name


def benefits(seed: int = 11):
	rnd = random.Random(seed)
	s = _state()
	company = _company()
	staff = _staff()
	ids = [e.name for e in staff]
	s.update({"staff": ids, "apps": [], "claims": [], "benefit_rows": []})
	# 1) benefits on their salary structure assignments + an application each (a few left in draft)
	for i, e in enumerate(staff):
		plan = PLAN[e.grade]
		for ssa in frappe.get_all("Salary Structure Assignment", {"employee": e.name, "docstatus": 1}, pluck="name"):
			frappe.db.delete("Employee Benefit Detail", {"parent": ssa, "parenttype": "Salary Structure Assignment"})
			for idx, (comp, amt) in enumerate(plan.items(), 1):
				row = frappe.get_doc({"doctype": "Employee Benefit Detail", "parent": ssa, "parenttype": "Salary Structure Assignment",
					"parentfield": "employee_benefits", "idx": idx, "salary_component": comp, "amount": amt})
				row.db_insert()
				s["benefit_rows"].append(row.name)
			frappe.db.set_value("Salary Structure Assignment", ssa, "max_benefits", sum(plan.values()), update_modified=False)
		app = frappe.get_doc({"doctype": "Employee Benefit Application", "employee": e.name, "company": company, "date": max(getdate("2026-01-05"), getdate(e.date_of_joining)),
			"payroll_period": PERIOD, "currency": "PKR"})
		app.set_benefit_components_and_currency()
		for r in app.employee_benefits:  # most take the full amount; some opt for less fuel
			r.amount = r.max_benefit_amount if r.salary_component != "Fuel Reimbursement" or rnd.random() < 0.7 else round(r.max_benefit_amount * 0.5, -2)
		app.total_amount = sum(flt(r.amount) for r in app.employee_benefits)
		app.remaining_benefit = flt(app.max_benefits) - app.total_amount
		app.flags.ignore_permissions = True
		app.insert()
		if i % 9 != 8:
			app.submit()
		s["apps"].append(app.name)
	_save(s)

	# 2) rebuild their 2026 slips period by period, filing claims just before the slip that pays them
	since = json.loads(frappe.db.get_default("baogee_year_demo") or "{}").get("slips_since") or now()
	for name in frappe.get_all("Salary Slip", {"employee": ("in", ids), "creation": (">=", since)}, pluck="name"):
		frappe.db.delete("Salary Detail", {"parent": name, "parenttype": "Salary Slip"})
		frappe.db.delete("Salary Slip", name)
	frappe.db.commit()
	have = {(r.employee, str(r.start_date)) for r in frappe.get_all("Salary Slip", {"employee": ("in", ids), "docstatus": 1}, ["employee", "start_date"])}
	medical_when = {e: sorted(rnd.sample(range(4, 22), rnd.randint(1, 3))) for e in ids}  # period indices with a medical claim
	mobile_when = {e: rnd.choice([2, 3, 4, 6]) for e in ids}
	bills = ["Hospital bill — Allied Hospital", "Pharmacy receipts", "Lab tests — Chughtai Lab", "OPD consultation — Faisal Hospital", "Dental treatment"]
	n, errors = 0, []
	for pi, (a, b) in enumerate(_periods(UNTIL)):
		for e in ids:
			if (e, str(a)) in have:
				continue
			try:
				if pi in medical_when[e]:
					c = _claim(e, "Medical Reimbursement", b, rnd.uniform(0.6, 1), rnd, rnd.choice(bills))
					c and s["claims"].append(c)
				if pi == mobile_when[e]:
					c = _claim(e, "Mobile & Internet Reimbursement", b, rnd.choice([1, 1, 0.5]), rnd, "Mobile and home-internet bills (PTCL / Jazz)")
					c and s["claims"].append(c)
				_slip(e, a, b)
				n += 1
				frappe.db.commit()
			except Exception as ex:
				frappe.db.rollback()
				frappe.clear_messages()
				if len(errors) < 8:
					errors.append(f"{e} {a}: {str(ex)[:160]}")
	_save(s)
	return {"staff": len(ids), "applications": len(s["apps"]), "claims": len(s["claims"]), "slips": n, "errors": errors}


def gratuity(seed: int = 3):
	"""Six long-serving employees (not on the benefit scheme) resign effective 30 Nov 2026; gratuity paid in the final slip.
	Two more serving notice to 31 Dec 2026 get a draft gratuity."""
	rnd = random.Random(seed)
	s = _state()
	company = _company()
	skip = set(s.get("staff", []))
	pool = [e for e in frappe.get_all("Employee", {"status": "Active", "date_of_joining": ("<=", "2024-06-30"), "grade": ("not in", ["G-8 Daily Wage", "G-1 Management"])},
		["name", "date_of_joining", "grade"], order_by="date_of_joining") if e.name not in skip]
	pick = pool[:4] + rnd.sample(pool[4:], 4)
	s["gratuity"], s["leavers"] = [], []
	errors = []
	for i, e in enumerate(pick):
		final = i < 6
		rel = getdate("2026-11-30") if final else getdate("2026-12-31")
		try:
			frappe.db.set_value("Employee", e.name, {"relieving_date": rel, "resignation_letter_date": add_days(rel, -30),
				"reason_for_leaving": rnd.choice(["Better opportunity abroad (Saudi Arabia)", "Family business", "Relocation to Lahore", "Health reasons", "Further studies"])},
				update_modified=False)
			s["leavers"].append(e.name)
			if final:  # rebuild the last fortnight's slip so it carries the gratuity
				frappe.db.sql("delete from tabAttendance where employee = %s and attendance_date > %s and name like 'ATT-Y26-%%'", (e.name, rel))
				for name in frappe.get_all("Salary Slip", {"employee": e.name, "start_date": "2026-11-16"}, pluck="name"):
					frappe.db.delete("Salary Detail", {"parent": name, "parenttype": "Salary Slip"})
					frappe.db.delete("Salary Slip", name)
			g = frappe.get_doc({"doctype": "Gratuity", "employee": e.name, "company": company, "gratuity_rule": RULE, "posting_date": rel,
				"pay_via_salary_slip": 1, "payroll_date": rel, "salary_component": "Gratuity"})
			g.flags.ignore_permissions = True
			g.insert()
			s["gratuity"].append(g.name)
			if final:
				g.submit()
				_slip(e.name, getdate("2026-11-16"), rel)
				frappe.db.set_value("Employee", e.name, "status", "Left", update_modified=False)
			frappe.db.commit()
		except Exception as ex:
			frappe.db.rollback()
			frappe.clear_messages()
			errors.append(f"{e.name}: {str(ex)[:200]}")
	_save(s)
	return {"gratuity": s["gratuity"], "errors": errors}


def run():
	components()
	return {"benefits": benefits(), "gratuity": gratuity()}


def remove():
	s = _state()
	for name in s.get("gratuity", []):
		if frappe.db.exists("Gratuity", name):
			for a in frappe.get_all("Additional Salary", {"ref_doctype": "Gratuity", "ref_docname": name}, pluck="name"):
				frappe.db.delete("Additional Salary", a)
			frappe.db.delete("Gratuity", name)
	for e in s.get("leavers", []):
		frappe.db.set_value("Employee", e, {"status": "Active", "relieving_date": None, "resignation_letter_date": None, "reason_for_leaving": None}, update_modified=False)
	for name in s.get("claims", []):
		for a in frappe.get_all("Additional Salary", {"ref_doctype": "Employee Benefit Claim", "ref_docname": name}, pluck="name"):
			frappe.db.delete("Additional Salary", a)
		frappe.db.delete("Employee Benefit Claim", name)
	for name in s.get("apps", []):
		frappe.db.delete("Employee Benefit Application Detail", {"parent": name})
		frappe.db.delete("Employee Benefit Application", name)
	for name in s.get("benefit_rows", []):
		frappe.db.delete("Employee Benefit Detail", name)
	if s.get("staff"):
		frappe.db.delete("Employee Benefit Ledger", {"employee": ("in", s["staff"])})
		frappe.db.sql("update `tabSalary Structure Assignment` set max_benefits = 0 where employee in %s", (tuple(s["staff"]),))
	frappe.db.set_default(KEY, "")
	frappe.db.commit()
	return "removed (salary slips stay; year_demo.remove deletes them)"
