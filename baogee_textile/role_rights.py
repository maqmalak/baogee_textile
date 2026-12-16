"""Rights the HR Manager role needs on this site, applied on install and every migrate (Custom DocPerm, so they show in
Role Permissions Manager and survive HRMS updates). Only switches rights ON; nothing is taken away.

  bench --site <site> execute baogee_textile.role_rights.apply
"""
import frappe
from frappe.permissions import add_permission, update_permission_property

FULL = ("read", "write", "create", "delete", "submit", "cancel", "amend", "import", "export", "report", "print", "email", "share")

RIGHTS = {
	"HR Manager": {
		"Data Import": ("read", "write", "create", "delete"),  # Data Import tool (desk /desk/data-import, React /hr/data-import)
		"Data Import Log": ("read",),                           # the import's row-by-row log
		"Employee Advance": FULL,                               # salary advances and staff loans
		"Additional Salary": FULL,                              # loan / advance recovery instalments
		"Attendance": FULL,
		"Employee Checkin": ("read", "write", "create", "delete", "import", "export", "report"),
	},
}


def apply():
	changed = []
	for role, doctypes in RIGHTS.items():
		if not frappe.db.exists("Role", role):
			continue
		for doctype, ptypes in doctypes.items():
			meta = frappe.get_meta(doctype)
			submittable = meta.is_submittable
			row = frappe.db.get_value("Custom DocPerm", {"parent": doctype, "role": role, "permlevel": 0, "if_owner": 0}, ["name", *ptypes], as_dict=True) \
				if frappe.db.exists("Custom DocPerm", {"parent": doctype}) else None
			if not row:
				add_permission(doctype, role, 0, "read")
				row = frappe._dict()
			for p in ptypes:
				if p in ("submit", "cancel", "amend") and not submittable:
					continue
				if p == "import" and not meta.allow_import:
					continue
				if not row.get(p):
					update_permission_property(doctype, role, 0, p, 1, validate=False)
					changed.append(f"{role} · {doctype} · {p}")
			frappe.clear_cache(doctype=doctype)
	frappe.db.commit()
	return changed
