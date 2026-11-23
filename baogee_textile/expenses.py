"""Expense Claim helpers for the React form (pages/HR/ExpenseClaimFormPage.tsx): defaults for a new claim, the
employee's open advances to adjust, reimbursing in one step and the payments made against a claim.
HRMS rules apply unchanged: the claim is submitted as Approved or Rejected, GL entries come from HRMS."""

import frappe
from frappe import _
from frappe.utils import flt, nowdate

APPROVER_ROLES = ("Expense Approver", "HR Manager")


def _approvers() -> list:
	users = frappe.get_all("Has Role", filters={"role": ("in", APPROVER_ROLES), "parenttype": "User"}, pluck="parent", distinct=True)
	rows = frappe.get_all("User", filters={"name": ("in", users or [""]), "enabled": 1, "user_type": "System User"},
		fields=["name", "full_name"], order_by="full_name asc")
	return [{"value": r.name, "label": r.full_name or r.name} for r in rows if r.name not in ("Guest",)]


@frappe.whitelist()
def claim_defaults(employee: str | None = None, company: str | None = None) -> dict:
	"""Employee details, the expense approver (employee → department → current user), payable account, cost centre."""
	from hrms.hr.doctype.expense_claim.expense_claim import get_default_payable_account

	frappe.has_permission("Expense Claim", "create", throw=True)
	out = {"approvers": _approvers()}
	approver = None
	if employee:
		frappe.has_permission("Employee", "read", employee, throw=True)
		e = frappe.db.get_value("Employee", employee, ["employee_name", "department", "company", "expense_approver", "user_id"], as_dict=True) or {}
		out.update(employee_name=e.get("employee_name"), department=e.get("department"), company=e.get("company") or company)
		company = out["company"]
		approver = e.get("expense_approver")
		if not approver and e.get("department"):
			approver = frappe.db.get_value("Department Approver",
				{"parent": e["department"], "parentfield": "expense_approvers"}, "approver", order_by="idx asc")
	if not approver and frappe.session.user in {a["value"] for a in out["approvers"]}:
		approver = frappe.session.user
	out["expense_approver"] = approver
	if company:
		out["company"] = company
		out["payable_account"] = get_default_payable_account(company)
		out["cost_center"] = frappe.get_cached_value("Company", company, "cost_center")
		out["currency"] = frappe.get_cached_value("Company", company, "default_currency")
	return out


@frappe.whitelist()
def claim_advances(employee: str, company: str, currency: str | None = None) -> list:
	"""Paid advances of the employee not yet fully claimed or returned, with the amount HRMS would allocate."""
	from hrms.hr.doctype.expense_claim.expense_claim import get_advances

	rows = get_advances({"doctype": "Expense Claim", "employee": employee, "company": company, "currency": currency})
	out = []
	for r in rows or []:
		r = r.as_dict() if hasattr(r, "as_dict") else dict(r)
		r.pop("name", None), r.pop("parent", None), r.pop("idx", None)
		r["purpose"] = frappe.db.get_value("Employee Advance", r.get("employee_advance"), "purpose")
		out.append(r)
	return out


@frappe.whitelist(methods=["POST"])
def reimburse(claim: str, mode_of_payment: str | None = None, posting_date: str | None = None) -> dict:
	"""Pay the outstanding amount of an approved, submitted claim: one submitted Payment Entry."""
	from erpnext.accounts.doctype.sales_invoice.sales_invoice import get_bank_cash_account
	from hrms.overrides.employee_payment_entry import get_payment_entry_for_employee

	doc = frappe.get_doc("Expense Claim", claim)
	if doc.docstatus != 1 or doc.approval_status != "Approved":
		frappe.throw(_("Approve the claim before reimbursing it."))
	if doc.status == "Paid":
		frappe.throw(_("This claim is already paid."))
	pe = get_payment_entry_for_employee("Expense Claim", doc.name)
	if mode_of_payment:
		pe.mode_of_payment = mode_of_payment
		acc = (get_bank_cash_account(mode_of_payment, doc.company) or {}).get("account")
		if acc:
			pe.paid_from = acc
	pe.posting_date = posting_date or nowdate()
	if pe.paid_from and frappe.get_cached_value("Account", pe.paid_from, "account_type") == "Bank":
		pe.reference_no = pe.reference_no or doc.name
		pe.reference_date = pe.reference_date or pe.posting_date
	pe.insert()
	pe.submit()
	return {"payment_entry": pe.name, "amount": flt(pe.paid_amount)}


@frappe.whitelist()
def claim_payments(claim: str) -> list:
	frappe.has_permission("Expense Claim", "read", claim, throw=True)
	return frappe.db.sql("""select pe.name, pe.posting_date, pe.mode_of_payment, ref.allocated_amount amount
		from `tabPayment Entry Reference` ref join `tabPayment Entry` pe on pe.name = ref.parent
		where ref.reference_doctype = 'Expense Claim' and ref.reference_name = %s and pe.docstatus = 1
		order by pe.posting_date""", claim, as_dict=True)
