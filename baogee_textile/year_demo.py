"""Demo year 2026 for the (non-production) baogee site: daily attendance, salary structure assignments from January
and fortnightly salary slips, so the yearly registers and summaries have data.

  bench --site baogee execute baogee_textile.year_demo.attendance
  bench --site baogee execute baogee_textile.year_demo.basic_salaries
  bench --site baogee execute baogee_textile.year_demo.assignments
  bench --site baogee execute baogee_textile.year_demo.tax_slab
  bench --site baogee execute baogee_textile.year_demo.slips --kwargs "{'until': '2026-11-30'}"
  bench --site baogee execute baogee_textile.year_demo.remove

Generated attendance is named ATT-Y26-…; assignments and slips are listed in the default "baogee_year_demo".
"""
import json
import random
from datetime import datetime, timedelta

import frappe
from frappe.utils import add_days, cint, get_last_day, getdate, now

KEY = "baogee_year_demo"
YEAR_START = getdate("2026-01-01")
BASIC_BY_GRADE = {  # monthly basic range (Rs) for employees without one; Punjab minimum wage 2025-26 is Rs 40,000
	"G-1 Management": (250000, 450000), "G-2 Officers & Professionals": (120000, 200000), "G-3 Supervisory": (70000, 110000),
	"G-4 Skilled": (45000, 65000), "G-5 Clerical & Office": (50000, 80000), "G-6 Semi-skilled": (40000, 48000),
	"G-7 Unskilled & Services": (40000, 43000), "G-8 Daily Wage": (40000, 42000),
}


def _state():
	return json.loads(frappe.db.get_default(KEY) or "{}")


def _save_state(s):
	frappe.db.set_default(KEY, json.dumps(s))
	frappe.db.commit()


def _holidays():
	out = {}
	for hl in frappe.get_all("Holiday List", pluck="name"):
		out[hl] = {str(d) for d in frappe.get_all("Holiday", {"parent": hl}, pluck="holiday_date")}
	return out


def attendance(until: str | None = None, seed: int = 26, only_status: str | None = None):
	"""Fill every working day of 2026 up to `until` (default yesterday) that has no attendance, after dropping the
	auto 'Absent' records that have no punch and no leave."""
	until = getdate(until) if until else add_days(getdate(), -1)
	rnd = random.Random(seed)
	dropped = frappe.db.sql("""delete from tabAttendance where attendance_date between %s and %s and docstatus = 1 and status = 'Absent'
		and ifnull(leave_type, '') = '' and ifnull(leave_application, '') = '' and in_time is null and name not like 'ATT-OLD-%%' and name not like 'ATT-Y26-%%'
		and not exists (select 1 from `tabEmployee Checkin` c where c.attendance = tabAttendance.name)""", (YEAR_START, until))
	frappe.db.commit()
	hols = _holidays()
	company_hl = frappe.db.get_value("Company", frappe.defaults.get_global_default("company"), "default_holiday_list")
	shifts = {s.name: s for s in frappe.get_all("Shift Type", ["name", "start_time", "end_time"])}
	have = {}
	for r in frappe.db.sql("select employee, attendance_date from tabAttendance where docstatus < 2 and attendance_date between %s and %s", (YEAR_START, until)):
		have.setdefault(r[0], set()).add(str(r[1]))
	emps = frappe.get_all("Employee", {"status": "Active"}, ["name", "employee_name", "company", "department", "default_shift", "holiday_list", "date_of_joining", "grade"])
	fields = ["name", "naming_series", "employee", "employee_name", "company", "department", "attendance_date", "status", "shift", "in_time", "out_time",
		"working_hours", "late_entry", "early_exit", "half_day_status", "docstatus", "owner", "modified_by", "creation", "modified"]
	rows, seq, stamp = [], int(frappe.db.sql("select ifnull(max(cast(substring(name, 9) as unsigned)), 0) from tabAttendance where name like 'ATT-Y26-%%'")[0][0]), now()
	for e in emps:
		reliability = rnd.uniform(0.86, 0.98) if e.grade != "G-1 Management" else 0.97
		lateness = rnd.uniform(0.02, 0.18)
		off = hols.get(e.holiday_list or company_hl, set())
		sh = shifts.get(e.default_shift)
		d = max(YEAR_START, getdate(e.date_of_joining))
		mine = have.get(e.name, set())
		while d <= until:
			k = str(d)
			if k not in off and k not in mine:
				x = rnd.random()
				status = only_status or ("Present" if x < reliability else ("Half Day" if x < reliability + 0.02 else "Absent"))
				it = ot = None
				hours, late, early = 0, 0, 0
				if sh and status != "Absent":
					start = datetime.combine(d, (datetime.min + sh.start_time).time())
					end = datetime.combine(d, (datetime.min + sh.end_time).time())
					if end <= start:
						end += timedelta(days=1)
					late_min = rnd.randint(16, 70) if rnd.random() < lateness else rnd.randint(-15, 10)
					it = start + timedelta(minutes=late_min)
					length = (end - start) * (0.5 if status == "Half Day" else 1)
					ot = start + length + timedelta(minutes=rnd.randint(-10, 35))
					hours = round((ot - it).total_seconds() / 3600, 2)
					late = int(late_min > 15)
				seq += 1
				rows.append((f"ATT-Y26-{seq:07d}", "HR-ATT-.YYYY.-", e.name, e.employee_name, e.company, e.department, k, status, e.default_shift,
					it, ot, hours, late, early, "Absent" if status == "Half Day" else None, 1, "Administrator", "Administrator", stamp, stamp))
			d = add_days(d, 1)
		if len(rows) > 5000:
			frappe.db.bulk_insert("Attendance", fields, rows)
			frappe.db.commit()
			rows = []
	if rows:
		frappe.db.bulk_insert("Attendance", fields, rows)
	frappe.db.commit()
	return {"dropped_auto_absent": dropped, "generated": seq, "until": str(until)}


def basic_salaries(seed: int = 7):
	"""Monthly basic (mm_basic_salary) by grade for active employees who have none."""
	rnd = random.Random(seed)
	n = 0
	for e in frappe.get_all("Employee", {"status": "Active"}, ["name", "grade", "mm_basic_salary"]):
		if e.mm_basic_salary:
			continue
		lo, hi = BASIC_BY_GRADE.get(e.grade, (40000, 45000))
		frappe.db.set_value("Employee", e.name, "mm_basic_salary", round(rnd.randint(lo, hi), -2), update_modified=False)
		n += 1
	frappe.db.commit()
	return f"basic salary set for {n} employees"


def assignments():
	"""A submitted copy of each employee's current salary structure assignment, from 1 Jan 2026 (or joining)."""
	s = _state()
	made = s.setdefault("ssa", [])
	n = 0
	for a in frappe.get_all("Salary Structure Assignment", {"docstatus": 1}, ["name", "employee", "from_date"], order_by="from_date"):
		doj = getdate(frappe.db.get_value("Employee", a.employee, "date_of_joining"))
		start = max(YEAR_START, doj)
		if start >= getdate(a.from_date) or frappe.db.exists("Salary Structure Assignment", {"employee": a.employee, "docstatus": 1, "from_date": ("<", a.from_date)}):
			continue
		src = frappe.get_doc("Salary Structure Assignment", a.name)
		new = frappe.copy_doc(src)
		new.from_date = start
		new.flags.ignore_permissions = True
		try:
			new.insert()
			new.submit()
			made.append(new.name)
			n += 1
		except Exception:
			frappe.db.rollback()
			frappe.clear_messages()
		if n % 100 == 0:
			_save_state(s)
	_save_state(s)
	return f"{n} assignments from January"


def tax_slab(slab: str = "Pakistan Salaried 2025-26"):
	"""Income Tax is 'variable based on taxable salary', so every assignment needs the slab."""
	frappe.db.sql("update `tabSalary Structure Assignment` set income_tax_slab = %s where docstatus = 1 and ifnull(income_tax_slab, '') = ''", slab)
	frappe.db.commit()
	return "slab set"


def _periods(until):
	d, out = YEAR_START, []
	while True:
		mid = d.replace(day=15)
		for a, b in ((d, mid), (add_days(mid, 1), get_last_day(d))):
			if b <= until:
				out.append((a, b))
		d = add_days(get_last_day(d), 1)
		if d > until:
			return out


def slips(until: str = "2026-11-30", limit: int = 0, part: int = 0, parts: int = 1):
	"""Fortnightly salary slips (submitted, no payroll entry / GL) for every period ending by `until`.
	Run several at once with part=0..parts-1 (each takes its own employees). remove() deletes slips created since the first run."""
	frappe.flags.mute_emails = True
	until, part, parts = getdate(until), cint(part), cint(parts) or 1
	s = _state()
	if not s.get("slips_since"):
		s["slips_since"] = str(frappe.db.sql("select min(creation) from `tabSalary Slip` where start_date < '2026-11-01'")[0][0] or now())
		_save_state(s)
	have = {(r[0], str(r[1])) for r in frappe.db.sql("select employee, start_date from `tabSalary Slip` where docstatus < 2")}
	emps = [e for i, e in enumerate(frappe.get_all("Employee", {"status": "Active"}, ["name", "date_of_joining"], order_by="name")) if i % parts == part]
	n, failed, errs = 0, 0, []
	for a, b in _periods(until):
		for e in emps:
			if getdate(e.date_of_joining) > b or (e.name, str(a)) in have:
				continue
			try:
				ss = frappe.get_doc({"doctype": "Salary Slip", "employee": e.name, "start_date": a, "end_date": b, "posting_date": b,
					"payroll_frequency": "Fortnightly"})
				ss.flags.ignore_permissions = True
				ss.insert()
				ss.submit()
				frappe.db.commit()
				n += 1
			except Exception as ex:
				frappe.db.rollback()
				frappe.clear_messages()
				failed += 1
				if len(errs) < 5:
					errs.append(f"{e.name} {a}: {str(ex)[:150]}")
			if n and n % 200 == 0:
				print(f"part {part}: {n} slips … {a}", flush=True)
			if limit and n >= cint(limit):
				return {"slips": n, "failed": failed, "errors": errs}
	return {"slips": n, "failed": failed, "errors": errs}


def remove():
	s = _state()
	if s.get("slips_since"):  # demo slips have no payroll entry or GL, so a direct delete is clean
		frappe.db.sql("delete d from `tabSalary Detail` d join `tabSalary Slip` s on s.name = d.parent where s.creation >= %s", s["slips_since"])
		frappe.db.sql("delete from `tabSalary Slip` where creation >= %s", s["slips_since"])
	for name in s.get("ssa", []):
		if frappe.db.exists("Salary Structure Assignment", name):
			d = frappe.get_doc("Salary Structure Assignment", name)
			if d.docstatus == 1:
				d.cancel()
			frappe.delete_doc("Salary Structure Assignment", name, force=1, ignore_permissions=True)
	frappe.db.sql("delete from tabAttendance where name like 'ATT-Y26-%%'")
	frappe.db.set_default(KEY, "")
	frappe.db.commit()
	return "removed"
