"""Employee grades (by designation) and employee groups (by department) for a textile processing mill.

  bench --site baogee execute baogee_textile.org_setup.run            # grades + groups, fill empty grades
  bench --site baogee execute baogee_textile.org_setup.run --kwargs "{'overwrite': 1}"   # also re-grade everyone

Grades follow the usual Pakistani mill ladder: management, officers, supervisors, skilled, clerical, semi-skilled,
unskilled and daily wage. Employees whose designation matches no rule are graded by their employment type
(daily wager → G-8, otherwise G-6). Groups are rebuilt from the department rules each run (only the groups
listed here; any group HR makes by hand is left alone).
"""
import re

import frappe

GRADES = [  # name, description, designation patterns (regex, matched upper-case)
	("G-1 Management", "Heads, managers and C-level", [r"CHIEF", r"GENERAL MANAGER", r"^(?!ASSISTANT TAX).*\bMANAGER\b", r"H\.?O\.?D", r"PPC HEAD", r"^HEAD$"]),
	("G-2 Officers & Professionals", "Engineers, senior designers, specialists", [r"ENGINEER", r"SENIOR (PRODU?C?TION )?DESIGNER", r"PRODUCTION DESIGNER", r"ASSISTANT TAX MANAGER", r"SENIOR ELECTRIC"]),
	("G-3 Supervisory", "Supervisors, in-charges, foremen, masters", [r"SUPERVISOR", r"INCHARGE", r"FORE ?MAN", r"HEAD (MAN|OPERATOR)", r"MASTER", r"TIME KEEPER"]),
	("G-4 Skilled", "Machine operators, designers, technicians, colour men", [r"\bOPERATOR\b", r"DESIGNER", r"FITTER", r"ELECTRIC", r"COLOU?R ?MAN", r"MACHINE MAN", r"JIGGER", r"KIER MAN",
		r"TURNER", r"MAC?HANIC", r"TECHNICIAN", r"REVINDER|REWINDER", r"DRIVER", r"GRANDER|GRINDER", r"EXPOSER", r"DEVELPOR|DEVELOPER", r"SAMPLING", r"TOUCHING", r"MARKA", r"S[AI]LAI", r"APRINTUS", r"CHECKER"]),
	("G-5 Clerical & Office", "Office, accounts, purchase, admin assistants", [r"ACCOUNTS", r"CASHIER", r"MUNSHI", r"PERSONAL ASSISTANT", r"PURCHASER", r"ADMIN", r"E INVOICING", r"TEX ASSIST", r"RECOVERY",
		r"EOBI", r"CITY GOVT", r"RTO", r"LABOUR DEPTT", r"CIVIL DEFENCE", r"CANAL"]),
	("G-6 Semi-skilled", "Assistants and helpers on machines", [r"^ASSISTANT$", r"ASSISTANT OPERATOR", r"LOADER", r"FAN MAN", r"MANDI"]),
	("G-7 Unskilled & Services", "Helpers, guards, office boys, cleaning, mosque", [r"HELPER", r"SECURITY", r"OFFICE BOY", r"PESSI", r"IMAM", r"BOILER CONTRACTOR"]),
	("G-8 Daily Wage", "Daily-wage workers", [r"DAILY WAGER"]),
]
# Order matters: the first grade whose pattern matches wins (e.g. ASSISTANT OPERATOR is G-6, not G-4).
ORDER = ["G-1 Management", "G-2 Officers & Professionals", "G-6 Semi-skilled", "G-3 Supervisory", "G-5 Clerical & Office",
	"G-4 Skilled", "G-7 Unskilled & Services", "G-8 Daily Wage"]

GROUPS = [  # name, department patterns
	("Management & Office", [r"ACCOUNTS", r"OFFICE STAFF", r"GENERAL STAFF", r"MONTHLY DEPARTMENT", r"INFORMATION TECHNOLOGY", r"PPC", r"SETTLEMENTS",
		r"MATCHING AND MANAGEMENT", r"LABORTORY"]),
	("Dyeing & Processing", [r"KIER", r"MERCEIRIZING", r"SINGEING", r"JIGGER", r"JET MACHINE", r"WEINCH", r"STENTER", r"AGER", r"CALENDER", r"DRYING NO.*\(DRYING\)",
		r"SANFORIZING", r"SUPER 1", r"FELT", r"BUZAR", r"ROLLING", r"KUPPAH", r"GAZI", r"SHIKANJA", r"VISITOR \(STEAMING\)"]),
	("Printing (Digital & Rotary)", [r"DIGITAL(?! PACKING)", r"THUNDER", r"SUBLIMATION", r"HEAT TRANSFER", r"ROTARY", r"LOCAL PRINTING", r"PATTI TIKKA"]),
	("Finishing, Checking & Packing", [r"FINISHING", r"FOLDING", r"PACKING", r"MENDING", r"CHECKERS", r"CUT PIECE", r"GREY", r"SALAI"]),
	("Engineering & Utilities", [r"MECHANICAL", r"ELECTRIC", r"BOILER", r"GENERATOR", r"COMPRESSOR", r"RO PLANT", r"CONSTRUCTION"]),
	("Security & General Services", [r"SECURITY", r"CLEANING", r"GENERAL DEPARTMENT", r"VISITOR \(GENERAL\)", r"CONTRACTORS"]),
]


def _match(text, patterns):
	t = (text or "").upper()
	return any(re.search(p, t) for p in patterns)


def grade_for(designation, employment_type=None):
	rules = {g[0]: g[2] for g in GRADES}
	for name in ORDER:
		if _match(designation, rules[name]):
			return name
	return "G-8 Daily Wage" if (employment_type or "").lower().startswith("daily") else "G-6 Semi-skilled"


def group_for(department):
	for name, patterns in GROUPS:
		if _match(department, patterns):
			return name
	return None


def run(overwrite: int = 0):
	for name, description, _ in GRADES:
		if not frappe.db.exists("Employee Grade", name):
			frappe.get_doc({"doctype": "Employee Grade"}).insert(ignore_permissions=True, set_name=name)
	emps = frappe.get_all("Employee", {"status": "Active"}, ["name", "employee_name", "user_id", "designation", "employment_type", "department", "grade"])
	graded, by_grade = 0, {}
	for e in emps:
		g = grade_for(e.designation, e.employment_type)
		by_grade[g] = by_grade.get(g, 0) + 1
		if e.grade and not int(overwrite):
			continue
		if e.grade != g:
			frappe.db.set_value("Employee", e.name, "grade", g, update_modified=False)
			graded += 1

	by_group, ungrouped = {}, []
	members = {name: [] for name, _ in GROUPS}
	for e in emps:
		grp = group_for(e.department)
		if grp:
			members[grp].append(e)
			by_group[grp] = by_group.get(grp, 0) + 1
		else:
			ungrouped.append(e.department or "(no department)")
	for name, rows in members.items():
		doc = frappe.get_doc("Employee Group", name) if frappe.db.exists("Employee Group", name) else frappe.get_doc({"doctype": "Employee Group", "employee_group_name": name})
		doc.set("employee_list", [{"employee": e.name, "employee_name": e.employee_name, "user_id": e.user_id} for e in rows])
		doc.flags.ignore_permissions = True
		doc.save()
	frappe.db.commit()
	return {"grades_set": graded, "by_grade": by_grade, "by_group": by_group, "not_in_a_group": len(ungrouped),
		"ungrouped_departments": sorted(set(ungrouped))}
