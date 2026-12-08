"""HR & payroll masters for a Pakistani textile processing mill — safe to run again (existing records are kept).

  bench --site baogee execute baogee_textile.hr_masters.run

- HR Settings: the leave / interview / exit email templates HRMS needs before HR Settings can be saved.
- Email templates: interview invitation, job offer, welcome, confirmation, probation reminder, work anniversary.
- Performance: KRAs, feedback criteria and appraisal templates per job family (weights total 100%).
- Lifecycle: onboarding and separation templates (worker / staff) with HR, IT, accounts and store activities.
- Recruitment: skills, interview types, offer terms, job offer term templates, appointment letter templates.
- Training programs: induction, fire & safety, machine safety, chemical handling, quality.
- Payroll: extra earnings / deductions, employer contributions (statistical), tax flags per FBR rules,
  income tax slab for salaried persons (Finance Act 2025, tax year 2025-26) and tax exemption categories.
"""
import frappe

CO = None


def _company():
	return frappe.defaults.get_global_default("company") or frappe.db.get_value("Company", {}, "name")


def _ensure(doctype, name, values, name_field=None):
	"""Insert when missing (by name or by name_field); return the name. Existing records are never changed."""
	filters = {name_field: name} if name_field else None
	existing = frappe.db.get_value(doctype, filters, "name") if filters else (name if frappe.db.exists(doctype, name) else None)
	if existing:
		return existing
	doc = frappe.get_doc({"doctype": doctype, **values})
	doc.flags.ignore_permissions = True
	doc.flags.ignore_mandatory = False
	doc.insert(set_name=None if name_field else name)
	return doc.name


# ---------------------------------------------------------------------------------------------- email templates

EMAILS = {
	"Interview Invitation": ("Interview at {{ company or 'Bao Gee Textile' }} — {{ doc.designation or 'your application' }}",
		"<p>Dear {{ doc.applicant_name or 'Candidate' }},</p><p>Thank you for applying. We would like to meet you for an interview.</p>"
		"<p><b>Date:</b> {{ doc.scheduled_on }}<br><b>Time:</b> {{ doc.from_time }} – {{ doc.to_time }}<br><b>Venue:</b> HR Office, factory main gate</p>"
		"<p>Please bring your CNIC, CV, educational and experience certificates (originals and one copy each).</p><p>Regards,<br>HR Department</p>"),
	"Job Offer Letter": ("Offer of employment — {{ doc.designation }}",
		"<p>Dear {{ doc.applicant_name }},</p><p>We are pleased to offer you the position of <b>{{ doc.designation }}</b>"
		"{% if doc.offer_date %} from {{ doc.offer_date }}{% endif %}. The terms of the offer are attached.</p>"
		"<p>Please confirm your acceptance within 7 days and report to HR with your documents on joining.</p><p>Regards,<br>HR Department</p>"),
	"Welcome Onboard": ("Welcome to {{ doc.company }}, {{ doc.employee_name or doc.first_name }}",
		"<p>Dear {{ doc.employee_name or doc.first_name }},</p><p>Welcome to the team! Your employee ID is <b>{{ doc.name }}</b>.</p>"
		"<p>On your first day HR will complete your induction: attendance enrolment (biometric), shift and department briefing, safety "
		"training and the issue of your card and uniform.</p><p>Regards,<br>HR Department</p>"),
	"Service Confirmation": ("Confirmation of service",
		"<p>Dear {{ doc.employee_name }},</p><p>We are pleased to confirm your services as <b>{{ doc.designation }}</b> after the "
		"successful completion of your probation period, effective {{ doc.final_confirmation_date }}.</p><p>Regards,<br>HR Department</p>"),
	"Probation Ending Reminder": ("Probation ending — {{ doc.employee_name }}",
		"<p>The probation of <b>{{ doc.employee_name }}</b> ({{ doc.name }}, {{ doc.designation }}, {{ doc.department }}) ends on "
		"{{ doc.final_confirmation_date }}. Please send your recommendation (confirm / extend / end) to HR.</p>"),
	"Work Anniversary": ("Happy work anniversary, {{ doc.employee_name }}!",
		"<p>Dear {{ doc.employee_name }},</p><p>Thank you for another year with us. We value your hard work and commitment.</p><p>Best wishes,<br>Management</p>"),
}


def email_templates():
	for name, (subject, body) in EMAILS.items():
		_ensure("Email Template", name, {"name": name, "subject": subject, "response": body, "use_html": 1, "response_html": body})
	hs = frappe.get_single("HR Settings")
	for field, template in (("leave_approval_notification_template", "Leave Approval Notification"),
			("leave_status_notification_template", "Leave Status Notification"),
			("interview_reminder_template", "Interview Reminder"),
			("feedback_reminder_notification_template", "Interview Feedback Reminder"),
			("exit_questionnaire_notification_template", "Exit Questionnaire Notification")):
		if not hs.get(field) and frappe.db.exists("Email Template", template):
			hs.set(field, template)
	hs.flags.ignore_permissions = True
	hs.save()


# ---------------------------------------------------------------------------------------------- performance

KRAS = {
	"Production Output": "Metres / pieces processed against the shift or machine target",
	"Quality & Rework": "First-pass quality; rejection, shade variation and rework kept under the limit",
	"Machine Uptime": "Running time kept up; breakdowns reported and handled quickly",
	"Wastage Control": "Fabric, dye, chemical and energy wastage kept low",
	"Safety & 5S": "PPE, machine guards, housekeeping and safety rules followed",
	"Attendance & Punctuality": "Present on time for every shift; leave applied in advance",
	"On-time Delivery": "Lots completed and dispatched on the planned date",
	"Team Leadership": "Shift planning, training and discipline of the team",
	"Design Accuracy": "Designs, colourways and repeats right first time; quick sampling",
	"Cost Control": "Spending within budget; savings found",
	"Compliance & Reporting": "Accurate, timely reports, records and statutory compliance",
	"Customer / Buyer Satisfaction": "Buyer complaints, claims and approvals",
}
CRITERIA = ["Discipline", "Teamwork", "Technical Skill", "Communication", "Initiative", "Learning Attitude"]
APPRAISALS = {
	"Machine Operator / Worker": ({"Production Output": 30, "Quality & Rework": 25, "Machine Uptime": 15, "Safety & 5S": 15, "Attendance & Punctuality": 15},
		{"Discipline": 40, "Teamwork": 30, "Technical Skill": 30}),
	"Supervisor / In-charge": ({"Production Output": 25, "Quality & Rework": 20, "Team Leadership": 20, "Wastage Control": 15, "On-time Delivery": 10, "Safety & 5S": 10},
		{"Teamwork": 30, "Communication": 25, "Initiative": 25, "Discipline": 20}),
	"Designer": ({"Design Accuracy": 35, "On-time Delivery": 25, "Customer / Buyer Satisfaction": 25, "Attendance & Punctuality": 15},
		{"Technical Skill": 40, "Initiative": 30, "Communication": 30}),
	"Office Staff": ({"Compliance & Reporting": 40, "On-time Delivery": 20, "Cost Control": 20, "Attendance & Punctuality": 20},
		{"Communication": 35, "Discipline": 35, "Learning Attitude": 30}),
	"Management": ({"Production Output": 20, "Cost Control": 20, "On-time Delivery": 20, "Customer / Buyer Satisfaction": 20, "Team Leadership": 20},
		{"Initiative": 35, "Communication": 35, "Teamwork": 30}),
	"Security & Services": ({"Attendance & Punctuality": 35, "Safety & 5S": 35, "Compliance & Reporting": 30},
		{"Discipline": 50, "Teamwork": 25, "Communication": 25}),
}


def performance():
	for title, description in KRAS.items():
		_ensure("KRA", title, {"title": title, "description": description})
	for c in CRITERIA:
		_ensure("Employee Feedback Criteria", c, {"criteria": c})
	for title, (goals, rating) in APPRAISALS.items():
		_ensure("Appraisal Template", title, {"template_title": title, "description": f"Annual appraisal — {title}",
			"goals": [{"key_result_area": k, "per_weightage": w} for k, w in goals.items()],
			"rating_criteria": [{"criteria": k, "per_weightage": w} for k, w in rating.items()]})


# ---------------------------------------------------------------------------------------------- lifecycle

def _acts(rows):
	return [{"activity_name": a, "role": r, "begin_on": b, "duration": d, "required_for_employee_creation": int(req)} for a, r, b, d, req in rows]


ONBOARDING = {
	"Factory Worker Onboarding": [
		("Collect CNIC copy, photos and police / character certificate", "HR User", 0, 1, True),
		("Create employee record and employee ID", "HR User", 0, 1, True),
		("Enrol fingerprint / face on the attendance machine", "HR User", 0, 1, False),
		("Assign shift and department; brief the supervisor", "HR User", 0, 1, False),
		("Induction: rules, leave, attendance and pay day", "HR User", 0, 1, False),
		("Fire, machine and chemical safety training", "HR User", 1, 1, False),
		("Issue uniform, PPE and employee card", "Stock User", 1, 1, False),
		("Register with EOBI and PESSI", "HR User", 3, 7, False),
		("Open bank account / salary card", "Accounts User", 3, 7, False),
	],
	"Office Staff Onboarding": [
		("Collect CNIC, degrees, experience letters and photos", "HR User", 0, 1, True),
		("Create employee record and employee ID", "HR User", 0, 1, True),
		("Create ERP user and e-mail", "System Manager", 0, 1, False),
		("Issue laptop / desktop and access card", "System Manager", 0, 2, False),
		("Enrol on the attendance machine", "HR User", 0, 1, False),
		("Induction with the department head", "HR User", 1, 1, False),
		("Register with EOBI and PESSI", "HR User", 3, 7, False),
		("Salary account and tax (NTN) details", "Accounts User", 3, 7, False),
	],
}
SEPARATION = {
	"Factory Worker Separation": [
		("Receive resignation / termination letter", "HR User", 0, 1, False),
		("Return uniform, PPE, tools and employee card", "Stock User", 0, 2, False),
		("Clear loans and advances", "Accounts User", 0, 3, False),
		("Remove from the attendance machine", "HR User", 0, 1, False),
		("Final settlement (salary, leave, gratuity)", "Accounts User", 1, 7, False),
		("Issue experience / service certificate", "HR User", 3, 7, False),
	],
	"Office Staff Separation": [
		("Accept resignation and agree the last working day", "HR User", 0, 1, False),
		("Handover of work and files to the replacement", "HR User", 0, 14, False),
		("Return laptop, access card and company property", "System Manager", 0, 2, False),
		("Disable ERP user and e-mail", "System Manager", 0, 1, False),
		("Clear loans, advances and imprest", "Accounts User", 0, 3, False),
		("Exit interview", "HR Manager", 0, 3, False),
		("Full & final settlement", "Accounts User", 1, 7, False),
		("Issue experience certificate and relieving letter", "HR User", 3, 7, False),
	],
}


def lifecycle():
	company = _company()
	for title, rows in ONBOARDING.items():
		_ensure("Employee Onboarding Template", title, {"title": title, "company": company, "activities": _acts(rows)}, name_field="title")
	for title, rows in SEPARATION.items():
		_ensure("Employee Separation Template", title, {"title": title, "company": company, "activities": _acts(rows)}, name_field="title")


# ---------------------------------------------------------------------------------------------- recruitment

SKILLS = {
	"Machine Operation": "Runs processing machines (stenter, jigger, mercerizing, calender …) to the process card",
	"Shade Matching": "Matches colour to the standard by eye and with the spectrophotometer",
	"Dyeing Process Knowledge": "Recipes, liquor ratio, temperature and time for reactive / disperse dyeing",
	"Digital Printing": "Operates digital printers; RIP, colour profiles, head care",
	"Textile Design (CAD)": "Photoshop / NedGraphics; repeats, colourways, separations",
	"Fabric Inspection": "4-point system, defects, grading",
	"Mechanical Maintenance": "Preventive maintenance, bearings, gearboxes, pneumatics",
	"Electrical Maintenance": "Motors, drives, panels, PLC basics",
	"Boiler Operation": "Steam boiler operation and safety",
	"Accounting": "Books, reconciliations, payroll and tax",
	"MS Office / ERP": "Excel, Word and ERP data entry",
	"Communication": "Clear spoken and written communication",
	"Supervision": "Leads a shift team; planning and discipline",
}
INTERVIEWS = {
	"Machine Operator Interview": ["Machine Operation", "Dyeing Process Knowledge", "Communication"],
	"Technical Supervisor Interview": ["Supervision", "Dyeing Process Knowledge", "Shade Matching", "Communication"],
	"Designer Interview": ["Textile Design (CAD)", "Digital Printing", "Communication"],
	"Maintenance Technician Interview": ["Mechanical Maintenance", "Electrical Maintenance", "Boiler Operation"],
	"Office Staff Interview": ["Accounting", "MS Office / ERP", "Communication"],
	"Quality Checker Interview": ["Fabric Inspection", "Shade Matching", "Communication"],
}
OFFER_TERMS = ["Shift & Overtime", "EOBI & Social Security", "Gross Salary (monthly)", "Reporting To", "Place of Posting"]
OFFER_TEMPLATES = {
	"Factory Worker Offer": {"Date of Joining": "As agreed", "Gross Salary (monthly)": "Rs. ____ (not less than the Punjab minimum wage)",
		"Probationary Period": "3 months", "Working Hours": "8 hours per shift, 6 days a week", "Shift & Overtime": "Rotating shifts; overtime paid at double rate",
		"Leaves per Year": "Annual 14, Casual 10, Sick 16 (half pay)", "EOBI & Social Security": "Registered with EOBI and PESSI",
		"Notice Period": "1 month or one month's wages"},
	"Office Staff Offer": {"Date of Joining": "As agreed", "Gross Salary (monthly)": "Rs. ____", "Probationary Period": "3 months",
		"Working Hours": "9:00 am – 6:00 pm, Monday – Saturday", "Leaves per Year": "Annual 14, Casual 10, Sick 16 (half pay)",
		"Employee Benefits": "Medical, EOBI, PESSI", "Notice Period": "1 month", "Reporting To": "Department head"},
	"Management Offer": {"Date of Joining": "As agreed", "Annual Salary": "Rs. ____", "Probationary Period": "6 months",
		"Employee Benefits": "Medical for family, fuel, mobile, annual bonus", "Leaves per Year": "Annual 14, Casual 10, Sick 16",
		"Notice Period": "2 months", "Reporting To": "Chief Executive"},
}
APPOINTMENT_LETTERS = {
	"Factory Worker Appointment Letter": (
		"<p>Dear {{ applicant_name }},</p><p>With reference to your application and interview, you are appointed as "
		"<b>{{ designation }}</b> on the following terms:</p><ol>"
		"<li>You will be on probation for three months, after which your services may be confirmed.</li>"
		"<li>Your wages will be paid as per the company wage scale and never below the minimum wage notified by the Government of the Punjab.</li>"
		"<li>Your working hours, shifts, leave and holidays are governed by the Factories Act 1934 and the Standing Orders.</li>"
		"<li>You will be registered with EOBI and the Punjab Employees Social Security Institution.</li>"
		"<li>Either party may end the employment with one month's notice or one month's wages in lieu.</li></ol>"
		"<p>Please sign the duplicate copy as your acceptance.</p><p>For {{ company }}<br>HR Manager</p>"),
	"Staff Appointment Letter": (
		"<p>Dear {{ applicant_name }},</p><p>We are pleased to appoint you as <b>{{ designation }}</b>. Your appointment is subject to:</p><ol>"
		"<li>A probation period of three months.</li><li>Salary and benefits as per the offer letter.</li>"
		"<li>Confidentiality of company information during and after employment.</li>"
		"<li>The company's rules and policies as amended from time to time.</li>"
		"<li>One month's notice (or salary in lieu) from either side.</li></ol>"
		"<p>We welcome you to the team.</p><p>For {{ company }}<br>HR Manager</p>"),
}
TRAININGS = {
	"New Employee Induction": "Company rules, attendance, leave, pay, grievance procedure and the Standing Orders.",
	"Fire Safety & Evacuation": "Fire classes, extinguishers, alarms, assembly points and evacuation drill.",
	"Machine Safety & Lock-out": "Guards, emergency stops, lock-out / tag-out and safe cleaning of running machines.",
	"Chemical Handling": "Dyes and chemicals: MSDS, PPE, storage, spills and first aid.",
	"Quality: 4-Point Inspection": "Fabric defects, the 4-point system, grading and reporting.",
	"First Aid": "Basic first aid, burns, cuts and calling for help.",
}


def recruitment():
	for s, d in SKILLS.items():
		_ensure("Skill", s, {"skill_name": s, "description": d}, name_field="skill_name")
	for name, skills in INTERVIEWS.items():
		_ensure("Interview Type", name, {"interview_type_name": name, "name": name, "description": f"{name} — skills to rate",
			"expected_skill_set": [{"skill": frappe.db.get_value("Skill", {"skill_name": s}, "name"), "description": SKILLS[s]} for s in skills]})
	for t in OFFER_TERMS:
		_ensure("Offer Term", t, {"offer_term": t}, name_field="offer_term")
	for title, terms in OFFER_TEMPLATES.items():
		_ensure("Job Offer Term Template", title, {"title": title,
			"offer_terms": [{"offer_term": frappe.db.get_value("Offer Term", {"offer_term": k}, "name") or k, "value": v} for k, v in terms.items()]},
			name_field="title")
	for name, body in APPOINTMENT_LETTERS.items():
		_ensure("Appointment Letter Template", name, {"template_name": name, "letter_body": body, "is_default": 0}, name_field="template_name")
	company = _company()
	for name, description in TRAININGS.items():
		_ensure("Training Program", name, {"training_program": name, "description": description, "company": company,
			"status": "Scheduled"}, name_field="training_program")


# ---------------------------------------------------------------------------------------------- payroll

NEW_COMPONENTS = [  # name, abbr, type, extra
	("Attendance Bonus", "ATB", "Earning", {"is_tax_applicable": 1, "description": "Full-month attendance with no late coming"}),
	("Production Incentive", "PI", "Earning", {"is_tax_applicable": 1, "description": "Paid on output above the target"}),
	("Night Shift Allowance", "NSA", "Earning", {"is_tax_applicable": 1, "depends_on_payment_days": 1}),
	("Festival Bonus", "FB", "Earning", {"is_tax_applicable": 1, "description": "Eid bonus"}),
	("Fuel Allowance", "FUEL", "Earning", {"is_tax_applicable": 1}),
	("Mobile Allowance", "MOB", "Earning", {"is_tax_applicable": 1}),
	("Medical Reimbursement", "MR", "Earning", {"is_tax_applicable": 0, "is_flexible_benefit": 1, "max_benefit_amount": 60000,
		"description": "Flexible benefit: medical bills reimbursed against claims (exempt under the Second Schedule)"}),
	("Late Coming Deduction", "LCD", "Deduction", {"description": "Deduction for repeated late arrivals per company policy"}),
	("Fine / Penalty", "FINE", "Deduction", {"description": "Fines under the Payment of Wages Act (credited to the welfare fund)"}),
	("Uniform & PPE Recovery", "UNI", "Deduction", {}),
	("Mobile Phone Recovery", "MPR", "Deduction", {}),
	("Zakat", "ZKT", "Deduction", {"is_tax_applicable": 1, "description": "Deducted on request; reduces taxable income (s. 60)"}),
	("EOBI (Employer)", "EOBIE", "Earning", {"statistical_component": 1, "description": "Employer's 5% of the minimum wage — for costing only"}),
	("PESSI (Employer)", "PESSI", "Earning", {"statistical_component": 1, "description": "Employer's 6% social security — for costing only"}),
]
# FBR: all salary is taxable except the medical allowance up to 10% of basic (Second Schedule, cl. 139).
TAXABLE = ["Basic", "Arrear", "Overtime", "Meal Allowance", "Medical Allowance", "House Rent Allowance", "Conveyance Allowance",
	"Utilities Allowance", "Other Allowance", "Leave Encashment"]
NOT_TAX = ["Medical Allowance (Exempt)", "Loan Recovery", "Advance Recovery"]

# Salaried persons, tax year 2025-26 (Finance Act 2025, First Schedule Part I Div. I).
PK_SLABS = [(0, 600000, 0), (600000, 1200000, 1), (1200000, 2200000, 11), (2200000, 3200000, 23), (3200000, 4100000, 30), (4100000, 0, 35)]
EXEMPTIONS = {
	"Exempt Allowances (Second Schedule)": (0, {"Medical Allowance up to 10% of Basic": 0, "Medical Reimbursement (actual bills)": 0}),
	"Deductible Allowances (Part I)": (0, {"Zakat paid (s. 60)": 0, "Workers' Welfare Fund paid (s. 60A)": 0,
		"Workers' Participation Fund paid (s. 60B)": 0, "Children's education fee — 5%, income under Rs 1.5 m (s. 60D)": 0}),
	"Tax Credits (Part X)": (0, {"Charitable donations (s. 61)": 0, "Voluntary pension scheme contribution (s. 63)": 0,
		"Health insurance premium (s. 62A)": 0}),
}


def payroll():
	company = _company()
	for name, abbr, typ, extra in NEW_COMPONENTS:
		if not frappe.db.exists("Salary Component", name):
			doc = frappe.get_doc({"doctype": "Salary Component", "salary_component": name, "salary_component_abbr": abbr, "type": typ, **extra})
			doc.flags.ignore_permissions = True
			doc.insert()
	for name in TAXABLE:
		if frappe.db.exists("Salary Component", name):
			frappe.db.set_value("Salary Component", name, "is_tax_applicable", 1)
	for name in NOT_TAX:
		if frappe.db.exists("Salary Component", name):
			frappe.db.set_value("Salary Component", name, "is_tax_applicable", 0)
	if frappe.db.exists("Salary Component", "Income Tax"):
		frappe.db.set_value("Salary Component", "Income Tax", {"variable_based_on_taxable_salary": 1, "is_income_tax_component": 1,
			"is_tax_applicable": 0, "depends_on_payment_days": 0})

	slab_name = "Pakistan Salaried 2025-26"
	if not frappe.db.exists("Income Tax Slab", slab_name):
		slab = frappe.get_doc({"doctype": "Income Tax Slab", "name": slab_name, "effective_from": "2025-07-01", "currency": "PKR",
			"company": company, "allow_tax_exemption": 1, "standard_tax_exemption_amount": 0,
			"slabs": [{"from_amount": f, "to_amount": t, "percent_deduction": p} for f, t, p in PK_SLABS],
			"other_taxes_and_charges": [{"description": "Surcharge 9% of tax (taxable income above Rs 10 million)", "percent": 9, "min_taxable_income": 10000000}]})
		slab.flags.ignore_permissions = True
		slab.insert(set_name=slab_name)
		slab.submit()

	for cat, (max_amount, subs) in EXEMPTIONS.items():
		_ensure("Employee Tax Exemption Category", cat, {"name": cat, "max_amount": max_amount, "is_active": 1})
		for sub, sub_max in subs.items():
			_ensure("Employee Tax Exemption Sub Category", sub, {"name": sub, "exemption_category": cat, "max_amount": sub_max, "is_active": 1})


def run():
	out = {}
	for step in (email_templates, performance, lifecycle, recruitment, payroll):
		step()
		frappe.db.commit()
		out[step.__name__] = "ok"
	return out
