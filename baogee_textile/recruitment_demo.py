"""Demo recruitment cycle: staffing plan → job requisitions → job opening templates → job openings → applicants
(with employee referrals) → interviews + feedback → job offers → appointment letters.

  bench --site baogee execute baogee_textile.recruitment_demo.run
  bench --site baogee execute baogee_textile.recruitment_demo.remove

Demo applicants use @example.com addresses and the only interviewer is Administrator; e-mails are muted while it
runs. Every demo record is found again by those markers (or "[demo]" in its text) so remove() can undo it.
"""
import random

import frappe
from frappe.utils import add_days, getdate, now_datetime

TAG = "[demo]"
INTERVIEWER = "Administrator"

POSITIONS = [  # designation, department, branch, employment type, positions, monthly cost, template title, interview type
	("OPERATOR", "STENTER 1 - BGT", "Bao Gee Textile", "Permanent (OT allowed)", 4, 45000, "Stenter / Processing Machine Operator", "Machine Operator Interview"),
	("Designer", "DIGITAL DESIGN STUDIO 1 - BGT", "Bao Gee Textile", "Permanent (no OT)", 2, 85000, "Textile CAD Designer", "Designer Interview"),
	("SUPERVISOR", "KIER KHATA - BGT", "Bao Gee Dyeing", "Permanent (OT allowed)", 1, 95000, "Dyeing Shift Supervisor", "Technical Supervisor Interview"),
	("ELECTRICTION", "ELECTRIC - BGT", "Bao Gee Textile", "Permanent (OT allowed)", 2, 60000, "Industrial Electrician", "Maintenance Technician Interview"),
	("FITTER", "MECHANICAL 1 - BGT", "Bao Gee Textile", "Permanent (OT allowed)", 2, 55000, "Mechanical Fitter", "Maintenance Technician Interview"),
	("ACCOUNTS ASSISTANT", "Accounts - BGT", "Bao Gee Textile", "Permanent (no OT)", 1, 70000, "Accounts Assistant", "Office Staff Interview"),
	("CHECKER", "CHECKERS - BGT", "Bao Gee Textile", "Permanent (OT allowed)", 3, 42000, "Fabric Quality Checker", "Quality Checker Interview"),
]
DUTIES = {
	"OPERATOR": "Run the stenter to the process card (temperature, speed, overfeed, width); record lots; report faults; keep the machine clean.",
	"Designer": "Prepare print designs, repeats and colourways in Photoshop / NedGraphics; prepare files for digital printing; support sampling.",
	"SUPERVISOR": "Plan and run the dyeing shift; check recipes and shade; manage manpower, chemicals and machine loading; safety and 5S.",
	"ELECTRICTION": "Maintain motors, drives, panels and lighting; attend breakdowns; preventive maintenance; follow lock-out rules.",
	"FITTER": "Preventive and breakdown maintenance of processing machines: bearings, gearboxes, rollers, pneumatics.",
	"ACCOUNTS ASSISTANT": "Vouchers, bank reconciliation, payroll support, sales tax and withholding records.",
	"CHECKER": "Inspect fabric on the 4-point system; grade and mark defects; prepare inspection reports.",
}
REQUIREMENTS = {
	"OPERATOR": "Matric; 2+ years on a stenter or similar processing machine.",
	"Designer": "Diploma / BS in textile design; 2+ years in a digital printing unit; Photoshop.",
	"SUPERVISOR": "B.Sc textile (wet processing) or DAE; 4+ years in dyeing including supervision.",
	"ELECTRICTION": "DAE electrical or trade certificate; 3+ years in a textile mill.",
	"FITTER": "DAE mechanical or trade certificate; 3+ years maintaining textile machines.",
	"ACCOUNTS ASSISTANT": "B.Com / ACCA part; 2+ years; Excel and ERP.",
	"CHECKER": "Matric; 1+ year of fabric inspection.",
}
FIRST = ["Muhammad", "Ali", "Ahmed", "Usman", "Bilal", "Hamza", "Zain", "Imran", "Kashif", "Faisal", "Waqas", "Asad", "Shahid", "Naveed",
	"Adeel", "Tariq", "Sajid", "Rizwan", "Saad", "Junaid", "Ayesha", "Fatima", "Sana", "Hira", "Maryam", "Iqra", "Nadia"]
LAST = ["Khan", "Butt", "Rana", "Chaudhry", "Malik", "Sheikh", "Javed", "Iqbal", "Aslam", "Akram", "Raza", "Hussain", "Anwar", "Mughal", "Ansari"]
CITIES = ["Faisalabad", "Jhang", "Chiniot", "Sargodha", "Toba Tek Singh", "Lahore"]


def _company():
	return frappe.defaults.get_global_default("company") or frappe.db.get_value("Company", {}, "name")


def _ins(doc, submit=False):
	d = frappe.get_doc(doc)
	d.flags.ignore_permissions = True
	d.insert()
	if submit:
		d.submit()
	return d


def run(seed: int = 11):
	if frappe.db.exists("Job Applicant", {"email_id": ("like", "%@example.com")}):
		return "Demo recruitment already there — run remove first"
	frappe.flags.mute_emails = True
	rnd = random.Random(seed)
	company = _company()
	today = getdate()
	requester = frappe.db.get_value("Employee", {"status": "Active", "grade": "G-1 Management"}, "name") or frappe.db.get_value("Employee", {"status": "Active"}, "name")
	referrers = frappe.get_all("Employee", {"status": "Active", "grade": ("in", ["G-3 Supervisory", "G-4 Skilled"])}, pluck="name", limit=40)
	out = {}

	# 1. staffing plan (company-wide, next six months)
	plan = _ins({"doctype": "Staffing Plan", "name": "Hiring Plan Dec 2026 – Jun 2027", "company": company,
		"from_date": str(add_days(today, -8)), "to_date": "2027-06-30",
		"staffing_details": [{"designation": d, "vacancies": n, "estimated_cost_per_position": cost * 12} for d, _, _, _, n, cost, _, _ in POSITIONS]},
		submit=True)
	out["staffing_plan"] = plan.name

	# 2. job requisitions (one per position, mixed statuses)
	req_status = ["Open & Approved", "Open & Approved", "Open & Approved", "Open & Approved", "Pending", "Filled", "On Hold"]
	reqs = {}
	for (d, dept, _, _, n, cost, _, _), status in zip(POSITIONS, req_status):
		reqs[d] = _ins({"doctype": "Job Requisition", "designation": d, "department": dept, "no_of_positions": n, "expected_compensation": cost,
			"company": company, "status": status, "posting_date": add_days(today, -rnd.randint(20, 40)), "expected_by": add_days(today, rnd.randint(20, 60)),
			"requested_by": requester, "reason_for_requesting": f"Replacement and expansion for the {dept.replace(' - BGT', '')} section {TAG}",
			"description": f"<p>{DUTIES[d]}</p><p><b>Requirements:</b> {REQUIREMENTS[d]}</p>",
			**({"completed_on": add_days(today, -3)} if status == "Filled" else {})}).name
	out["job_requisitions"] = len(reqs)

	# 3. job opening templates and 4. job openings
	openings = {}
	to_close = None
	for i, (d, dept, branch, etype, n, cost, title, _) in enumerate(POSITIONS):
		body = (f"<p>Bao Gee Textile, a textile processing and digital printing mill in Faisalabad, is hiring a <b>{title}</b>.</p>"
			f"<p><b>Duties:</b> {DUTIES[d]}</p><p><b>Requirements:</b> {REQUIREMENTS[d]}</p>"
			"<p><b>We offer:</b> salary on time, overtime as per law, EOBI &amp; social security, annual 14 / casual 10 / sick 16 days leave, transport on night shift.</p>")
		if not frappe.db.exists("Job Opening Template", {"template_title": title}):
			_ins({"doctype": "Job Opening Template", "template_title": title, "designation": d, "department": dept, "location": branch,
				"employment_type": etype, "description": body, "currency": "PKR", "lower_range": round(cost * 0.85, -3), "upper_range": round(cost * 1.2, -3),
				"salary_per": "Month", "publish_salary_range": 1})
		tpl = frappe.db.get_value("Job Opening Template", {"template_title": title}, "name")
		closed = i == 5  # accounts assistant: filled and closed
		jo = _ins({"doctype": "Job Opening", "job_title": title, "designation": d, "department": dept, "location": branch, "employment_type": etype,
			"company": company, "status": "Open", "publish": 0 if closed else 1, "job_opening_template": tpl,
			"job_requisition": reqs[d], "staffing_plan": plan.name, "planned_vacancies": n, "vacancies": n,
			"posted_on": now_datetime().replace(day=1) if not closed else add_days(today, -45), "closes_on": add_days(today, 30) if not closed else None,
			"description": body + f"<p>{TAG}</p>", "currency": "PKR",
			"lower_range": round(cost * 0.85, -3), "upper_range": round(cost * 1.2, -3), "salary_per": "Month", "publish_salary_range": 1})
		openings[d] = jo.name
		if closed:
			to_close = jo.name
	out["job_openings"] = len(openings)

	# 5. applicants (+ referrals)
	used = set()
	applicants = []
	sources = ["Website Listing", "Walk In", "Walk In", "Campaign", "Employee Referral"]
	for d, dept, *_ in POSITIONS:
		for _ in range(rnd.randint(4, 7)):
			while True:
				fn, ln = rnd.choice(FIRST), rnd.choice(LAST)
				if (fn, ln) not in used:
					used.add((fn, ln))
					break
			email = f"{fn}.{ln}.{rnd.randint(10, 99)}@example.com".lower()
			source = rnd.choice(sources)
			ref = None
			if source == "Employee Referral" and referrers:
				ref = _ins({"doctype": "Employee Referral", "first_name": fn, "last_name": ln, "email": email, "contact_no": f"03{rnd.randint(0, 4)}{rnd.randint(10000000, 99999999)}",
					"for_designation": d, "department": dept, "referrer": rnd.choice(referrers), "date": add_days(today, -rnd.randint(10, 30)),
					"status": "Pending", "current_employer": rnd.choice(["Nishat Mills", "Masood Textile", "Interloop", "Sapphire", "Local unit"]),
					"current_job_title": d.title(), "is_applicable_for_referral_bonus": 1, "qualification_reason": f"<p>Known worker, good record. {TAG}</p>"},
					submit=True).name
			a = _ins({"doctype": "Job Applicant", "applicant_name": f"{fn} {ln}", "email_id": email, "phone_number": f"03{rnd.randint(0, 4)}{rnd.randint(10000000, 99999999)}",
				"job_title": openings[d], "designation": d, "status": "Open", "source": source,
				**({"source_name": frappe.db.get_value("Employee Referral", ref, "referrer"), "employee_referral": ref} if ref else {}),
				"country": "Pakistan", "currency": "PKR", "cover_letter": f"I am from {rnd.choice(CITIES)} and have experience as {d.lower()}. {TAG}",
				"notes": TAG, "applicant_rating": rnd.choice([0.4, 0.6, 0.6, 0.8, 1.0])})
			applicants.append((a, d))
	out["job_applicants"] = len(applicants)
	out["employee_referrals"] = frappe.db.count("Employee Referral", {"email": ("like", "%@example.com")})

	# 6. interviews + feedback. Per position: first 3 applicants interviewed (past: cleared / rejected; future: pending)
	skills_of = {}
	interviews = 0
	cleared = []
	by_pos: dict = {}
	for a, d in applicants:
		by_pos.setdefault(d, []).append(a)
	for d, _, _, _, _, _, _, itype in POSITIONS:
		skills_of[itype] = [r.skill for r in frappe.get_doc("Interview Type", itype).expected_skill_set]
		for k, a in enumerate(by_pos[d][:4]):
			past = k < 3
			day = add_days(today, -rnd.randint(3, 15)) if past else add_days(today, rnd.randint(1, 7))
			hour = rnd.choice([10, 11, 12, 14, 15])
			iv = _ins({"doctype": "Interview", "interview_type": itype, "job_applicant": a.name, "job_opening": openings[d], "designation": d,
				"scheduled_on": day, "from_time": f"{hour}:00:00", "to_time": f"{hour}:45:00", "status": "Pending",
				"interview_details": [{"interviewer": INTERVIEWER}], "interview_summary": TAG})
			interviews += 1
			frappe.db.set_value("Job Applicant", a.name, "status", "Shortlisted" if not past else "Replied")
			if not past:
				continue
			good = k < 2
			ratings = [round(rnd.uniform(0.7, 1.0) if good else rnd.uniform(0.2, 0.5), 1) for _ in skills_of[itype]]
			_ins({"doctype": "Interview Feedback", "interview": iv.name, "interview_type": itype, "job_applicant": a.name, "interviewer": INTERVIEWER,
				"result": "Cleared" if good else "Rejected",
				"feedback": ("Good practical knowledge; can join soon." if good else "Not enough experience for this role.") + f" {TAG}",
				"skill_assessment": [{"skill": s, "rating": r} for s, r in zip(skills_of[itype], ratings)]}, submit=True)
			iv.reload()
			iv.status = "Cleared" if good else "Rejected"
			iv.save()
			if good:
				cleared.append((a, d))
			else:
				frappe.db.set_value("Job Applicant", a.name, "status", "Rejected")
	out["interviews"] = interviews

	# 7. job offers and 8. appointment letters
	offer_states = ["Accepted", "Accepted", "Accepted", "Awaiting Response", "Awaiting Response", "Rejected", "Accepted", "Draft"]
	policy = frappe.db.get_value("Leave Policy", {"title": "Permanent Staff (Factories Act)", "docstatus": 1})
	offers = letters = 0
	cost_of = {p[0]: p[5] for p in POSITIONS}
	dept_of = {p[0]: p[1] for p in POSITIONS}
	branch_of = {p[0]: p[2] for p in POSITIONS}
	etype_of = {p[0]: p[3] for p in POSITIONS}
	for (a, d), state in zip(cleared, offer_states * 3):
		staff = d in ("Designer", "ACCOUNTS ASSISTANT")
		tpl = "Office Staff Offer" if staff else "Factory Worker Offer"
		terms = frappe.get_doc("Job Offer Term Template", frappe.db.get_value("Job Offer Term Template", {"title": tpl}, "name")).offer_terms
		gross = cost_of[d]
		jo = _ins({"doctype": "Job Offer", "job_applicant": a.name, "applicant_name": a.applicant_name, "applicant_email": a.email_id,
			"designation": d, "department": dept_of[d], "branch": branch_of[d], "employment_type": etype_of[d], "company": company,
			"offer_date": add_days(today, -rnd.randint(1, 3)), "offer_valid_till": add_days(today, 10), "date_of_joining": add_days(today, rnd.randint(7, 20)),
			"status": state, "currency": "PKR", "base": gross, "gross": gross, "ctc": gross * 12, "leave_policy": policy, "probation_period_days": 90,
			"notice_number_of_days": 30, "working_hours": 8, "job_offer_term_template": frappe.db.get_value("Job Offer Term Template", {"title": tpl}, "name"),
			"offer_terms": [{"offer_term": t.offer_term, "value": t.value.replace("Rs. ____", f"Rs. {gross:,.0f}")} for t in terms],
			"terms": f"<p>Offer subject to verification of documents and a medical check-up. {TAG}</p>"})
		offers += 1
		if state in ("Awaiting Response", "Rejected"):
			jo.db_set("status", state)  # HRMS resets an unsubmitted offer to Draft on insert
		frappe.db.set_value("Job Applicant", a.name, "status", {"Accepted": "Accepted", "Rejected": "Rejected"}.get(state, "Shortlisted"))
		if state == "Accepted":
			try:
				jo.submit()
			except Exception:
				frappe.clear_messages()
			letter_tpl = frappe.db.get_value("Appointment Letter Template", {"template_name": "Staff Appointment Letter" if staff else "Factory Worker Appointment Letter"}, "name")
			body = frappe.db.get_value("Appointment Letter Template", letter_tpl, "letter_body")
			body = body.replace("{{ applicant_name }}", a.applicant_name).replace("{{ designation }}", d).replace("{{ company }}", company)
			_ins({"doctype": "Appointment Letter", "job_offer": jo.name, "applicant_name": a.applicant_name, "applicant_email": a.email_id,
				"company": company, "appointment_date": jo.date_of_joining, "letter_date": today, "appointment_letter_template": letter_tpl,
				"letter_body": body + f"<p>{TAG}</p>", "shift_type": "General Shift", "working_hours": 8,
				"address": f"{rnd.choice(CITIES)}, Punjab"})
			letters += 1
	out["job_offers"] = offers
	out["appointment_letters"] = letters
	# referrals follow their applicant
	for r in frappe.get_all("Job Applicant", {"employee_referral": ("is", "set"), "email_id": ("like", "%@example.com")}, ["employee_referral", "status"]):
		frappe.db.set_value("Employee Referral", r.employee_referral, "status",
			{"Accepted": "Accepted", "Rejected": "Rejected", "Open": "Pending"}.get(r.status, "In Process"))
	if to_close:  # the accounts post was filled: close its opening now that its applicants exist
		frappe.db.set_value("Job Opening", to_close, {"status": "Closed", "closed_on": add_days(today, -2)})
	frappe.db.commit()
	frappe.flags.mute_emails = False
	return out


def remove():
	"""Delete every demo record made by run() (children first)."""
	frappe.flags.mute_emails = True
	n = {}
	apps = frappe.get_all("Job Applicant", {"email_id": ("like", "%@example.com")}, pluck="name")

	def drop(doctype, names):
		for name in names:
			d = frappe.get_doc(doctype, name)
			d.flags.ignore_permissions = True
			if d.docstatus == 1:
				d.cancel()
			frappe.delete_doc(doctype, name, force=1, ignore_permissions=True)
		n[doctype] = len(names)

	offers = frappe.get_all("Job Offer", {"job_applicant": ("in", apps or [""])}, pluck="name")
	drop("Appointment Letter", frappe.get_all("Appointment Letter", {"job_offer": ("in", offers or [""])}, pluck="name"))
	drop("Job Offer", offers)
	ivs = frappe.get_all("Interview", {"job_applicant": ("in", apps or [""])}, pluck="name")
	drop("Interview Feedback", frappe.get_all("Interview Feedback", {"interview": ("in", ivs or [""])}, pluck="name"))
	drop("Interview", ivs)
	refs = frappe.get_all("Employee Referral", {"email": ("like", "%@example.com")}, pluck="name")
	frappe.db.sql("update `tabJob Applicant` set employee_referral = null where name in %s", (apps or [""],))
	drop("Job Applicant", apps)
	drop("Employee Referral", refs)
	drop("Job Opening", frappe.get_all("Job Opening", {"description": ("like", f"%{TAG}%")}, pluck="name"))
	drop("Job Requisition", frappe.get_all("Job Requisition", {"reason_for_requesting": ("like", f"%{TAG}%")}, pluck="name"))
	drop("Staffing Plan", frappe.get_all("Staffing Plan", {"name": "Hiring Plan Dec 2026 – Jun 2027"}, pluck="name"))
	frappe.db.commit()
	frappe.flags.mute_emails = False
	return n
