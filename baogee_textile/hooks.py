app_name = "baogee_textile"
app_title = "Baogee Textile"
app_publisher = "Baogee Textile"
app_description = "Baogee Textile ERP: HR (shift grace periods, attendance insights), salary loans and employee advances, React HR app"
app_email = "maqmalak@gmail.com"
app_license = "mit"

required_apps = ["erpnext", "hrms"]

# HR review of punch-based attendance (Check-out missing / under N hours, hour rules) on the desk tool too
doctype_js = {"Employee Attendance Tool": "public/js/employee_attendance_tool.js"}

after_install = "baogee_textile.setup.after_install"
after_migrate = "baogee_textile.setup.after_migrate"

# The React HR & Payroll app in production: one page (www/baogee.html) for every /baogee/* route.
website_route_rules = [{"from_route": "/baogee/<path:app_path>", "to_route": "baogee"}]
# Links typed without the prefix (/hr, /payroll/…) open the React app instead of Frappe's 404 page.
website_redirects = [
	{"source": r"/(hr|payroll)(/.*)?", "target": r"/baogee/\1\2", "redirect_http_status": 302, "forward_query_parameters": True},
]

# Salary loans (baogee_textile.loans): eligibility on save, policy enforced on submit, instalments when paid out.
doc_events = {
	"Employee Advance": {
		"validate": "baogee_textile.loans.validate",
		"before_submit": "baogee_textile.loans.before_submit",
	},
	"Payment Entry": {
		"on_submit": "baogee_textile.loans.on_payment_submit",
	},
	# Attendance at the first punch, out time on each OUT punch, final record at shift end (baogee_textile.attendance)
	"Employee Checkin": {
		"after_insert": "baogee_textile.attendance.on_checkin",
	},
	"Attendance": {
		"before_insert": "baogee_textile.attendance.adopt_provisional",
		"on_submit": "baogee_textile.attendance.review_tags",
	},
	# PKR, Payroll Payable and a non-group cost centre when left blank (baogee_textile.payroll_setup)
	**{dt: {"before_validate": "baogee_textile.payroll_setup.payroll_defaults"}
	   for dt in ("Payroll Entry", "Salary Structure", "Salary Structure Assignment", "Salary Slip", "Employee")},
}

# Attendance from punches every hour (baogee_textile.attendance)
scheduler_events = {
	"hourly_long": ["baogee_textile.attendance.process"],
}

# Insights "Site DB" must not verify MariaDB's self-signed TLS certificate (see insights_fix.py)
before_request = ["baogee_textile.insights_fix.apply"]
before_job = ["baogee_textile.insights_fix.apply"]
