"""HR & payroll analytics for the React dashboard (/hr/analytics): one call returns every aggregate the page
draws — KPIs, monthly trends, department / grade / shift breakdowns, distributions, leave, claims and the
payroll ledgers. Filters: year, department, branch."""
import calendar
from collections import defaultdict

import frappe
from frappe.utils import cint, flt, getdate

MONTHS = [calendar.month_abbr[m] for m in range(1, 13)]
LEDGER_ACCOUNTS = ["Salary", "Gratuity Expense", "Staff Benefits", "Payroll Payable", "Income Tax Withheld — Salaries", "EOBI Payable",
	"Employee Advances", "Staff Loans", "Expense Claims Payable", "Meezan Bank — Payroll A/c"]


def _emp_filter(alias, department, branch):
	cond, args = [], {}
	if department:
		cond.append(f"{alias}.department = %(department)s")
		args["department"] = department
	if branch:
		cond.append(f"{alias}.branch = %(branch)s")
		args["branch"] = branch
	return (" and " + " and ".join(cond)) if cond else "", args


@frappe.whitelist()
def dashboard(year: int | None = None, department: str | None = None, branch: str | None = None):
	frappe.has_permission("Salary Slip", "read", throw=True)
	year = cint(year) or getdate().year
	company = frappe.defaults.get_user_default("company") or frappe.defaults.get_global_default("company")
	ef, args = _emp_filter("e", department, branch)
	args.update({"c": company, "a": f"{year}-01-01", "b": f"{year}-12-31", "y": year})
	q = lambda sql, d=True: frappe.db.sql(sql, args, as_dict=d)  # noqa: E731

	# ---------------- workforce
	emps = q(f"""select e.name, e.employee_name, e.status, e.gender, e.date_of_birth, e.date_of_joining, e.relieving_date, e.grade, e.employment_type,
		e.department, e.branch, e.mm_basic_salary from tabEmployee e where e.company = %(c)s {ef}""")
	end_of_year = min(getdate(f"{year}-12-31"), getdate())
	def active_on(e, d):
		return getdate(e.date_of_joining) <= d and (not e.relieving_date or getdate(e.relieving_date) > d) and (e.status == "Active" or e.relieving_date)
	active = [e for e in emps if e.status == "Active"]
	joiners = [e for e in emps if getdate(e.date_of_joining).year == year]
	leavers = [e for e in emps if e.relieving_date and getdate(e.relieving_date).year == year]
	monthly = []
	for m in range(1, 13):
		end = getdate(f"{year}-{m:02d}-{calendar.monthrange(year, m)[1]}")
		if end.replace(day=1) > getdate():
			break
		monthly.append({"month": MONTHS[m - 1], "m": m, "headcount": sum(1 for e in emps if active_on(e, min(end, getdate()))),
			"joiners": sum(1 for e in joiners if getdate(e.date_of_joining).month == m), "leavers": sum(1 for e in leavers if getdate(e.relieving_date).month == m)})
	avg_head = (sum(r["headcount"] for r in monthly) / len(monthly)) if monthly else len(active)
	today = getdate()
	tenure = [(today - getdate(e.date_of_joining)).days / 365 for e in active]
	ages = [(today - getdate(e.date_of_birth)).days / 365 for e in active if e.date_of_birth]

	def bands(values, edges, labels):
		out = {k: 0 for k in labels}
		for v in values:
			for (lo, hi), k in zip(edges, labels):
				if lo <= v < hi:
					out[k] += 1
					break
		return [{"band": k, "staff": v} for k, v in out.items()]

	# ---------------- payroll
	slip_rows = q(f"""select month(s.end_date) m, d.parentfield pf, d.salary_component comp, sum(d.amount) amt
		from `tabSalary Slip` s join tabEmployee e on e.name = s.employee join `tabSalary Detail` d on d.parent = s.name and d.parenttype = 'Salary Slip'
		where s.docstatus = 1 and s.company = %(c)s and s.end_date between %(a)s and %(b)s and ifnull(d.statistical_component, 0) = 0 {ef}
		group by 1, 2, 3""")
	slip_tot = {r.m: r for r in q(f"""select month(s.end_date) m, sum(s.gross_pay) gross, sum(s.total_deduction) ded, sum(s.net_pay) net,
		count(*) slips, count(distinct s.employee) paid from `tabSalary Slip` s join tabEmployee e on e.name = s.employee
		where s.docstatus = 1 and s.company = %(c)s and s.end_date between %(a)s and %(b)s {ef} group by 1""")}
	groups = {"Basic": "basic", "House Rent Allowance": "hra", "Utilities Allowance": "allowances", "Medical Allowance (Exempt)": "allowances",
		"Conveyance Allowance": "allowances", "Attendance Bonus": "bonus", "Gratuity": "gratuity", "Income Tax": "tax", "EOBI": "eobi",
		"Loan Recovery": "loans", "Advance Recovery": "advances"}
	comp_tot = defaultdict(lambda: {"earnings": 0.0, "deductions": 0.0})
	pay = defaultdict(lambda: defaultdict(float))
	for r in slip_rows:
		key = groups.get(r.comp) or ("benefits" if r.pf == "earnings" else "other_ded")
		pay[r.m][key] += flt(r.amt)
		comp_tot[r.comp][r.pf] += flt(r.amt)
	for row in monthly:
		t = slip_tot.get(row["m"])
		row.update({"gross": flt(t.gross) if t else 0, "net": flt(t.net) if t else 0, "deductions": flt(t.ded) if t else 0,
			"paid": t.paid if t else 0, **{k: round(v) for k, v in pay[row["m"]].items()}})
		row["cost_per_head"] = round(row["gross"] / row["paid"]) if row["paid"] else 0

	# ---------------- attendance
	att = q(f"""select month(a.attendance_date) m, a.status, count(*) n from tabAttendance a join tabEmployee e on e.name = a.employee
		where a.docstatus = 1 and a.company = %(c)s and a.attendance_date between %(a)s and %(b)s {ef} group by 1, 2""")
	att_m = defaultdict(dict)
	for r in att:
		att_m[r.m][r.status] = r.n
	for row in monthly:
		st = att_m.get(row["m"], {})
		p, h, a, lv = st.get("Present", 0) + st.get("Work From Home", 0), st.get("Half Day", 0), st.get("Absent", 0), st.get("On Leave", 0)
		marked = p + h + a + lv
		row.update({"present": p, "half_day": h, "absent": a, "on_leave": lv,
			"attendance_rate": round((p + 0.5 * h) / marked * 100, 1) if marked else 0, "absenteeism": round(a / marked * 100, 1) if marked else 0})
	by_shift = q(f"""select ifnull(a.shift, 'No shift') shift, sum(a.status = 'Present') present, sum(a.status = 'Half Day') half_day,
		sum(a.status = 'Absent') absent, sum(a.status = 'On Leave') on_leave, sum(a.late_entry) late, round(avg(nullif(a.working_hours, 0)), 2) hours
		from tabAttendance a join tabEmployee e on e.name = a.employee where a.docstatus = 1 and a.company = %(c)s
		and a.attendance_date between %(a)s and %(b)s {ef} group by 1 order by 2 desc""")
	weekday = q(f"""select dayofweek(a.attendance_date) dow, sum(a.status = 'Absent') absent, sum(a.late_entry) late, count(*) n from tabAttendance a
		join tabEmployee e on e.name = a.employee where a.docstatus = 1 and a.company = %(c)s and a.attendance_date between %(a)s and %(b)s {ef}
		group by 1 order by 1""")
	dow_name = {1: "Sun", 2: "Mon", 3: "Tue", 4: "Wed", 5: "Thu", 6: "Fri", 7: "Sat"}
	weekday = [{"day": dow_name[r.dow], "absent_pct": round(flt(r.absent) / r.n * 100, 2) if r.n else 0, "late_pct": round(flt(r.late) / r.n * 100, 2) if r.n else 0}
		for r in weekday if r.dow != 1]
	top_absent = q(f"""select a.employee, e.employee_name, e.department, sum(a.status = 'Absent') absent, sum(a.late_entry) late from tabAttendance a
		join tabEmployee e on e.name = a.employee where a.docstatus = 1 and a.company = %(c)s and a.attendance_date between %(a)s and %(b)s {ef}
		and e.status = 'Active' group by 1 order by 4 desc limit 10""")

	# ---------------- departments / grades
	dept = q(f"""select e.department, count(distinct s.employee) staff, sum(s.gross_pay) gross, sum(s.net_pay) net from `tabSalary Slip` s
		join tabEmployee e on e.name = s.employee where s.docstatus = 1 and s.company = %(c)s and s.end_date between %(a)s and %(b)s {ef}
		group by 1 order by 3 desc""")
	dept_att = {r.department: r for r in q(f"""select e.department, sum(a.status in ('Present', 'Work From Home')) + 0.5 * sum(a.status = 'Half Day') p,
		count(*) n, sum(a.status = 'Absent') absent from tabAttendance a join tabEmployee e on e.name = a.employee where a.docstatus = 1
		and a.company = %(c)s and a.attendance_date between %(a)s and %(b)s {ef} group by 1""")}
	for d in dept:
		x = dept_att.get(d.department)
		d.attendance_rate = round(flt(x.p) / x.n * 100, 1) if x and x.n else 0
		d.absent = x.absent if x else 0
		d.label = (d.department or "No department").rsplit(" - ", 1)[0].title()
	grade = defaultdict(lambda: {"staff": 0, "basic": 0.0})
	for e in active:
		g = grade[e.grade or "No grade"]
		g["staff"] += 1
		g["basic"] += flt(e.mm_basic_salary)
	grades = [{"grade": k, "label": k.split(" ", 1)[0], "staff": v["staff"], "avg_basic": round(v["basic"] / v["staff"]) if v["staff"] else 0} for k, v in sorted(grade.items())]

	# ---------------- leave, claims, advances, grievances, training
	leave_m = q(f"""select month(l.from_date) m, l.leave_type, sum(l.total_leave_days) days from `tabLeave Application` l join tabEmployee e on e.name = l.employee
		where l.docstatus = 1 and l.status = 'Approved' and l.company = %(c)s and l.from_date between %(a)s and %(b)s {ef} group by 1, 2""")
	leave_types = sorted({r.leave_type for r in leave_m})
	leave_rows = [{"month": MONTHS[m - 1], **{t: 0 for t in leave_types}} for m in range(1, len(monthly) + 1)]
	for r in leave_m:
		if r.m <= len(leave_rows):
			leave_rows[r.m - 1][r.leave_type] = flt(r.days)
	balance = q(f"""select l.leave_type, sum(if(l.transaction_type = 'Leave Allocation', l.leaves, 0)) allocated,
		-sum(if(l.transaction_type = 'Leave Application', l.leaves, 0)) taken from `tabLeave Ledger Entry` l join tabEmployee e on e.name = l.employee
		where l.docstatus = 1 and l.company = %(c)s and l.from_date <= %(b)s and l.to_date >= %(a)s and e.status = 'Active' {ef} group by 1""")
	claims = q(f"""select d.expense_type, count(distinct c.name) claims, sum(d.sanctioned_amount) amount from `tabExpense Claim` c
		join `tabExpense Claim Detail` d on d.parent = c.name join tabEmployee e on e.name = c.employee where c.docstatus = 1 and c.approval_status = 'Approved'
		and c.company = %(c)s and c.posting_date between %(a)s and %(b)s {ef} group by 1 order by 3 desc""")
	claim_status = q(f"""select c.status, count(*) n, sum(c.total_sanctioned_amount) amount from `tabExpense Claim` c join tabEmployee e on e.name = c.employee
		where c.docstatus < 2 and c.company = %(c)s and c.posting_date between %(a)s and %(b)s {ef} group by 1""")
	adv = q(f"""select if(a.advance_account like 'Staff Loans%%', 'Staff loans', 'Salary advances') kind, count(*) n, sum(a.paid_amount) paid,
		sum(a.return_amount + a.claimed_amount) recovered, sum(a.paid_amount - a.return_amount - a.claimed_amount) outstanding
		from `tabEmployee Advance` a join tabEmployee e on e.name = a.employee where a.docstatus = 1 and a.company = %(c)s
		and a.posting_date between %(a)s and %(b)s {ef} group by 1""")
	griev = q(f"""select g.grievance_type, g.status, count(*) n from `tabEmployee Grievance` g join tabEmployee e on e.name = g.raised_by
		where g.docstatus < 2 and g.date between %(a)s and %(b)s {ef} group by 1, 2""")
	training = q("""select t.training_program, count(distinct t.name) events, count(r.name) trained, sum(r.hours) hours from `tabTraining Event` t
		left join `tabTraining Result` tr on tr.training_event = t.name and tr.docstatus = 1 left join `tabTraining Result Employee` r on r.parent = tr.name
		where t.docstatus = 1 and year(t.start_time) = %(y)s group by 1 order by 4 desc""", True)

	# ---------------- ledgers
	abbr = frappe.db.get_value("Company", company, "abbr")
	ledgers = q(f"""select g.account, sum(g.debit) debit, sum(g.credit) credit, sum(g.debit - g.credit) balance, count(distinct g.voucher_no) vouchers
		from `tabGL Entry` g where g.is_cancelled = 0 and g.company = %(c)s and g.posting_date between %(a)s and %(b)s
		and g.account in ({", ".join(frappe.db.escape(f"{a} - {abbr}") for a in LEDGER_ACCOUNTS)}) group by 1""")
	for r in ledgers:
		r.label = r.account.rsplit(" - ", 1)[0]
	ledger_m = q(f"""select month(g.posting_date) m, sum(if(g.account = %(sal)s, g.debit - g.credit, 0)) salary_expense,
		sum(if(g.account = %(bank)s, g.credit - g.debit, 0)) bank_paid from `tabGL Entry` g where g.is_cancelled = 0 and g.company = %(c)s
		and g.posting_date between %(a)s and %(b)s group by 1""".replace("%(sal)s", frappe.db.escape(f"Salary - {abbr}")).replace("%(bank)s", frappe.db.escape(f"Meezan Bank — Payroll A/c - {abbr}")))
	lm = {r.m: r for r in ledger_m}
	for row in monthly:
		r = lm.get(row["m"])
		row["salary_expense"] = flt(r.salary_expense) if r else 0
		row["bank_paid"] = flt(r.bank_paid) if r else 0

	gross = sum(r["gross"] for r in monthly)
	marked = sum(r["present"] + r["half_day"] + r["absent"] + r["on_leave"] for r in monthly)
	kpis = {
		"headcount": len(active), "joiners": len(joiners), "leavers": len(leavers),
		"attrition": round(len(leavers) / avg_head * 100, 1) if avg_head else 0,
		"avg_tenure": round(sum(tenure) / len(tenure), 1) if tenure else 0, "avg_age": round(sum(ages) / len(ages), 1) if ages else 0,
		"attendance_rate": round(sum(r["present"] + 0.5 * r["half_day"] for r in monthly) / marked * 100, 1) if marked else 0,
		"absenteeism": round(sum(r["absent"] for r in monthly) / marked * 100, 1) if marked else 0,
		"gross": gross, "net": sum(r["net"] for r in monthly), "tax": sum(r.get("tax", 0) for r in monthly),
		"cost_per_head": round(gross / sum(r["paid"] for r in monthly)) if sum(r["paid"] for r in monthly) else 0,
		"leave_days": sum(sum(v for k, v in r.items() if k != "month") for r in leave_rows),
		"claims_paid": sum(flt(r.amount) for r in claim_status if r.status == "Paid"),
		"advances_outstanding": sum(flt(r.outstanding) for r in adv),
		"open_grievances": sum(r.n for r in griev if r.status in ("Open", "Investigated")),
		"training_hours": sum(flt(r.hours) for r in training),
	}
	gender = defaultdict(int)
	etype = defaultdict(int)
	for e in active:
		gender[e.gender or "Not set"] += 1
		etype[e.employment_type or "Not set"] += 1
	return {
		"year": year, "kpis": kpis, "monthly": monthly,
		"departments": dept[:15], "department_list": [d.department for d in dept if d.department], "grades": grades,
		"by_shift": by_shift, "weekday": weekday, "top_absent": top_absent,
		"tenure": bands(tenure, [(0, 1), (1, 3), (3, 5), (5, 10), (10, 99)], ["< 1 yr", "1–3 yrs", "3–5 yrs", "5–10 yrs", "10+ yrs"]),
		"age": bands(ages, [(0, 25), (25, 35), (35, 45), (45, 55), (55, 99)], ["< 25", "25–34", "35–44", "45–54", "55+"]),
		"salary_bands": bands([flt(e.mm_basic_salary) for e in active], [(0, 40000), (40000, 50000), (50000, 75000), (75000, 125000), (125000, 250000), (250000, 10**9)],
			["< 40k", "40–50k", "50–75k", "75–125k", "125–250k", "250k+"]),
		"gender": [{"name": k, "value": v} for k, v in gender.items()], "employment_type": [{"name": k, "value": v} for k, v in etype.items()],
		"components": sorted([{"component": k, "earnings": round(v["earnings"]), "deductions": round(v["deductions"])} for k, v in comp_tot.items()],
			key=lambda r: -(r["earnings"] + r["deductions"])),
		"leave_monthly": leave_rows, "leave_types": leave_types, "leave_balance": balance,
		"claims": claims, "claim_status": claim_status, "advances": adv,
		"grievances": griev, "training": training, "ledgers": sorted(ledgers, key=lambda r: LEDGER_ACCOUNTS.index(r.label) if r.label in LEDGER_ACCOUNTS else 99),
		"branches": frappe.get_all("Branch", pluck="name"),
	}
