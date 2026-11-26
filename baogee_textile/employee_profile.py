"""Qualification and experience live in the Employee's built-in tables, not in custom fields:
- Educational Qualification section → `education` (Employee Education, `qualification`);
- Previous Work Experience section → `external_work_history` (Employee External Work History, `total_experience`).
"""
import frappe


def _has_row(employee: str, doctype: str, parentfield: str, field: str, value: str) -> bool:
	return bool(frappe.db.exists(doctype, {"parenttype": "Employee", "parent": employee, "parentfield": parentfield, field: value}))


def add_profile_rows(employee: str, qualification: str | None = None, experience: str | None = None) -> int:
	"""Append a qualification / experience row unless the same value is already there. Writes the child rows only,
	so the Employee's own validation (placeholder dates etc.) does not run. Returns rows added."""
	added = 0
	for value, doctype, parentfield, field in (
		(qualification, "Employee Education", "education", "qualification"),
		(experience, "Employee External Work History", "external_work_history", "total_experience"),
	):
		value = " ".join(str(value or "").split())
		if not value or _has_row(employee, doctype, parentfield, field, value):
			continue
		idx = (frappe.db.sql(f"select max(idx) from `tab{doctype}` where parent=%s and parentfield=%s", (employee, parentfield))[0][0] or 0) + 1
		frappe.get_doc({"doctype": doctype, "parenttype": "Employee", "parent": employee, "parentfield": parentfield,
			"idx": idx, field: value}).db_insert()
		added += 1
	return added
