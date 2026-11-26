"""Helpers for the React Data Import page (pages/Tools/DataImportPage.tsx). The import itself is Frappe's own
Data Import (frappe.core.doctype.data_import): preview, column mapping, background import and logs."""

import frappe
from frappe import _
from frappe.model import no_value_fields, table_fields

SKIP = set(no_value_fields) | {"Button", "Attach Image"} | set(table_fields)


def _importable(meta):
	return [df for df in meta.fields if df.fieldtype not in SKIP and not df.hidden and not (df.read_only and not df.reqd)]


@frappe.whitelist()
def doctype_info(doctype: str) -> dict:
	"""Fields to put in a template, mapping choices for the columns, and what the DocType allows."""
	frappe.has_permission(doctype, "read", throw=True)
	meta = frappe.get_meta(doctype)
	parent = _importable(meta)
	options = [{"value": "name", "label": _("ID"), "group": _(doctype)}]
	options += [{"value": df.fieldname, "label": _(df.label or df.fieldname), "group": _(doctype), "reqd": df.reqd} for df in parent]
	children = []
	for t in meta.get_table_fields():
		cm = frappe.get_meta(t.options)
		cf = _importable(cm)
		children.append({"fieldname": t.fieldname, "label": _(t.label), "doctype": t.options, "required": [d.fieldname for d in cf if d.reqd],
			"fields": [{"fieldname": d.fieldname, "label": _(d.label or d.fieldname), "fieldtype": d.fieldtype, "reqd": d.reqd} for d in cf]})
		options += [{"value": f"{t.options}:{df.fieldname}", "label": f"{_(df.label or df.fieldname)} ({_(t.label)})", "group": _(t.label), "reqd": df.reqd} for df in cf]
	return {
		"doctype": doctype,
		"is_submittable": meta.is_submittable,
		"autoname": meta.autoname,
		"required": [df.fieldname for df in parent if df.reqd],
		"fields": [{"fieldname": df.fieldname, "label": _(df.label or df.fieldname), "fieldtype": df.fieldtype, "reqd": df.reqd} for df in parent],
		"children": children,
		"options": options,
		"can_create": frappe.has_permission(doctype, "create"),
		"can_write": frappe.has_permission(doctype, "write"),
		"records": frappe.db.count(doctype) if not meta.issingle else 0,
	}


@frappe.whitelist()
def template_fields(doctype: str, which: str = "required", fields: str | list | None = None) -> dict:
	"""export_fields for frappe's download_template: required fields, all importable fields, or a chosen list."""
	info = doctype_info(doctype)
	if which == "chosen" and fields:
		# parent fields as "fieldname", child-table fields as "<table fieldname>:fieldname"
		chosen = frappe.parse_json(fields) if isinstance(fields, str) else fields
		out = {doctype: ["name", *[f for f in chosen if f != "name" and ":" not in f]]}
		tables = {c["fieldname"] for c in info["children"]}
		for f in chosen:  # child fields as "<table fieldname>:<fieldname>"
			if ":" in f:
				tbl, cf = f.split(":", 1)
				if tbl in tables:
					out.setdefault(tbl, ["name"]).append(cf)
	elif which == "all":
		out = {doctype: ["name", *[f["fieldname"] for f in info["fields"]]]}
		for c in info["children"]:
			cm = frappe.get_meta(c["doctype"])
			out[c["fieldname"]] = ["name", *[df.fieldname for df in _importable(cm)]]
	else:
		out = {doctype: ["name", *info["required"]]}
		for c in info["children"]:
			if c["required"]:
				out[c["fieldname"]] = ["name", *c["required"]]
	return out


@frappe.whitelist()
def recent_imports(limit: int = 50) -> list:
	"""Data Imports with their success / failure counts for the History tab."""
	frappe.has_permission("Data Import", "read", throw=True)
	rows = frappe.get_all("Data Import", fields=["name", "reference_doctype", "import_type", "status", "payload_count", "import_file",
		"submit_after_import", "owner", "creation", "modified"], order_by="creation desc", limit=int(limit))
	if rows:
		counts = frappe.db.sql("""select data_import, sum(success = 1) ok, sum(success = 0) failed from `tabData Import Log`
			where data_import in %s group by data_import""", [tuple(r.name for r in rows)], as_dict=True)
		by = {c.data_import: c for c in counts}
		for r in rows:
			c = by.get(r.name) or {}
			r.success, r.failed = int(c.get("ok") or 0), int(c.get("failed") or 0)
			r.file_name = (r.import_file or "").rsplit("/", 1)[-1]
	return rows
