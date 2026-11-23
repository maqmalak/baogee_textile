"""Approval workflows (Frappe Workflow), created idempotently:
	bench --site baogee execute baogee_textile.workflows.make_workflows

Expense Claim:  Draft --Send for Approval--> Pending Approval --Approve--> Approved (submitted)
                                                              --Reject--> Rejected (submitted)
                                                              --Send Back--> Draft
                Approved / Rejected --Cancel (HR Manager)--> Cancelled (a paid claim must have its payment cancelled first)
The React form (ExpenseClaimFormPage) reads the allowed actions with frappe.model.workflow.get_transitions and runs
them with apply_workflow, so the buttons follow the user's roles. Reimbursing (Payment Entry) stays outside the
workflow: an Approved claim shows Unpaid → Paid in its status.
"""

import frappe

STATES = {"Draft": "", "Pending Approval": "warning", "Approved": "success", "Rejected": "danger", "Cancelled": "inverse"}
ACTIONS = ("Send for Approval", "Approve", "Reject", "Send Back", "Cancel")


def _masters():
	for state, style in STATES.items():
		if not frappe.db.exists("Workflow State", state):
			frappe.get_doc({"doctype": "Workflow State", "workflow_state_name": state, "style": style.title() if style else ""}).insert(ignore_permissions=True)
	for action in ACTIONS:
		if not frappe.db.exists("Workflow Action Master", action):
			frappe.get_doc({"doctype": "Workflow Action Master", "workflow_action_name": action}).insert(ignore_permissions=True)


def make_expense_claim_workflow():
	_masters()
	name = "Expense Claim Approval"
	doc = frappe.get_doc("Workflow", name) if frappe.db.exists("Workflow", name) else frappe.new_doc("Workflow")
	doc.update({
		"workflow_name": name, "document_type": "Expense Claim", "is_active": 1, "send_email_alert": 0,
		"workflow_state_field": "workflow_state", "override_status": 1,
	})
	doc.set("states", [
		{"state": "Draft", "doc_status": "0", "allow_edit": "HR User", "update_field": "approval_status", "update_value": "Draft"},
		{"state": "Draft", "doc_status": "0", "allow_edit": "HR Manager", "update_field": "approval_status", "update_value": "Draft"},
		{"state": "Pending Approval", "doc_status": "0", "allow_edit": "Expense Approver", "update_field": "approval_status", "update_value": "Draft"},
		{"state": "Approved", "doc_status": "1", "allow_edit": "Expense Approver", "update_field": "approval_status", "update_value": "Approved"},
		{"state": "Rejected", "doc_status": "1", "allow_edit": "Expense Approver", "update_field": "approval_status", "update_value": "Rejected"},
		{"state": "Cancelled", "doc_status": "2", "allow_edit": "HR Manager", "update_field": "approval_status", "update_value": "Cancelled"},
	])
	t = lambda s, a, n, role: {"state": s, "action": a, "next_state": n, "allowed": role, "allow_self_approval": 1}  # noqa: E731
	doc.set("transitions", [
		t("Draft", "Send for Approval", "Pending Approval", "HR User"),
		t("Draft", "Send for Approval", "Pending Approval", "HR Manager"),
		t("Pending Approval", "Approve", "Approved", "Expense Approver"),
		t("Pending Approval", "Reject", "Rejected", "Expense Approver"),
		t("Pending Approval", "Send Back", "Draft", "Expense Approver"),
		t("Approved", "Cancel", "Cancelled", "HR Manager"),
		t("Rejected", "Cancel", "Cancelled", "HR Manager"),
	])
	doc.save(ignore_permissions=True)
	# claims made before the workflow existed: give them a state matching where they are
	frappe.db.sql("""update `tabExpense Claim` set workflow_state = case
		when docstatus = 1 and approval_status = 'Rejected' then 'Rejected'
		when docstatus = 1 then 'Approved' when docstatus = 2 then 'Cancelled' else 'Draft' end
		where ifnull(workflow_state, '') = ''""")
	return doc.name


def make_workflows():
	out = [make_expense_claim_workflow()]
	frappe.db.commit()
	return out
