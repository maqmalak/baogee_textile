"""Drop Employee.mm_qualification and Employee.mm_experience (old HR site text fields).

Their values move to the Employee's built-in tables, copied as written:
- Qualification → Educational Qualification (Employee Education.qualification)
- Experience → Previous Work Experience (Employee External Work History.total_experience)
"""
import frappe

from baogee_textile.employee_profile import add_profile_rows

FIELDS = ("mm_qualification", "mm_experience")


def execute():
	cols = frappe.db.get_table_columns("Employee")
	present = [f for f in FIELDS if f in cols]
	if present:
		sel = ", ".join(f if f in cols else f"null {f}" for f in FIELDS)
		where = " or ".join(f"ifnull({f}, '') != ''" for f in present)
		for e in frappe.db.sql(f"select name, {sel} from tabEmployee where {where}", as_dict=True):
			add_profile_rows(e.name, e.mm_qualification, e.mm_experience)

	# Old Site Remarks sat after Experience; keep it in the Old HR Site group
	frappe.db.set_value("Custom Field", {"dt": "Employee", "insert_after": ["in", FIELDS]}, "insert_after", "mm_import_remarks")
	for field in FIELDS:
		if frappe.db.exists("Custom Field", f"Employee-{field}"):
			frappe.delete_doc("Custom Field", f"Employee-{field}", ignore_permissions=True, force=True)
		if field in frappe.db.get_table_columns("Employee"):
			frappe.db.sql_ddl(f"alter table tabEmployee drop column `{field}`")
	frappe.clear_cache(doctype="Employee")
