"""Every HR letter, slip, register and summary as PDF in one folder (default: the app's docs/prints).

  bench --site baogee execute baogee_textile.print_pack.generate
  bench --site baogee execute baogee_textile.print_pack.generate --kwargs "{'month': '2026-11'}"

Letters use the BGT print formats (templates/print); the registers and the summary are built here from the
month's salary slips, attendance and leave, in the same design.
"""
import os
import traceback

import frappe
from frappe.utils import add_days, get_last_day, getdate
from frappe.utils.pdf import get_pdf

T = "baogee_textile/templates/print/"


def _out_dir(path=None):
	path = path or os.path.join(os.path.dirname(frappe.get_app_path("baogee_textile")), "docs", "prints")
	os.makedirs(path, exist_ok=True)
	return path


def _save(path, name, html, landscape=False):
	opts = {"orientation": "Landscape"} if landscape else {}
	opts.update({"margin-top": "12mm", "margin-bottom": "14mm", "margin-left": "10mm", "margin-right": "10mm"})
	with open(os.path.join(path, name), "wb") as f:
		f.write(get_pdf(html, opts))
	return name


def _letter(path, fname, doctype, name, fmt):
	html = frappe.get_print(doctype, name, fmt, no_letterhead=1)
	return _save(path, fname, html)


def _ctx(month, company):
	start = getdate(f"{month}-01")
	end = get_last_day(start)
	return {"company": company, "start": start, "end_date": end, "period_label": start.strftime("%B %Y"), "period_key": month}


def salary_register(ctx):
	slips = frappe.get_all("Salary Slip", {"docstatus": ("<", 2), "company": ctx["company"], "end_date": ("between", [ctx["start"], ctx["end_date"]])},
		["name", "employee", "employee_name", "department", "payment_days", "total_working_days", "gross_pay", "total_deduction", "net_pay"],
		order_by="department, employee_name")
	earn_cols, ded_cols = [], []
	tot = frappe._dict(e={}, dd={}, gross=0, ded=0, net=0)
	for s in slips:
		s.e, s.dd = {}, {}
		for r in frappe.get_all("Salary Detail", {"parent": s.name, "parenttype": "Salary Slip", "statistical_component": 0}, ["salary_component", "amount", "parentfield"]):
			bucket, cols, t = (s.e, earn_cols, tot.e) if r.parentfield == "earnings" else (s.dd, ded_cols, tot.dd)
			bucket[r.salary_component] = bucket.get(r.salary_component, 0) + r.amount
			t[r.salary_component] = t.get(r.salary_component, 0) + r.amount
			if r.salary_component not in cols:
				cols.append(r.salary_component)
		tot.gross += s.gross_pay
		tot.ded += s.total_deduction
		tot.net += s.net_pay
	return frappe.render_template(T + "salary_register.html", {**ctx, "rows": slips, "earn_cols": earn_cols, "ded_cols": ded_cols, "tot": tot, "doc": frappe._dict(company=ctx["company"])})


CODE = {"Present": "P", "Absent": "A", "On Leave": "L", "Half Day": "H", "Work From Home": "W"}


def attendance_register(ctx, department=None):
	from hrms.utils.holiday_list import get_holiday_dates_between_range  # noqa: F401

	days = []
	d = ctx["start"]
	hl = frappe.db.get_value("Company", ctx["company"], "default_holiday_list")
	hols = set(str(x) for x in frappe.get_all("Holiday", {"parent": hl, "holiday_date": ("between", [ctx["start"], ctx["end_date"]])}, pluck="holiday_date")) if hl else set()
	while d <= ctx["end_date"]:
		days.append({"date": str(d), "day": d.day, "dow": d.strftime("%a")[:2], "holiday": str(d) in hols})
		d = add_days(d, 1)
	f = {"status": "Active", "company": ctx["company"]}
	if department:
		f["department"] = department
	emps = frappe.get_all("Employee", f, ["name", "employee_name", "department"], order_by="department, employee_name")
	att = {}
	for a in frappe.get_all("Attendance", {"docstatus": 1, "company": ctx["company"], "attendance_date": ("between", [ctx["start"], ctx["end_date"]])},
			["employee", "attendance_date", "status"], limit_page_length=0):
		att.setdefault(a.employee, {})[str(a.attendance_date)] = CODE.get(a.status, "")
	groups, cur = [], None
	for e in emps:
		m = att.get(e.name, {})
		row = frappe._dict(employee=e.name, employee_name=e.employee_name, days=m,
			p=sum(1 for v in m.values() if v in ("P", "W")) + 0.5 * sum(1 for v in m.values() if v == "H"),
			a=sum(1 for v in m.values() if v == "A"), l=sum(1 for v in m.values() if v == "L"))
		if not cur or cur["department"] != e.department:
			cur = {"department": e.department, "rows": []}
			groups.append(cur)
		cur["rows"].append(row)
	return frappe.render_template(T + "attendance_register.html", {**ctx, "days": days, "groups": groups, "doc": frappe._dict(company=ctx["company"])})


def leave_register(ctx):
	from baogee_textile.hr_insights import leave_register as data

	r = data(company=ctx["company"])
	types = [t.name for t in r["leave_types"]]
	return frappe.render_template(T + "leave_register.html", {**ctx, "types": types, "rows": r["rows"], "doc": frappe._dict(company=ctx["company"])})


def hr_summary(ctx):
	c = ctx["company"]
	s = frappe._dict()
	s.headcount = frappe.db.count("Employee", {"status": "Active", "company": c})
	s.by_group = frappe.db.sql("""select g.parent, count(*) from `tabEmployee Group Table` g join tabEmployee e on e.name = g.employee and e.status = 'Active'
		group by g.parent order by 2 desc""")
	s.by_grade = frappe.db.sql("select ifnull(grade, 'No grade'), count(*) from tabEmployee where status = 'Active' and company = %s group by 1 order by 1", c)
	s.att = frappe.db.sql("""select status, count(*) from tabAttendance where docstatus = 1 and company = %s and attendance_date between %s and %s
		group by status order by 2 desc""", (c, ctx["start"], ctx["end_date"]))
	att = dict(s.att)
	marked = sum(att.values()) or 1
	s.rate = round((att.get("Present", 0) + att.get("Work From Home", 0) + 0.5 * att.get("Half Day", 0)) / marked * 100, 1)
	s.leave = frappe.db.sql("""select leave_type, sum(total_leave_days) from `tabLeave Application` where docstatus = 1 and status = 'Approved'
		and company = %s and from_date <= %s and to_date >= %s group by 1 order by 2 desc""", (c, ctx["end_date"], ctx["start"]))
	s.leave_days = sum(v for _, v in s.leave)
	s.net_pay = frappe.db.sql("select ifnull(sum(net_pay), 0) from `tabSalary Slip` where docstatus < 2 and company = %s and end_date between %s and %s",
		(c, ctx["start"], ctx["end_date"]))[0][0]
	s.recruit = [("Open job openings", frappe.db.count("Job Opening", {"status": "Open"})), ("Applicants", frappe.db.count("Job Applicant")),
		("Interviews held", frappe.db.count("Interview", {"status": ("in", ["Cleared", "Rejected"])})), ("Offers accepted", frappe.db.count("Job Offer", {"status": "Accepted"}))]
	return frappe.render_template(T + "hr_summary.html", {**ctx, "s": s, "doc": frappe._dict(company=c)})


def _sample(doctype, emp_name):
	"""Unsaved example for letters whose doctype has no record yet (marked SAMPLE in the name)."""
	e = frappe.get_doc("Employee", emp_name)
	base = {"employee": e.name, "employee_name": e.employee_name, "company": e.company, "department": e.department}
	if doctype == "Employee Promotion":
		return frappe.get_doc({"doctype": doctype, "name": "SAMPLE-PROMOTION", **base, "promotion_date": add_days(getdate(), 22), "current_ctc": 540000,
			"revised_ctc": 660000, "salary_currency": "PKR", "promotion_details": [{"property": "Designation", "current": e.designation, "new": "HEAD OPERATOR"},
			{"property": "Grade", "current": e.grade, "new": "G-3 Supervisory"}]})
	if doctype == "Employee Transfer":
		return frappe.get_doc({"doctype": doctype, "name": "SAMPLE-TRANSFER", **base, "transfer_date": add_days(getdate(), 22),
			"transfer_details": [{"property": "Department", "current": e.department, "new": "STENTER 3 - BGT"}, {"property": "Branch", "current": e.branch or "Bao Gee Textile", "new": "Bao Gee Dyeing"}]})
	if doctype == "Employee Separation":
		tpl = frappe.db.get_value("Employee Separation Template", {"title": "Factory Worker Separation"})
		acts = frappe.get_doc("Employee Separation Template", tpl).activities if tpl else []
		return frappe.get_doc({"doctype": doctype, "name": "SAMPLE-SEPARATION", **base, "designation": e.designation, "boarding_begins_on": getdate(),
			"resignation_letter_date": add_days(getdate(), -7), "activities": [{"activity_name": a.activity_name, "role": a.role} for a in acts]})


def _first(doctype, filters=None, order_by="modified desc"):
	return frappe.db.get_value(doctype, filters or {}, "name", order_by=order_by)


def generate(month: str | None = None, path: str | None = None):
	company = frappe.defaults.get_global_default("company") or frappe.db.get_value("Company", {}, "name")
	month = month or frappe.db.sql("select date_format(max(end_date), '%%Y-%%m') from `tabSalary Slip` where docstatus < 2")[0][0] or getdate().strftime("%Y-%m")
	path = _out_dir(path)
	ctx = _ctx(month, company)
	done, failed = [], []
	emp = _first("Employee", {"status": "Active", "grade": "G-4 Skilled"}, "date_of_joining asc")
	left = _first("Employee", {"status": "Left", "relieving_date": ("is", "set")}, "relieving_date desc")
	jobs = [
		("01_Manpower_Requisition.pdf", "Job Requisition", _first("Job Requisition", {"status": "Open & Approved"}), "BGT Manpower Requisition"),
		("02_Interview_Call_Letter.pdf", "Interview", _first("Interview", {"status": "Pending"}), "BGT Interview Call Letter"),
		("03_Application_Status_Letter_Regret.pdf", "Job Applicant", _first("Job Applicant", {"status": "Rejected"}), "BGT Application Status Letter"),
		("04_Offer_Letter.pdf", "Job Offer", _first("Job Offer", {"status": "Accepted"}), "BGT Offer Letter"),
		("05_Appointment_Letter.pdf", "Appointment Letter", _first("Appointment Letter"), "BGT Appointment Letter"),
		("06_Joining_Report.pdf", "Employee", _first("Employee", {"status": "Active"}, "date_of_joining desc"), "BGT Joining Report"),
		("07_Employee_ID_Card.pdf", "Employee", emp, "BGT Employee ID Card"),
		("08_Leave_Application.pdf", "Leave Application", _first("Leave Application", {"status": "Approved", "docstatus": 1}), "BGT Leave Application"),
		("09_Payslip.pdf", "Salary Slip", _first("Salary Slip", {"docstatus": ("<", 2)}), "BGT Payslip"),
		("10_Salary_Certificate.pdf", "Employee", emp, "BGT Salary Certificate"),
		("11_Experience_Certificate.pdf", "Employee", emp, "BGT Experience Certificate"),
		("12_Relieving_Letter.pdf", "Employee", left, "BGT Relieving Letter"),
		("13_Promotion_Letter.pdf", "Employee Promotion", _first("Employee Promotion"), "BGT Promotion Letter"),
		("14_Transfer_Order.pdf", "Employee Transfer", _first("Employee Transfer"), "BGT Transfer Order"),
		("15_Clearance_Form.pdf", "Employee Separation", _first("Employee Separation"), "BGT Clearance Form"),
	]
	for fname, dt, name, fmt in jobs:
		if not name and dt in ("Employee Promotion", "Employee Transfer", "Employee Separation"):
			try:
				html = frappe.render_template(frappe.db.get_value("Print Format", fmt, "html"), {"doc": _sample(dt, emp)})
				done.append(_save(path, fname.replace(".pdf", "_SAMPLE.pdf"), html))
			except Exception:
				failed.append(f"{fname}: " + traceback.format_exc(limit=-1)[-200:])
			continue
		if not name:
			failed.append(f"{fname}: no {dt} record yet")
			continue
		try:
			done.append(_letter(path, fname, dt, name, fmt))
		except Exception:
			failed.append(f"{fname}: " + traceback.format_exc(limit=-1)[-200:])
	for fname, fn, landscape in (("20_Salary_Register.pdf", salary_register, True), ("21_Attendance_Register.pdf", attendance_register, True),
			("22_Leave_Register.pdf", leave_register, True), ("23_HR_Monthly_Summary.pdf", hr_summary, False)):
		try:
			done.append(_save(path, fname, fn(ctx), landscape))
		except Exception:
			failed.append(f"{fname}: " + traceback.format_exc(limit=-2)[-300:])
	return {"folder": path, "month": month, "saved": done, "missing": failed}
