"""HR letters & prints for the React "Letters & Prints" page: the company's BGT print formats (module Baogee
Textile, templates in templates/print) and the documents each one can print."""
import frappe
from frappe import _

# what to show for a document in the picker: label fields and an optional extra filter
DOC_LABEL = {
	"Job Offer": (["applicant_name", "designation", "status"], {}),
	"Appointment Letter": (["applicant_name", "appointment_date"], {}),
	"Interview": (["job_applicant", "interview_type", "scheduled_on", "status"], {}),
	"Job Applicant": (["applicant_name", "designation", "status"], {}),
	"Job Requisition": (["designation", "no_of_positions", "status"], {}),
	"Employee": (["employee_name", "designation", "department"], {"status": ("in", ["Active", "Left"])}),
	"Employee Promotion": (["employee_name", "promotion_date"], {}),
	"Employee Transfer": (["employee_name", "transfer_date"], {}),
	"Leave Application": (["employee_name", "leave_type", "from_date", "status"], {}),
	"Salary Slip": (["employee_name", "start_date", "net_pay"], {"docstatus": ("<", 2)}),
	"Employee Separation": (["employee_name", "boarding_begins_on"], {}),
}
GROUPS = {
	"Recruitment": ["Job Requisition", "Interview", "Job Applicant", "Job Offer", "Appointment Letter"],
	"Employee": ["Employee", "Employee Promotion", "Employee Transfer", "Employee Separation"],
	"Leave & Pay": ["Leave Application", "Salary Slip"],
}


@frappe.whitelist()
def catalog() -> list:
	formats = frappe.get_all("Print Format", {"module": "Baogee Textile", "disabled": 0}, ["name", "doc_type"], order_by="name")
	out = []
	for group, doctypes in GROUPS.items():
		for dt in doctypes:
			if not frappe.has_permission(dt, "print"):
				continue
			n = frappe.db.count(dt, DOC_LABEL.get(dt, ([], {}))[1] or None)
			for f in formats:
				if f.doc_type == dt:
					out.append({"format": f.name, "doctype": dt, "group": group, "count": n})
	return out


@frappe.whitelist()
def documents(doctype: str, txt: str | None = None, limit: int = 40) -> list:
	if doctype not in DOC_LABEL:
		frappe.throw(_("Not a letter document type"))
	if not frappe.has_permission(doctype, "print"):
		frappe.throw(_("Not permitted"), frappe.PermissionError)
	fields, extra = DOC_LABEL[doctype]
	or_filters = None
	if txt:
		or_filters = [[doctype, "name", "like", f"%{txt}%"]] + [[doctype, f, "like", f"%{txt}%"] for f in fields[:1]]
	rows = frappe.get_list(doctype, filters=extra or None, or_filters=or_filters, fields=["name", *fields], order_by="modified desc",
		limit_page_length=min(int(limit), 100))
	for r in rows:
		r["label"] = " · ".join(str(r.get(f)) for f in fields if r.get(f) not in (None, ""))
	return rows


DEFAULTS = {
	"Job Offer": "BGT Offer Letter", "Appointment Letter": "BGT Appointment Letter", "Interview": "BGT Interview Call Letter",
	"Job Applicant": "BGT Application Status Letter", "Job Requisition": "BGT Manpower Requisition", "Employee Promotion": "BGT Promotion Letter",
	"Employee Transfer": "BGT Transfer Order", "Leave Application": "BGT Leave Application", "Salary Slip": "BGT Payslip",
	"Employee Separation": "BGT Clearance Form",
}


def set_default_formats():
	"""Make the BGT letters the default print format of their doctypes (desk and React). Run after migrate."""
	from frappe.custom.doctype.property_setter.property_setter import make_property_setter

	for dt, fmt in DEFAULTS.items():
		if frappe.db.exists("Print Format", fmt):
			make_property_setter(dt, None, "default_print_format", fmt, "Data", for_doctype=True, validate_fields_for_doctype=False)
	frappe.clear_cache()
	return DEFAULTS
