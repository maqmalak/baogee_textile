"""Cancel / delete for payroll runs and salary slips (React: PayrollRunDangerZone, SalarySlipDetailPage).

Payroll Entry cancel is HRMS's own: it cancels + deletes every linked salary slip and cancels the accrual / bank
journal entries. These helpers say beforehand what will be touched, and delete draft slips of a run."""

import frappe
from frappe import _
from frappe.utils import flt


def _jes(reference_type, reference_name):
	return frappe.db.sql("""select distinct je.name, je.voucher_type, je.posting_date, je.total_debit amount, je.docstatus
		from `tabJournal Entry Account` a join `tabJournal Entry` je on je.name = a.parent
		where a.reference_type = %s and a.reference_name = %s and je.docstatus = 1 order by je.posting_date""",
		(reference_type, reference_name), as_dict=True)


@frappe.whitelist()
def run_impact(name: str) -> dict:
	"""What cancelling / deleting this payroll run touches."""
	doc = frappe.get_doc("Payroll Entry", name)
	doc.check_permission("read")
	slips = frappe.db.sql("""select docstatus, count(*) n, sum(net_pay) net from `tabSalary Slip`
		where payroll_entry = %s and docstatus < 2 group by docstatus""", name, as_dict=True)
	by = {r.docstatus: r for r in slips}
	jes = _jes("Payroll Entry", name)
	return {
		"docstatus": doc.docstatus, "status": doc.status,
		"draft_slips": int(by.get(0, {}).get("n") or 0), "submitted_slips": int(by.get(1, {}).get("n") or 0),
		"net": flt((by.get(0) or {}).get("net")) + flt((by.get(1) or {}).get("net")),
		"journal_entries": jes,
		"bank_entries": [j for j in jes if j.voucher_type in ("Bank Entry", "Cash Entry")],
		"can_cancel": doc.docstatus == 1 and frappe.has_permission("Payroll Entry", "cancel", doc),
		"can_delete": doc.docstatus != 1 and frappe.has_permission("Payroll Entry", "delete", doc),
		"queued": doc.docstatus == 1 and (int(by.get(0, {}).get("n") or 0) + int(by.get(1, {}).get("n") or 0)) > 50,
	}


@frappe.whitelist(methods=["POST"])
def delete_draft_slips(payroll_entry: str, slips: str | list | None = None) -> dict:
	"""Delete the run's draft salary slips (all, or the given names) — e.g. to recreate them after fixing data."""
	frappe.has_permission("Salary Slip", "delete", throw=True)
	names = frappe.parse_json(slips) if isinstance(slips, str) else slips
	filters = {"payroll_entry": payroll_entry, "docstatus": 0}
	if names:
		filters["name"] = ("in", names)
	todo = frappe.get_all("Salary Slip", filters=filters, pluck="name")
	for n in todo:
		frappe.delete_doc("Salary Slip", n)
	if todo and not frappe.db.exists("Salary Slip", {"payroll_entry": payroll_entry, "docstatus": ("<", 2)}):
		# no slips left: let "Create salary slips" run again
		frappe.db.set_value("Payroll Entry", payroll_entry, {"salary_slips_created": 0, "salary_slips_submitted": 0})
	return {"deleted": len(todo)}


@frappe.whitelist(methods=["POST"])
def recreate_slips(payroll_entry: str) -> dict:
	"""Submitted run whose slips were all deleted: create them again (HRMS create_salary_slips)."""
	doc = frappe.get_doc("Payroll Entry", payroll_entry)
	doc.check_permission("write")
	if doc.docstatus != 1:
		frappe.throw(_("Submit the payroll entry first."))
	if frappe.db.exists("Salary Slip", {"payroll_entry": payroll_entry, "docstatus": ("<", 2)}):
		frappe.throw(_("This run still has salary slips — delete the draft slips first."))
	doc.db_set("salary_slips_created", 0)
	doc.create_salary_slips()
	return {"created": frappe.db.count("Salary Slip", {"payroll_entry": payroll_entry, "docstatus": 0})}


@frappe.whitelist()
def slip_impact(name: str) -> dict:
	"""Cancelling a submitted slip leaves its run's journal entry unchanged — say so before it happens."""
	doc = frappe.get_doc("Salary Slip", name)
	doc.check_permission("read")
	jes = _jes("Payroll Entry", doc.payroll_entry) if doc.payroll_entry else []
	return {
		"docstatus": doc.docstatus, "payroll_entry": doc.payroll_entry,
		"run_docstatus": frappe.db.get_value("Payroll Entry", doc.payroll_entry, "docstatus") if doc.payroll_entry else None,
		"journal_entries": jes,
		"can_cancel": doc.docstatus == 1 and frappe.has_permission("Salary Slip", "cancel", doc),
		"can_delete": doc.docstatus != 1 and frappe.has_permission("Salary Slip", "delete", doc),
	}


def _run_args(doc):
	return frappe._dict(salary_slip_based_on_timesheet=doc.salary_slip_based_on_timesheet, payroll_frequency=doc.payroll_frequency,
		start_date=doc.start_date, end_date=doc.end_date, company=doc.company, posting_date=doc.posting_date,
		deduct_tax_for_unsubmitted_tax_exemption_proof=doc.deduct_tax_for_unsubmitted_tax_exemption_proof,
		payroll_entry=doc.name, exchange_rate=doc.exchange_rate, currency=doc.currency)


@frappe.whitelist(methods=["POST"])
def slips_for_employees(payroll_entry: str, employees: str | list, action: str) -> dict:
	"""Ticked employees of a submitted run: action "delete" removes their draft slips; "regenerate" deletes and
	creates them again (fresh attendance, salary and additional salary). Submitted slips are skipped — cancel them first."""
	doc = frappe.get_doc("Payroll Entry", payroll_entry)
	doc.check_permission("write")
	if doc.docstatus != 1:
		frappe.throw(_("Submit the payroll run first."))
	if action not in ("delete", "regenerate"):
		frappe.throw(_("Unknown action"))
	emps = frappe.parse_json(employees) if isinstance(employees, str) else employees
	in_run = {r.employee for r in doc.employees}
	emps = [e for e in emps or [] if e in in_run]
	slips = frappe.get_all("Salary Slip", filters={"payroll_entry": payroll_entry, "employee": ("in", emps or [""]), "docstatus": ("<", 2)},
		fields=["name", "employee", "docstatus"])
	submitted = sorted({s.employee for s in slips if s.docstatus == 1})
	deleted, created, failed = 0, 0, []
	for s in slips:
		if s.docstatus == 0:
			frappe.delete_doc("Salary Slip", s.name)
			deleted += 1
	if action == "regenerate":
		args = _run_args(doc)
		for emp in [e for e in emps if e not in submitted]:
			try:
				with frappe.db.savepoint("regen_slip"):
					frappe.get_doc({"doctype": "Salary Slip", "employee": emp, **args}).insert()
				created += 1
			except Exception as e:
				failed.append({"employee": emp, "error": frappe.utils.strip_html(str(e))[:300]})
				frappe.local.message_log = []
	left = frappe.db.count("Salary Slip", {"payroll_entry": payroll_entry, "docstatus": ("<", 2)})
	drafts = frappe.db.count("Salary Slip", {"payroll_entry": payroll_entry, "docstatus": 0})
	frappe.db.set_value("Payroll Entry", payroll_entry, {"salary_slips_created": 1 if left else 0,
		"salary_slips_submitted": 1 if left and not drafts else 0, "status": "Submitted", "error_message": ""})
	return {"deleted": deleted, "created": created, "skipped_submitted": submitted, "failed": failed}


@frappe.whitelist()
def payroll_entries_overview(company: str | None = None, from_date: str | None = None, to_date: str | None = None,
		status: str | None = None, search: str | None = None) -> dict:
	"""The Payroll Entries page: every run with its slip progress and pay totals, plus the KPIs / trend for Insights."""
	frappe.has_permission("Payroll Entry", "read", throw=True)
	cond, args = ["1=1"], {}
	if company:
		cond.append("pe.company = %(company)s"); args["company"] = company
	if from_date:
		cond.append("pe.end_date >= %(from)s"); args["from"] = from_date
	if to_date:
		cond.append("pe.start_date <= %(to)s"); args["to"] = to_date
	if search:
		cond.append("(pe.name like %(q)s or pe.department like %(q)s or pe.branch like %(q)s)"); args["q"] = f"%{search}%"
	runs = frappe.db.sql(f"""select pe.name, pe.posting_date, pe.payroll_frequency, pe.start_date, pe.end_date, pe.department, pe.branch,
			pe.designation, pe.status, pe.docstatus, pe.number_of_employees, pe.currency, pe.salary_slips_created, pe.salary_slips_submitted,
			pe.modified, pe.owner,
			count(ss.name) slips, sum(ss.docstatus = 0) draft, sum(ss.docstatus = 1) submitted,
			ifnull(sum(ss.gross_pay), 0) gross, ifnull(sum(ss.total_deduction), 0) deductions, ifnull(sum(ss.net_pay), 0) net
		from `tabPayroll Entry` pe left join `tabSalary Slip` ss on ss.payroll_entry = pe.name and ss.docstatus < 2
		where {' and '.join(cond)} group by pe.name order by pe.start_date desc, pe.creation desc""", args, as_dict=True)
	paid = set(frappe.db.sql_list("""select distinct a.reference_name from `tabJournal Entry Account` a join `tabJournal Entry` je on je.name = a.parent
		where a.reference_type = 'Payroll Entry' and je.docstatus = 1 and je.voucher_type in ('Bank Entry', 'Cash Entry')"""))
	for r in runs:
		r.draft, r.submitted = int(r.draft or 0), int(r.submitted or 0)
		r.paid = r.name in paid
		r.stage = ("Cancelled" if r.docstatus == 2 else "Draft" if r.docstatus == 0 else "Paid" if r.paid
			else "Slips submitted" if r.slips and not r.draft else "Slips to submit" if r.slips else r.status or "Submitted")
	counts = {}
	for r in runs:
		counts[r.stage] = counts.get(r.stage, 0) + 1
	shown = [r for r in runs if not status or r.stage == status]
	live = [r for r in runs if r.docstatus == 1]
	trend = {}
	for r in live:
		k = str(r.start_date)[:7]
		t = trend.setdefault(k, {"month": k, "gross": 0, "net": 0, "runs": 0, "slips": 0})
		t["gross"] += flt(r.gross); t["net"] += flt(r.net); t["runs"] += 1; t["slips"] += r.slips
	return {
		"runs": shown,
		"stages": counts,
		"totals": {
			"runs": len(runs), "live": len(live), "slips": sum(r.slips for r in live),
			"employees": sum(int(r.number_of_employees or 0) for r in live),
			"gross": sum(flt(r.gross) for r in live), "net": sum(flt(r.net) for r in live),
			"deductions": sum(flt(r.deductions) for r in live),
			"draft_slips": sum(r.draft for r in live), "to_pay": sum(flt(r.net) for r in live if not r.paid),
			"draft_runs": sum(1 for r in runs if r.docstatus == 0),
		},
		"trend": sorted(trend.values(), key=lambda x: x["month"])[-12:],
		"by_frequency": [{"label": f, "value": sum(1 for r in live if (r.payroll_frequency or "—") == f)} for f in sorted({r.payroll_frequency or "—" for r in live})],
	}
