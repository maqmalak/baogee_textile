"""Helpers for the React leave application page (pages/HR/LeaveApplicationFormPage.tsx): one call gives the employee,
leave balances, the days the request counts, holidays in the range, clashes and who else in the department is away."""

import frappe
from frappe import _
from frappe.utils import add_days, cint, date_diff, flt, getdate, today

APPROVER_ROLES = ("Leave Approver", "HR Manager")


def _approvers() -> list:
	users = frappe.get_all("Has Role", filters={"role": ("in", APPROVER_ROLES), "parenttype": "User"}, pluck="parent", distinct=True)
	rows = frappe.get_all("User", filters={"name": ("in", users or [""]), "enabled": 1, "user_type": "System User"},
		fields=["name", "full_name"], order_by="full_name asc")
	return [{"value": r.name, "label": r.full_name or r.name} for r in rows]


def _holidays(employee, f, t):
	from erpnext.setup.doctype.employee.employee import get_holiday_list_for_employee

	hl = get_holiday_list_for_employee(employee, raise_exception=False)
	if not hl:
		return None, []
	rows = frappe.get_all("Holiday", filters={"parent": hl, "holiday_date": ("between", [f, t])},
		fields=["holiday_date", "description", "weekly_off"], order_by="holiday_date asc")
	for r in rows:
		r.description = frappe.utils.strip_html(r.description or "")
	return hl, rows


@frappe.whitelist()
def leave_context(employee: str | None = None, from_date: str | None = None, to_date: str | None = None, leave_type: str | None = None,
	half_day: int | str = 0, half_day_date: str | None = None, name: str | None = None) -> dict:
	frappe.has_permission("Leave Application", "read", throw=True)
	out = {"approvers": _approvers(), "mandatory_approver": cint(frappe.db.get_single_value("HR Settings", "leave_approver_mandatory_in_leave_application")),
		"leave_types": frappe.get_all("Leave Type", fields=["name", "is_lwp", "include_holiday", "max_continuous_days_allowed", "allow_negative",
			"is_optional_leave", "is_compensatory"], order_by="name asc"), "warnings": []}
	if not employee:
		return out
	frappe.has_permission("Employee", "read", employee, throw=True)
	from hrms.hr.doctype.leave_application.leave_application import get_leave_approver, get_leave_details, get_number_of_leave_days

	e = frappe.db.get_value("Employee", employee, ["name", "employee_name", "department", "designation", "branch", "image", "company",
		"date_of_joining", "relieving_date", "status", "attendance_device_id", "mm_urdu_name"], as_dict=True) or {}
	out["employee"] = e
	out["leave_approver"] = get_leave_approver(employee)
	ref = from_date or today()
	try:
		out["balances"] = get_leave_details(employee, ref).get("leave_allocation") or {}
	except Exception:
		out["balances"] = {}
	warn = out["warnings"]
	types = {t.name: t for t in out["leave_types"]}

	if from_date and to_date:
		f, t = getdate(from_date), getdate(to_date)
		out["calendar_days"] = max(0, date_diff(t, f) + 1)
		hl, hols = _holidays(employee, f, t)
		out["holiday_list"], out["holidays"] = hl, hols
		if t < f:
			warn.append({"level": "error", "text": _("To Date is before From Date.")})
		elif leave_type:
			out["days"] = flt(get_number_of_leave_days(employee, leave_type, f, t, half_day, half_day_date))
			lt = types.get(leave_type) or {}
			bal = out["balances"].get(leave_type)
			if not lt.get("is_lwp"):
				if not bal:
					warn.append({"level": "error", "text": _("No {0} is allocated to this employee for these dates. Allocate it first, or use Leave Without Pay.").format(leave_type)})
				elif out["days"] > flt(bal["remaining_leaves"]) and not lt.get("allow_negative"):
					warn.append({"level": "error", "text": _("Only {0} day(s) of {1} left; this request needs {2}.").format(flt(bal["remaining_leaves"]), leave_type, out["days"])})
			if cint(lt.get("max_continuous_days_allowed")) and out["days"] > cint(lt["max_continuous_days_allowed"]):
				warn.append({"level": "error", "text": _("{0} allows at most {1} days in a row.").format(leave_type, lt["max_continuous_days_allowed"])})
			if hols and lt.get("include_holiday"):
				warn.append({"level": "info", "text": _("{0} counts holidays, so the {1} holiday(s) in the range are included.").format(leave_type, len(hols))})
		if e.get("date_of_joining") and f < getdate(e["date_of_joining"]):
			warn.append({"level": "error", "text": _("Starts before the employee joined ({0}).").format(frappe.format(e["date_of_joining"], "Date"))})
		if e.get("relieving_date") and t > getdate(e["relieving_date"]):
			warn.append({"level": "error", "text": _("Ends after the relieving date ({0}).").format(frappe.format(e["relieving_date"], "Date"))})

		args = {"emp": employee, "f": f, "t": t, "name": name or ""}
		out["overlaps"] = frappe.db.sql("""select name, leave_type, from_date, to_date, total_leave_days, status from `tabLeave Application`
			where employee=%(emp)s and docstatus<2 and status in ('Open','Approved') and name!=%(name)s and from_date<=%(t)s and to_date>=%(f)s""", args, as_dict=True)
		for o in out["overlaps"]:
			warn.append({"level": "error", "text": _("Overlaps {0} ({1}, {2}).").format(o.name, o.leave_type, o.status)})
		out["attendance"] = frappe.db.sql("""select name, attendance_date, status, in_time, out_time from tabAttendance
			where employee=%(emp)s and docstatus=1 and attendance_date between %(f)s and %(t)s order by attendance_date""", args, as_dict=True)
		worked = [a for a in out["attendance"] if a.status in ("Present", "Work From Home")]
		if worked:
			warn.append({"level": "warn", "text": _("Attendance already shows {0} working day(s) in this range.").format(len(worked))})
		out["team_away"] = []
		if e.get("department"):
			args["dept"] = e["department"]
			out["team_away"] = frappe.db.sql("""select la.name, la.employee, la.employee_name, la.leave_type, la.from_date, la.to_date, la.status, x.image, x.designation
				from `tabLeave Application` la join tabEmployee x on x.name=la.employee
				where x.department=%(dept)s and la.employee!=%(emp)s and la.docstatus<2 and la.status in ('Open','Approved')
				and la.from_date<=%(t)s and la.to_date>=%(f)s order by la.from_date limit 30""", args, as_dict=True)
			out["department_size"] = frappe.db.count("Employee", {"department": e["department"], "status": "Active"})

	out["history"] = frappe.get_all("Leave Application", filters={"employee": employee, "docstatus": ("<", 2), "name": ("!=", name or "")},
		fields=["name", "leave_type", "from_date", "to_date", "total_leave_days", "status", "docstatus"], order_by="from_date desc", limit=8)
	year_start = getdate(ref).replace(month=1, day=1)
	out["taken_this_year"] = flt(frappe.db.sql("""select sum(total_leave_days) from `tabLeave Application` where employee=%s and status='Approved'
		and docstatus=1 and from_date>=%s""", (employee, year_start))[0][0])
	return out


@frappe.whitelist(methods=["POST"])
def decide(name: str, status: str) -> dict:
	"""Approve or reject an open application: set the status and submit, as HRMS closes a leave application."""
	if status not in ("Approved", "Rejected"):
		frappe.throw(_("Status must be Approved or Rejected"))
	doc = frappe.get_doc("Leave Application", name)
	if doc.docstatus != 0:
		frappe.throw(_("{0} is already {1}").format(name, doc.status))
	doc.status = status
	doc.submit()
	return {"name": doc.name, "status": doc.status, "docstatus": doc.docstatus}
