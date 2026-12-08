"""Year-end HR pack as PDF (default folder: the app's docs/prints/<year>):
  30_Salary_Register_<year>.pdf       employee × month net pay, with gross / tax / net for the year
  31_Attendance_Register_<year>.pdf   employee × month present days (absent / leave), year totals and rate
  32_HR_Annual_Summary_<year>.pdf     monthly trend, departments, leave, benefits and gratuity
  33_Department_Payroll_<year>.pdf    department × month net payroll

  bench --site baogee execute baogee_textile.year_pack.generate --kwargs "{'year': 2026}"
"""
import calendar
import os
from collections import defaultdict

import frappe
from frappe.utils import flt, getdate

from baogee_textile.print_pack import T, _out_dir, _save

MONTHS = [calendar.month_abbr[m] for m in range(1, 13)]


def _ctx(year, company):
	return {"company": company, "year": year, "start": getdate(f"{year}-01-01"), "end_date": getdate(f"{year}-12-31"), "months": MONTHS,
		"doc": frappe._dict(company=company)}


def _dept_rows(rows):
	groups, cur = [], None
	for r in rows:
		if not cur or cur["department"] != r.department:
			cur = {"department": r.department, "rows": [], "tot": defaultdict(float)}
			groups.append(cur)
		cur["rows"].append(r)
	return groups


def salary_register(ctx):
	data = frappe.db.sql("""select s.employee, s.employee_name, s.department, month(s.end_date) m, sum(s.gross_pay) gross, sum(s.net_pay) net,
			sum(ifnull((select sum(d.amount) from `tabSalary Detail` d where d.parent = s.name and d.parentfield = 'deductions'
				and d.salary_component = 'Income Tax'), 0)) tax, count(*) n
		from `tabSalary Slip` s where s.docstatus = 1 and s.company = %s and s.end_date between %s and %s
		group by s.employee, month(s.end_date) order by s.department, s.employee_name""", (ctx["company"], ctx["start"], ctx["end_date"]), as_dict=True)
	emps, order = {}, []
	tot = frappe._dict(m=defaultdict(float), gross=0, tax=0, net=0, slips=0)
	for r in data:
		e = emps.get(r.employee)
		if not e:
			e = emps[r.employee] = frappe._dict(employee=r.employee, employee_name=r.employee_name, department=r.department, m={}, gross=0, tax=0, net=0)
			order.append(e)
		e.m[r.m] = r.net
		e.gross += r.gross
		e.tax += r.tax
		e.net += r.net
		tot.m[r.m] += r.net
		tot.gross += r.gross
		tot.tax += r.tax
		tot.net += r.net
		tot.slips += r.n
	groups = _dept_rows(order)
	for g in groups:
		for e in g["rows"]:
			for k, v in e.m.items():
				g["tot"][k] += v
			g["tot"]["net"] += e.net
	active = sorted({r.m for r in data})
	return frappe.render_template(T + "salary_register_year.html", {**ctx, "groups": groups, "tot": tot, "active": active, "count": len(order)})


def attendance_register(ctx):
	data = frappe.db.sql("""select a.employee, month(a.attendance_date) m, a.status, count(*) n from tabAttendance a
		where a.docstatus = 1 and a.company = %s and a.attendance_date between %s and %s group by 1, 2, 3""",
		(ctx["company"], ctx["start"], ctx["end_date"]), as_dict=True)
	by = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
	for r in data:
		by[r.employee][r.m][r.status] += r.n
	emps = frappe.get_all("Employee", {"company": ctx["company"], "status": ("in", ["Active", "Left"]), "name": ("in", list(by) or [""])},
		["name", "employee_name", "department"], order_by="department, employee_name")
	rows, tot = [], frappe._dict(p=0, a=0, l=0, h=0)
	for e in emps:
		r = frappe._dict(employee=e.name, employee_name=e.employee_name, department=e.department, m={}, p=0, a=0, l=0, h=0)
		for m, st in by[e.name].items():
			p = st.get("Present", 0) + st.get("Work From Home", 0) + 0.5 * st.get("Half Day", 0)
			r.m[m] = frappe._dict(p=p, a=st.get("Absent", 0), l=st.get("On Leave", 0))
			r.p += p
			r.a += st.get("Absent", 0)
			r.l += st.get("On Leave", 0)
			r.h += st.get("Half Day", 0)
		marked = r.p + r.a + r.l + 0.5 * r.h
		r.rate = round(r.p / marked * 100, 1) if marked else 0
		for k in ("p", "a", "l", "h"):
			tot[k] += r[k]
		rows.append(r)
	marked = tot.p + tot.a + tot.l + 0.5 * tot.h
	tot.rate = round(tot.p / marked * 100, 1) if marked else 0
	return frappe.render_template(T + "attendance_register_year.html", {**ctx, "groups": _dept_rows(rows), "tot": tot, "count": len(rows)})


def annual_summary(ctx):
	c, a, b = ctx["company"], ctx["start"], ctx["end_date"]
	s = frappe._dict()
	pay = {r.m: r for r in frappe.db.sql("""select month(end_date) m, count(distinct employee) staff, count(*) slips, sum(gross_pay) gross,
			sum(total_deduction) ded, sum(net_pay) net from `tabSalary Slip` where docstatus = 1 and company = %s and end_date between %s and %s
			group by 1""", (c, a, b), as_dict=True)}
	tax = dict(frappe.db.sql("""select month(s.end_date), sum(d.amount) from `tabSalary Detail` d join `tabSalary Slip` s on s.name = d.parent
		where s.docstatus = 1 and s.company = %s and s.end_date between %s and %s and d.parentfield = 'deductions' and d.salary_component = 'Income Tax'
		group by 1""", (c, a, b)))
	att = defaultdict(dict)
	for m, st, n in frappe.db.sql("""select month(attendance_date), status, count(*) from tabAttendance where docstatus = 1 and company = %s
			and attendance_date between %s and %s group by 1, 2""", (c, a, b)):
		att[m][st] = n
	s.months, s.year = [], frappe._dict(gross=0, ded=0, net=0, tax=0, slips=0, p=0, a=0, l=0, h=0)
	for m in range(1, 13):
		p, at = pay.get(m), att.get(m, {})
		if not p and not at:
			continue
		row = frappe._dict(month=MONTHS[m - 1], staff=p.staff if p else 0, slips=p.slips if p else 0, gross=flt(p.gross) if p else 0,
			ded=flt(p.ded) if p else 0, net=flt(p.net) if p else 0, tax=flt(tax.get(m)), p=at.get("Present", 0) + at.get("Work From Home", 0),
			a=at.get("Absent", 0), l=at.get("On Leave", 0), h=at.get("Half Day", 0))
		marked = row.p + row.a + row.l + row.h
		row.rate = round((row.p + 0.5 * row.h) / marked * 100, 1) if marked else 0
		s.months.append(row)
		for k in ("gross", "ded", "net", "tax", "slips", "p", "a", "l", "h"):
			s.year[k] += row[k]
	marked = s.year.p + s.year.a + s.year.l + s.year.h
	s.year.rate = round((s.year.p + 0.5 * s.year.h) / marked * 100, 1) if marked else 0
	s.headcount = frappe.db.count("Employee", {"status": "Active", "company": c})
	s.joined = frappe.db.count("Employee", {"company": c, "date_of_joining": ("between", [a, b])})
	s.left = frappe.db.count("Employee", {"company": c, "relieving_date": ("between", [a, b])})
	s.depts = frappe.db.sql("""select s.department, count(distinct s.employee) staff, sum(s.gross_pay) gross, sum(s.net_pay) net
		from `tabSalary Slip` s where s.docstatus = 1 and s.company = %s and s.end_date between %s and %s group by 1 order by 4 desc""", (c, a, b), as_dict=True)
	s.leave = frappe.db.sql("""select leave_type, count(*), sum(total_leave_days) from `tabLeave Application` where docstatus = 1 and status = 'Approved'
		and company = %s and from_date between %s and %s group by 1 order by 3 desc""", (c, a, b))
	s.benefits = frappe.db.sql("""select salary_component, sum(if(transaction_type = 'Accrual', amount, 0)), sum(if(transaction_type = 'Payout', amount, 0)),
		count(distinct employee) from `tabEmployee Benefit Ledger` where company = %s and posting_date between %s and %s group by 1""", (c, a, b))
	s.gratuity = frappe.get_all("Gratuity", {"company": c, "docstatus": ("<", 2), "posting_date": ("between", [a, b])},
		["name", "employee_name", "current_work_experience", "amount", "status"], order_by="posting_date")
	return frappe.render_template(T + "hr_summary_year.html", {**ctx, "s": s})


def department_payroll(ctx):
	data = frappe.db.sql("""select department, month(end_date) m, sum(net_pay) net, count(distinct employee) staff from `tabSalary Slip`
		where docstatus = 1 and company = %s and end_date between %s and %s group by 1, 2 order by 1""", (ctx["company"], ctx["start"], ctx["end_date"]), as_dict=True)
	rows, tot = {}, defaultdict(float)
	for r in data:
		d = rows.setdefault(r.department, frappe._dict(department=r.department, m={}, net=0, staff=0))
		d.m[r.m] = r.net
		d.net += r.net
		d.staff = max(d.staff, r.staff)
		tot[r.m] += r.net
		tot["net"] += r.net
	active = sorted({r.m for r in data})
	return frappe.render_template(T + "department_payroll_year.html", {**ctx, "rows": sorted(rows.values(), key=lambda x: -x.net), "tot": tot, "active": active})


def generate(year: int = 2026, path: str | None = None):
	company = frappe.defaults.get_global_default("company")
	path = _out_dir(path or os.path.join(_out_dir(), str(year)))
	ctx = _ctx(int(year), company)
	done, failed = [], []
	for fname, fn, landscape in ((f"30_Salary_Register_{year}.pdf", salary_register, True), (f"31_Attendance_Register_{year}.pdf", attendance_register, True),
			(f"32_HR_Annual_Summary_{year}.pdf", annual_summary, False), (f"33_Department_Payroll_{year}.pdf", department_payroll, True)):
		try:
			done.append(_save(path, fname, fn(ctx), landscape))
		except Exception:
			import traceback

			failed.append(f"{fname}: {traceback.format_exc()[-600:]}")
	return {"folder": path, "saved": done, "failed": failed}
