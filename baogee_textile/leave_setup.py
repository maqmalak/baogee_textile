"""Leave types and leave policies per the Factories Act 1934 (Punjab textile mill), assigned to every active employee,
plus demo leave applications so the leave register and the attendance table show real-looking leave.

  bench --site baogee execute baogee_textile.leave_setup.setup_policies          # types + policies (safe to repeat)
  bench --site baogee execute baogee_textile.leave_setup.assign_policies         # one assignment per active employee
  bench --site baogee execute baogee_textile.leave_setup.demo_applications       # approved / open / rejected leave
  bench --site baogee execute baogee_textile.leave_setup.remove_demo_applications

Law (Factories Act 1934, ss. 49-B, 49-C) as applied here:
- Annual Leave 14 days with full pay a year; unused days carry forward, at most 28 days held (s. 49-B).
- Casual Leave 10 days with full pay; not carried forward; at most 3 days at a time (house rule).
- Sick Leave 16 days on half pay (s. 49-C) — a partly paid leave: each day pays half a day's salary.
Daily wagers get Casual and Sick; Annual leave starts after 12 months' continuous service, so they move to the
permanent policy when confirmed.
"""
import random

import frappe
from frappe.utils import add_days, cint, getdate

DEMO_TAG = "[demo leave]"

LEAVE_TYPES = {
	"Annual Leave": {"max_leaves_allowed": 28, "is_carry_forward": 1, "maximum_carry_forwarded_leaves": 14, "include_holiday": 0,
		"allow_encashment": 1, "max_continuous_days_allowed": 0, "is_ppl": 0},
	"Casual Leave": {"max_leaves_allowed": 10, "is_carry_forward": 0, "maximum_carry_forwarded_leaves": 0, "include_holiday": 0,
		"allow_encashment": 0, "max_continuous_days_allowed": 3, "is_ppl": 0},
	"Sick Leave": {"max_leaves_allowed": 16, "is_carry_forward": 0, "maximum_carry_forwarded_leaves": 0, "include_holiday": 1,
		"allow_encashment": 0, "max_continuous_days_allowed": 0, "is_ppl": 1, "fraction_of_daily_salary_per_leave": 0.5},
}

POLICIES = {
	"Permanent Staff (Factories Act)": {"Annual Leave": 14, "Casual Leave": 10, "Sick Leave": 16},
	"Daily Wager (Factories Act)": {"Casual Leave": 10, "Sick Leave": 16},
}


def _policy_for(employment_type: str | None) -> str:
	return "Daily Wager (Factories Act)" if (employment_type or "").lower().startswith("daily") else "Permanent Staff (Factories Act)"


def setup_policies():
	for name, values in LEAVE_TYPES.items():
		doc = frappe.get_doc("Leave Type", name) if frappe.db.exists("Leave Type", name) else frappe.new_doc("Leave Type")
		doc.leave_type_name = name
		doc.update(values)
		doc.allow_negative = 0
		doc.is_lwp = 0
		doc.save(ignore_permissions=True)
	for title, rows in POLICIES.items():
		if frappe.db.exists("Leave Policy", {"title": title, "docstatus": 1}):
			continue
		p = frappe.get_doc({"doctype": "Leave Policy", "title": title,
			"leave_policy_details": [{"leave_type": t, "annual_allocation": n} for t, n in rows.items()]})
		p.insert(ignore_permissions=True)
		p.submit()
	frappe.db.commit()
	return {t: frappe.db.get_value("Leave Policy", {"title": t, "docstatus": 1}) for t in POLICIES}


def _leave_period(company: str, on=None):
	on = getdate(on)
	return frappe.db.get_value("Leave Period", {"company": company, "is_active": 1, "from_date": ("<=", on), "to_date": (">=", on)},
		["name", "from_date", "to_date"], as_dict=True)


def assign_policies(company: str | None = None):
	"""One Leave Policy Assignment per active employee for the current leave period (allocations pro-rated from the
	joining date). Employees who already have an assignment in the period are skipped."""
	company = company or frappe.defaults.get_global_default("company") or frappe.db.get_value("Company", {}, "name")
	period = _leave_period(company)
	if not period:
		frappe.throw(f"No active Leave Period for {company} today")
	policies = {t: frappe.db.get_value("Leave Policy", {"title": t, "docstatus": 1}) for t in POLICIES}
	if not all(policies.values()):
		frappe.throw("Run setup_policies first")
	done, skipped, failed = 0, 0, []
	for e in frappe.get_all("Employee", {"status": "Active", "company": company, "date_of_joining": ("<=", period.to_date)},
			["name", "employment_type"], order_by="name"):
		if frappe.db.exists("Leave Policy Assignment", {"employee": e.name, "docstatus": 1, "leave_period": period.name}):
			skipped += 1
			continue
		try:
			frappe.db.savepoint("lpa")
			a = frappe.get_doc({"doctype": "Leave Policy Assignment", "employee": e.name, "company": company,
				"leave_policy": policies[_policy_for(e.employment_type)], "assignment_based_on": "Leave Period",
				"leave_period": period.name, "effective_from": period.from_date, "effective_to": period.to_date, "carry_forward": 0})
			a.insert(ignore_permissions=True)
			a.submit()
			done += 1
		except Exception as ex:
			frappe.db.rollback(save_point="lpa")
			failed.append(f"{e.name}: {ex}")
		if done % 100 == 0:
			frappe.db.commit()
	frappe.db.commit()
	return {"period": period.name, "assigned": done, "skipped": skipped, "failed": failed[:10], "failed_count": len(failed)}


# ---------------------------------------------------------------------------------------------- demo applications

REASONS = {
	"Casual Leave": ["Family wedding", "Personal work in village", "Child's school meeting", "House shifting", "Bank / NADRA work"],
	"Sick Leave": ["Fever", "Viral flu", "Back pain", "Stomach infection", "Dental treatment"],
	"Annual Leave": ["Going home to family", "Family function out of city", "Rest and family time"],
}


def _absent_runs(employee, start, end):
	"""Runs of consecutive dates on which the employee is Absent (so approving leave turns them On Leave and never
	overwrites a day they worked)."""
	days = [getdate(d) for d in frappe.db.sql_list("""select attendance_date from tabAttendance where employee=%s and docstatus=1
		and status='Absent' and ifnull(leave_type,'')='' and attendance_date between %s and %s order by attendance_date""", (employee, start, end))]
	runs, cur = [], []
	for d in days:
		if cur and (d - cur[-1]).days != 1:
			runs.append(cur)
			cur = []
		cur.append(d)
	if cur:
		runs.append(cur)
	return runs


def _apply(employee, leave_type, from_date, to_date, status, reason, company):
	la = frappe.get_doc({"doctype": "Leave Application", "employee": employee, "leave_type": leave_type, "company": company,
		"from_date": from_date, "to_date": to_date, "posting_date": add_days(from_date, -2) if status == "Open" else from_date,
		"status": status, "description": f"{reason} {DEMO_TAG}", "leave_approver": "Administrator", "follow_via_email": 0})
	la.flags.ignore_permissions = True
	la.insert()
	if status in ("Approved", "Rejected"):
		la.submit()
	return la.name


def demo_applications(company: str | None = None, seed: int = 7):
	"""~70 approved leaves on absent days (25 of them in 1–5 December, so the attendance table shows On Leave),
	8 waiting for approval in the coming days and 4 rejected. Run remove_demo_applications to undo."""
	company = company or frappe.db.get_value("Company", {}, "name")
	if frappe.db.exists("Leave Application", {"description": ("like", f"%{DEMO_TAG}%")}):
		return "Demo leave already there — run remove_demo_applications first"
	rnd = random.Random(seed)
	today = getdate()
	emps = frappe.get_all("Employee", {"status": "Active", "company": company}, ["name", "employment_type"], order_by="name")
	rnd.shuffle(emps)
	made = {"Approved": 0, "Open": 0, "Rejected": 0}
	errors = []

	def try_apply(e, lt, f, t, status):
		try:
			frappe.db.savepoint("demo_la")
			_apply(e.name, lt, f, t, status, rnd.choice(REASONS[lt]), company)
			made[status] += 1
			return True
		except Exception as ex:
			frappe.db.rollback(save_point="demo_la")
			frappe.clear_messages()
			errors.append(f"{e.name} {lt} {f}: {str(ex)[:120]}")
			return False

	def types_for(e):
		return ["Casual Leave", "Sick Leave"] + ([] if _policy_for(e.employment_type).startswith("Daily") else ["Annual Leave"])

	pool = iter(emps)
	# 1–5 December: the machine-down days — 25 employees on leave
	dec_from, dec_to = getdate(f"{today.year}-12-01"), min(getdate(f"{today.year}-12-05"), today)
	n = 0
	for e in pool:
		if n >= 25:
			break
		runs = [r for r in _absent_runs(e.name, dec_from, dec_to) if r]
		if not runs:
			continue
		run = rnd.choice(runs)
		lt = rnd.choice(types_for(e))
		length = {"Casual Leave": rnd.choice([1, 1, 2, 3]), "Sick Leave": rnd.choice([1, 2, 3]), "Annual Leave": rnd.choice([3, 4, 5])}[lt]
		start = rnd.randrange(0, max(1, len(run) - length + 1))
		days = run[start:start + length]
		n += try_apply(e, lt, days[0], days[-1], "Approved")
	# earlier in the year: absent spells turned into approved leave
	n = 0
	for e in pool:
		if n >= 45:
			break
		runs = [r for r in _absent_runs(e.name, f"{today.year}-03-01", f"{today.year}-11-30") if 1 <= len(r) <= 5]
		if not runs:
			continue
		run = rnd.choice(runs)
		lt = "Annual Leave" if len(run) >= 4 and "Annual Leave" in types_for(e) else ("Sick Leave" if len(run) > 3 else rnd.choice(["Casual Leave", "Sick Leave"]))
		n += try_apply(e, lt, run[0], run[-1], "Approved")
	# waiting for approval: next two weeks
	for i, e in zip(range(8), pool):
		f = add_days(today, 1 + i)
		lt = rnd.choice(types_for(e))
		try_apply(e, lt, f, add_days(f, rnd.choice([0, 1, 2])), "Open")
	# rejected: peak production days
	for i, e in zip(range(4), pool):
		f = add_days(today, 3 + i * 2)
		try_apply(e, "Casual Leave", f, add_days(f, 1), "Rejected")
	frappe.db.commit()
	return {"made": made, "errors": len(errors), "first_errors": errors[:5]}


def remove_demo_applications():
	"""Cancel and delete the demo leave. HRMS cancels the On Leave attendance it made; the hourly job marks those days Absent again."""
	n = 0
	for name in frappe.get_all("Leave Application", {"description": ("like", f"%{DEMO_TAG}%")}, pluck="name"):
		la = frappe.get_doc("Leave Application", name)
		la.flags.ignore_permissions = True
		if la.docstatus == 1:
			la.cancel()
		frappe.delete_doc("Leave Application", name, force=1, ignore_permissions=True)
		n += 1
	frappe.db.commit()
	return f"removed {n} demo leave applications"
