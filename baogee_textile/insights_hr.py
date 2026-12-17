"""HR & payroll BI in Frappe Insights (v2) plus Frappe Query Reports.

Insights: native SQL queries on the Site DB, a chart per query and four dashboards — HR Overview, Payroll
Analytics, Attendance & Leave, Ledgers & Claims (open /insights). Query Reports (desk, filterable, exportable):
Baogee Loan & Advance Ledger, Baogee Department Payroll by Month, Baogee Attendance Summary, Baogee Leave Balance.

  bench --site baogee execute baogee_textile.insights_hr.build
  bench --site baogee execute baogee_textile.insights_hr.remove
"""
import json
import random

import frappe

KEY = "baogee_insights_hr"
YEAR = "year(curdate())"
DEPT = "trim(substring_index(ifnull(e.department, 'No department'), ' - ', 1))"

# (key, title, chart type, options, sql)
Q = {}


def q(key, title, chart, options, sql):
	Q[key] = (title, chart, options, sql)


# ---------------- HR overview
q("hc", "Active Employees", "Number", {"column": "Employees", "shorten": False},
	"select count(*) as `Employees` from tabEmployee where status = 'Active'")
q("join", "Joined This Year", "Number", {"column": "Joined", "shorten": False},
	f"select count(*) as `Joined` from tabEmployee where year(date_of_joining) = {YEAR}")
q("left", "Left This Year", "Number", {"column": "Left", "shorten": False},
	f"select count(*) as `Left` from tabEmployee where year(relieving_date) = {YEAR}")
q("tenure", "Average Tenure (years)", "Number", {"column": "Years", "decimals": 1, "shorten": False},
	"select round(avg(datediff(curdate(), date_of_joining)) / 365, 1) as `Years` from tabEmployee where status = 'Active'")
q("age", "Average Age", "Number", {"column": "Age", "decimals": 1, "shorten": False},
	"select round(avg(datediff(curdate(), date_of_birth)) / 365, 1) as `Age` from tabEmployee where status = 'Active' and date_of_birth is not null")
q("by_dept", "Staff by Department", "Row", {"xAxis": [{"column": "Department"}], "yAxis": [{"column": "Staff", "series_options": {}}]},
	f"select {DEPT} as `Department`, count(*) as `Staff` from tabEmployee e where e.status = 'Active' group by 1 order by 2 desc limit 15")
q("by_type", "Employment Type", "Pie", {"xAxis": "Type", "yAxis": "Staff", "inlineLabels": True},
	"select ifnull(employment_type, 'Not set') as `Type`, count(*) as `Staff` from tabEmployee where status = 'Active' group by 1")
q("by_grade", "Staff by Grade", "Bar", {"xAxis": [{"column": "Grade"}], "yAxis": [{"column": "Staff", "series_options": {}}], "roundedBars": True},
	"select ifnull(grade, 'No grade') as `Grade`, count(*) as `Staff` from tabEmployee where status = 'Active' group by 1 order by 1")
q("by_gender", "Gender", "Pie", {"xAxis": "Gender", "yAxis": "Staff", "inlineLabels": True},
	"select ifnull(gender, 'Not set') as `Gender`, count(*) as `Staff` from tabEmployee where status = 'Active' group by 1")
q("tenure_bands", "Tenure Bands", "Bar", {"xAxis": [{"column": "Tenure"}], "yAxis": [{"column": "Staff", "series_options": {}}], "roundedBars": True},
	"""select case when d < 365 then '1. < 1 yr' when d < 1095 then '2. 1-3 yrs' when d < 1825 then '3. 3-5 yrs' when d < 3650 then '4. 5-10 yrs' else '5. 10+ yrs' end as `Tenure`,
	count(*) as `Staff` from (select datediff(curdate(), date_of_joining) d from tabEmployee where status = 'Active') t group by 1 order by 1""")
q("turnover", "Joiners vs Leavers by Month", "Bar", {"xAxis": [{"column": "Month"}], "yAxis": [{"column": "Joined", "series_options": {}}, {"column": "Left", "series_options": {}}]},
	f"""select m.mon as `Month`, ifnull(j.n, 0) as `Joined`, ifnull(l.n, 0) as `Left` from
	(select distinct date_format(attendance_date, '%Y-%m') mon from tabAttendance where year(attendance_date) = {YEAR}) m
	left join (select date_format(date_of_joining, '%Y-%m') mon, count(*) n from tabEmployee group by 1) j on j.mon = m.mon
	left join (select date_format(relieving_date, '%Y-%m') mon, count(*) n from tabEmployee where relieving_date is not null group by 1) l on l.mon = m.mon order by 1""")
q("dept_table", "Department Summary", "Table", {"columns": ["Department", "Staff", "Avg Basic", "Avg Tenure"]},
	f"""select {DEPT} as `Department`, count(*) as `Staff`, round(avg(e.mm_basic_salary)) as `Avg Basic`,
	round(avg(datediff(curdate(), e.date_of_joining)) / 365, 1) as `Avg Tenure` from tabEmployee e where e.status = 'Active' group by 1 order by 2 desc""")

# ---------------- payroll
SLIP = f"from `tabSalary Slip` s where s.docstatus = 1 and year(s.end_date) = {YEAR}"
q("gross", "Gross Payroll (this year)", "Number", {"column": "Gross", "prefix": "Rs "}, f"select sum(s.gross_pay) as `Gross` {SLIP}")
q("net", "Net Payroll (this year)", "Number", {"column": "Net", "prefix": "Rs "}, f"select sum(s.net_pay) as `Net` {SLIP}")
q("tax", "Income Tax Withheld", "Number", {"column": "Tax", "prefix": "Rs "},
	f"""select sum(d.amount) as `Tax` from `tabSalary Detail` d join `tabSalary Slip` s on s.name = d.parent where s.docstatus = 1 and year(s.end_date) = {YEAR}
	and d.salary_component = 'Income Tax'""")
q("cph", "Monthly Cost per Head", "Number", {"column": "Cost", "prefix": "Rs "},
	f"select round(sum(s.gross_pay) / count(distinct concat(s.employee, month(s.end_date)))) as `Cost` {SLIP}")
q("slips", "Salary Slips", "Number", {"column": "Slips", "shorten": False}, f"select count(*) as `Slips` {SLIP}")
q("pay_month", "Gross and Net Pay by Month", "Bar", {"xAxis": [{"column": "Month"}], "yAxis": [{"column": "Gross", "series_options": {}}, {"column": "Net", "series_options": {}}], "roundedBars": True},
	f"select date_format(s.end_date, '%Y-%m') as `Month`, sum(s.gross_pay) as `Gross`, sum(s.net_pay) as `Net` {SLIP} group by 1 order by 1")
q("earn_month", "Earnings by Component", "Bar", {"xAxis": [{"column": "Month"}], "stack": True,
	"yAxis": [{"column": c, "series_options": {}} for c in ("Basic", "House Rent", "Allowances", "Bonus", "Benefits", "Gratuity")]},
	f"""select date_format(s.end_date, '%Y-%m') as `Month`, sum(if(d.salary_component = 'Basic', d.amount, 0)) as `Basic`,
	sum(if(d.salary_component = 'House Rent Allowance', d.amount, 0)) as `House Rent`,
	sum(if(d.salary_component in ('Utilities Allowance', 'Medical Allowance (Exempt)', 'Conveyance Allowance'), d.amount, 0)) as `Allowances`,
	sum(if(d.salary_component = 'Attendance Bonus', d.amount, 0)) as `Bonus`,
	sum(if(d.salary_component in ('Medical Reimbursement', 'Fuel Reimbursement', 'Mobile & Internet Reimbursement'), d.amount, 0)) as `Benefits`,
	sum(if(d.salary_component = 'Gratuity', d.amount, 0)) as `Gratuity`
	from `tabSalary Detail` d join `tabSalary Slip` s on s.name = d.parent where s.docstatus = 1 and year(s.end_date) = {YEAR} and d.parentfield = 'earnings' group by 1 order by 1""")
q("ded_month", "Deductions by Month", "Bar", {"xAxis": [{"column": "Month"}], "stack": True,
	"yAxis": [{"column": c, "series_options": {}} for c in ("Income Tax", "EOBI", "Loan Recovery", "Advance Recovery")]},
	f"""select date_format(s.end_date, '%Y-%m') as `Month`, sum(if(d.salary_component = 'Income Tax', d.amount, 0)) as `Income Tax`,
	sum(if(d.salary_component = 'EOBI', d.amount, 0)) as `EOBI`, sum(if(d.salary_component = 'Loan Recovery', d.amount, 0)) as `Loan Recovery`,
	sum(if(d.salary_component = 'Advance Recovery', d.amount, 0)) as `Advance Recovery`
	from `tabSalary Detail` d join `tabSalary Slip` s on s.name = d.parent where s.docstatus = 1 and year(s.end_date) = {YEAR} and d.parentfield = 'deductions' group by 1 order by 1""")
q("dept_cost", "Payroll by Department", "Row", {"xAxis": [{"column": "Department"}], "yAxis": [{"column": "Gross", "series_options": {}}]},
	f"""select {DEPT} as `Department`, sum(s.gross_pay) as `Gross` from `tabSalary Slip` s join tabEmployee e on e.name = s.employee
	where s.docstatus = 1 and year(s.end_date) = {YEAR} group by 1 order by 2 desc limit 15""")
q("grade_pay", "Average Monthly Basic by Grade", "Bar", {"xAxis": [{"column": "Grade"}], "yAxis": [{"column": "Avg Basic", "series_options": {}}], "roundedBars": True},
	"select ifnull(grade, 'No grade') as `Grade`, round(avg(mm_basic_salary)) as `Avg Basic` from tabEmployee where status = 'Active' group by 1 order by 1")
q("top_earners", "Top Earners (this year)", "Table", {"columns": ["Employee", "Name", "Department", "Gross", "Tax", "Net"]},
	f"""select s.employee as `Employee`, s.employee_name as `Name`, {DEPT} as `Department`, round(sum(s.gross_pay)) as `Gross`,
	round(sum((select ifnull(sum(d.amount), 0) from `tabSalary Detail` d where d.parent = s.name and d.salary_component = 'Income Tax'))) as `Tax`,
	round(sum(s.net_pay)) as `Net` from `tabSalary Slip` s join tabEmployee e on e.name = s.employee where s.docstatus = 1 and year(s.end_date) = {YEAR}
	group by 1, 2, 3 order by 4 desc limit 25""")

# ---------------- attendance & leave
ATT = f"from tabAttendance a where a.docstatus = 1 and year(a.attendance_date) = {YEAR}"
q("att_rate", "Attendance Rate %", "Number", {"column": "Rate", "suffix": "%", "decimals": 1, "shorten": False},
	f"select round((sum(a.status in ('Present', 'Work From Home')) + 0.5 * sum(a.status = 'Half Day')) / count(*) * 100, 1) as `Rate` {ATT}")
q("absent", "Absent Days", "Number", {"column": "Days", "shorten": False}, f"select sum(a.status = 'Absent') as `Days` {ATT}")
q("late", "Late Entries", "Number", {"column": "Late", "shorten": False}, f"select sum(a.late_entry) as `Late` {ATT}")
q("leave_days", "Leave Days Taken", "Number", {"column": "Days", "shorten": False},
	f"select sum(total_leave_days) as `Days` from `tabLeave Application` where docstatus = 1 and status = 'Approved' and year(from_date) = {YEAR}")
q("att_month", "Attendance by Month", "Bar", {"xAxis": [{"column": "Month"}], "stack": True,
	"yAxis": [{"column": c, "series_options": {}} for c in ("Present", "Half Day", "On Leave", "Absent")]},
	f"""select date_format(a.attendance_date, '%Y-%m') as `Month`, sum(a.status = 'Present') as `Present`, sum(a.status = 'Half Day') as `Half Day`,
	sum(a.status = 'On Leave') as `On Leave`, sum(a.status = 'Absent') as `Absent` {ATT} group by 1 order by 1""")
q("rate_month", "Attendance Rate Trend", "Line", {"xAxis": [{"column": "Month"}], "yAxis": [{"column": "Attendance %", "series_options": {}}, {"column": "Absent %", "series_options": {}}], "smoothLines": True, "showPoints": True},
	f"""select date_format(a.attendance_date, '%Y-%m') as `Month`, round((sum(a.status = 'Present') + 0.5 * sum(a.status = 'Half Day')) / count(*) * 100, 1) as `Attendance %`,
	round(sum(a.status = 'Absent') / count(*) * 100, 1) as `Absent %` {ATT} group by 1 order by 1""")
q("by_shift", "Attendance by Shift", "Bar", {"xAxis": [{"column": "Shift"}], "stack": True,
	"yAxis": [{"column": c, "series_options": {}} for c in ("Present", "Half Day", "On Leave", "Absent")]},
	f"""select ifnull(a.shift, 'No shift') as `Shift`, sum(a.status = 'Present') as `Present`, sum(a.status = 'Half Day') as `Half Day`,
	sum(a.status = 'On Leave') as `On Leave`, sum(a.status = 'Absent') as `Absent` {ATT} group by 1 order by 2 desc""")
q("weekday", "Absent % by Weekday", "Bar", {"xAxis": [{"column": "Day"}], "yAxis": [{"column": "Absent %", "series_options": {}}, {"column": "Late %", "series_options": {}}], "roundedBars": True},
	f"""select concat(weekday(a.attendance_date) + 1, '. ', date_format(a.attendance_date, '%a')) as `Day`, round(sum(a.status = 'Absent') / count(*) * 100, 2) as `Absent %`,
	round(sum(a.late_entry) / count(*) * 100, 2) as `Late %` {ATT} and weekday(a.attendance_date) < 6 group by 1 order by 1""")
q("leave_type", "Leave Days by Type", "Pie", {"xAxis": "Leave Type", "yAxis": "Days", "inlineLabels": True},
	f"select leave_type as `Leave Type`, sum(total_leave_days) as `Days` from `tabLeave Application` where docstatus = 1 and status = 'Approved' and year(from_date) = {YEAR} group by 1")
q("leave_month", "Leave Days by Month", "Bar", {"xAxis": [{"column": "Month"}], "stack": True,
	"yAxis": [{"column": c, "series_options": {}} for c in ("Annual", "Casual", "Sick")]},
	f"""select date_format(from_date, '%Y-%m') as `Month`, sum(if(leave_type = 'Annual Leave', total_leave_days, 0)) as `Annual`,
	sum(if(leave_type = 'Casual Leave', total_leave_days, 0)) as `Casual`, sum(if(leave_type = 'Sick Leave', total_leave_days, 0)) as `Sick`
	from `tabLeave Application` where docstatus = 1 and status = 'Approved' and year(from_date) = {YEAR} group by 1 order by 1""")
q("leave_balance", "Leave Balance (active staff)", "Bar", {"xAxis": [{"column": "Leave Type"}], "yAxis": [{"column": "Allocated", "series_options": {}}, {"column": "Taken", "series_options": {}}, {"column": "Balance", "series_options": {}}], "roundedBars": True},
	f"""select l.leave_type as `Leave Type`, sum(if(l.transaction_type = 'Leave Allocation', l.leaves, 0)) as `Allocated`,
	-sum(if(l.transaction_type = 'Leave Application', l.leaves, 0)) as `Taken`, sum(l.leaves) as `Balance`
	from `tabLeave Ledger Entry` l join tabEmployee e on e.name = l.employee where l.docstatus = 1 and e.status = 'Active' and year(l.from_date) = {YEAR} group by 1""")
q("top_absent", "Most Absent Employees", "Table", {"columns": ["Employee", "Name", "Department", "Absent", "Late", "Leave"]},
	f"""select a.employee as `Employee`, e.employee_name as `Name`, {DEPT} as `Department`, sum(a.status = 'Absent') as `Absent`, sum(a.late_entry) as `Late`,
	sum(a.status = 'On Leave') as `Leave` from tabAttendance a join tabEmployee e on e.name = a.employee where a.docstatus = 1 and year(a.attendance_date) = {YEAR}
	and e.status = 'Active' group by 1, 2, 3 order by 4 desc limit 25""")

# ---------------- ledgers & claims
GL = f"from `tabGL Entry` g where g.is_cancelled = 0 and year(g.posting_date) = {YEAR}"
q("bank_paid", "Paid from Payroll Bank", "Number", {"column": "Paid", "prefix": "Rs "},
	f"select sum(g.credit - g.debit) as `Paid` {GL} and g.account like 'Meezan Bank%%'")
q("adv_due", "Loans & Advances Outstanding", "Number", {"column": "Due", "prefix": "Rs "},
	"select sum(paid_amount - return_amount - claimed_amount) as `Due` from `tabEmployee Advance` where docstatus = 1")
q("claims_paid", "Expense Claims Paid", "Number", {"column": "Paid", "prefix": "Rs "},
	f"select sum(total_sanctioned_amount) as `Paid` from `tabExpense Claim` where docstatus = 1 and status = 'Paid' and year(posting_date) = {YEAR}")
q("gl_accounts", "Payroll Ledgers", "Table", {"columns": ["Account", "Debit", "Credit", "Balance", "Vouchers"]},
	f"""select substring_index(g.account, ' - ', 1) as `Account`, round(sum(g.debit)) as `Debit`, round(sum(g.credit)) as `Credit`, round(sum(g.debit - g.credit)) as `Balance`,
	count(distinct g.voucher_no) as `Vouchers` {GL} and (g.account like 'Salary -%%' or g.account like 'Payroll Payable%%' or g.account like 'Income Tax Withheld%%'
	or g.account like 'EOBI Payable%%' or g.account like 'Employee Advances%%' or g.account like 'Staff Loans%%' or g.account like 'Meezan Bank%%'
	or g.account like 'Expense Claims Payable%%' or g.account like 'Gratuity Expense%%' or g.account like 'Staff Benefits%%') group by 1 order by 1""")
q("gl_month", "Salary Expense vs Bank Payments", "Bar", {"xAxis": [{"column": "Month"}], "yAxis": [{"column": "Salary Expense", "series_options": {}}, {"column": "Bank Paid", "series_options": {}}], "roundedBars": True},
	f"""select date_format(g.posting_date, '%Y-%m') as `Month`, sum(if(g.account like 'Salary -%%', g.debit - g.credit, 0)) as `Salary Expense`,
	sum(if(g.account like 'Meezan Bank%%', g.credit - g.debit, 0)) as `Bank Paid` {GL} group by 1 order by 1""")
q("claim_type", "Expense Claims by Type", "Pie", {"xAxis": "Type", "yAxis": "Amount", "inlineLabels": True},
	f"""select d.expense_type as `Type`, sum(d.sanctioned_amount) as `Amount` from `tabExpense Claim` c join `tabExpense Claim Detail` d on d.parent = c.name
	where c.docstatus = 1 and c.approval_status = 'Approved' and year(c.posting_date) = {YEAR} group by 1""")
q("adv_kind", "Loans and Advances", "Bar", {"xAxis": [{"column": "Kind"}], "yAxis": [{"column": "Paid", "series_options": {}}, {"column": "Recovered", "series_options": {}}, {"column": "Outstanding", "series_options": {}}], "roundedBars": True},
	"""select if(advance_account like 'Staff Loans%%', 'Staff loans', 'Salary advances') as `Kind`, sum(paid_amount) as `Paid`, sum(return_amount + claimed_amount) as `Recovered`,
	sum(paid_amount - return_amount - claimed_amount) as `Outstanding` from `tabEmployee Advance` where docstatus = 1 group by 1""")
q("adv_list", "Employee Loan & Advance Ledger", "Table", {"columns": ["Advance", "Employee", "Name", "Purpose", "Paid", "Recovered", "Outstanding", "Status"]},
	"""select a.name as `Advance`, a.employee as `Employee`, a.employee_name as `Name`, a.purpose as `Purpose`, a.paid_amount as `Paid`,
	a.return_amount + a.claimed_amount as `Recovered`, a.paid_amount - a.return_amount - a.claimed_amount as `Outstanding`, a.status as `Status`
	from `tabEmployee Advance` a where a.docstatus = 1 order by 7 desc""")

DASHBOARDS = {
	"HR Overview": [["hc", "join", "left", "tenure", "age"], ["by_dept", "turnover"], ["by_grade", "tenure_bands"], ["by_type", "by_gender"], ["dept_table"]],
	"Payroll Analytics": [["gross", "net", "tax", "cph", "slips"], ["pay_month", "earn_month"], ["ded_month", "dept_cost"], ["grade_pay", "top_earners"]],
	"Attendance & Leave": [["att_rate", "absent", "late", "leave_days"], ["att_month", "rate_month"], ["by_shift", "weekday"], ["leave_month", "leave_type"],
		["leave_balance", "top_absent"]],
	"Payroll Ledgers & Claims": [["bank_paid", "adv_due", "claims_paid"], ["gl_month", "gl_accounts"], ["claim_type", "adv_kind"], ["adv_list"]],
}


def _query(title, sql):
	name = frappe.db.get_value("Insights Query", {"title": title, "is_native_query": 1})
	d = frappe.get_doc("Insights Query", name) if name else frappe.new_doc("Insights Query")
	d.update({"title": title, "is_native_query": 1, "data_source": "Site DB", "sql": sql})
	d.flags.ignore_permissions = True
	d.save() if name else d.insert()
	return d


def build():
	from baogee_textile.insights_fix import apply
	apply()
	frappe.db.set_single_value("Insights Settings", "setup_complete", 1)
	s = {"queries": [], "charts": [], "dashboards": []}
	built, errors = {}, []
	for key, (title, chart_type, options, sql) in Q.items():
		try:
			qd = _query(title, sql)
			qd.fetch_results()
			chart = qd.chart or frappe.db.get_value("Insights Chart", {"query": qd.name})
			opts = {"query": qd.name, "title": title, **options}
			if chart:
				frappe.db.set_value("Insights Chart", chart, {"chart_type": chart_type, "options": json.dumps(opts)})
			else:
				c = frappe.get_doc({"doctype": "Insights Chart", "query": qd.name, "chart_type": chart_type, "options": json.dumps(opts)}).insert(ignore_permissions=True)
				chart = c.name
				frappe.db.set_value("Insights Query", qd.name, "chart", chart)
			built[key] = (chart_type, opts)
			s["queries"].append(qd.name)
			s["charts"].append(chart)
			frappe.db.commit()
		except Exception as ex:
			frappe.db.rollback()
			errors.append(f"{key}: {str(ex)[:200]}")
	for title, rows in DASHBOARDS.items():
		name = frappe.db.get_value("Insights Dashboard", {"title": title})
		d = frappe.get_doc("Insights Dashboard", name) if name else frappe.new_doc("Insights Dashboard")
		d.title = title
		d.set("items", [])
		y = 0
		for row in rows:
			keys = [k for k in row if k in built]
			if not keys:
				continue
			numbers = built[keys[0]][0] == "Number"
			w = 20 // len(keys)
			h = 4 if numbers else (12 if built[keys[0]][0] in ("Table", "Row") else 10)
			for i, k in enumerate(keys):
				ctype, opts = built[k]
				d.append("items", {"item_id": random.randint(100000, 999999), "item_type": ctype, "options": json.dumps(opts),
					"layout": json.dumps({"x": i * w, "y": y, "w": w, "h": h})})
			y += h
		d.flags.ignore_permissions = True
		d.save() if name else d.insert()
		s["dashboards"].append(d.name)
	reports = query_reports()
	frappe.db.set_default(KEY, json.dumps({**s, "reports": reports}))
	frappe.db.commit()
	return {"queries": len(s["queries"]), "dashboards": s["dashboards"], "reports": reports, "errors": errors}


# ---------------- Frappe Query Reports
REPORTS = {
	"Baogee Loan & Advance Ledger": ("Employee Advance", """select a.name as "Advance:Link/Employee Advance:150", a.employee as "Employee:Link/Employee:120",
		a.employee_name as "Name::180", a.posting_date as "Date:Date:100",
		if(a.advance_account like 'Staff Loans%%', 'Staff loan', 'Salary advance') as "Kind::110", a.purpose as "Purpose::260",
		a.paid_amount as "Paid:Currency:120", a.return_amount + a.claimed_amount as "Recovered:Currency:120",
		a.paid_amount - a.return_amount - a.claimed_amount as "Outstanding:Currency:120", a.status as "Status::90"
		from `tabEmployee Advance` a where a.docstatus = 1 order by a.posting_date"""),
	"Baogee Department Payroll by Month": ("Salary Slip", """select trim(substring_index(ifnull(s.department, 'No department'), ' - ', 1)) as "Department::200",
		count(distinct s.employee) as "Staff:Int:70",
		""" + ",\n\t\t".join(f"sum(if(month(s.end_date) = {m}, s.net_pay, 0)) as \"{n}:Currency:110\"" for m, n in enumerate(
			["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)) + """,
		sum(s.net_pay) as "Year:Currency:130"
		from `tabSalary Slip` s where s.docstatus = 1 and year(s.end_date) = year(curdate()) group by 1 order by sum(s.net_pay) desc"""),
	"Baogee Attendance Summary": ("Attendance", """select a.employee as "Employee:Link/Employee:120", e.employee_name as "Name::180",
		trim(substring_index(ifnull(e.department, ''), ' - ', 1)) as "Department::160", ifnull(a.shift, '') as "Shift::150",
		sum(a.status = 'Present') as "Present:Int:80", sum(a.status = 'Half Day') as "Half Day:Int:80", sum(a.status = 'On Leave') as "Leave:Int:70",
		sum(a.status = 'Absent') as "Absent:Int:70", sum(a.late_entry) as "Late:Int:60",
		round((sum(a.status = 'Present') + 0.5 * sum(a.status = 'Half Day')) / count(*) * 100, 1) as "Rate %:Percent:80"
		from tabAttendance a join tabEmployee e on e.name = a.employee where a.docstatus = 1 and year(a.attendance_date) = year(curdate()) and e.status = 'Active'
		group by 1, 2, 3, 4 order by 8 desc"""),
	"Baogee Leave Balance": ("Leave Ledger Entry", """select l.employee as "Employee:Link/Employee:120", l.employee_name as "Name::180", l.leave_type as "Leave Type:Link/Leave Type:130",
		sum(if(l.transaction_type = 'Leave Allocation', l.leaves, 0)) as "Allocated:Float:90", -sum(if(l.transaction_type = 'Leave Application', l.leaves, 0)) as "Taken:Float:80",
		-sum(if(l.transaction_type = 'Leave Encashment', l.leaves, 0)) as "Encashed:Float:80", sum(l.leaves) as "Balance:Float:80"
		from `tabLeave Ledger Entry` l join tabEmployee e on e.name = l.employee where l.docstatus = 1 and e.status = 'Active' and year(l.from_date) = year(curdate())
		group by 1, 2, 3 order by 2, 3"""),
}


def query_reports():
	out = []
	for name, (ref, sql) in REPORTS.items():
		d = frappe.get_doc("Report", name) if frappe.db.exists("Report", name) else frappe.new_doc("Report")
		d.update({"report_name": name, "ref_doctype": ref, "report_type": "Query Report", "is_standard": "No", "module": "Baogee Textile", "query": sql,
			"disabled": 0, "prepared_report": 0})
		if not d.roles:
			d.set("roles", [{"role": r} for r in ("HR Manager", "HR User", "System Manager")])
		d.flags.ignore_permissions = True
		d.save() if not d.is_new() else d.insert()
		out.append(d.name)
	return out


def remove():
	s = json.loads(frappe.db.get_default(KEY) or "{}")
	for n in s.get("dashboards", []):
		frappe.delete_doc("Insights Dashboard", n, force=1, ignore_permissions=True)
	for n in s.get("queries", []):
		if frappe.db.exists("Insights Query", n):
			frappe.delete_doc("Insights Query", n, force=1, ignore_permissions=True)
	for n in s.get("reports", []):
		if frappe.db.exists("Report", n):
			frappe.delete_doc("Report", n, force=1, ignore_permissions=True)
	frappe.db.set_default(KEY, "")
	frappe.db.commit()
	return "removed"
