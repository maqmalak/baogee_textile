"""Frappe Insights 2.2.x connects its "Site DB" source with ssl=False *and* ssl_verify_cert=True. pymysql reads the
second as "use TLS and verify the certificate", so on a MariaDB that offers TLS with a self-signed certificate (11.4+
does by default) every Insights query fails with CERTIFICATE_VERIFY_FAILED, while Frappe's own connection (no TLS)
works. This makes the Site DB connect the way Frappe does: TLS off. Applied before every request and background job
(hooks) and by insights_hr.build; does nothing when Insights is not installed.
"""
import frappe

_PATCHED = False


def apply(*args, **kwargs):
	global _PATCHED
	if _PATCHED:
		return
	try:
		from insights.insights.doctype.insights_data_source.sources import frappe_db
	except ImportError:
		return
	original = frappe_db.get_sqlalchemy_engine

	def get_sqlalchemy_engine(connect_args=None, **kw):
		if kw.get("ssl") is False and "connection_string" not in kw:
			kw.pop("ssl", None)
			kw.pop("ssl_verify_cert", None)
			kw["ssl_disabled"] = True
		return original(connect_args=connect_args, **kw)

	frappe_db.get_sqlalchemy_engine = get_sqlalchemy_engine
	_PATCHED = True
