"""Frappe desk analytics: Number Cards + Dashboard Charts, the "HR & Payroll Analytics" Dashboard
(/app/dashboard-view/HR & Payroll Analytics) and a Workspace of the same name (/app/hr-payroll-analytics).
Charts are live Frappe charts (hover, filter, change time span / interval, export) over the HRMS doctypes.

  bench --site baogee execute baogee_textile.bi_dashboards.build
  bench --site baogee execute baogee_textile.bi_dashboards.remove
"""
import json

import frappe

NAME = "HR & Payroll Analytics"
MODULE = "Baogee Textile"
D1 = [["docstatus", "=", 1]]

CARDS = [  # label, doctype, function, field, filters, dynamic filters, color
	("Active Employees", "Employee", "Count", None, [["status", "=", "Active"]], None, "#2563eb"),
	("Present Today", "Attendance", "Count", None, D1 + [["status", "=", "Present"]], [["attendance_date", "=", "frappe.datetime.get_today()"]], "#059669"),
	("Absent Today", "Attendance", "Count", None, D1 + [["status", "=", "Absent"]], [["attendance_date", "=", "frappe.datetime.get_today()"]], "#e11d48"),
	("On Leave Today", "Attendance", "Count", None, D1 + [["status", "=", "On Leave"]], [["attendance_date", "=", "frappe.datetime.get_today()"]], "#d97706"),
	("Net Payroll This Year", "Salary Slip", "Sum", "net_pay", D1 + [["end_date", "Timespan", "this year"]], None, "#4f46e5"),
	("Gross Payroll This Year", "Salary Slip", "Sum", "gross_pay", D1 + [["end_date", "Timespan", "this year"]], None, "#0284c7"),
	("Joiners This Year", "Employee", "Count", None, [["date_of_joining", "Timespan", "this year"]], None, "#16a34a"),
	("Leavers This Year", "Employee", "Count", None, [["relieving_date", "Timespan", "this year"]], None, "#dc2626"),
	("Leave Waiting Approval", "Leave Application", "Count", None, [["status", "=", "Open"], ["docstatus", "=", 0]], None, "#f59e0b"),
	("Open Grievances", "Employee Grievance", "Count", None, [["status", "in", ["Open", "Investigated"]]], None, "#be123c"),
	("Expense Claims Paid This Year", "Expense Claim", "Sum", "total_sanctioned_amount", D1 + [["status", "=", "Paid"], ["posting_date", "Timespan", "this year"]], None, "#7c3aed"),
	("Advances & Loans Paid This Year", "Employee Advance", "Sum", "paid_amount", D1 + [["posting_date", "Timespan", "this year"]], None, "#0d9488"),
]

# name, type, doctype, based_on/group_by, value field, chart type, filters, color, extra
CHARTS = [
	("Payroll Cost by Month", "Sum", "Salary Slip", "end_date", "gross_pay", "Bar", D1, "#2563eb", {}),
	("Net Pay by Month", "Sum", "Salary Slip", "end_date", "net_pay", "Line", D1, "#059669", {}),
	("Absent Days by Month", "Count", "Attendance", "attendance_date", None, "Line", D1 + [["status", "=", "Absent"]], "#e11d48", {}),
	("Late Entries by Month", "Count", "Attendance", "attendance_date", None, "Bar", D1 + [["late_entry", "=", 1]], "#f59e0b", {}),
	("Leave Days by Month", "Sum", "Leave Application", "from_date", "total_leave_days", "Bar", D1 + [["status", "=", "Approved"]], "#7c3aed", {}),
	("Joiners by Month", "Count", "Employee", "date_of_joining", None, "Bar", [], "#16a34a", {}),
	("Leavers by Month", "Count", "Employee", "relieving_date", None, "Bar", [], "#dc2626", {}),
	("Expense Claims by Month", "Sum", "Expense Claim", "posting_date", "total_sanctioned_amount", "Bar", D1, "#0d9488", {}),
	("Advances & Loans by Month", "Sum", "Employee Advance", "posting_date", "paid_amount", "Bar", D1, "#4f46e5", {}),
	("Staff by Department", "Group By", "Employee", "department", None, "Bar", [["status", "=", "Active"]], "#2563eb", {"number_of_groups": 12}),
	("Staff by Grade", "Group By", "Employee", "grade", None, "Donut", [["status", "=", "Active"]], None, {"number_of_groups": 8}),
	("Staff by Employment Type", "Group By", "Employee", "employment_type", None, "Pie", [["status", "=", "Active"]], None, {}),
	("Staff by Branch", "Group By", "Employee", "branch", None, "Percentage", [["status", "=", "Active"]], None, {}),
	("Attendance Status This Year", "Group By", "Attendance", "status", None, "Donut", D1 + [["attendance_date", "Timespan", "this year"]], None, {}),
	("Attendance by Shift This Year", "Group By", "Attendance", "shift", None, "Bar", D1 + [["attendance_date", "Timespan", "this year"]], "#0284c7", {}),
	("Leave Days by Type", "Group By", "Leave Application", "leave_type", "total_leave_days", "Pie", D1 + [["status", "=", "Approved"]], None, {"group_by_type": "Sum"}),
	("Expense Claim Status", "Group By", "Expense Claim", "status", None, "Donut", [["docstatus", "<", 2]], None, {}),
	("Grievances by Type", "Group By", "Employee Grievance", "grievance_type", None, "Bar", [], "#be123c", {}),
	("Shift Assignments by Shift", "Group By", "Shift Assignment", "shift_type", None, "Bar", D1 + [["status", "=", "Active"]], "#0d9488", {}),
]

LAYOUT = [  # (section, [(chart or card, width)])
	("Today & this year", [("card", c[0]) for c in CARDS]),
	("Payroll", [("chart", "Payroll Cost by Month", 6), ("chart", "Net Pay by Month", 6), ("chart", "Expense Claims by Month", 6), ("chart", "Advances & Loans by Month", 6)]),
	("Attendance", [("chart", "Absent Days by Month", 6), ("chart", "Late Entries by Month", 6), ("chart", "Attendance Status This Year", 4),
		("chart", "Attendance by Shift This Year", 8)]),
	("Workforce", [("chart", "Joiners by Month", 6), ("chart", "Leavers by Month", 6), ("chart", "Staff by Department", 12), ("chart", "Staff by Grade", 4),
		("chart", "Staff by Employment Type", 4), ("chart", "Staff by Branch", 4)]),
	("Leave, claims & relations", [("chart", "Leave Days by Month", 8), ("chart", "Leave Days by Type", 4), ("chart", "Expense Claim Status", 4),
		("chart", "Grievances by Type", 4), ("chart", "Shift Assignments by Shift", 4)]),
]


def _f(doctype, filters):
	return json.dumps([[doctype, *f, False] for f in filters])


def build():
	from baogee_textile.insights_hr import query_reports
	query_reports()  # the workspace links to these reports; they are plain Query Reports (no Insights needed)
	for label, dt, fn, field, flt, dyn, color in CARDS:
		d = frappe.get_doc("Number Card", label) if frappe.db.exists("Number Card", label) else frappe.new_doc("Number Card")
		d.update({"label": label, "name": label, "type": "Document Type", "document_type": dt, "function": fn, "aggregate_function_based_on": field,
			"filters_json": _f(dt, flt), "dynamic_filters_json": json.dumps([[dt, *x] for x in dyn]) if dyn else "[]", "is_public": 1, "module": MODULE,
			"show_percentage_stats": 1, "stats_time_interval": "Monthly", "color": color})
		d.flags.ignore_permissions = True
		d.save() if not d.is_new() else d.insert(set_name=label)
	for name, ctype, dt, based, value, kind, flt, color, extra in CHARTS:
		d = frappe.get_doc("Dashboard Chart", name) if frappe.db.exists("Dashboard Chart", name) else frappe.new_doc("Dashboard Chart")
		data = {"chart_name": name, "chart_type": ctype, "document_type": dt, "type": kind, "filters_json": _f(dt, flt), "is_public": 1, "module": MODULE,
			"color": color, "timeseries": 0}
		if ctype == "Group By":
			data.update({"group_by_based_on": based, "group_by_type": extra.get("group_by_type", "Count"), "aggregate_function_based_on": value,
				"number_of_groups": extra.get("number_of_groups", 0)})
		else:
			data.update({"based_on": based, "value_based_on": value, "timeseries": 1, "timespan": "Last Year", "time_interval": "Monthly"})
		d.update(data)
		d.flags.ignore_permissions = True
		d.save() if not d.is_new() else d.insert(set_name=name)

	dash = frappe.get_doc("Dashboard", NAME) if frappe.db.exists("Dashboard", NAME) else frappe.new_doc("Dashboard")
	dash.dashboard_name = NAME
	dash.module = MODULE
	dash.set("cards", [{"card": c[0]} for c in CARDS])
	dash.set("charts", [{"chart": c[0], "width": "Full" if c[0] in ("Staff by Department", "Payroll Cost by Month", "Attendance by Shift This Year") else "Half"} for c in CHARTS])
	dash.flags.ignore_permissions = True
	dash.save() if not dash.is_new() else dash.insert()

	blocks, i = [], 0
	def bid():
		nonlocal i
		i += 1
		return f"bgt{i:03d}"
	blocks.append({"id": bid(), "type": "header", "data": {"text": f'<span class="h4"><b>{NAME}</b></span>', "col": 12}})
	for section, items in LAYOUT:
		blocks.append({"id": bid(), "type": "header", "data": {"text": f'<span class="h5">{section}</span>', "col": 12}})
		for it in items:
			if it[0] == "card":
				blocks.append({"id": bid(), "type": "number_card", "data": {"number_card_name": it[1], "col": 3}})
			else:
				blocks.append({"id": bid(), "type": "chart", "data": {"chart_name": it[1], "col": it[2]}})
		blocks.append({"id": bid(), "type": "spacer", "data": {"col": 12}})
	ws = frappe.get_doc("Workspace", NAME) if frappe.db.exists("Workspace", NAME) else frappe.new_doc("Workspace")
	ws.update({"label": NAME, "title": NAME, "module": MODULE, "public": 1, "icon": "line-chart", "content": json.dumps(blocks), "sequence_id": 99,
		"is_hidden": 0})
	ws.set("charts", [{"chart_name": c[0], "label": c[0]} for c in CHARTS])
	ws.set("number_cards", [{"number_card_name": c[0], "label": c[0]} for c in CARDS])
	ws.set("shortcuts", [{"type": "URL", "label": "React analytics", "url": "/baogee/hr/analytics", "color": "Blue"},
		{"type": "URL", "label": "Insights dashboards", "url": "/insights/dashboard", "color": "Purple"},
		*[{"type": "Report", "label": r, "link_to": r, "report_ref_doctype": ref, "is_query_report": 1} for r, ref in (
			("Baogee Department Payroll by Month", "Salary Slip"), ("Baogee Attendance Summary", "Attendance"),
			("Baogee Leave Balance", "Leave Ledger Entry"), ("Baogee Loan & Advance Ledger", "Employee Advance"))],
		{"type": "DocType", "label": "Salary Slip", "link_to": "Salary Slip", "doc_view": "List"},
		{"type": "DocType", "label": "Attendance", "link_to": "Attendance", "doc_view": "Report Builder"},
		{"type": "Report", "label": "Salary Register", "link_to": "Salary Register", "report_ref_doctype": "Salary Slip", "is_query_report": 1},
		{"type": "Report", "label": "Monthly Attendance Sheet", "link_to": "Monthly Attendance Sheet", "report_ref_doctype": "Attendance", "is_query_report": 1},
		{"type": "Report", "label": "General Ledger", "link_to": "General Ledger", "report_ref_doctype": "GL Entry", "is_query_report": 1}])
	ws.flags.ignore_permissions = True
	ws.save() if not ws.is_new() else ws.insert()
	frappe.db.commit()
	return {"cards": len(CARDS), "charts": len(CHARTS), "dashboard": dash.name, "workspace": ws.name}


def remove():
	for dt, names in (("Workspace", [NAME]), ("Dashboard", [NAME]), ("Dashboard Chart", [c[0] for c in CHARTS]), ("Number Card", [c[0] for c in CARDS])):
		for n in names:
			if frappe.db.exists(dt, n):
				frappe.delete_doc(dt, n, force=1, ignore_permissions=True)
	frappe.db.commit()
	return "removed"
