"""2026 payroll with full accounting on the (non-production) baogee site.

  1. setup        — accounts (bank, tax / EOBI payable, staff loans, expense-claim payable, gratuity expense),
                    salary-component and expense-claim-type accounts, Payroll Settings (employee-wise accounting,
                    leave balance on slips), and the salary structure "Bao Gee Fortnightly 2026":
                      Basic · House Rent 45% of basic · Utilities 10% · Medical (exempt) 10% · Conveyance · Attendance Bonus
                      less EOBI (1% of the Rs 40,000 minimum wage) · Income Tax · loan / advance recoveries
  2. reassign     — every 2026 slip is deleted, the old assignments cancelled, and new ones made from 1 Jan (or joining)
                    with the new structure (flexible benefits and the tax slab carried over)
  3. leave        — approved leave through the year on absent spells (attendance becomes On Leave)
  4. advances     — salary advances (recovered next fortnight) and staff loans (fortnightly instalments), both
                    Employee Advances paid from the bank and recovered through Additional Salary
  5. claims       — expense claims: approved and paid from the bank, a few rejected / pending
  6. payroll      — one Payroll Entry per fortnight; slips made in parallel workers (slips(part, parts)); then
     post           accrual and bank Journal Entries per payroll entry
Ledgers follow from the GL: Payroll Payable, Employee Advances and Staff Loans carry the employee as party.

  bench --site baogee execute baogee_textile.payroll_ledgers.setup  (etc.)
"""
import json
import random

import frappe
from frappe.utils import add_days, cint, flt, get_last_day, getdate, now

from baogee_textile.year_demo import _periods

KEY = "baogee_payroll_ledgers"
STRUCTURE = "Bao Gee Fortnightly 2026"
UNTIL = getdate("2026-11-30")
BANK = "Meezan Bank — Payroll A/c"
MGMT = "('G-1 Management', 'G-2 Officers & Professionals', 'G-3 Supervisory')"


def _state():
	return json.loads(frappe.db.get_default(KEY) or "{}")


def _save(s):
	frappe.db.set_default(KEY, json.dumps(s))
	frappe.db.commit()


def _company():
	return frappe.defaults.get_global_default("company")


def _abbr():
	return frappe.db.get_value("Company", _company(), "abbr")


def _account(name, parent, root_type, account_type=""):
	full = f"{name} - {_abbr()}"
	if not frappe.db.exists("Account", full):
		frappe.get_doc({"doctype": "Account", "account_name": name, "parent_account": f"{parent} - {_abbr()}", "company": _company(),
			"root_type": root_type, "account_type": account_type, "account_currency": "PKR"}).insert(ignore_permissions=True)
	return full


# ---------------------------------------------------------------- 1. setup
def setup():
	c = _company()
	acc = {
		"bank": _account(BANK, "Bank Accounts", "Asset", "Bank"),
		"tax": _account("Income Tax Withheld — Salaries", "Duties and Taxes", "Liability", "Tax"),
		"eobi": _account("EOBI Payable", "Duties and Taxes", "Liability", "Tax"),
		"loans": _account("Staff Loans", "Loans and Advances (Assets)", "Asset", "Receivable"),
		"claims": _account("Expense Claims Payable", "Accounts Payable", "Liability", "Payable"),
		"gratuity": _account("Gratuity Expense", "Indirect Expenses", "Expense"),
		"benefits": _account("Staff Benefits", "Indirect Expenses", "Expense"),
		"salary": f"Salary - {_abbr()}", "advances": f"Employee Advances - {_abbr()}", "payroll": f"Payroll Payable - {_abbr()}",
	}
	frappe.db.set_value("Company", c, {"default_bank_account": acc["bank"], "default_expense_claim_payable_account": acc["claims"]})
	if not frappe.db.exists("Mode of Payment Account", {"parent": "Bank Draft", "company": c}) and frappe.db.exists("Mode of Payment", "Bank Draft"):
		pass
	for mop in ("Bank Draft", "Wire Transfer", "Cheque"):
		if frappe.db.exists("Mode of Payment", mop):
			d = frappe.get_doc("Mode of Payment", mop)
			if not any(r.company == c for r in d.accounts):
				d.append("accounts", {"company": c, "default_account": acc["bank"]})
				d.save(ignore_permissions=True)
	comp_acc = {"Gratuity": acc["gratuity"], "Income Tax": acc["tax"], "EOBI": acc["eobi"], "Loan Recovery": acc["loans"], "Advance Recovery": acc["advances"],
		"Medical Reimbursement": acc["benefits"], "Fuel Reimbursement": acc["benefits"], "Mobile & Internet Reimbursement": acc["benefits"]}
	for comp in frappe.get_all("Salary Component", {"statistical_component": 0}, ["name", "type"]):
		target = comp_acc.get(comp.name) or (acc["salary"] if comp.type == "Earning" else acc["payroll"])
		d = frappe.get_doc("Salary Component", comp.name)
		rows = [r for r in d.accounts if r.company == c]
		if rows:
			rows[0].account = target
		else:
			d.append("accounts", {"company": c, "account": target})
		d.flags.ignore_validate = True
		d.save(ignore_permissions=True)
	exp = {"Travel": "Travel Expenses", "Food": "Entertainment Expenses", "Medical": "Expense Claims", "Calls": "Telephone Expenses", "Others": "Miscellaneous Expenses"}
	for t, a in exp.items():
		d = frappe.get_doc("Expense Claim Type", t)
		rows = [r for r in d.accounts if r.company == c]
		if rows:
			rows[0].default_account = f"{a} - {_abbr()}"
		else:
			d.append("accounts", {"company": c, "default_account": f"{a} - {_abbr()}"})
		d.save(ignore_permissions=True)
	ps = frappe.get_single("Payroll Settings")
	ps.process_payroll_accounting_entry_based_on_employee = 1
	ps.show_leave_balances_in_salary_slip = 1
	ps.email_salary_slip_to_employee = 0
	ps.save(ignore_permissions=True)
	_structure()
	frappe.db.commit()
	return acc


def _structure():
	for name, dp, tax in (("House Rent Allowance", 0, 1), ("Utilities Allowance", 0, 1), ("Medical Allowance (Exempt)", 0, 0), ("Conveyance Allowance", 0, 1),
			("Attendance Bonus", 0, 1), ("EOBI", 0, 0), ("Loan Recovery", 0, 0), ("Advance Recovery", 0, 0)):
		frappe.db.set_value("Salary Component", name, {"depends_on_payment_days": dp, "is_tax_applicable": tax})
	if frappe.db.exists("Salary Structure", STRUCTURE):
		return
	f = lambda comp, formula=None, amount=0, condition="": {"salary_component": comp, "abbr": frappe.db.get_value("Salary Component", comp, "salary_component_abbr"),
		"amount_based_on_formula": int(bool(formula)), "formula": formula or "", "amount": amount, "condition": condition}
	ss = frappe.get_doc({"doctype": "Salary Structure", "name": STRUCTURE, "company": _company(), "payroll_frequency": "Fortnightly", "currency": "PKR",
		"is_active": "Yes", "payment_account": f"{BANK} - {_abbr()}",
		"earnings": [
			f("Basic", "(base or mm_basic_salary) / 30 * payment_days"),
			f("House Rent Allowance", "B * 0.45"),
			f("Utilities Allowance", "B * 0.10"),
			f("Medical Allowance (Exempt)", "B * 0.10"),
			f("Conveyance Allowance", f"(2500 if grade in {MGMT} else 1000) * payment_days / total_working_days"),
			f("Attendance Bonus", None, 1000, f"absent_days == 0 and leave_without_pay == 0 and grade not in {MGMT}"),
		],
		"deductions": [f("EOBI", None, 200, "payment_days > 0"), f("Income Tax")]})
	ss.insert(set_name=STRUCTURE, ignore_permissions=True)
	ss.submit()


# ---------------------------------------------------------------- 2. reassign
def _delete_slips(names):
	for i in range(0, len(names), 500):
		chunk = tuple(names[i:i + 500])
		frappe.db.sql("delete from `tabEmployee Benefit Ledger` where salary_slip in %s", (chunk,))
		frappe.db.sql("delete from `tabSalary Detail` where parent in %s and parenttype = 'Salary Slip'", (chunk,))
		for child in ("Salary Slip Leave", "Salary Slip Timesheet", "Salary Slip Loan", "Employee Benefit Detail"):
			if frappe.db.table_exists(child):
				frappe.db.sql(f"delete from `tab{child}` where parent in %s", (chunk,))
		frappe.db.sql("delete from `tabSalary Slip` where name in %s", (chunk,))


def reassign():
	s = _state()
	slips = frappe.db.sql_list("select name from `tabSalary Slip` where year(end_date) = 2026")
	_delete_slips(slips)
	frappe.db.commit()
	leavers = json.loads(frappe.db.get_default("baogee_benefits_demo") or "{}").get("leavers", [])
	old = frappe.get_all("Salary Structure Assignment", {"docstatus": 1, "salary_structure": ("!=", STRUCTURE)},
		["name", "employee", "income_tax_slab", "max_benefits"], order_by="from_date desc")
	benefits, slab = {}, {}
	for a in old:
		slab.setdefault(a.employee, a.income_tax_slab)
		rows = frappe.get_all("Employee Benefit Detail", {"parent": a.name, "parenttype": "Salary Structure Assignment"}, ["salary_component", "amount"])
		if rows and a.employee not in benefits:
			benefits[a.employee] = (rows, a.max_benefits)
	frappe.db.sql("update `tabSalary Structure Assignment` set docstatus = 2 where docstatus = 1 and salary_structure != %s", STRUCTURE)
	emps = frappe.get_all("Employee", {"name": ("in", list(set(slab) | set(leavers)))}, ["name", "date_of_joining", "mm_basic_salary"])
	s["ssa"], n, errors = [], 0, []
	for e in emps:
		if frappe.db.exists("Salary Structure Assignment", {"employee": e.name, "salary_structure": STRUCTURE, "docstatus": 1}):
			continue
		rows, mx = benefits.get(e.name, ([], 0))
		try:
			a = frappe.get_doc({"doctype": "Salary Structure Assignment", "employee": e.name, "company": _company(), "salary_structure": STRUCTURE,
				"from_date": max(getdate("2026-01-01"), getdate(e.date_of_joining)), "base": e.mm_basic_salary or 40000, "currency": "PKR",
				"income_tax_slab": slab.get(e.name) or "Pakistan Salaried 2025-26", "payroll_payable_account": f"Payroll Payable - {_abbr()}",
				"max_benefits": mx, "employee_benefits": [{"salary_component": r.salary_component, "amount": r.amount} for r in rows]})
			a.insert(ignore_permissions=True)
			a.submit()
			s["ssa"].append(a.name)
			n += 1
		except Exception as ex:
			frappe.db.rollback()
			frappe.clear_messages()
			errors.append(f"{e.name}: {str(ex)[:160]}")
	_save(s)
	return {"deleted_slips": len(slips), "cancelled_assignments": len(old), "new_assignments": n, "errors": errors[:5]}


# ---------------------------------------------------------------- 3. leave through the year
def leave(seed: int = 21, target: int = 420):
	from baogee_textile.leave_setup import REASONS, _absent_runs, _apply, _policy_for

	rnd = random.Random(seed)
	company = _company()
	emps = frappe.get_all("Employee", {"status": "Active"}, ["name", "employment_type"], order_by="name")
	rnd.shuffle(emps)
	made, errors = 0, []
	for e in emps:
		if made >= target:
			break
		types = ["Casual Leave", "Sick Leave"] + ([] if _policy_for(e.employment_type).startswith("Daily") else ["Annual Leave"])
		runs = [r for r in _absent_runs(e.name, "2026-01-01", "2026-11-30") if 1 <= len(r) <= 5]
		rnd.shuffle(runs)
		for run in runs[: rnd.randint(1, 3)]:
			lt = "Annual Leave" if len(run) >= 3 and "Annual Leave" in types else ("Sick Leave" if len(run) > 2 or rnd.random() < 0.4 else "Casual Leave")
			if lt == "Casual Leave" and len(run) > 3:
				run = run[:3]
			try:
				frappe.db.savepoint("yl")
				_apply(e.name, lt, run[0], run[-1], "Approved", rnd.choice(REASONS[lt]), company)
				made += 1
			except Exception as ex:
				frappe.db.rollback(save_point="yl")
				frappe.clear_messages()
				if len(errors) < 5:
					errors.append(f"{e.name} {lt}: {str(ex)[:120]}")
		frappe.db.commit()
	return {"approved_leave": made, "errors": errors}


# ---------------------------------------------------------------- 4. advances and loans
def _pay(dt, name, posting_date, ref):
	"""Payment Entry from the payroll bank account (Employee as party, linked to the advance / claim)."""
	from hrms.overrides.employee_payment_entry import get_payment_entry_for_employee

	pe = get_payment_entry_for_employee(dt, name, bank_account=f"{BANK} - {_abbr()}")
	pe.posting_date = posting_date
	pe.reference_no, pe.reference_date = ref, posting_date
	pe.mode_of_payment = "Cheque"
	pe.insert(ignore_permissions=True)
	pe.submit()
	return pe.name


def _cancel(dt, name):
	if frappe.db.exists(dt, name):
		d = frappe.get_doc(dt, name)
		d.flags.ignore_permissions = True
		d.flags.ignore_links = True
		if d.docstatus == 1:
			d.cancel()
		frappe.delete_doc(dt, name, force=1, ignore_permissions=True)


def undo_advances():
	s = _state()
	for name in s.get("add_sal", []):
		_cancel("Additional Salary", name)
	for name in s.get("adv_je", []):
		_cancel("Payment Entry", name)
	for name in s.get("advances", []) + s.get("loans", []):
		_cancel("Employee Advance", name)
	s.update({"advances": [], "loans": [], "add_sal": [], "adv_je": []})
	_save(s)


def undo_claims():
	s = _state()
	for name in s.get("claim_je", []):
		_cancel("Payment Entry", name)
	for name in s.get("claims", []):
		_cancel("Expense Claim", name)
	for emp in s.get("approver_set", []):
		frappe.db.set_value("Employee", emp, "expense_approver", None, update_modified=False)
	s.update({"claims": [], "claim_je": [], "approver_set": []})
	_save(s)


def advances(seed: int = 31):
	rnd = random.Random(seed)
	undo_advances()
	s = _state()
	c = _company()
	s.update({"advances": [], "loans": [], "add_sal": [], "adv_je": []})
	errors = []
	ssa_from = {r.employee: getdate(r.from_date) for r in frappe.get_all("Salary Structure Assignment", {"docstatus": 1, "salary_structure": STRUCTURE}, ["employee", "from_date"])}
	emps = [e for e in frappe.get_all("Employee", {"status": "Active"}, ["name", "grade", "mm_basic_salary"]) if e.name in ssa_from]
	rnd.shuffle(emps)
	periods = _periods(UNTIL)

	def advance(e, amount, purpose, account, posted):
		d = frappe.get_doc({"doctype": "Employee Advance", "employee": e.name, "company": c, "posting_date": posted, "purpose": purpose,
			"advance_amount": amount, "currency": "PKR", "exchange_rate": 1, "advance_account": account, "mode_of_payment": "Cheque",
			"repay_unclaimed_amount_from_salary": 1})
		d.insert(ignore_permissions=True)
		d.submit()
		s["adv_je"].append(_pay("Employee Advance", d.name, posted, f"CHQ-{rnd.randint(100000, 999999)}"))
		return d

	def recover(e, adv, component, amount, a=None, b=None, on=None):
		x = frappe.get_doc({"doctype": "Additional Salary", "employee": e.name, "company": c, "salary_component": component, "currency": "PKR",
			"amount": amount, "ref_doctype": "Employee Advance", "ref_docname": adv.name, "overwrite_salary_structure_amount": 0,
			"is_recurring": int(bool(a)), "from_date": a, "to_date": b, "payroll_date": on})
		x.insert(ignore_permissions=True)
		x.submit()
		s["add_sal"].append(x.name)

	# staff loans: 16 employees, 6–12 months
	purposes = ["Marriage of daughter", "House repair after monsoon rains", "Hajj / Umrah", "Medical treatment of parent", "Motorcycle purchase", "Children's school admission"]
	for e in emps[:16]:
		try:
			frappe.db.savepoint("ln")
			basic = e.mm_basic_salary or 40000
			inst_n = rnd.choice([12, 16, 20, 24])
			inst = round(basic * rnd.uniform(0.12, 0.2), -2)
			start_i = rnd.randint(0, max(0, len(periods) - inst_n))
			a0 = periods[start_i][0]
			if a0 < ssa_from[e.name]:
				continue
			posted = add_days(a0, -rnd.randint(3, 10))
			adv = advance(e, inst * inst_n, f"Staff loan — {rnd.choice(purposes)} ({inst_n} fortnightly instalments of Rs {inst:,.0f})", f"Staff Loans - {_abbr()}", posted)
			end_i = min(start_i + inst_n - 1, len(periods) - 1)
			recover(e, adv, "Loan Recovery", inst, a=periods[start_i][0], b=periods[end_i][1] if end_i < len(periods) - 1 else "2027-12-31")
			s["loans"].append(adv.name)
		except Exception as ex:
			frappe.db.rollback(save_point="ln")
			frappe.clear_messages()
			errors.append(f"loan {e.name}: {str(ex)[:160]}")
	# salary advances: 40, recovered in the next fortnight (a few over two)
	for e in emps[16:56]:
		try:
			frappe.db.savepoint("ad")
			pi = rnd.randint(1, len(periods) - 2)
			a, b = periods[pi]
			if a < ssa_from[e.name]:
				continue
			posted = add_days(a, rnd.randint(2, 10))
			amount = round((e.mm_basic_salary or 40000) * rnd.uniform(0.1, 0.3), -3) or 5000
			adv = advance(e, amount, rnd.choice(["Salary advance — family emergency", "Salary advance — utility bills", "Salary advance — school fees", "Salary advance — Eid expenses"]),
				f"Employee Advances - {_abbr()}", posted)
			na, nb = periods[pi + 1]
			if rnd.random() < 0.25 and pi + 2 < len(periods):
				half = round(amount / 2, -2)
				recover(e, adv, "Advance Recovery", half, on=nb)
				recover(e, adv, "Advance Recovery", amount - half, on=periods[pi + 2][1])
			else:
				recover(e, adv, "Advance Recovery", amount, on=nb)
			s["advances"].append(adv.name)
		except Exception as ex:
			frappe.db.rollback(save_point="ad")
			frappe.clear_messages()
			errors.append(f"advance {e.name}: {str(ex)[:160]}")
	_save(s)
	return {"loans": len(s["loans"]), "advances": len(s["advances"]), "recoveries": len(s["add_sal"]), "errors": errors[:5]}


# ---------------------------------------------------------------- 5. expense claims
def claims(seed: int = 41):
	rnd = random.Random(seed)
	s = _state()
	c = _company()
	undo_claims()
	s = _state()
	s.update({"claims": [], "claim_je": [], "approver_set": []})
	approver = frappe.db.sql_list("""select distinct u.name from tabUser u join `tabHas Role` r on r.parent = u.name where r.role in ('Expense Approver', 'HR Manager')
		and u.enabled = 1 and u.name not in ('Administrator', 'Guest') order by u.name limit 1""")
	approver = approver[0] if approver else "Administrator"
	emps = frappe.get_all("Employee", {"status": "Active", "grade": ("in", ["G-1 Management", "G-2 Officers & Professionals", "G-3 Supervisory", "G-5 Clerical & Office"])},
		["name", "expense_approver"], order_by="name")
	rnd.shuffle(emps)
	kinds = [("Travel", "Buyer visit — Lahore (Daewoo fare + hotel)", 9000, 28000), ("Travel", "Karachi port — export shipment clearance", 25000, 60000),
		("Food", "Lunch for buyer's QA team", 4000, 15000), ("Calls", "Mobile bill — export follow-up calls", 1500, 4500),
		("Medical", "First aid supplies for the stenter hall", 2000, 7000), ("Others", "Courier of lab-dip samples (TCS)", 800, 3500),
		("Travel", "Fuel — Jhang Road dyeing unit visits", 3000, 12000), ("Others", "Dye-house chemicals sample purchase", 5000, 18000)]
	errors = []
	cc = frappe.db.get_value("Company", c, "cost_center")
	for i, e in enumerate(emps[:45]):
		if not e.expense_approver:
			frappe.db.set_value("Employee", e.name, "expense_approver", approver, update_modified=False)
			s["approver_set"].append(e.name)
		posted = add_days(getdate("2026-01-10"), rnd.randint(0, 320))
		lines = rnd.sample(kinds, rnd.choice([1, 1, 2, 3]))
		status = "Approved" if i < 38 else ("Rejected" if i < 42 else "Draft")
		try:
			frappe.db.savepoint("ec")
			d = frappe.get_doc({"doctype": "Expense Claim", "employee": e.name, "company": c, "posting_date": posted, "expense_approver": approver,
				"approval_status": status, "payable_account": f"Expense Claims Payable - {_abbr()}", "cost_center": cc,
				"expenses": [{"expense_date": add_days(posted, -rnd.randint(1, 6)), "expense_type": t, "description": desc, "cost_center": cc,
					"amount": (amt := round(rnd.uniform(lo, hi), -2)), "sanctioned_amount": amt if rnd.random() < 0.85 else round(amt * 0.9, -2)}
					for t, desc, lo, hi in lines]})
			d.insert(ignore_permissions=True)
			if status != "Draft":
				d.submit()
			if status == "Approved":
				s["claim_je"].append(_pay("Expense Claim", d.name, add_days(posted, rnd.randint(2, 9)), f"CHQ-{rnd.randint(100000, 999999)}"))
			s["claims"].append(d.name)
		except Exception as ex:
			frappe.db.rollback(save_point="ec")
			frappe.clear_messages()
			errors.append(f"{e.name}: {str(ex)[:180]}")
	_save(s)
	return {"claims": len(s["claims"]), "paid": len(s["claim_je"]), "errors": errors[:5]}


# ---------------------------------------------------------------- 6. payroll entries, slips, journals
def entries():
	s = _state()
	s["pe"] = {}
	for a, b in _periods(UNTIL):
		pe = frappe.get_doc({"doctype": "Payroll Entry", "company": _company(), "posting_date": b, "payroll_frequency": "Fortnightly",
			"start_date": a, "end_date": b, "currency": "PKR", "exchange_rate": 1, "payroll_payable_account": f"Payroll Payable - {_abbr()}",
			"payment_account": f"{BANK} - {_abbr()}", "cost_center": frappe.db.get_value("Company", _company(), "cost_center")})
		pe.insert(ignore_permissions=True)
		pe.db_set({"docstatus": 1, "status": "Submitted", "salary_slips_created": 1})
		s["pe"][str(a)] = pe.name
	_save(s)
	return s["pe"]


def slips(part: int = 0, parts: int = 1):
	frappe.flags.mute_emails = True
	part, parts = cint(part), cint(parts) or 1
	pe = _state()["pe"]
	ssa = {r.employee: getdate(r.from_date) for r in frappe.get_all("Salary Structure Assignment", {"docstatus": 1, "salary_structure": STRUCTURE}, ["employee", "from_date"])}
	rel = dict(frappe.get_all("Employee", {"name": ("in", list(ssa))}, ["name", "relieving_date"], as_list=True))
	emps = [e for i, e in enumerate(sorted(ssa)) if i % parts == part]
	have = {(r[0], str(r[1])) for r in frappe.db.sql("select employee, start_date from `tabSalary Slip` where docstatus < 2")}
	n, errors = 0, []
	for a, b in _periods(UNTIL):
		for emp in emps:
			if ssa[emp] > b or (rel.get(emp) and getdate(rel[emp]) < a) or (emp, str(a)) in have:
				continue
			try:
				ss = frappe.get_doc({"doctype": "Salary Slip", "employee": emp, "start_date": a, "end_date": min(b, getdate(rel[emp])) if rel.get(emp) else b,
					"posting_date": b, "payroll_frequency": "Fortnightly", "payroll_entry": pe[str(a)]})
				ss.flags.ignore_permissions = True
				ss.insert()
				ss.submit()
				frappe.db.commit()
				n += 1
			except Exception as ex:
				frappe.db.rollback()
				frappe.clear_messages()
				if len(errors) < 6:
					errors.append(f"{emp} {a}: {str(ex)[:160]}")
			if n and n % 500 == 0:
				print(f"part {part}: {n} … {a}", flush=True)
	return {"part": part, "slips": n, "errors": errors}


def post():
	"""Accrual JE (salary expense / payables, employee-wise) and bank JE for each payroll entry."""
	s = _state()
	done, errors = [], []
	for a, name in s["pe"].items():
		pe = frappe.get_doc("Payroll Entry", name)
		try:
			slips = frappe.get_all("Salary Slip", {"payroll_entry": name, "docstatus": 1, "journal_entry": ("is", "not set")}, pluck="name")
			if slips:
				pe.make_accrual_jv_entry([frappe.get_doc("Salary Slip", x) for x in slips])
			if not pe.has_bank_entries().get("has_bank_entries"):
				je = pe.make_bank_entry()
				if je and je.docstatus == 0:
					je.posting_date = add_days(pe.posting_date, 2)
					je.cheque_no, je.cheque_date = f"PAY-{a}", je.posting_date
					je.save(ignore_permissions=True)
					je.submit()
			pe.db_set("salary_slips_submitted", 1)
			frappe.db.commit()
			done.append(name)
		except Exception as ex:
			frappe.db.rollback()
			frappe.clear_messages()
			errors.append(f"{name}: {str(ex)[:220]}")
	return {"posted": len(done), "errors": errors[:5]}
