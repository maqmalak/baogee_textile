"""Automatic attendance from punches (Employee Checkin).

HRMS only marks attendance for punches older than each Shift Type's `last_sync_of_checkin`, which the biometric sync
utility is meant to update (its shift sync is off here). This hourly job moves it to "now" and processes every shift
with auto attendance on, so Present / Half Day / Absent follow the punches without anyone touching the shift types.

Attendance at the first punch: HRMS only marks a day after the shift ends (plus its check-out window), so on_checkin
marks the employee Present at their first punch (a submitted Attendance with mm_provisional = 1 and the in time) and
moves its out time / working hours forward on each OUT punch. When the shift ends HRMS marks the final attendance
(status from the working-hour thresholds, late entry, early exit); adopt_provisional swaps it in under the same name.
"""
from datetime import timedelta

import frappe
from frappe.utils import add_to_date, cint, flt, getdate, now_datetime


def on_checkin(doc, method=None):
	"""Employee Checkin after_insert: provisional attendance for the punch's shift day."""
	try:
		_provisional_for(doc)
	except Exception:
		frappe.log_error(title=f"Provisional attendance failed for check-in {doc.name}")


def _provisional_for(c):
	if not c.employee or not c.shift or not c.shift_start or cint(c.skip_auto_attendance) or cint(c.get("offshift")):
		return
	day = getdate(c.shift_start)
	if day > getdate():
		return
	existing = frappe.db.get_value("Attendance", {"employee": c.employee, "attendance_date": day, "docstatus": ("<", 2)},
		["name", "mm_provisional"], as_dict=True)
	if existing:
		if cint(existing.mm_provisional):
			_refresh(existing.name, c)
		return
	shift = frappe.get_cached_doc("Shift Type", c.shift)
	if not cint(shift.enable_auto_attendance) or not shift.should_mark_attendance(c.employee, day):
		return   # holidays etc.: HRMS will not mark them either
	logs = _shift_logs(c)
	first = logs[0].time if logs else c.time
	late = cint(shift.enable_late_entry_marking) and first > c.shift_start + timedelta(minutes=cint(shift.late_entry_grace_period))
	att = frappe.new_doc("Attendance")
	att.update({"employee": c.employee, "attendance_date": day, "status": "Present", "shift": c.shift,
		"in_time": first, "late_entry": 1 if late else 0, "mm_provisional": 1})
	_set_out(att, logs)
	try:
		frappe.db.savepoint("provisional_attendance")
		att.flags.ignore_permissions = True
		att.insert()
		att.submit()
	except frappe.ValidationError:
		# e.g. on leave that day, or inactive: leave it to HRMS at shift end
		frappe.db.rollback(save_point="provisional_attendance")
		frappe.clear_messages()


def _shift_logs(c):
	return frappe.get_all("Employee Checkin", {"employee": c.employee, "shift": c.shift, "shift_start": c.shift_start,
		"skip_auto_attendance": 0}, ["time", "log_type"], order_by="time")


def _set_out(att, logs):
	"""Out time = the latest OUT punch after the first punch (the machines label punches alternately IN / OUT)."""
	outs = [l.time for l in logs if l.log_type == "OUT"]
	if outs and att.in_time and outs[-1] > att.in_time:
		att.out_time = outs[-1]
		att.working_hours = round((outs[-1] - att.in_time).total_seconds() / 3600, 2)


def _refresh(name, c):
	logs = _shift_logs(c)
	if not logs:
		return
	att = frappe._dict(in_time=logs[0].time, out_time=None, working_hours=0)
	_set_out(att, logs)
	frappe.db.set_value("Attendance", name, {"in_time": att.in_time, "out_time": att.out_time,
		"working_hours": att.working_hours}, update_modified=False)


def adopt_provisional(doc, method=None):
	"""Attendance before_insert: the final attendance for a day (HRMS at shift end, or HR by hand) replaces the
	provisional one and keeps its name, so links to it stay valid."""
	if cint(doc.get("mm_provisional")) or not doc.employee or not doc.attendance_date:
		return
	name = frappe.db.get_value("Attendance", {"employee": doc.employee, "attendance_date": doc.attendance_date,
		"mm_provisional": 1, "docstatus": ("<", 2)}, "name")
	if not name:
		return
	frappe.db.delete("Attendance", {"name": name})
	doc.name = name
	doc.flags.name_set = True


# Review tags (2026-11-20, owner's rule): anyone who punched is Present; HR decides Absent / Half Day from these tags.
TAG_NO_OUT = "Check-out Missing"   # one punch only (no check-out)
TAG_SHORT = "Half Day"             # check-in and check-out, but under SHORT_HOURS worked
SHORT_HOURS = 4


def review_tags(doc, method=None):
	"""Attendance on_submit: tag the final (not provisional) attendance for HR review."""
	if cint(doc.get("mm_provisional")) or cint(doc.get("mm_reviewed")):
		return
	try:
		_tag(doc.name, doc.in_time, doc.out_time, doc.working_hours)
	except Exception:
		frappe.log_error(title=f"Attendance review tag failed for {doc.name}")


def _tag(name, in_time, out_time, hours):
	from frappe.desk.doctype.tag.tag import DocTags

	want = None
	if in_time:
		want = TAG_NO_OUT if not out_time else (TAG_SHORT if flt(hours) < SHORT_HOURS else None)
	tags = DocTags("Attendance")
	have = [t for t in tags.get_tags(name).split(",") if t]
	for t in (TAG_NO_OUT, TAG_SHORT):
		if t in have and t != want:
			tags.remove(name, t)
	if want and want not in have:
		tags.add(name, want)
	return want


def apply_present_rule(from_date: str, to_date: str | None = None, dry_run: int = 0):
	"""Past attendance made from punches (not ATT-OLD, not provisional) that the old thresholds marked Absent / Half
	Day becomes Present, and every punch-based record gets its review tag."""
	to_date = to_date or str(now_datetime().date())
	rows = frappe.db.sql("""select a.name, a.status, a.in_time, a.out_time, a.working_hours from tabAttendance a
		where a.docstatus = 1 and a.attendance_date between %s and %s and a.name not like 'ATT-OLD-%%'
			and ifnull(a.mm_provisional, 0) = 0 and ifnull(a.mm_reviewed, 0) = 0
			and exists (select 1 from `tabEmployee Checkin` c where c.attendance = a.name)""", (from_date, to_date), as_dict=True)
	changed, tagged = 0, {}
	for r in rows:
		if r.status in ("Absent", "Half Day"):
			changed += 1
			if not cint(dry_run):
				frappe.db.set_value("Attendance", r.name, {"status": "Present", "half_day_status": None,
					"modify_half_day_status": 0}, update_modified=False)
		if cint(dry_run):
			want = TAG_NO_OUT if not r.out_time else (TAG_SHORT if flt(r.working_hours) < SHORT_HOURS else None)
		else:
			want = _tag(r.name, r.in_time, r.out_time, r.working_hours)
		if want:
			tagged[want] = tagged.get(want, 0) + 1
	if not cint(dry_run):
		frappe.db.commit()
	return f"{len(rows)} punch-based records {from_date}..{to_date}: {changed} set Present, tags {tagged}{' (dry run)' if cint(dry_run) else ''}"


REVIEW_ACTIONS = {"present": "Present", "half_day": "Half Day", "absent": "Absent"}


@frappe.whitelist(methods=["POST"])
def review(names, action):
	"""HR's decision on tagged days (Attendance page, review tabs): keep Present, or mark Half Day / Absent. The
	review tag is removed, the record is flagged mm_reviewed (so apply_present_rule never undoes it) and a comment
	records who decided."""
	from frappe.desk.doctype.tag.tag import DocTags

	frappe.only_for(("HR Manager", "HR User", "System Manager"))
	status = REVIEW_ACTIONS.get(action)
	if not status:
		frappe.throw(f"Unknown action {action}")
	names = frappe.parse_json(names) if isinstance(names, str) else names
	tags, done = DocTags("Attendance"), 0
	for name in names or []:
		a = frappe.db.get_value("Attendance", name, ["name", "docstatus", "status", "mm_provisional"], as_dict=True)
		if not a or a.docstatus != 1 or cint(a.mm_provisional):
			continue
		frappe.db.set_value("Attendance", name, {"status": status, "mm_reviewed": 1,
			"half_day_status": "Absent" if status == "Half Day" else None, "modify_half_day_status": 0})
		for t in (TAG_NO_OUT, TAG_SHORT):
			tags.remove(name, t)
		frappe.get_doc({"doctype": "Comment", "comment_type": "Info", "reference_doctype": "Attendance",
			"reference_name": name, "content": f"HR review: {a.status} → {status}"}).insert(ignore_permissions=True)
		done += 1
	frappe.db.commit()
	return {"updated": done, "status": status}


def mark_provisional(day: str | None = None):
	"""Provisional attendance for everyone who punched on `day` (default today) and has none yet, e.g. punches that
	arrived before on_checkin existed. Safe to run again."""
	day = getdate(day)
	rows = frappe.db.sql("""select c.name from `tabEmployee Checkin` c
		where c.shift_start >= %s and c.shift_start < %s + interval 1 day and c.employee is not null
			and c.shift is not null and c.skip_auto_attendance = 0 and c.attendance is null
			and not exists (select 1 from tabAttendance a where a.employee = c.employee
				and a.attendance_date = date(c.shift_start) and a.docstatus < 2)
		order by c.time""", (day, day), pluck=True)
	done = set()
	for name in rows:
		c = frappe.get_doc("Employee Checkin", name)
		if (c.employee, str(getdate(c.shift_start))) in done:
			continue
		done.add((c.employee, str(getdate(c.shift_start))))
		on_checkin(c)
	frappe.db.commit()
	return f"{len(done)} employee-day(s) checked for provisional attendance on {day}"


def process():
	now = now_datetime()
	try:
		mark_provisional()   # catch up punches the hook missed
	except Exception:
		frappe.db.rollback()
		frappe.log_error(title="Provisional attendance catch-up failed")
	for name in frappe.get_all("Shift Type", {"enable_auto_attendance": 1}, pluck="name"):
		frappe.db.set_value("Shift Type", name, "last_sync_of_checkin", add_to_date(now, minutes=-2), update_modified=False)
		try:
			frappe.get_doc("Shift Type", name).process_auto_attendance()
			frappe.db.commit()
		except Exception:
			frappe.db.rollback()
			frappe.log_error(title=f"Auto attendance failed for shift {name}")


def rebuild(from_date: str, to_date: str | None = None):
	"""Redo attendance from punches for a period, e.g. after employees' shifts changed: drop the attendance auto
	attendance made (not the old-site ATT-OLD records or manual ones), re-read each punch's shift, then process."""
	to_date = to_date or str(now_datetime().date())
	auto = frappe.db.sql_list("""select a.name from tabAttendance a where a.attendance_date between %s and %s
		and a.name not like 'ATT-OLD-%%' and (a.status = 'Absent' and ifnull(a.leave_type, '') = '' or a.mm_provisional = 1
		or exists (select 1 from `tabEmployee Checkin` c where c.attendance = a.name))""", (from_date, to_date))
	if auto:
		frappe.db.sql("update `tabEmployee Checkin` set attendance = null where attendance in %s", (auto,))
		frappe.db.sql("delete from tabAttendance where name in %s", (auto,))
	n = 0
	for name in frappe.get_all("Employee Checkin", {"time": ["between", [from_date, f"{to_date} 23:59:59"]],
			"attendance": ["is", "not set"], "skip_auto_attendance": 0}, pluck="name"):
		c = frappe.get_doc("Employee Checkin", name)
		c.fetch_shift()
		c.db_update()
		n += 1
	for name in frappe.get_all("Shift Type", {"enable_auto_attendance": 1}, pluck="name"):
		frappe.db.set_value("Shift Type", name, "process_attendance_after", from_date, update_modified=False)
	frappe.db.commit()
	process()
	return f"removed {len(auto)} auto attendance records, re-read shift on {n} punches, processed shifts"


def switch_machines_to_frappe(sync_from: str | None = None):
	"""Let biometric_sync pull the gate machines (after the local sync tool is stopped): Auto Sync on, every
	15 minutes, starting from `sync_from` (default today 07:00). Punches already here are skipped as duplicates."""
	from frappe.utils import getdate, nowdate

	start = sync_from or f"{getdate(nowdate())} 07:00:00"
	names = frappe.get_all("Biometric Device", {"enabled": 1}, pluck="name")
	for name in names:
		frappe.db.set_value("Biometric Device", name, {"auto_sync": 1, "sync_interval": 15, "sync_from": start}, update_modified=False)
	frappe.db.set_single_value("Biometric Sync Settings", "enable_scheduled_sync", 1)
	frappe.db.commit()
	return f"Auto Sync on for {len(names)} machine(s) from {start}: {', '.join(names)}"


def relabel_checkins(from_date: str, to_date: str | None = None, dry_run: int = 0):
	"""The gate machines send one key for every punch (MAIN_GATE always 3, MAIN_GATE2 always 0), so every check-in was
	stored as IN. Relabel by order instead: per employee and day, 1st punch IN, 2nd OUT, 3rd IN… (the same rule as the
	machines' "Alternate IN/OUT" mode). Attendance is not affected: the shifts already read punches alternately."""
	from frappe.utils import cint, getdate

	to_date = to_date or str(now_datetime().date())
	rows = frappe.db.sql("""select name, employee, date(time) d, log_type from `tabEmployee Checkin`
		where time >= %s and time < %s + interval 1 day and employee is not null order by employee, time, name""",
		(getdate(from_date), getdate(to_date)), as_dict=True)
	changed, seen = 0, {}
	for r in rows:
		key = (r.employee, r.d)
		n = seen.get(key, 0)
		seen[key] = n + 1
		want = "IN" if n % 2 == 0 else "OUT"
		if r.log_type != want:
			changed += 1
			if not cint(dry_run):
				frappe.db.set_value("Employee Checkin", r.name, "log_type", want, update_modified=False)
				frappe.db.sql("update `tabBiometric Log` set log_type = %s where employee_checkin = %s", (want, r.name))
	if not cint(dry_run):
		frappe.db.commit()
	return f"{len(rows)} check-ins from {from_date} to {to_date}: {changed} relabelled{' (dry run)' if cint(dry_run) else ''}"


def set_machines_alternate():
	"""Both gate machines: log type by order (1st IN, 2nd OUT…), since nobody presses the IN/OUT keys."""
	names = frappe.get_all("Biometric Device", pluck="name")
	for n in names:
		frappe.db.set_value("Biometric Device", n, "log_type_mode", "Alternate IN/OUT")
	frappe.db.set_single_value("Biometric Sync Settings", "default_log_type_mode", "Alternate IN/OUT")
	frappe.db.commit()
	return f"Alternate IN/OUT on {len(names)} machine(s)"


def repair_day(day: str | None = None, repeat_seconds: int = 300, dry_run: int = 0):
	"""Put one day's punches right after the live-capture labelling bug (2026-11-20): drop repeat scans (the same
	person again within `repeat_seconds`; their Biometric Log is kept and marked Duplicate), relabel the rest
	IN / OUT by order, then create / refresh the provisional attendance from them."""
	day = getdate(day)
	rows = frappe.db.sql("""select name, employee, time, attendance from `tabEmployee Checkin`
		where time >= %s and time < %s + interval 1 day and employee is not null order by employee, time, name""",
		(day, day), as_dict=True)
	drop, last = [], {}
	for r in rows:
		prev = last.get(r.employee)
		if prev and (r.time - prev).total_seconds() < cint(repeat_seconds) and not r.attendance:
			drop.append(r.name)
			continue
		last[r.employee] = r.time
	if not cint(dry_run):
		for name in drop:
			frappe.db.sql("""update `tabBiometric Log` set status = 'Duplicate', employee_checkin = null,
				error = 'Repeat scan within %s seconds (removed by repair_day)' where employee_checkin = %s""",
				(cint(repeat_seconds), name))
			frappe.delete_doc("Employee Checkin", name, ignore_permissions=True, force=True)
		frappe.db.commit()
	relabel = relabel_checkins(str(day), str(day), dry_run=dry_run)
	if cint(dry_run):
		return f"would drop {len(drop)} repeat scan(s); {relabel}"
	for name in frappe.get_all("Attendance", {"attendance_date": day, "mm_provisional": 1, "docstatus": 1}, pluck="name"):
		emp = frappe.db.get_value("Attendance", name, "employee")
		c = frappe.get_all("Employee Checkin", {"employee": emp, "time": ["between", [day, f"{day} 23:59:59"]], "shift": ["is", "set"]},
			["name"], order_by="time", limit=1)
		if c:
			_refresh(name, frappe.get_doc("Employee Checkin", c[0].name))
	frappe.db.commit()
	return f"dropped {len(drop)} repeat scan(s); {relabel}; {mark_provisional(str(day))}"
