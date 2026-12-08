"""Tenure screens for the (non-production) baogee site: employee onboarding (from the accepted job offers),
grievance types and grievances, skill maps, and training events with feedback and results.

  bench --site baogee execute baogee_textile.tenure_demo.run
  bench --site baogee execute baogee_textile.tenure_demo.remove
"""
import json
import random
import re
from datetime import datetime, timedelta

import frappe
from frappe.utils import add_days, getdate

KEY = "baogee_tenure_demo"
GRIEVANCE_TYPES = {
	"Wages & Overtime": "Late, short or missing wage / overtime payments",
	"Health & Safety": "Unsafe machines, missing PPE, heat or chemical exposure",
	"Shift & Roster": "Shift changes, night duty, weekly off",
	"Supervisor Behaviour": "Abusive language, favouritism or unfair treatment by a supervisor",
	"Workplace Harassment": "Harassment under the Protection against Harassment of Women at the Workplace Act, 2010",
	"Facilities": "Canteen, drinking water, washrooms, transport",
	"Leave": "Leave refused or not recorded",
}
SKILLS_BY = [  # (department / designation regex, skills)
	(r"STENTER|SUPER|AGER|MERCE|WEINCH|JIGGER|KIER|CURING", ["Machine Operation", "Dyeing Process Knowledge"]),
	(r"DIGITAL|THUNDER|PRINT", ["Digital Printing", "Machine Operation"]),
	(r"DESIGN", ["Textile Design (CAD)", "Shade Matching"]),
	(r"MATCHING|LAB", ["Shade Matching", "Dyeing Process Knowledge"]),
	(r"CHECK|INSPECT|QUALITY|MENDING|PACKING|FOLDING", ["Fabric Inspection"]),
	(r"MECHANICAL|FITTER", ["Mechanical Maintenance"]),
	(r"ELECTRIC", ["Electrical Maintenance"]),
	(r"BOILER", ["Boiler Operation"]),
	(r"ACCOUNT|TAX|FINANCE", ["Accounting", "MS Office / ERP"]),
	(r"ADMIN|HR|STORE|OFFICE|IT|INFORMATION", ["MS Office / ERP", "Communication"]),
]
EVENTS = [  # (program, name, type, month, day, hours, trainer, location, department regex)
	("New Employee Induction", "Induction — January intake", "Workshop", 1, 12, 6, "Ali Raza (HR)", "Training Hall, Main Mill", None),
	("Fire Safety & Evacuation", "Fire drill and extinguisher training — Q1", "Workshop", 2, 18, 3, "Rescue 1122 Faisalabad", "Main Mill yard", r"STENTER|BOILER|KIER|SECURITY"),
	("Machine Safety & Lock-out", "Lock-out / tag-out on stenters", "Workshop", 3, 24, 4, "Monforts service engineer", "Stenter hall", r"STENTER|MECHANICAL|ELECTRIC"),
	("Chemical Handling", "Safe handling of dyes and auxiliaries", "Theory", 4, 22, 3, "Archroma technical team", "Training Hall, Main Mill", r"KIER|MERCE|JIGGER|WEINCH|MATCHING"),
	("Quality: 4-Point Inspection", "4-point fabric inspection system", "Workshop", 5, 20, 5, "QA Manager", "Inspection hall", r"CHECK|MENDING|PACKING|FOLDING"),
	("First Aid", "First aid and CPR — Red Crescent", "Workshop", 7, 15, 6, "Pakistan Red Crescent", "Training Hall, Main Mill", None),
	("New Employee Induction", "Induction — July intake", "Workshop", 7, 28, 6, "Ali Raza (HR)", "Training Hall, Main Mill", None),
	("Machine Safety & Lock-out", "Digital printer safety and nozzle care", "Workshop", 9, 9, 4, "Machine supplier engineer", "Digital hall", r"DIGITAL|THUNDER"),
	("Fire Safety & Evacuation", "Fire drill — Q4", "Workshop", 10, 21, 3, "Rescue 1122 Faisalabad", "Main Mill yard", None),
	("Chemical Handling", "Boiler water treatment and chemical safety", "Theory", 11, 12, 3, "Boiler inspector", "Boiler house", r"BOILER"),
	("First Aid", "First aid refresher — night crew", "Workshop", 12, 19, 4, "Pakistan Red Crescent", "Training Hall, Main Mill", None),
	("Quality: 4-Point Inspection", "Buyer audit readiness (BSCI / OEKO-TEX)", "Seminar", 1, 14, 5, "Compliance consultant", "Conference room", r"CHECK|QUALITY|PACKING|ADMIN"),
]


def _state():
	return json.loads(frappe.db.get_default(KEY) or "{}")


def _save(s):
	frappe.db.set_default(KEY, json.dumps(s))
	frappe.db.commit()


def _company():
	return frappe.defaults.get_global_default("company")


def _emps():
	return frappe.db.sql("""select e.name, e.employee_name, e.designation, e.department, e.grade, e.date_of_joining, e.reports_to, ifnull(d.department_name, '') dept
		from tabEmployee e left join tabDepartment d on d.name = e.department where e.status = 'Active' order by e.name""", as_dict=True)


def onboarding(s, rnd):
	s["onboarding"] = []
	tpls = {t.title: t.name for t in frappe.get_all("Employee Onboarding Template", ["name", "title"])}
	office = next((v for k, v in tpls.items() if re.search(r"office|staff", k or "", re.I)), None) or next(iter(tpls.values()), None)
	factory = next((v for k, v in tpls.items() if re.search(r"factory|worker", k or "", re.I)), None) or office
	offers = frappe.get_all("Job Offer", {"status": "Accepted"}, ["name", "job_applicant", "applicant_name", "designation", "offer_date"], order_by="offer_date")
	for i, o in enumerate(offers):
		tpl = office if re.search(r"ACCOUNT|OFFICER|MANAGER|EXECUTIVE|ADMIN|HR|IT", o.designation or "", re.I) else factory
		acts = frappe.get_doc("Employee Onboarding Template", tpl).activities if tpl else []
		doj = add_days(getdate(o.offer_date), rnd.randint(10, 25))
		state = "Completed" if i < 3 else ("In Process" if i < 6 else "Pending")
		d = frappe.get_doc({"doctype": "Employee Onboarding", "job_offer": o.name, "job_applicant": o.job_applicant, "employee_name": o.applicant_name,
			"date_of_joining": doj, "boarding_begins_on": doj, "company": _company(), "designation": o.designation,
			"employee_onboarding_template": tpl, "notify_users_by_email": 0, "holiday_list": frappe.db.get_value("Company", _company(), "default_holiday_list"),
			"activities": [{"activity_name": a.activity_name, "role": a.role, "user": a.user, "duration": a.duration, "begin_on": max(0, a.begin_on or 0), "task_weight": a.task_weight or 1} for a in acts]})
		d.insert(ignore_permissions=True)
		d.submit()
		if d.project:
			if state == "Completed":
				frappe.db.sql("update tabTask set status = 'Completed', progress = 100 where project = %s", d.project)
				frappe.db.set_value("Project", d.project, {"status": "Completed", "percent_complete": 100})
			elif state == "In Process":
				tasks = frappe.get_all("Task", {"project": d.project}, pluck="name", order_by="exp_start_date")
				for t in tasks[: max(1, len(tasks) // 2)]:
					frappe.db.set_value("Task", t, {"status": "Completed", "progress": 100})
		d.db_set("boarding_status", state)
		s["onboarding"].append(d.name)


def grievances(s, rnd, emps):
	s["grievance_types"], s["grievances"] = [], []
	for name, desc in GRIEVANCE_TYPES.items():
		if not frappe.db.exists("Grievance Type", name):
			frappe.get_doc({"doctype": "Grievance Type", "name": name, "description": desc}).insert(set_name=name, ignore_permissions=True)
			s["grievance_types"].append(name)
	cases = [
		("Wages & Overtime", "Overtime for Eid week not paid", "Worked 4 extra hours daily in the Eid rush; overtime not on the payslip.", "Department", "Resolved",
			"Overtime sheet was not sent to payroll. Paid as arrears in the next fortnight."),
		("Health & Safety", "No heat-resistant gloves at stenter 3", "Gloves torn for two weeks; burns on hands while threading fabric.", "Department", "Resolved",
			"New gloves issued; PPE stock level added to the store's weekly check."),
		("Supervisor Behaviour", "Abusive language by shift incharge", "Shift incharge shouts and uses abusive words in front of the crew.", "Employee", "Investigated", ""),
		("Shift & Roster", "Night shift three weeks in a row", "Put on C shift for three weeks while others rotate weekly.", "Department", "Resolved",
			"Roster corrected; the crew is back on the weekly A-B-C rotation."),
		("Facilities", "Drinking water cooler not working", "Water cooler in the digital hall broken since last month.", "Department", "Resolved", "Cooler repaired; second cooler installed."),
		("Leave", "Casual leave refused for brother's wedding", "Applied five days before; supervisor refused without reason.", "Employee", "Resolved",
			"Leave approved after HR review; supervisor briefed on the leave policy."),
		("Wages & Overtime", "EOBI card not issued", "Deduction on payslip for 8 months but no EOBI card.", "Department", "Open", ""),
		("Health & Safety", "Chemical smell in kier section", "Strong fumes at night; exhaust fan off.", "Department", "Resolved", "Exhaust fan fixed and put on the night maintenance check."),
		("Facilities", "Pick-and-drop van late every day", "Van from Samanabad arrives 30–40 minutes late; late-coming marked.", "Department", "Investigated", ""),
		("Supervisor Behaviour", "Favouritism in overtime allocation", "Overtime always given to the same few workers.", "Employee", "Invalid",
			"Overtime records checked: allocation follows the rota. Explained to the worker."),
		("Workplace Harassment", "Complaint to the inquiry committee", "Confidential complaint referred to the harassment inquiry committee.", "Employee", "Investigated", ""),
		("Shift & Roster", "Weekly off changed without notice", "Sunday off moved to Wednesday twice without telling us.", "Department", "Open", ""),
		("Wages & Overtime", "Attendance bonus deducted wrongly", "Bonus cut although I was not absent — punch machine was out of order.", "Department", "Resolved",
			"Attendance corrected from the manual register; bonus paid."),
		("Facilities", "Canteen food quality", "Food in the canteen is stale on night shift.", "Department", "Open", ""),
	]
	pool = [e for e in emps if e.grade not in ("G-1 Management",)]
	sups = [e for e in emps if e.grade in ("G-3 Supervisory",)]
	for i, (gt, subject, desc, against, status, resolution) in enumerate(cases):
		e = rnd.choice(pool)
		date = add_days(getdate("2026-01-15"), rnd.randint(0, 320))
		if against == "Employee":
			target = e.reports_to or rnd.choice(sups).name
			party = "Employee"
		else:
			target, party = e.department, "Department"
		d = frappe.get_doc({"doctype": "Employee Grievance", "subject": subject, "raised_by": e.name, "date": date, "grievance_type": gt,
			"grievance_against_party": party, "grievance_against": target, "description": desc, "status": status,
			"cause_of_grievance": resolution and "Process gap identified during inquiry" or "",
			"resolved_by": "Administrator" if status in ("Resolved", "Invalid") else None,
			"resolution_date": add_days(date, rnd.randint(2, 12)) if status in ("Resolved", "Invalid") else None, "resolution_detail": resolution})
		d.insert(ignore_permissions=True)
		if status in ("Resolved", "Invalid"):
			d.submit()
		s["grievances"].append(d.name)


def skills(s, rnd, emps):
	s["skill_maps"] = []
	for e in emps:
		if e.grade in ("G-7 Unskilled & Services", "G-8 Daily Wage") and rnd.random() < 0.8:
			continue
		text = f"{e.dept} {e.designation or ''}"
		sk = []
		for rx, names in SKILLS_BY:
			if re.search(rx, text, re.I):
				sk += [x for x in names if x not in sk]
		if e.grade in ("G-1 Management", "G-2 Officers & Professionals", "G-3 Supervisory"):
			sk += [x for x in ("Supervision", "Communication") if x not in sk]
		if not sk or frappe.db.exists("Employee Skill Map", e.name):
			continue
		years = (getdate() - getdate(e.date_of_joining)).days / 365
		base = min(0.9, 0.4 + 0.1 * years)
		d = frappe.get_doc({"doctype": "Employee Skill Map", "employee": e.name,
			"employee_skills": [{"skill": x, "proficiency": round(min(1, max(0.2, base + rnd.uniform(-0.2, 0.2))) * 5) / 5,
				"evaluation_date": add_days(getdate("2026-06-30"), rnd.randint(0, 120))} for x in sk]})
		d.insert(ignore_permissions=True)
		s["skill_maps"].append(d.name)


def training(s, rnd, emps):
	s["events"], s["feedback"], s["results"] = [], [], []
	today = getdate()
	comments = ["Clear and practical; the demonstration on the machine helped.", "Good session, but the hall was too hot.", "Trainer explained well in Urdu / Punjabi.",
		"Want a refresher every six months.", "Very useful — I now know where the extinguishers and assembly point are.", "Too much theory, more hands-on please."]
	for prog, name, typ, m, day, hours, trainer, loc, rx in EVENTS:
		year = 2027 if (prog == "Quality: 4-Point Inspection" and m == 1) else 2026
		start = datetime(year, m, day, 10, 0)
		end = start + timedelta(hours=hours)
		done = start.date() < today
		if rx:
			pool = [e for e in emps if re.search(rx, e.dept, re.I)]
		elif "Induction" in name:
			pool = [e for e in emps if getdate(e.date_of_joining).year == 2026 and abs(getdate(e.date_of_joining).month - m) <= 3]
		else:
			pool = emps
		people = rnd.sample(pool, min(len(pool), rnd.randint(14, 28)))
		if not people:
			continue
		ev = frappe.get_doc({"doctype": "Training Event", "event_name": name, "training_program": prog, "event_status": "Completed" if done else "Scheduled",
			"type": typ if typ in ("Seminar", "Theory", "Workshop", "Conference", "Exam", "Internet", "Self-Study", "Practical") else "Workshop",
			"level": "Beginner" if "Induction" in name else "Intermediate", "company": _company(), "trainer_name": trainer, "location": loc,
			"start_time": start, "end_time": end, "has_certificate": int(prog in ("First Aid", "Fire Safety & Evacuation")),
			"introduction": f"<p>{name}. Duration {hours} hours. Attendance is mandatory for the listed staff.</p>",
			"employees": [{"employee": e.name, "is_mandatory": 1, "attendance": ("Present" if rnd.random() < 0.92 else "Absent") if done else None,
				"status": "Completed" if done else "Invited"} for e in people]})
		ev.insert(set_name=name, ignore_permissions=True)
		ev.submit()
		s["events"].append(ev.name)
		if not done:
			continue
		present = [r for r in ev.employees if r.attendance == "Present"]
		res = frappe.get_doc({"doctype": "Training Result", "training_event": ev.name,
			"employees": [{"employee": r.employee, "hours": hours, "grade": rnd.choice(["A", "A", "B", "B", "B", "C"]),
				"comments": rnd.choice(["Passed the practical", "Good participation", "Needs another session", "Passed"])} for r in present]})
		res.insert(ignore_permissions=True)
		res.submit()
		s["results"].append(res.name)
		for r in rnd.sample(present, min(len(present), rnd.randint(3, 6))):
			try:
				fb = frappe.get_doc({"doctype": "Training Feedback", "employee": r.employee, "training_event": ev.name, "feedback": rnd.choice(comments)})
				fb.insert(ignore_permissions=True)
				fb.submit()
				s["feedback"].append(fb.name)
			except Exception:
				frappe.clear_messages()


def run(seed: int = 12, only: str = ""):
	frappe.flags.mute_emails = True
	rnd = random.Random(seed)
	s = _state()
	emps = _emps()
	out = {}
	steps = (("onboarding", onboarding, (s, rnd)), ("grievances", grievances, (s, rnd, emps)), ("skills", skills, (s, rnd, emps)),
		("training", training, (s, rnd, emps)))
	for name, fn, args in steps:
		if (only and name not in only.split(",")) or (not only and s.get({"onboarding": "onboarding", "grievances": "grievances", "skills": "skill_maps", "training": "events"}[name])):
			continue
		try:
			fn(*args)
			frappe.db.commit()
			out[f"{name}_step"] = "ok"
		except Exception as ex:
			frappe.db.rollback()
			import traceback

			out[f"{name}_step"] = traceback.format_exc()[-700:]
	_save(s)
	return {**out, **{k: len(v) for k, v in s.items() if isinstance(v, list)}}


def remove():
	s = _state()
	for dt, key in (("Training Feedback", "feedback"), ("Training Result", "results"), ("Training Event", "events"), ("Employee Grievance", "grievances"),
			("Employee Skill Map", "skill_maps"), ("Employee Onboarding", "onboarding"), ("Grievance Type", "grievance_types")):
		for name in s.get(key, []):
			if not frappe.db.exists(dt, name):
				continue
			if dt == "Employee Onboarding":
				p = frappe.db.get_value(dt, name, "project")
				if p:
					frappe.db.delete("Task", {"project": p})
					frappe.db.delete("Project", p)
			frappe.db.sql(f"update `tab{dt}` set docstatus = 2 where name = %s", name)
			frappe.delete_doc(dt, name, force=1, ignore_permissions=True)
	frappe.db.set_default(KEY, "")
	frappe.db.commit()
	return "removed"
