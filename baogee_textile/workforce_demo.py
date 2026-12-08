"""Shifts and workforce movements for the (non-production) baogee site.

Shifts — how a Faisalabad processing mill actually runs:
  - machine halls (stenter, kier, mercerising, jigger, ager, digital, boiler …) on a 3-crew weekly rotation
    A 06–14 → B 14–22 → C 22–06, Monday–Saturday, Sunday off;
  - security on 12-hour day / night, alternating weeks, seven days;
  - everyone else on their own shift (General 08–16, Day 08–18, 12 Hours 08–20), Monday–Saturday.
  Each employee gets Shift Schedule Assignment(s) from Monday 14 Dec 2026; HRMS creates the Shift Assignments for
  six weeks and its daily job keeps extending them. The open-ended November assignments end on 13 Dec.
  Shift Requests: Sunday duty for an export order (approved), plus pending and rejected requests.

Movements: promotions and transfers (past ones submitted — they update the employee — and January 2027 ones in
draft), and Employee Separation + Exit Interview for the employees who resigned (see benefits_demo.gratuity).

  bench --site baogee execute baogee_textile.workforce_demo.shifts
  bench --site baogee execute baogee_textile.workforce_demo.movements
  bench --site baogee execute baogee_textile.workforce_demo.remove
"""
import json
import random
import re

import frappe
from frappe.utils import add_days, getdate

KEY = "baogee_workforce_demo"
START = getdate("2026-12-14")  # Monday
UNTIL = getdate("2027-01-23")  # Saturday, six weeks
MON_SAT = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
ALL_DAYS = MON_SAT + ["Sunday"]
MACHINE = re.compile(r"STENTER|KIER|MERCE|AGER|JIGGER|WEINCH|SUPER|THUNDER|DIGITAL|BOILER|SINGE|BLEACH|DYE|CURING|SANFOR|CALENDER", re.I)
SECURITY = re.compile(r"SECURITY", re.I)
NEW_TYPES = {"Shift B (14:00-22:00)": ("14:00:00", "22:00:00"), "Shift C (22:00-06:00)": ("22:00:00", "06:00:00"),
	"Night 12 Hours (20:00-08:00)": ("20:00:00", "08:00:00")}
LOCATIONS = [("Main Mill — Sargodha Road, Faisalabad", 31.4688, 73.1124), ("Bao Gee Dyeing — Jhang Road, Faisalabad", 31.3925, 73.0517)]
ROTATION = ["Rotation — Morning A (06–14)", "Rotation — Evening B (14–22)", "Rotation — Night C (22–06)"]
GUARD = ["Security — Day 12h (alternate weeks)", "Security — Night 12h (alternate weeks)"]


def _state():
	return json.loads(frappe.db.get_default(KEY) or "{}")


def _save(s):
	frappe.db.set_default(KEY, json.dumps(s))
	frappe.db.commit()


def _company():
	return frappe.defaults.get_global_default("company")


def _masters(s):
	base = frappe.get_doc("Shift Type", "Shift A")
	for name, (a, b) in NEW_TYPES.items():
		if not frappe.db.exists("Shift Type", name):
			d = frappe.copy_doc(base)
			d.name, d.start_time, d.end_time = name, a, b
			d.insert(set_name=name, ignore_permissions=True)
			s.setdefault("shift_types", []).append(name)
	for name, lat, lng in LOCATIONS:
		if not frappe.db.exists("Shift Location", name):
			frappe.get_doc({"doctype": "Shift Location", "location_name": name, "latitude": lat, "longitude": lng, "checkin_radius": 300}).insert(ignore_permissions=True)
			s.setdefault("locations", []).append(name)
	plan = {
		"General Shift — Mon to Sat": ("General Shift", "Every Week", MON_SAT),
		"Day Shift — Mon to Sat": ("Day", "Every Week", MON_SAT),
		"12 Hours — Mon to Sat": ("12 Hours (08:00-20:00)", "Every Week", MON_SAT),
		ROTATION[0]: ("Shift A", "Every 3 Weeks", MON_SAT),
		ROTATION[1]: ("Shift B (14:00-22:00)", "Every 3 Weeks", MON_SAT),
		ROTATION[2]: ("Shift C (22:00-06:00)", "Every 3 Weeks", MON_SAT),
		GUARD[0]: ("12 Hours (08:00-20:00)", "Every 2 Weeks", ALL_DAYS),
		GUARD[1]: ("Night 12 Hours (20:00-08:00)", "Every 2 Weeks", ALL_DAYS),
	}
	for name, (st, freq, days) in plan.items():
		if not frappe.db.exists("Shift Schedule", name):
			d = frappe.get_doc({"doctype": "Shift Schedule", "shift_type": st, "frequency": freq, "repeat_on_days": [{"day": x} for x in days]})
			d.insert(set_name=name, ignore_permissions=True)
			d.submit()
			s.setdefault("schedules", []).append(name)
	frappe.db.commit()


def shifts(part: int = 0, parts: int = 1):
	"""Run once with part=0 parts=1, or in parallel with part=0..parts-1 (masters are made by part 0 / a single run)."""
	frappe.flags.mute_emails = True
	part, parts = int(part), int(parts)
	s = _state()
	if part == 0:
		_masters(s)
		_save(s)
	company = _company()
	by_default = {"General Shift": "General Shift — Mon to Sat", "Day": "Day Shift — Mon to Sat", "12 Hours (08:00-20:00)": "12 Hours — Mon to Sat"}
	emps = frappe.db.sql("""select e.name, e.default_shift, e.branch, ifnull(d.department_name, '') dept from tabEmployee e
		left join tabDepartment d on d.name = e.department where e.status = 'Active' order by e.name""", as_dict=True)
	made, n, errors = [], 0, []
	crew = {"rot": 0, "sec": 0}
	for i, e in enumerate(emps):
		kind = "sec" if SECURITY.search(e.dept) else ("rot" if MACHINE.search(e.dept) else "fixed")
		c = crew.get(kind, 0)
		if kind != "fixed":
			crew[kind] += 1
		if i % parts != part or frappe.db.exists("Shift Schedule Assignment", {"employee": e.name}):
			continue
		loc = LOCATIONS[1][0] if e.branch == "Bao Gee Dyeing" else LOCATIONS[0][0]
		if kind == "rot":
			plan = [(ROTATION[x], add_days(START, 7 * ((x - c % 3) % 3))) for x in range(3)]
		elif kind == "sec":
			plan = [(GUARD[x], add_days(START, 7 * ((x - c % 2) % 2))) for x in range(2)]
		else:
			plan = [(by_default.get(e.default_shift, "General Shift — Mon to Sat"), START)]
		try:
			frappe.db.sql("""update `tabShift Assignment` set end_date = %s where employee = %s and docstatus = 1 and end_date is null
				and start_date < %s""", (add_days(START, -1), e.name, START))
			for sched, first in plan:
				ssa = frappe.get_doc({"doctype": "Shift Schedule Assignment", "employee": e.name, "company": company, "shift_schedule": sched,
					"shift_status": "Active", "enabled": 1, "shift_location": loc})
				ssa.insert(ignore_permissions=True)
				ssa.create_shifts(str(first), str(UNTIL))
				made.append(ssa.name)
			frappe.db.commit()
			n += 1
		except Exception as ex:
			frappe.db.rollback()
			frappe.clear_messages()
			if len(errors) < 6:
				errors.append(f"{e.name}: {str(ex)[:200]}")
	return {"part": part, "employees": n, "schedule_assignments": len(made), "errors": errors}


def requests(seed: int = 4):
	rnd = random.Random(seed)
	s = _state()
	company = _company()
	rot = frappe.db.sql_list("""select distinct a.employee from `tabShift Schedule Assignment` a where a.shift_schedule like 'Rotation%%' order by a.employee""")
	pick = rnd.sample(rot, min(20, len(rot)))
	s["requests"], s["request_errors"] = [], []
	approver = frappe.db.sql_list("""select distinct u.name from tabUser u join `tabHas Role` r on r.parent = u.name where r.role = 'HR Manager'
		and u.enabled = 1 and u.name not in ('Administrator', 'Guest') order by u.name limit 1""")
	approver = approver[0] if approver else "Administrator"
	s["approver_set"] = []
	for emp in pick:
		if not frappe.db.get_value("Employee", emp, "shift_request_approver"):
			frappe.db.set_value("Employee", emp, "shift_request_approver", approver, update_modified=False)
			s["approver_set"].append(emp)
	frappe.flags.mute_emails = True
	sundays = [getdate("2026-12-20"), getdate("2026-12-27"), getdate("2027-01-03"), getdate("2027-01-10")]
	for i, emp in enumerate(pick):
		status = "Approved" if i < 12 else ("Draft" if i < 17 else "Rejected")
		day = sundays[i % 4]
		r = frappe.get_doc({"doctype": "Shift Request", "employee": emp, "company": company, "shift_type": rnd.choice(["Shift A", "Shift B (14:00-22:00)"]),
			"from_date": day, "to_date": day, "status": status, "approver": approver})
		r.flags.ignore_permissions = True
		try:
			r.insert()
			if status != "Draft":
				r.submit()
			s["requests"].append(r.name)
		except Exception as ex:
			frappe.db.rollback()
			frappe.clear_messages()
			s.setdefault("request_errors", []).append(f"{emp}: {str(ex)[:160]}")
	_save(s)
	return {"requests": len(s["requests"]), "errors": s.get("request_errors", [])[:4]}


# ---------------------------------------------------------------- movements
PROMOTE = {  # current designation -> (new designation, new grade)
	"OPERATOR": ("HEAD OPERATOR", "G-3 Supervisory"), "CHECKER": ("QUALITY INCHARGE", "G-3 Supervisory"), "FITTER": ("FOREMAN", "G-3 Supervisory"),
	"JIGGER MAN": ("HEAD MAN", "G-3 Supervisory"), "Designer": ("SENIOR DESIGNER", "G-2 Officers & Professionals"),
	"HEAD OPERATOR": ("SHIFT INCHARGE", "G-3 Supervisory"), "SUPERVISOR": ("INCHARGE", "G-3 Supervisory"), "ELECTRICTION": ("SENIOR ELECTRICTION", "G-2 Officers & Professionals"),
}
TRANSFER_TO = {"STENTER 1": "STENTER 3", "STENTER 3": "STENTER 4", "STENTER 4": "STENTER 1", "JIGGER 1": "WEINCH MACHINE", "CHECKERS": "MENDING",
	"MENDING": "LOCAL PACKING", "DIGITAL DESIGN STUDIO 1": "DIGITAL DESIGN STUDIO 2", "MECHANICAL 1": "ELECTRIC", "KIER KHATA": "MERCEIRIZING MACHINE"}


def _dept(name_part):
	return frappe.db.get_value("Department", {"department_name": name_part, "company": _company()}, "name")


def movements(seed: int = 9):
	frappe.flags.mute_emails = True
	rnd = random.Random(seed)
	s = _state()
	company = _company()
	leavers = set(json.loads(frappe.db.get_default("baogee_benefits_demo") or "{}").get("leavers", []))
	s.update({"promotions": [], "transfers": [], "separations": [], "exit_interviews": []})
	errors = []

	# promotions
	cands = [e for e in frappe.get_all("Employee", {"status": "Active", "designation": ("in", list(PROMOTE)), "date_of_joining": ("<", "2025-06-01")},
		["name", "designation", "grade", "mm_basic_salary"], order_by="date_of_joining") if e.name not in leavers]
	rnd.shuffle(cands)
	dates = ["2026-03-01", "2026-05-01", "2026-07-01", "2026-07-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01", "2027-01-01", "2027-01-01", "2026-04-01"]
	for e, dt in zip(cands[:12], dates):
		new_desig, new_grade = PROMOTE[e.designation]
		if not frappe.db.exists("Designation", new_desig):
			continue
		ctc = (e.mm_basic_salary or 45000) * 12
		try:
			p = frappe.get_doc({"doctype": "Employee Promotion", "employee": e.name, "company": company, "promotion_date": dt, "salary_currency": "PKR",
				"current_ctc": ctc, "revised_ctc": round(ctc * rnd.uniform(1.12, 1.25), -3),
				"promotion_details": [{"property": "Designation", "fieldname": "designation", "current": e.designation, "new": new_desig}]
				+ ([{"property": "Grade", "fieldname": "grade", "current": e.grade, "new": new_grade}] if e.grade != new_grade else [])})
			p.insert(ignore_permissions=True)
			if getdate(dt) <= getdate():
				p.submit()
			s["promotions"].append(p.name)
			frappe.db.commit()
		except Exception as ex:
			frappe.db.rollback()
			errors.append(f"promotion {e.name}: {str(ex)[:160]}")

	# transfers
	promoted = {frappe.db.get_value("Employee Promotion", n, "employee") for n in s["promotions"]}
	rows = frappe.db.sql("""select e.name, e.department, e.branch, d.department_name from tabEmployee e join tabDepartment d on d.name = e.department
		where e.status = 'Active' and d.department_name in %s order by e.date_of_joining""", (tuple(TRANSFER_TO),), as_dict=True)
	rows = [r for r in rows if r.name not in leavers and r.name not in promoted]
	rnd.shuffle(rows)
	tdates = ["2026-02-02", "2026-04-06", "2026-06-01", "2026-08-03", "2026-09-07", "2026-10-05", "2026-11-02", "2026-12-07", "2027-01-04", "2027-01-04"]
	for r, dt in zip(rows[:10], tdates):
		new = _dept(TRANSFER_TO[r.department_name])
		if not new:
			continue
		details = [{"property": "Department", "fieldname": "department", "current": r.department, "new": new}]
		if rnd.random() < 0.3:
			other = "Bao Gee Dyeing" if r.branch != "Bao Gee Dyeing" else "Bao Gee Textile"
			details.append({"property": "Branch", "fieldname": "branch", "current": r.branch or "", "new": other})
		try:
			t = frappe.get_doc({"doctype": "Employee Transfer", "employee": r.name, "company": company, "transfer_date": dt, "transfer_details": details})
			t.insert(ignore_permissions=True)
			if getdate(dt) <= getdate():
				t.submit()
			s["transfers"].append(t.name)
			frappe.db.commit()
		except Exception as ex:
			frappe.db.rollback()
			errors.append(f"transfer {r.name}: {str(ex)[:160]}")

	# separations + exit interviews for the leavers
	tpl_factory = frappe.db.get_value("Employee Separation Template", {"title": "Factory Worker Separation"})
	tpl_office = frappe.db.get_value("Employee Separation Template", {"title": "Office Staff Separation"})
	summaries = [
		"Leaving for a better-paid job abroad. Satisfied with supervisors; asked for faster overtime payment. Would rejoin.",
		"Joining the family business in Jhang. No complaints about work; suggested a canteen upgrade.",
		"Relocating to Lahore with family. Rated training and safety good; transport allowance was a concern.",
		"Health reasons — standing shifts in the stenter hall. Recommended rotation to lighter duty for older staff.",
		"Further studies (DAE). Asked for a study-leave policy; eligible for rehire.",
		"Resigned after a salary offer from a neighbouring mill. Counter-offer declined.",
	]
	for i, emp in enumerate(sorted(leavers)):
		e = frappe.get_doc("Employee", emp)
		office = (e.grade or "").startswith(("G-2", "G-5"))
		tpl = tpl_office if office else tpl_factory
		acts = frappe.get_doc("Employee Separation Template", tpl).activities if tpl else []
		done = e.status == "Left"
		try:
			sep = frappe.get_doc({"doctype": "Employee Separation", "employee": emp, "company": company, "employee_separation_template": tpl,
				"resignation_letter_date": e.resignation_letter_date, "boarding_begins_on": e.resignation_letter_date or add_days(e.relieving_date, -30),
				"department": e.department, "designation": e.designation, "employee_grade": e.grade, "notify_users_by_email": 0,
				"activities": [{"activity_name": a.activity_name, "role": a.role, "duration": a.duration, "begin_on": a.begin_on, "task_weight": a.task_weight or 1} for a in acts]})
			sep.insert(ignore_permissions=True)
			sep.submit()
			if done and sep.project:
				frappe.db.sql("update tabTask set status = 'Completed', progress = 100 where project = %s", sep.project)
				frappe.db.set_value("Project", sep.project, {"status": "Completed", "percent_complete": 100})
			sep.db_set("boarding_status", "Completed" if done else "In Process")
			s["separations"].append(sep.name)
			x = frappe.get_doc({"doctype": "Exit Interview", "employee": emp, "company": company, "relieving_date": e.relieving_date,
				"date": add_days(e.relieving_date, -3), "ref_doctype": "Employee Separation", "reference_document_name": sep.name,
				"status": "Completed" if done else "Scheduled", "employee_status": "Exit Confirmed" if done else "",
				"interview_summary": summaries[i % len(summaries)] if done else "", "interviewers": [{"user": "Administrator"}]})
			x.insert(ignore_permissions=True)
			if done:
				x.submit()
			s["exit_interviews"].append(x.name)
			frappe.db.commit()
		except Exception as ex:
			frappe.db.rollback()
			frappe.clear_messages()
			errors.append(f"separation {emp}: {str(ex)[:200]}")
	_save(s)
	return {k: len(s[k]) for k in ("promotions", "transfers", "separations", "exit_interviews")} | {"errors": errors}


def remove():
	"""Deletes the demo shift and movement records. Submitted promotions/transfers already changed the employee
	record; their 'current' values are written back here."""
	s = _state()
	for dt, key in (("Employee Promotion", "promotions"), ("Employee Transfer", "transfers")):
		for name in reversed(s.get(key, [])):
			if not frappe.db.exists(dt, name):
				continue
			d = frappe.get_doc(dt, name)
			if d.docstatus == 1:
				for r in d.get("promotion_details" if dt == "Employee Promotion" else "transfer_details"):
					frappe.db.set_value("Employee", d.employee, r.fieldname, r.current or None, update_modified=False)
			frappe.db.delete("Employee Property History", {"parent": name})
			frappe.db.delete(dt, name)
	for name in s.get("exit_interviews", []):
		frappe.db.delete("Exit Interview", name)
	for name in s.get("separations", []):
		p = frappe.db.get_value("Employee Separation", name, "project")
		if p:
			frappe.db.delete("Task", {"project": p})
			frappe.db.delete("Project", p)
		frappe.db.delete("Employee Boarding Activity", {"parent": name})
		frappe.db.delete("Employee Separation", name)
	for emp in s.get("approver_set", []):
		frappe.db.set_value("Employee", emp, "shift_request_approver", None, update_modified=False)
	for name in s.get("requests", []):
		frappe.db.delete("Shift Assignment", {"shift_request": name})
		frappe.db.delete("Shift Request", name)
	ssa = frappe.get_all("Shift Schedule Assignment", pluck="name")
	if ssa:
		frappe.db.delete("Shift Assignment", {"shift_schedule_assignment": ("in", ssa)})
		frappe.db.delete("Shift Schedule Assignment", {"name": ("in", ssa)})
	frappe.db.sql("update `tabShift Assignment` set end_date = null where docstatus = 1 and end_date = %s", add_days(START, -1))
	for name in s.get("schedules", []):
		frappe.db.delete("Assignment Rule Day", {"parent": name})
		frappe.db.delete("Shift Schedule", name)
	frappe.db.set_default(KEY, "")
	frappe.db.commit()
	return "removed"
