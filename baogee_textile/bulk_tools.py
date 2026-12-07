"""React versions of the two HRMS bulk tools: Shift Assignment Tool and Bulk Salary Structure Assignment.

The desk tools are Single doctypes; here each call builds an unsaved tool document from the React form values and
reuses HRMS's own queries and create functions. Differences from the desk:
- runs are synchronous and small: the React page sends employees in batches and shows its own progress bar,
  so no background worker or realtime socket is needed;
- every failure comes back with its reason instead of only "check the Error Log".
"""

import json
import re

import frappe
from frappe import _
from frappe.utils import add_days, cint, flt, getdate

from hrms.hr.doctype.shift_assignment_tool.shift_assignment_tool import create_shift_assignment
from hrms.hr.utils import validate_bulk_tool_fields
from hrms.payroll.doctype.salary_structure.salary_structure import create_salary_structure_assignment

MAX_BATCH = 50
SHIFT_ACTIONS = ("Assign Shift", "Assign Shift Schedule", "Process Shift Requests")
SHIFT_FIELDS = ("action", "change_shift", "company", "shift_type", "shift_schedule", "status", "start_date", "end_date", "shift_location",
	"branch", "department", "designation", "grade", "employment_type", "shift_type_filter", "approver", "from_date", "to_date")
SSA_FIELDS = ("company", "salary_structure", "from_date", "income_tax_slab", "payroll_payable_account", "currency",
	"branch", "department", "designation", "grade", "employment_type")
# employee fields the "more filters" row builder may use, and the operators it may send
FILTER_FIELDS = ("employee", "employee_name", "gender", "date_of_joining", "default_shift", "holiday_list", "reports_to",
	"employment_type", "grade", "branch", "department", "designation")
OPERATORS = ("=", "!=", "like", "not like", ">", "<", ">=", "<=", "is")


def _load(value):
	return json.loads(value) if isinstance(value, str) else (value or {})


def _tool(doctype: str, values, allowed: tuple):
	if not frappe.has_permission(doctype, "write"):
		frappe.throw(_("You are not allowed to use the {0}.").format(_(doctype)), frappe.PermissionError)
	values = _load(values)
	doc = frappe.get_doc({"doctype": doctype, **{k: values.get(k) or None for k in allowed}})
	return doc


def _filters(extra) -> list:
	out = []
	for row in _load(extra) or []:
		if not isinstance(row, (list, tuple)) or len(row) != 3:
			continue
		field, op, value = row
		if field not in FILTER_FIELDS or op not in OPERATORS or value in (None, ""):
			continue
		if op in ("like", "not like") and "%" not in str(value):
			value = f"%{value}%"
		out.append(["Employee", field, op, value])
	return out


def _reason(e: Exception) -> str:
	msg = str(e) or e.__class__.__name__
	if not str(e):
		for m in frappe.message_log[-1:]:
			msg = m.get("message") if isinstance(m, dict) else str(m)
	frappe.clear_messages()
	return re.sub(r"<[^>]+>", "", msg).strip()[:300]


def _batch(items) -> list:
	items = _load(items) or []
	if not items:
		frappe.throw(_("Please select at least one employee to perform this action."), title=_("No Employees Selected"))
	if len(items) > MAX_BATCH:
		frappe.throw(_("Send at most {0} rows at a time.").format(MAX_BATCH))
	return items


def _run(items, key, fn) -> dict:
	"""Run fn(item) for each item inside its own savepoint; collect created documents and failure reasons."""
	success, failure = [], []
	for item in items:
		try:
			frappe.db.savepoint("bulk_tool_row")
			name = fn(item)
		except Exception as e:
			frappe.db.rollback(save_point="bulk_tool_row")
			failure.append({"employee": key(item), "error": _reason(e)})
		else:
			success.append({"employee": key(item), "doc": name})
	return {"success": success, "failure": failure}


# ---------------------------------------------------------------------------------------------- shift assignment


@frappe.whitelist(methods=["POST"])
def shift_employees(values, filters=None) -> list:
	"""Employees who can get the shift (or schedule), or the draft Shift Requests to approve / reject."""
	doc = _tool("Shift Assignment Tool", values, SHIFT_FIELDS)
	if doc.action not in SHIFT_ACTIONS:
		frappe.throw(_("Invalid Action"))
	if doc.action != "Process Shift Requests":
		if not doc.start_date:
			return []
		if doc.action == "Assign Shift" and not doc.shift_type:
			return []
		if doc.action == "Assign Shift Schedule" and not doc.shift_schedule:
			return []
	change = doc.action == "Assign Shift" and cint(doc.change_shift) and doc.status == "Active"
	status = doc.status
	if change:  # HRMS leaves out people who already have an active shift; changing shift needs them listed
		doc.status = "Inactive"
	rows = doc.get_employees(_filters(filters))
	doc.status = status
	if doc.action != "Process Shift Requests" and rows:
		current = _current_shifts([r.employee for r in rows], doc.start_date)
		for r in rows:
			r.current_shift, r.current_from, r.current_to = current.get(r.employee, (None, None, None))
	if doc.action == "Process Shift Requests":
		for r in rows:  # get_shift_requests prefixes the ID and adds a desk link; React wants plain values
			r.employee_name = r.employee_name.split(": ", 1)[-1]
			r.pop("shift_request", None)
	return rows


@frappe.whitelist(methods=["POST"])
def shift_assign(values, employees) -> dict:
	doc = _tool("Shift Assignment Tool", values, SHIFT_FIELDS)
	employees = _batch(employees)
	if doc.action == "Assign Shift":
		mandatory, doctype = ["shift_type"], "Shift Assignment"
	elif doc.action == "Assign Shift Schedule":
		mandatory, doctype = ["shift_schedule"], "Shift Schedule Assignment"
	else:
		frappe.throw(_("Invalid Action"))
	validate_bulk_tool_fields(doc, [*mandatory, "company", "start_date"], employees, "start_date", "end_date")
	if not frappe.has_permission(doctype, "create"):
		frappe.throw(_("You are not allowed to create {0}.").format(_(doctype)), frappe.PermissionError)

	# changing shift also works for a schedule: everyone here has an open-ended shift, which a schedule's
	# daily assignments would overlap
	change = doc.action in ("Assign Shift", "Assign Shift Schedule") and cint(doc.change_shift) and (doc.status or "Active") == "Active"

	def one(employee):
		if change:
			_end_current_shifts(employee, doc.start_date, doc.end_date)
		if doc.action == "Assign Shift Schedule":
			assignment = doc.create_shift_schedule_assignment(employee)
			assignment.create_shifts(doc.start_date, doc.end_date)
		else:
			assignment = create_shift_assignment(employee, doc.company, doc.shift_type, doc.start_date, doc.end_date,
				doc.status or "Active", doc.shift_location)
		return assignment.name

	return {"doctype": doctype, **_run(employees, lambda e: e, one)}


def _current_shifts(employees: list, on_date) -> dict:
	"""employee → (shift type, from, to) of the active shift assignment covering on_date."""
	rows = frappe.get_all("Shift Assignment",
		filters={"employee": ("in", employees), "docstatus": 1, "status": "Active", "start_date": ("<=", on_date)},
		or_filters=[["end_date", "is", "not set"], ["end_date", ">=", on_date]],
		fields=["employee", "shift_type", "start_date", "end_date"], order_by="start_date asc")
	return {r.employee: (r.shift_type, r.start_date, r.end_date) for r in rows}


def _end_current_shifts(employee: str, start_date, end_date=None):
	"""Changing shift: end each active assignment that overlaps the new one on the day before the new shift starts."""
	start = getdate(start_date)
	filters = {"employee": employee, "docstatus": 1, "status": "Active"}
	if end_date:
		filters["start_date"] = ("<=", end_date)
	for sa in frappe.get_all("Shift Assignment", filters=filters,
			or_filters=[["end_date", "is", "not set"], ["end_date", ">=", start]], fields=["name", "start_date", "shift_type"]):
		if getdate(sa.start_date) >= start:
			frappe.throw(_("Already on {0} from {1}: cancel or edit that assignment ({2}) first.").format(
				sa.shift_type, frappe.format(sa.start_date, "Date"), sa.name))
		doc = frappe.get_doc("Shift Assignment", sa.name)
		doc.end_date = add_days(start, -1)
		doc.save()


@frappe.whitelist(methods=["POST"])
def shift_process_requests(requests, status) -> dict:
	if status not in ("Approved", "Rejected"):
		frappe.throw(_("Status must be Approved or Rejected."))
	if not frappe.has_permission("Shift Assignment Tool", "write"):
		frappe.throw(_("You are not allowed to use the {0}.").format(_("Shift Assignment Tool")), frappe.PermissionError)
	requests = _batch(requests)

	def one(name):
		req = frappe.get_doc("Shift Request", name)
		req.status = status
		req.save()
		req.submit()
		return req.name

	names = {r: frappe.db.get_value("Shift Request", r, "employee") for r in requests}
	return {"doctype": "Shift Request", **_run(requests, lambda r: names.get(r) or r, one)}


# -------------------------------------------------------------------------------- salary structure assignment


@frappe.whitelist()
def structure_defaults(salary_structure: str, company: str | None = None) -> dict:
	"""Currency and company of the structure, the company's payroll payable account, and the tax slabs in that currency."""
	s = frappe.db.get_value("Salary Structure", salary_structure, ["currency", "company", "payroll_frequency"], as_dict=True)
	if not s:
		frappe.throw(_("Salary Structure {0} not found").format(salary_structure))
	company = company or s.company
	return {
		"currency": s.currency,
		"company": s.company,
		"payroll_frequency": s.payroll_frequency,
		"payroll_payable_account": frappe.get_cached_value("Company", company, "default_payroll_payable_account"),
		"income_tax_slabs": frappe.get_all("Income Tax Slab", {"currency": s.currency, "docstatus": 1, "disabled": 0},
			pluck="name", order_by="effective_from desc"),
	}


@frappe.whitelist(methods=["POST"])
def structure_employees(values, filters=None) -> list:
	"""Active employees without a submitted assignment on that From date, with their grade's default base pay."""
	doc = _tool("Bulk Salary Structure Assignment", values, SSA_FIELDS)
	if not (doc.company and doc.from_date):
		return []
	rows = doc.get_employees(_filters(filters))
	if rows:  # show what each person is on today, so HR sees what the new structure replaces
		current = {}
		for a in frappe.get_all("Salary Structure Assignment",
				filters={"employee": ("in", [r.employee for r in rows]), "docstatus": 1, "from_date": ("<=", doc.from_date)},
				fields=["employee", "salary_structure", "base", "from_date"], order_by="from_date asc"):
			current[a.employee] = a
		extra = {e.name: e for e in frappe.get_all("Employee", filters={"name": ("in", [r.employee for r in rows])},
			fields=["name", "department", "designation", "branch"])}
		for r in rows:
			c = current.get(r.employee)
			r.current_structure, r.current_base = (c.salary_structure, flt(c.base)) if c else (None, None)
			e = extra.get(r.employee) or {}
			r.department, r.designation, r.branch = e.get("department"), e.get("designation"), e.get("branch")
	return rows


@frappe.whitelist(methods=["POST"])
def structure_assign(values, employees) -> dict:
	doc = _tool("Bulk Salary Structure Assignment", values, SSA_FIELDS)
	employees = _batch(employees)
	validate_bulk_tool_fields(doc, ["salary_structure", "from_date", "company"], employees)
	if not frappe.has_permission("Salary Structure Assignment", "create"):
		frappe.throw(_("You are not allowed to create {0}.").format(_("Salary Structure Assignment")), frappe.PermissionError)
	if not doc.currency:
		doc.currency = frappe.db.get_value("Salary Structure", doc.salary_structure, "currency")
	getdate(doc.from_date)

	def one(row):
		return create_salary_structure_assignment(
			employee=row["employee"], salary_structure=doc.salary_structure, company=doc.company, currency=doc.currency,
			payroll_payable_account=doc.payroll_payable_account, from_date=doc.from_date,
			base=flt(row.get("base")), variable=flt(row.get("variable")), income_tax_slab=doc.income_tax_slab)

	return {"doctype": "Salary Structure Assignment", **_run(employees, lambda r: r.get("employee"), one)}


@frappe.whitelist()
def tool_options() -> dict:
	"""Small lists the two pages need for their drop-downs."""
	return {
		"allow_multiple_shifts": cint(frappe.db.get_single_value("HR Settings", "allow_multiple_shift_assignments")),
		"filter_fields": list(FILTER_FIELDS),
		"max_batch": MAX_BATCH,
	}


# ---------------------------------------------------------------------------------------------- employee attendance tool

ATT_FIELDS = ("company", "date", "branch", "department", "designation", "grade", "employment_type", "shift_filter",
	"status", "leave_type", "shift", "late_entry", "early_exit", "half_day_status")
ATT_STATUSES = ("Present", "Absent", "Half Day", "Work From Home", "On Leave")


def _att_values(values) -> frappe._dict:
	if not frappe.has_permission("Attendance", "create"):
		frappe.throw(_("You are not allowed to mark attendance."), frappe.PermissionError)
	v = _load(values)
	return frappe._dict({k: v.get(k) or None for k in ATT_FIELDS})


@frappe.whitelist(methods=["POST"])
def attendance_employees(values, filters=None) -> dict:
	"""For one day: active employees with no attendance yet (with their shift that day), the attendance already
	marked, and the half days from a leave application whose other half is still to be set (as in the HRMS tool)."""
	v = _att_values(values)
	if not v.date:
		return {"unmarked": [], "marked": [], "half_day": []}
	date = getdate(v.date)
	emp_filters = [["Employee", "status", "=", "Active"], ["Employee", "date_of_joining", "<=", date]]
	for f in ("company", "branch", "department", "designation", "grade", "employment_type"):
		if v[f]:
			emp_filters.append(["Employee", f, "=", v[f]])
	employees = frappe.get_list("Employee", filters=emp_filters + _filters(filters), limit_page_length=0, order_by="employee_name asc",
		fields=["name as employee", "employee_name", "branch", "department", "designation", "default_shift"])
	if not employees:
		return {"unmarked": [], "marked": [], "half_day": []}
	ids = [e.employee for e in employees]
	current = _current_shifts(ids, date)
	for e in employees:
		e.shift = (current.get(e.employee) or (e.default_shift,))[0]
	if v.shift_filter:
		employees = [e for e in employees if e.shift == v.shift_filter]
		ids = [e.employee for e in employees]

	marked = frappe.get_list("Attendance", limit_page_length=0, order_by="employee_name asc",
		filters={"attendance_date": date, "docstatus": ("<", 2), "employee": ("in", ids or [""])},
		fields=["name", "employee", "employee_name", "status", "docstatus", "shift", "leave_type", "in_time", "out_time",
			"working_hours", "late_entry", "early_exit", "half_day_status", "modify_half_day_status", "mm_reviewed",
			"mm_provisional", "_user_tags as tags"])
	half_day = [a for a in marked if a.docstatus == 1 and cint(a.modify_half_day_status) and a.leave_type]
	half_names = {a.name for a in half_day}
	done = {a.employee for a in marked}
	return {
		"unmarked": [e for e in employees if e.employee not in done],
		"marked": [a for a in marked if a.name not in half_names],
		"half_day": half_day,
	}


@frappe.whitelist(methods=["POST"])
def attendance_mark(values, employees) -> dict:
	"""Create and submit one Attendance per employee for the day. Unlike the HRMS tool, the leave type is kept for
	On Leave, a Half Day gets the other half's status, and with no shift chosen each person gets their own shift."""
	v = _att_values(values)
	if v.status not in ATT_STATUSES:
		frappe.throw(_("Choose a valid status."))
	if not v.date:
		frappe.throw(_("Choose the date."))
	if v.status == "On Leave" and not v.leave_type:
		frappe.throw(_("Choose the leave type for On Leave."))
	date = getdate(v.date)
	employees = _batch(employees)
	current = {} if v.shift else _current_shifts(employees, date)

	def mark(employee):
		shift = v.shift or (current.get(employee) or (frappe.db.get_value("Employee", employee, "default_shift"),))[0]
		doc = frappe.get_doc({
			"doctype": "Attendance", "employee": employee, "attendance_date": date, "status": v.status,
			"company": v.company or None, "shift": shift or None,
			"leave_type": v.leave_type if v.status in ("On Leave", "Half Day") else None,
			"half_day_status": (v.half_day_status or "Absent") if v.status == "Half Day" else None,
			"late_entry": cint(v.late_entry), "early_exit": cint(v.early_exit),
		})
		doc.insert()
		doc.submit()
		return doc.name

	return {"doctype": "Attendance", **_run(employees, lambda e: e, mark)}


@frappe.whitelist(methods=["POST"])
def attendance_half_day(values, records) -> dict:
	"""Half days from a leave application: set the status of the other half (Present / Absent), like the HRMS tool."""
	v = _att_values(values)
	status = v.half_day_status or "Present"
	if status not in ("Present", "Absent"):
		frappe.throw(_("Choose Present or Absent for the other half."))
	records = _batch(records)

	def update(name):
		a = frappe.get_doc("Attendance", name)
		if a.docstatus != 1 or not cint(a.modify_half_day_status):
			frappe.throw(_("{0} is not a half day waiting for its other half.").format(name))
		a.check_permission("write")
		frappe.db.set_value("Attendance", name, {"half_day_status": status, "modify_half_day_status": 0,
			"late_entry": cint(v.late_entry), "early_exit": cint(v.early_exit), **({"shift": v.shift} if v.shift else {})})
		return name

	key = lambda n: frappe.db.get_value("Attendance", n, "employee") or n  # noqa: E731
	return {"doctype": "Attendance", **_run(records, key, update)}


# ---------------------------------------------------------------------------------------------- leave control panel

LCP_FIELDS = ("company", "employment_type", "branch", "department", "designation", "employee_grade", "dates_based_on",
	"leave_period", "from_date", "to_date", "allocate_based_on_leave_policy", "leave_policy", "leave_type", "no_of_days",
	"carry_forward")


def _lcp(values):
	doc = _tool("Leave Control Panel", values, LCP_FIELDS)
	doc.allocate_based_on_leave_policy = cint(_load(values).get("allocate_based_on_leave_policy"))
	doc.carry_forward = cint(_load(values).get("carry_forward"))
	if doc.dates_based_on not in ("Leave Period", "Joining Date", "Custom Range"):
		doc.dates_based_on = "Leave Period"
	return doc


@frappe.whitelist()
def leave_defaults(company: str | None = None) -> dict:
	"""The latest active leave period of the company (the desk tool's default)."""
	doc = frappe.get_doc({"doctype": "Leave Control Panel", "company": company})
	period = doc.get_latest_leave_period()
	dates = frappe.db.get_value("Leave Period", period, ["from_date", "to_date"], as_dict=True) if period else None
	return {"leave_period": period, "from_date": dates and dates.from_date, "to_date": dates and dates.to_date}


@frappe.whitelist(methods=["POST"])
def leave_employees(values, filters=None) -> list:
	"""Active employees with no submitted allocation of the policy's (or the chosen) leave types in the period —
	the same list as the HRMS Leave Control Panel — plus their current leave policy."""
	doc = _lcp(values)
	if doc.allocate_based_on_leave_policy and not doc.leave_policy:
		return []
	if not doc.allocate_based_on_leave_policy and not doc.leave_type:
		return []
	rows = doc.get_employees(_filters(filters))
	if rows:
		ids = [r.name for r in rows]
		current = {}
		for a in frappe.get_all("Leave Policy Assignment", filters={"employee": ("in", ids), "docstatus": 1},
				fields=["employee", "leave_policy", "effective_from", "effective_to"], order_by="effective_from asc"):
			current[a.employee] = a
		from_date, to_date = doc.get_from_to_date()
		same = set()
		if doc.allocate_based_on_leave_policy:  # already on this policy in the period: assigning again would fail
			same = set(frappe.get_all("Leave Policy Assignment", pluck="employee", filters={
				"employee": ("in", ids), "docstatus": 1, "leave_policy": doc.leave_policy,
				"effective_to": (">=", from_date or "1900-01-01"), "effective_from": ("<=", to_date)}))
		for r in rows:
			a = current.get(r.name)
			r.current_policy, r.policy_from, r.policy_to = (a.leave_policy, a.effective_from, a.effective_to) if a else (None, None, None)
			r.already = 1 if r.name in same else 0
			r.pop("company", None)
	return rows


@frappe.whitelist(methods=["POST"])
def leave_allocate(values, employees) -> dict:
	"""Leave Policy Assignments (each creates its allocations) or plain Leave Allocations, one per employee, each
	with its own failure reason (the desk tool only says 'see the Error Log')."""
	doc = _lcp(values)
	employees = _batch(employees)
	doc.validate_fields(employees)
	from_date, to_date = doc.get_from_to_date()

	def policy(employee):
		a = frappe.new_doc("Leave Policy Assignment")
		a.employee = employee
		a.assignment_based_on = None if doc.dates_based_on == "Custom Range" else doc.dates_based_on
		a.leave_policy = doc.leave_policy
		a.effective_from = from_date or frappe.db.get_value("Employee", employee, "date_of_joining")
		a.effective_to = to_date
		a.leave_period = doc.leave_period if doc.dates_based_on == "Leave Period" else None
		a.carry_forward = cint(doc.carry_forward)
		a.save()
		a.submit()
		return a.name

	def allocation(employee):
		a = frappe.new_doc("Leave Allocation")
		a.employee = employee
		a.leave_type = doc.leave_type
		a.from_date = from_date or frappe.db.get_value("Employee", employee, "date_of_joining")
		a.to_date = to_date
		a.carry_forward = cint(doc.carry_forward)
		a.new_leaves_allocated = flt(doc.no_of_days)
		a.insert()
		a.submit()
		return a.name

	if doc.allocate_based_on_leave_policy:
		return {"doctype": "Leave Policy Assignment", **_run(employees, lambda e: e, policy)}
	return {"doctype": "Leave Allocation", **_run(employees, lambda e: e, allocation)}


# ---------------------------------------------------------------------------------------------- holiday list assignment
# HRMS has no bulk tool for this: one Holiday List Assignment per employee, from a date; an employee without one
# falls back to the company's assignment (hrms.utils.holiday_list.get_holiday_list_for_employee).

HLA_FIELDS = ("company", "holiday_list", "from_date", "branch", "department", "designation", "grade", "employment_type")


def _hla_values(values) -> frappe._dict:
	if not frappe.has_permission("Holiday List Assignment", "create"):
		frappe.throw(_("You are not allowed to create Holiday List Assignments."), frappe.PermissionError)
	v = _load(values)
	return frappe._dict({k: v.get(k) or None for k in HLA_FIELDS} | {"update_employee": cint(v.get("update_employee"))})


@frappe.whitelist()
def holiday_list_info(holiday_list: str) -> dict:
	hl = frappe.db.get_value("Holiday List", holiday_list, ["from_date", "to_date", "weekly_off"], as_dict=True) or {}
	rows = frappe.get_all("Holiday", filters={"parent": holiday_list}, fields=["weekly_off"], limit_page_length=0)
	return {**hl, "holidays": sum(1 for r in rows if not r.weekly_off), "weekly_offs": sum(1 for r in rows if r.weekly_off)}


@frappe.whitelist(methods=["POST"])
def holiday_employees(values, filters=None) -> list:
	"""Active employees with the holiday list that applies to them on the date (their own, or the company's)."""
	from hrms.utils.holiday_list import get_assigned_holiday_list

	v = _hla_values(values)
	if not v.holiday_list or not v.from_date:
		return []
	date = getdate(v.from_date)
	emp_filters = [["Employee", "status", "=", "Active"]]
	for f in ("company", "branch", "department", "designation", "grade", "employment_type"):
		if v[f]:
			emp_filters.append(["Employee", f, "=", v[f]])
	rows = frappe.get_list("Employee", filters=emp_filters + _filters(filters), limit_page_length=0, order_by="employee_name asc",
		fields=["name as employee", "employee_name", "company", "branch", "department", "designation", "holiday_list as employee_field"])
	if not rows:
		return []
	ids = [r.employee for r in rows]
	HLA = frappe.qb.DocType("Holiday List Assignment")
	own = {}
	for a in (frappe.qb.from_(HLA).select(HLA.assigned_to, HLA.holiday_list, HLA.from_date)
			.where((HLA.docstatus == 1) & (HLA.applicable_for == "Employee") & HLA.assigned_to.isin(ids) & (HLA.from_date <= date))
			.orderby(HLA.from_date).run(as_dict=True)):
		own[a.assigned_to] = a  # latest one on or before the date wins, as in HRMS
	same_day = set(frappe.get_all("Holiday List Assignment", pluck="assigned_to",
		filters={"assigned_to": ("in", ids), "from_date": date, "docstatus": 1}))
	company_list = {}
	for r in rows:
		a = own.get(r.employee)
		if a:
			r.current, r.current_from, r.source = a.holiday_list, a.from_date, "Employee"
		else:
			if r.company not in company_list:
				company_list[r.company] = get_assigned_holiday_list(r.company, date, as_dict=True) or {}
			c = company_list[r.company]
			r.current, r.current_from, r.source = c.get("holiday_list"), c.get("from_date"), "Company"
		r.same_day = 1 if r.employee in same_day else 0
		r.already = 1 if (a and a.holiday_list == v.holiday_list) else 0
	return rows


@frappe.whitelist(methods=["POST"])
def holiday_assign(values, employees) -> dict:
	"""One submitted Holiday List Assignment per employee from the date; optionally also the Employee's own field."""
	v = _hla_values(values)
	if not v.holiday_list or not v.from_date:
		frappe.throw(_("Choose the holiday list and the start date."))
	employees = _batch(employees)

	def assign(employee):
		doc = frappe.get_doc({"doctype": "Holiday List Assignment", "applicable_for": "Employee", "assigned_to": employee,
			"holiday_list": v.holiday_list, "from_date": v.from_date})
		doc.insert()
		doc.submit()
		if v.update_employee:
			frappe.db.set_value("Employee", employee, "holiday_list", v.holiday_list)
		return doc.name

	return {"doctype": "Holiday List Assignment", **_run(employees, lambda e: e, assign)}


@frappe.whitelist()
def holiday_lists_overview() -> list:
	"""Holiday List page: each list with its counts, next holiday and who uses it (company / employees / shifts)."""
	frappe.has_permission("Holiday List", "read", throw=True)
	today = getdate()
	lists = frappe.get_list("Holiday List", fields=["name", "from_date", "to_date", "total_holidays", "color", "country"],
		order_by="from_date desc, name asc", limit_page_length=0)
	if not lists:
		return []
	names = [l.name for l in lists]
	counts = {}
	for r in frappe.db.sql("""select parent, weekly_off, count(*) n, min(case when holiday_date >= %(t)s and weekly_off = 0
			then holiday_date end) nxt from `tabHoliday` where parenttype = 'Holiday List' and parent in %(p)s
			group by parent, weekly_off""", {"p": names, "t": today}, as_dict=True):
		c = counts.setdefault(r.parent, {"weekly_offs": 0, "holidays": 0, "next": None})
		c["weekly_offs" if r.weekly_off else "holidays"] = r.n
		if r.nxt:
			c["next"] = r.nxt
	nxt_desc = {}
	for l in lists:
		d = counts.get(l.name, {}).get("next")
		if d:
			nxt_desc[l.name] = frappe.db.get_value("Holiday", {"parent": l.name, "parenttype": "Holiday List", "holiday_date": d}, "description")
	days = {}
	for r in frappe.db.sql("""select parent, dayname(holiday_date) d, count(*) n from `tabHoliday` where parenttype = 'Holiday List'
			and parent in %(p)s and weekly_off = 1 group by parent, dayname(holiday_date)""", {"p": names}, as_dict=True):
		days.setdefault(r.parent, []).append(r.d)
	hla = {}
	for r in frappe.get_all("Holiday List Assignment", filters={"docstatus": 1, "holiday_list": ("in", names)},
			fields=["holiday_list", "applicable_for", "assigned_to"]):
		u = hla.setdefault(r.holiday_list, {"companies": set(), "employees": set()})
		u["companies" if r.applicable_for == "Company" else "employees"].add(r.assigned_to)
	shifts = {}
	for r in frappe.get_all("Shift Type", filters={"holiday_list": ("in", names)}, fields=["name", "holiday_list"]):
		shifts.setdefault(r.holiday_list, []).append(r.name)
	for l in lists:
		c = counts.get(l.name, {})
		u = hla.get(l.name, {"companies": set(), "employees": set()})
		l.update({
			"weekly_offs": c.get("weekly_offs", 0), "holidays": c.get("holidays", 0), "next_holiday": c.get("next"),
			"next_description": re.sub(r"<[^>]+>", "", nxt_desc.get(l.name) or "").strip(),
			"weekly_days": sorted(days.get(l.name, [])), "companies": sorted(u["companies"]), "employees": len(u["employees"]),
			"shifts": shifts.get(l.name, []), "current": bool(l.from_date and l.to_date and l.from_date <= today <= l.to_date),
		})
	return lists


# ---------------------------------------------------------------------------------------------- one employee, many days
# The desk's "Mark Attendance" dialog (Attendance list): one employee, a date range, every unmarked day. Here each day
# comes with its state (marked / holiday / punched / free) and each failure with its reason.

MAX_DAYS = 400


@frappe.whitelist()
def employee_days(employee: str, from_date: str, to_date: str) -> dict:
	from hrms.utils.holiday_list import get_holiday_dates_between_range

	frappe.has_permission("Employee", "read", employee, throw=True)
	emp = frappe.db.get_value("Employee", employee, ["employee_name", "date_of_joining", "relieving_date", "company",
		"department", "default_shift", "status"], as_dict=True)
	if not emp:
		frappe.throw(_("Employee {0} not found").format(employee))
	start = max(getdate(from_date), emp.date_of_joining or getdate(from_date))
	end = min(getdate(to_date), emp.relieving_date or getdate(to_date), getdate())
	days = []
	if start <= end:
		if (end - start).days > MAX_DAYS:
			frappe.throw(_("Choose at most {0} days.").format(MAX_DAYS))
		att = {str(a.attendance_date): a for a in frappe.get_all("Attendance", filters={"employee": employee,
			"attendance_date": ("between", [start, end]), "docstatus": ("!=", 2)},
			fields=["name", "attendance_date", "status", "docstatus", "leave_type", "in_time", "out_time", "working_hours", "mm_provisional"])}
		hol = {}
		try:
			hdates = set(str(d) for d in get_holiday_dates_between_range(employee, start, end, raise_exception_for_holiday_list=False))
		except Exception:
			hdates = set()
		if hdates:
			for h in frappe.db.sql("""select h.holiday_date, h.description, h.weekly_off from `tabHoliday` h
					where h.parenttype = 'Holiday List' and h.holiday_date in %(d)s and h.parent = %(l)s""",
					{"d": list(hdates), "l": _holiday_list_of(employee, end) or ""}, as_dict=True):
				hol[str(h.holiday_date)] = h
		punches = {str(r.d): r.n for r in frappe.db.sql("""select date(time) d, count(*) n from `tabEmployee Checkin`
				where employee = %s and time between %s and %s group by date(time)""", (employee, start, add_days(end, 1)), as_dict=True)}
		current = _current_shifts([employee], end).get(employee)
		d = start
		while d <= end:
			k = str(d)
			a, h = att.get(k), hol.get(k)
			days.append({
				"date": k, "punches": punches.get(k, 0),
				"attendance": a.name if a else None, "status": a.status if a else None, "docstatus": a.docstatus if a else None,
				"provisional": cint(a.mm_provisional) if a else 0, "leave_type": a.leave_type if a else None,
				"in_time": a.in_time if a else None, "out_time": a.out_time if a else None,
				"holiday": (re.sub(r"<[^>]+>", "", h.description or "").strip() or _("Holiday")) if h else ("Holiday" if k in hdates else None),
				"weekly_off": cint(h.weekly_off) if h else 0,
			})
			d = add_days(d, 1)
	return {"employee": employee, "employee_name": emp.employee_name, "company": emp.company, "department": emp.department,
		"date_of_joining": emp.date_of_joining, "relieving_date": emp.relieving_date, "status": emp.status,
		"shift": (current or (emp.default_shift,))[0], "from_date": start, "to_date": end, "days": days}


def _holiday_list_of(employee, on_date):
	from hrms.utils.holiday_list import get_holiday_list_for_employee
	try:
		return get_holiday_list_for_employee(employee, raise_exception=False, as_on=on_date)
	except TypeError:
		return get_holiday_list_for_employee(employee, raise_exception=False)


@frappe.whitelist(methods=["POST"])
def employee_mark_days(values, dates) -> dict:
	"""Create and submit one Attendance per chosen day for one employee (result rows are keyed by date)."""
	v = _att_values(values)
	employee = _load(values).get("employee")
	if not employee:
		frappe.throw(_("Choose the employee."))
	if v.status not in ATT_STATUSES:
		frappe.throw(_("Choose a valid status."))
	if v.status == "On Leave" and not v.leave_type:
		frappe.throw(_("Choose the leave type for On Leave."))
	dates = _batch(dates)
	company = frappe.db.get_value("Employee", employee, "company")
	default_shift = frappe.db.get_value("Employee", employee, "default_shift")

	def mark(date):
		existing = frappe.db.get_value("Attendance", {"employee": employee, "attendance_date": getdate(date), "docstatus": 1},
			["name", "status", "mm_provisional"], as_dict=True)
		if existing:
			return _change(existing, date)
		shift = v.shift or (_current_shifts([employee], getdate(date)).get(employee) or (default_shift,))[0]
		doc = frappe.get_doc({
			"doctype": "Attendance", "employee": employee, "attendance_date": getdate(date), "status": v.status,
			"company": company, "shift": shift or None,
			"leave_type": v.leave_type if v.status in ("On Leave", "Half Day") else None,
			"half_day_status": (v.half_day_status or "Absent") if v.status == "Half Day" else None,
			"late_entry": cint(v.late_entry), "early_exit": cint(v.early_exit),
		})
		doc.insert()
		doc.submit()
		return doc.name

	def _change(existing, date):
		"""A day already marked: cancel it and submit an amended copy with the new status (punch times kept)."""
		if cint(existing.mm_provisional):
			frappe.throw(_("Checked in today (provisional) — wait for the final attendance or open {0}.").format(existing.name))
		old = frappe.get_doc("Attendance", existing.name)
		if old.status == v.status and (v.status != "On Leave" or old.leave_type == v.leave_type):
			frappe.throw(_("Already {0} ({1}).").format(v.status, old.name))
		old.cancel()
		new = frappe.copy_doc(old)
		new.amended_from = old.name
		new.status = v.status
		new.leave_type = v.leave_type if v.status in ("On Leave", "Half Day") else None
		new.half_day_status = (v.half_day_status or "Absent") if v.status == "Half Day" else None
		new.modify_half_day_status = 0
		if v.shift:
			new.shift = v.shift
		new.late_entry, new.early_exit = cint(v.late_entry), cint(v.early_exit)
		if new.meta.has_field("mm_reviewed"):
			new.mm_reviewed = 1  # HR decided this day: no review tag
		new.insert()
		new.submit()
		new.add_comment("Info", _("Changed by HR: {0} → {1}").format(old.status, v.status))
		return new.name

	return {"doctype": "Attendance", **_run(dates, lambda d: str(d), mark)}


# ---------------------------------------------------------------------------------------------- tick register
# Many employees × many days (Attendance Tool, "Tick days" tab), for days the punch machines missed: a ticked day is
# Present, an unticked one Absent. Only the cells HR changed are sent back.

REGISTER_MAX_DAYS = 31
PRESENT_LIKE = ("Present", "Work From Home", "Half Day")


@frappe.whitelist(methods=["POST"])
def register_days(values, filters=None) -> dict:
	"""Active employees (same filters as the Mark tab) with their attendance for each day from_date..to_date."""
	from hrms.utils.holiday_list import get_holiday_dates_between_range

	v = _att_values(values)
	raw = _load(values)
	start, end = getdate(raw.get("from_date")), min(getdate(raw.get("to_date")), getdate())
	if start > end:
		return {"days": [], "employees": []}
	if (end - start).days >= REGISTER_MAX_DAYS:
		frappe.throw(_("Choose at most {0} days.").format(REGISTER_MAX_DAYS))
	days = []
	d = start
	while d <= end:
		days.append(str(d))
		d = add_days(d, 1)

	emp_filters = [["Employee", "status", "=", "Active"], ["Employee", "date_of_joining", "<=", end]]
	for f in ("company", "branch", "department", "designation", "grade", "employment_type"):
		if v[f]:
			emp_filters.append(["Employee", f, "=", v[f]])
	employees = frappe.get_list("Employee", filters=emp_filters + _filters(filters), limit_page_length=0, order_by="employee_name asc",
		fields=["name as employee", "employee_name", "department", "designation", "default_shift", "date_of_joining", "relieving_date"])
	if v.shift_filter:
		current = _current_shifts([e.employee for e in employees], end)
		employees = [e for e in employees if (current.get(e.employee) or (e.default_shift,))[0] == v.shift_filter]
	if not employees:
		return {"days": days, "employees": []}

	cells: dict = {}
	for a in frappe.get_all("Attendance", limit_page_length=0,
			filters={"attendance_date": ("between", [start, end]), "docstatus": ("<", 2), "employee": ("in", [e.employee for e in employees])},
			fields=["name", "employee", "attendance_date", "status", "docstatus", "leave_type", "mm_provisional", "in_time"]):
		cells.setdefault(a.employee, {})[str(a.attendance_date)] = {
			"name": a.name, "status": a.status, "draft": int(a.docstatus == 0), "provisional": cint(a.mm_provisional),
			"leave_type": a.leave_type, "punched": int(bool(a.in_time))}

	holidays: dict = {}  # holiday list → set of dates
	for e in employees:
		hl = _holiday_list_of(e.employee, end) or ""
		if hl not in holidays:
			try:
				holidays[hl] = sorted(str(x) for x in get_holiday_dates_between_range(e.employee, start, end, raise_exception_for_holiday_list=False))
			except Exception:
				holidays[hl] = []
		e.holidays = holidays[hl]
		e.cells = cells.get(e.employee, {})
		e.date_of_joining = str(e.date_of_joining) if e.date_of_joining else None
		e.relieving_date = str(e.relieving_date) if e.relieving_date else None
	return {"days": days, "employees": employees}


@frappe.whitelist(methods=["POST"])
def register_save(values, changes) -> dict:
	"""changes: [{employee, date, present}] — create Present for a day with no attendance, or switch a submitted
	day between Present and Absent (same record; flagged HR-reviewed with a comment, like the Attendance review)."""
	_att_values(values)
	if not frappe.has_permission("Attendance", "write"):
		frappe.throw(_("You are not allowed to change attendance."), frappe.PermissionError)
	changes = _batch(changes)
	today = getdate()

	def save(c):
		employee, date, present = c.get("employee"), getdate(c.get("date")), bool(c.get("present"))
		if date > today:
			frappe.throw(_("Attendance cannot be marked for a future date."))
		status = "Present" if present else "Absent"
		a = frappe.db.get_value("Attendance", {"employee": employee, "attendance_date": date, "docstatus": ("<", 2)},
			["name", "status", "docstatus", "leave_type", "mm_provisional"], as_dict=True)
		if not a:
			if not present:
				return None
			emp = frappe.db.get_value("Employee", employee, ["company", "default_shift"], as_dict=True)
			shift = (_current_shifts([employee], date).get(employee) or (emp.default_shift,))[0]
			doc = frappe.get_doc({"doctype": "Attendance", "employee": employee, "attendance_date": date, "status": status,
				"company": emp.company, "shift": shift or None})
			if doc.meta.has_field("mm_reviewed"):
				doc.mm_reviewed = 1
			doc.insert()
			doc.submit()
			doc.add_comment("Info", _("Marked Present by hand (Attendance Tool, tick days)"))
			return doc.name
		if a.docstatus != 1:
			frappe.throw(_("{0} is a draft — open it to submit or delete it.").format(a.name))
		if cint(a.mm_provisional):
			frappe.throw(_("{0} is today's check-in (provisional); it is already Present.").format(a.name))
		if a.status == "On Leave" or a.leave_type:
			frappe.throw(_("{0} is leave ({1}) — change it from the leave application.").format(a.name, a.leave_type or a.status))
		if a.status == status or (present and a.status in PRESENT_LIKE):
			return a.name
		frappe.db.set_value("Attendance", a.name, {"status": status, "half_day_status": None, "modify_half_day_status": 0,
			**({"mm_reviewed": 1} if frappe.get_meta("Attendance").has_field("mm_reviewed") else {})})
		frappe.get_doc({"doctype": "Comment", "comment_type": "Info", "reference_doctype": "Attendance", "reference_name": a.name,
			"content": _("Changed by hand (Attendance Tool, tick days): {0} → {1}").format(a.status, status)}).insert(ignore_permissions=True)
		return a.name

	return {"doctype": "Attendance", **_run(changes, lambda c: f"{c.get('employee')} · {c.get('date')}", save)}
