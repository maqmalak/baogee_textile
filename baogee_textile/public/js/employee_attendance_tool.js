// HR review of attendance marked from punches (baogee_textile.attendance): anyone who punched is Present; here HR
// reviews the days with a missing check-out or short hours and keeps them Present or marks Half Day / Absent —
// row by row, for all of a list, or with hour rules (under A h → Absent, under H h → Half Day).
// Same server methods as the React Attendance page.
frappe.ui.form.on("Employee Attendance Tool", {
	refresh(frm) {
		if (!frm.fields_dict.mm_review_html) return;
		// Collapsible, open by default; a close is remembered (Frappe stores it under the section's css_class).
		const section = frm.fields_dict.mm_review_section?.section || frm.fields_dict.mm_review_html.section;
		if (section) section.df.css_class = "mm-review-section";   // Frappe then saves open / closed in localStorage
		if (section && !localStorage.getItem("mm-review-section-closed")) {
			section.expanded_by_user = true;
			section.collapse(false);
		}
		frm.mm_review = new MMReview(frm);
	},
	company: (frm) => frm.mm_review?.reload(),
	branch: (frm) => frm.mm_review?.reload(),
	department: (frm) => frm.mm_review?.reload(),
});

const MM_H = "baogee_textile.hr_insights.";
const MM_ACTIONS = [
	["present", __("Keep Present"), "btn-success"],
	["half_day", __("Mark Half Day"), "btn-warning"],
	["absent", __("Mark Absent"), "btn-danger"],
];

class MMReview {
	constructor(frm) {
		this.frm = frm;
		this.$w = frm.fields_dict.mm_review_html.$wrapper;
		const today = frappe.datetime.get_today();
		const saved = JSON.parse(localStorage.getItem("mm_review_tool") || "{}");
		this.s = Object.assign({ from: frappe.datetime.month_start(), to: today, tab: "Half Day", short: 4, absent: 2, half: 4 }, saved);
		this.selected = new Set();
		this.render();
		this.load();
	}

	save() {
		const { from, to, tab, short, absent, half } = this.s;
		localStorage.setItem("mm_review_tool", JSON.stringify({ from, to, tab, short, absent, half }));
	}

	filters() {
		const d = this.frm.doc;
		return { from_date: this.s.from, to_date: this.s.to, company: d.company || undefined, department: d.department || undefined,
			branch: d.branch || undefined, short_hours: this.s.short };
	}

	render() {
		const s = this.s;
		this.$w.html(`
			<div class="mm-review" style="border:1px solid var(--border-color);border-radius:8px;padding:12px">
				<p class="text-muted small" style="margin-bottom:10px">${__("Everyone who punched is marked Present. Review the days below and keep them Present or mark Half Day / Absent. Company, Branch and Department above filter this list too.")}</p>
				<div class="flex flex-wrap" style="gap:8px;align-items:center;margin-bottom:10px">
					<label class="small" style="margin:0">${__("From")} <input type="date" class="form-control input-xs mm-from" style="display:inline-block;width:150px" value="${s.from}"></label>
					<label class="small" style="margin:0">${__("To")} <input type="date" class="form-control input-xs mm-to" style="display:inline-block;width:150px" value="${s.to}"></label>
					<div class="btn-group mm-tabs" style="margin-left:8px">
						<button class="btn btn-xs ${s.tab === "Check-out Missing" ? "btn-primary" : "btn-default"}" data-tab="Check-out Missing">${__("Check-out missing")} <span class="badge mm-n-out">…</span></button>
						<button class="btn btn-xs ${s.tab === "Half Day" ? "btn-primary" : "btn-default"}" data-tab="Half Day">${__("Under {0} hours", [s.short])} <span class="badge mm-n-short">…</span></button>
						<button class="btn btn-xs ${s.tab === "Reviewed" ? "btn-primary" : "btn-default"}" data-tab="Reviewed">${__("Reviewed")} <span class="badge mm-n-done">…</span></button>
					</div>
					${s.tab === "Half Day" ? `<label class="small" style="margin:0">${__("Show under")} <input type="number" min="0.5" max="24" step="0.5" class="form-control input-xs mm-short" style="display:inline-block;width:70px" value="${s.short}"> h</label>` : ""}
				</div>
				${s.tab === "Half Day" ? `
				<div class="mm-rules" style="background:var(--subtle-fg);border-radius:6px;padding:8px 10px;margin-bottom:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center">
					<b>${__("Hour rules")}:</b>
					${__("under")} <input type="number" min="0" max="24" step="0.5" class="form-control input-xs mm-absent" style="width:65px" value="${s.absent}"> h → <b class="text-danger">${__("Absent")}</b> <span class="badge mm-p-absent">…</span>
					· ${__("under")} <input type="number" min="0" max="24" step="0.5" class="form-control input-xs mm-half" style="width:65px" value="${s.half}"> h → <b class="text-warning">${__("Half Day")}</b> <span class="badge mm-p-half">…</span>
					<span class="text-muted">· ${__("more stays Present")}</span>
					<button class="btn btn-xs btn-primary mm-apply-rules" style="margin-left:auto">${__("Apply rules")}</button>
				</div>` : ""}
				<div class="flex flex-wrap mm-bar" style="gap:6px;align-items:center;margin-bottom:8px"></div>
				<div class="mm-list" style="max-height:480px;overflow:auto"></div>
			</div>`);
		const $ = (q) => this.$w.find(q);
		$(".mm-from").on("change", (e) => { s.from = e.target.value; this.reload(); });
		$(".mm-to").on("change", (e) => { s.to = e.target.value; this.reload(); });
		$(".mm-tabs button").on("click", (e) => { s.tab = $(e.currentTarget).attr("data-tab") || e.currentTarget.dataset.tab; this.selected.clear(); this.save(); this.render(); this.load(); });
		$(".mm-short").on("change", (e) => { const v = +e.target.value; if (v > 0 && v <= 24) { s.short = v; this.selected.clear(); this.save(); this.render(); this.load(); } });
		$(".mm-absent, .mm-half").on("change", () => { s.absent = +$(".mm-absent").val(); s.half = +$(".mm-half").val(); this.save(); this.preview(); });
		$(".mm-apply-rules").on("click", () => this.applyRules());
	}

	reload() {
		this.selected.clear();
		this.save();
		this.load();
	}

	async load() {
		const f = this.filters();
		const $ = (q) => this.$w.find(q);
		$(".mm-list").html(`<p class="text-muted">${__("Loading…")}</p>`);
		try {
			const [ov, recs] = await Promise.all([
				frappe.xcall(MM_H + "attendance_overview", f),
				frappe.xcall(MM_H + "attendance_records", { ...f, status: "review:" + this.s.tab, page_length: 500, sort_by: "attendance_date", sort_order: "desc" }),
			]);
			$(".mm-n-out").text(ov.review?.["Check-out Missing"] ?? 0);
			$(".mm-n-short").text(ov.review?.["Half Day"] ?? 0);
			$(".mm-n-done").text(ov.review?.["Reviewed"] ?? 0);
			this.rows = recs.rows;
			this.total = recs.total;
			this.renderList();
			if (this.s.tab === "Half Day") this.preview();
		} catch (e) {
			$(".mm-list").html(`<p class="text-danger">${__("Could not load the review list.")}</p>`);
		}
	}

	/** Rows passing the column filters (typed in the row under the headers). */
	shown() {
		const f = this.colf || {};
		const has = (v, q) => String(v || "").toLowerCase().includes(q.toLowerCase());
		const t = (v) => (v ? String(v).slice(11, 16) : "");
		return (this.rows || []).filter((r) =>
			(!f.employee || has(r.employee_name, f.employee) || has(r.employee, f.employee) || has(r.designation, f.employee))
			&& (!f.date || has(frappe.datetime.str_to_user(r.attendance_date), f.date) || has(r.attendance_date, f.date))
			&& (!f.status || (f.status === "__reviewed" ? r.reviewed : f.status === "__todo" ? !r.reviewed : r.status === f.status))
			&& (!f.department || has(r.department, f.department))
			&& (!f.shift || r.shift === f.shift)
			&& (!f.inout || has(`${t(r.in_time)} ${t(r.out_time)}`, f.inout))
			&& (!f.hours || mm_hours_match(r.out_time ? +r.working_hours || 0 : null, f.hours)));
	}

	filtering() {
		return Object.values(this.colf || {}).some((v) => v);
	}

	renderList() {
		const rows = this.rows || [];
		if (!rows.length) {
			this.$w.find(".mm-list").html(`<p class="text-muted" style="padding:16px 0;text-align:center">${__("Nothing to review for this period and these filters.")}</p>`);
			this.renderBar();
			return;
		}
		this.colf = this.colf || {};
		const esc = frappe.utils.escape_html;
		const f = this.colf;
		const opt = (vals, cur) => vals.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(l)}</option>`).join("");
		const statuses = [...new Set(rows.map((r) => r.status))].map((v) => [v, __(v)]);
		const shifts = [...new Set(rows.map((r) => r.shift).filter(Boolean))].sort().map((v) => [v, v]);
		const inp = (k, ph, w) => `<input class="form-control input-xs mm-colf" data-k="${k}" placeholder="${esc(ph)}" value="${esc(f[k] || "")}" style="${w ? `width:${w}px;` : ""}min-width:0">`;
		const sel = (k, all, vals) => `<select class="form-control input-xs mm-colf" data-k="${k}"><option value="">${esc(all)}</option>${opt(vals, f[k] || "")}</select>`;
		this.$w.find(".mm-list").html(`
			<table class="table table-bordered table-condensed" style="margin:0">
				<thead>
					<tr><th style="width:28px"><input type="checkbox" class="mm-tick-all"></th><th>${__("Employee")}</th><th>${__("Date")}</th><th>${__("Status")}</th><th>${__("Department")}</th><th>${__("Shift")}</th><th>${__("In → Out")}</th><th style="text-align:right">${__("Hours")}</th></tr>
					<tr class="mm-filter-row" style="background:var(--subtle-fg)">
						<th><a class="mm-colf-clear small" title="${__("Clear filters")}" style="cursor:pointer">✕</a></th>
						<th>${inp("employee", __("Name, ID, designation"))}</th>
						<th>${inp("date", __("e.g. 19-11"), 90)}</th>
						<th>${sel("status", __("All"), [...statuses, ["__todo", __("To review")], ["__reviewed", __("HR reviewed")]])}</th>
						<th>${inp("department", __("Department"))}</th>
						<th>${sel("shift", __("All"), shifts)}</th>
						<th>${inp("inout", __("e.g. 08:"), 90)}</th>
						<th>${inp("hours", "<2, >3, 2-4", 80)}</th>
					</tr>
				</thead>
				<tbody class="mm-body"></tbody>
			</table>
			<p class="text-muted small mm-foot" style="margin-top:4px"></p>`);
		this.$w.find(".mm-colf").on("input change", (e) => { this.colf[e.target.dataset.k] = e.target.value.trim(); this.renderBody(); });
		this.$w.find(".mm-colf-clear").on("click", () => { this.colf = {}; this.renderList(); });
		this.$w.find(".mm-tick-all").on("change", (e) => {
			this.shown().forEach((r) => (e.target.checked ? this.selected.add(r.name) : this.selected.delete(r.name)));
			this.$w.find(".mm-tick").prop("checked", e.target.checked);
			this.renderBar();
		});
		this.renderBody();
	}

	renderBody() {
		const esc = frappe.utils.escape_html;
		const t = (v) => (v ? String(v).slice(11, 16) : "--:--");
		const rows = this.shown();
		this.$w.find(".mm-body").html(rows.length ? rows.map((r) => `
			<tr>
				<td><input type="checkbox" class="mm-tick" data-name="${esc(r.name)}" ${this.selected.has(r.name) ? "checked" : ""}></td>
				<td><a href="${frappe.utils.get_form_link("Attendance", r.name)}" target="_blank">${esc(r.employee_name || r.employee)}</a><div class="text-muted small">${esc(r.employee)}${r.designation ? " · " + esc(r.designation) : ""}</div></td>
				<td>${frappe.datetime.str_to_user(r.attendance_date)}</td>
				<td>${mm_status(r)}</td>
				<td>${esc(r.department || "")}</td>
				<td>${esc(r.shift || "")}</td>
				<td style="font-family:monospace">${t(r.in_time)} → ${t(r.out_time)}</td>
				<td style="text-align:right">${r.out_time ? (+r.working_hours || 0).toFixed(2) : "—"}</td>
			</tr>`).join("") : `<tr><td colspan="8" class="text-muted" style="text-align:center;padding:14px">${__("No rows match the column filters.")}</td></tr>`);
		const all = this.rows.length;
		this.$w.find(".mm-foot").text(
			(this.filtering() ? __("{0} of {1} rows match the column filters.", [rows.length, all]) + " " : "")
			+ (this.total > all ? __("Loaded {0} of {1}; narrow the dates to see the rest.", [all, this.total]) : ""));
		this.$w.find(".mm-tick-all").prop("checked", rows.length > 0 && rows.every((r) => this.selected.has(r.name)));
		this.$w.find(".mm-tick").on("change", (e) => {
			const n = e.target.dataset.name;
			e.target.checked ? this.selected.add(n) : this.selected.delete(n);
			this.renderBar();
		});
		this.renderBar();
	}

	renderBar() {
		const n = this.selected.size;
		const $bar = this.$w.find(".mm-bar").empty();
		if (n) {
			$bar.append(`<b>${__("{0} ticked", [n])}:</b>`);
			MM_ACTIONS.forEach(([action, label, cls]) =>
				$(`<button class="btn btn-xs ${cls}">${label} (${n})</button>`).on("click", () => this.review([...this.selected], action, label)).appendTo($bar));
			$(`<a class="small text-muted" style="cursor:pointer">${__("Clear ticks")}</a>`).on("click", () => { this.selected.clear(); this.renderBody(); }).appendTo($bar);
		} else if (this.s.tab !== "Reviewed" && this.filtering()) {
			// column filters on: "all" means the rows shown, not the whole server list
			const names = this.shown().map((r) => r.name);
			if (!names.length) return;
			$bar.append(`<span class="text-muted small">${__("Tick rows, or apply to the {0} rows shown:", [names.length])}</span>`);
			MM_ACTIONS.forEach(([action, label]) =>
				$(`<button class="btn btn-xs btn-default">${__("{0} for {1} shown", [label, names.length])}</button>`).on("click", () =>
					frappe.confirm(__("{0} for the {1} rows shown by the column filters?", [label, names.length]), () => this.review(names, action, label))).appendTo($bar));
		} else if (this.total && this.s.tab !== "Reviewed") {
			$bar.append(`<span class="text-muted small">${__("Tick rows to decide them, or apply to all {0}:", [this.total])}</span>`);
			MM_ACTIONS.forEach(([action, label]) =>
				$(`<button class="btn btn-xs btn-default">${__("{0} for all {1}", [label, this.total])}</button>`).on("click", () => this.reviewAll(action, label)).appendTo($bar));
		}
	}

	async review(names, action, label) {
		const r = await frappe.xcall("baogee_textile.attendance.review", { names: JSON.stringify(names), action });
		frappe.show_alert({ message: __("{0}: {1} record(s)", [label, r.updated]), indicator: "green" });
		this.selected.clear();
		this.load();
	}

	reviewAll(action, label) {
		frappe.confirm(__("{0} for all {1} days in this list ({2} to {3}, current filters)? They are marked HR reviewed.", [label, this.total, this.s.from, this.s.to]), async () => {
			const r = await frappe.xcall(MM_H + "review_all", { ...this.filters(), tag: this.s.tab, action });
			frappe.show_alert({ message: __("{0}: {1} record(s)", [label, r.updated]), indicator: "green" });
			this.selected.clear();
			this.load();
		});
	}

	async preview() {
		const { absent, half } = this.s;
		const $ = (q) => this.$w.find(q);
		if (!(absent >= 0 && half <= 24 && absent <= half)) {
			$(".mm-p-absent, .mm-p-half").text("?");
			return;
		}
		const r = await frappe.xcall(MM_H + "review_rules", { ...this.filters(), absent_hours: absent, half_day_hours: half, dry_run: 1 });
		this.rulePreview = r;
		$(".mm-p-absent").text(r.absent);
		$(".mm-p-half").text(r.half_day);
		$(".mm-apply-rules").text(__("Apply rules ({0})", [r.absent + r.half_day])).prop("disabled", !(r.absent + r.half_day));
	}

	applyRules() {
		const { absent, half } = this.s;
		const p = this.rulePreview || { absent: 0, half_day: 0 };
		if (absent > half) return frappe.msgprint(__("The Absent limit must be at or below the Half Day limit."));
		frappe.confirm(__("Apply the hour rules ({0} to {1}, current filters)? {2} days under {3} h → Absent, {4} days {3}–{5} h → Half Day. Days already reviewed are not touched.",
			[this.s.from, this.s.to, p.absent, absent, p.half_day, half]), async () => {
			const r = await frappe.xcall(MM_H + "review_rules", { ...this.filters(), absent_hours: absent, half_day_hours: half, dry_run: 0 });
			frappe.show_alert({ message: __("Rules applied: {0} Absent, {1} Half Day", [r.absent, r.half_day]), indicator: "green" });
			this.load();
		});
	}
}

const MM_STATUS_COLOR = { Present: "green", "Half Day": "orange", Absent: "red", "On Leave": "blue", "Work From Home": "purple" };
function mm_status(r) {
	const tags = (r.tags || "").split(",").filter(Boolean);
	const pill = (text, color) => `<span class="indicator-pill ${color}" style="margin:0 4px 2px 0">${frappe.utils.escape_html(__(text))}</span>`;
	let html = pill(r.status, MM_STATUS_COLOR[r.status] || "gray");
	if (tags.includes("Check-out Missing")) html += pill("Check-out missing", "red");
	if (r.reviewed) html += pill("HR reviewed", "green");
	else if (r.status === "Present") html += `<div class="text-muted small">${__("to review")}</div>`;
	return html;
}

/** Hours filter: "<2", "<=2", ">3", ">=3", "2-4" (from 2 up to 4), or a number (that whole hour). Blank hours (no check-out) only match "-". */
function mm_hours_match(h, q) {
	q = q.replace(/\s+/g, "");
	if (q === "-" || q === "—") return h === null;
	if (h === null) return false;
	let m;
	if ((m = q.match(/^(<=|>=|<|>)(\d+(?:\.\d+)?)$/))) {
		const v = +m[2];
		return { "<": h < v, "<=": h <= v, ">": h > v, ">=": h >= v }[m[1]];
	}
	if ((m = q.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/))) return h >= +m[1] && h < +m[2];
	if (/^\d+(?:\.\d+)?$/.test(q)) return Math.floor(h) === Math.floor(+q);
	return true;
}
