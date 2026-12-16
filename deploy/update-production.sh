#!/usr/bin/env bash
# =====================================================================================================================
#  Baogee Textile — update the LIVE production site (code, Insights, dashboards; optionally the data)
#
#  Run on the server as the bench user (maqmalak), not root:
#
#      cd ~/frappe-bench/apps/baogee_textile && git pull --ff-only && bash deploy/update-production.sh
#
#  What it does, in order (stops at the first error; a full log goes to ~/update-baogee-*.log):
#    1. checks the bench, the site and the Frappe/ERPNext/HRMS versions (this code needs Frappe 16.63+, HRMS 16.60+)
#    2. backs up the site with files
#    3. [UPGRADE_CORE=1] updates frappe, erpnext, hrms (and payments) to the latest version-16 — this changes the code of
#       EVERY site on the bench, so all sites are backed up first and all are migrated afterwards
#    4. pulls baogee_textile and biometric_sync, builds both React apps
#    5. fetches Frappe Insights (v2.2.14) when it is not on the bench yet
#    6. [DATA_DIR=…] replaces the site's data with a backup made by export-data.sh (backed up in step 2 first)
#    7. installs Insights on the site, migrates, builds assets
#    8. leave policies for every active employee, the desk "HR & Payroll Analytics" workspace and the Insights dashboards
#    9. restarts the bench processes and checks the site answers
#
#  Options (environment variables):
#      SITE=baogee.micromaxonline.uk   the production site
#      UPGRADE_CORE=1                  allow step 3 (needed when the bench runs an older Frappe/ERPNext/HRMS)
#      DATA_DIR=~/baogee-data-<date>   replace ALL live data with the development site's (see export-data.sh)
#      INSIGHTS=0                      skip Insights (steps 5, 7 and its dashboards)
#      SKIP_FRONTEND=1                 do not rebuild the React apps
# =====================================================================================================================
set -Eeuo pipefail

HOME_DIR="${HOME_DIR:-$HOME}"
BENCH_DIR="${BENCH_DIR:-${HOME_DIR}/frappe-bench}"
SITE="${SITE:-baogee.micromaxonline.uk}"
UPGRADE_CORE="${UPGRADE_CORE:-0}"
CORE_BRANCH="${CORE_BRANCH:-version-16}"
DATA_DIR="${DATA_DIR:-}"
INSIGHTS="${INSIGHTS:-1}"
INSIGHTS_REPO="${INSIGHTS_REPO:-https://github.com/frappe/insights}"
INSIGHTS_REF="${INSIGHTS_REF:-v2.2.14}"
SKIP_FRONTEND="${SKIP_FRONTEND:-0}"
NODE_VERSION="${NODE_VERSION:-24}"
SECRETS="${HOME_DIR}/.frappe-install-secrets"
LOG="${HOME_DIR}/update-baogee-$(date +%Y%m%d-%H%M%S).log"
# the versions the code and the development data were made with (Frappe 16.63.2 · ERPNext 16.62.0 · HRMS 16.60.2)
NEED_FRAPPE="${NEED_FRAPPE:-16.63.0}"
NEED_ERPNEXT="${NEED_ERPNEXT:-16.62.0}"
NEED_HRMS="${NEED_HRMS:-16.60.0}"

exec > >(tee -a "$LOG") 2>&1
STEP=0
step() { STEP=$((STEP + 1)); printf '\n\033[1;36m══ %02d · %s\033[0m\n' "$STEP" "$*"; }
info() { printf '   \033[0;32m✓\033[0m %s\n' "$*"; }
warn() { printf '   \033[0;33m!\033[0m %s\n' "$*"; }
die()  { printf '\n\033[1;31m✗ %s\033[0m\n' "$*"; exit 1; }
trap 'die "Failed at line $LINENO (step $STEP). See $LOG"' ERR

export PATH="${HOME_DIR}/.local/bin:${PATH}"
export NVM_DIR="${HOME_DIR}/.nvm"
if [ -s "$NVM_DIR/nvm.sh" ]; then set +u; . "$NVM_DIR/nvm.sh"; nvm use "$NODE_VERSION" >/dev/null 2>&1 || true; set -u; fi

app_version() { "$BENCH_DIR/env/bin/python" -c "import importlib,sys; print(importlib.import_module(sys.argv[1]).__version__)" "$1" 2>/dev/null || echo 0; }
older() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -1)" = "$1" ] && [ "$1" != "$2" ]; }   # older A B → A < B
pull_app() {  # pull_app APP BRANCH — fast-forward only, refuses local changes
	local a="$1" b="$2" url
	[ -z "$(git -C "apps/$a" status --porcelain --untracked-files=no)" ] || die "apps/$a has local changes — commit or stash them first"
	url="$(git -C "apps/$a" remote get-url upstream 2>/dev/null || git -C "apps/$a" remote get-url origin)"
	git -C "apps/$a" fetch -q "$url" "$b"
	git -C "apps/$a" checkout -q "$b" 2>/dev/null || git -C "apps/$a" checkout -q -b "$b" FETCH_HEAD
	git -C "apps/$a" merge -q --ff-only FETCH_HEAD
	info "$a → $(git -C "apps/$a" describe --tags --always)"
}
run() {  # run METHOD — bench execute, shown in the log
	info "$1"
	bench --site "$SITE" execute "$1" || { warn "$1 failed (see above) — the rest of the update carries on"; return 0; }
}

# ------------------------------------------------------------------------------------------------ 1. checks
step "Checks"
[ "$(id -u)" != "0" ] || die "Run as the bench user, not root"
cd "$BENCH_DIR" || die "No bench at $BENCH_DIR"
[ -d "sites/$SITE" ] || die "No site $SITE in $BENCH_DIR (first install: install-production.sh)"
bench --site "$SITE" list-apps >/dev/null || die "Site $SITE does not answer"
F="$(app_version frappe)"; E="$(app_version erpnext)"; H="$(app_version hrms)"
info "bench runs Frappe $F · ERPNext $E · HRMS $H"
info "apps on $SITE: $(bench --site "$SITE" list-apps | awk '{print $1}' | tr '\n' ' ')"
CORE_OLD=0
older "$F" "$NEED_FRAPPE" && CORE_OLD=1
older "$E" "$NEED_ERPNEXT" && CORE_OLD=1
older "$H" "$NEED_HRMS" && CORE_OLD=1
if [ "$CORE_OLD" = "1" ] && [ "$UPGRADE_CORE" != "1" ]; then
	others="$(ls -d sites/*/ | xargs -n1 basename | grep -vxE "assets|$SITE" | tr '\n' ' ')"
	die "This code needs Frappe ${NEED_FRAPPE}+ · ERPNext ${NEED_ERPNEXT}+ · HRMS ${NEED_HRMS}+.
   Re-run with UPGRADE_CORE=1 to update them. That updates the code of ALL sites on this bench (${others:-none}):
   they are all backed up and migrated by this script."
fi
if [ -n "$DATA_DIR" ]; then
	DATA_DIR="${DATA_DIR/#\~/$HOME_DIR}"
	ls "$DATA_DIR"/*-database.sql.gz >/dev/null 2>&1 || die "No *-database.sql.gz in $DATA_DIR"
	warn "DATA_DIR given: ALL data of $SITE will be replaced by $(ls "$DATA_DIR"/*-database.sql.gz | head -1 | xargs basename)"
	warn "everything entered on production since the last restore is lost (a backup is made first). Ctrl+C within 15 s to stop."
	sleep 15
fi

# ------------------------------------------------------------------------------------------------ 2. backup
step "Backup of $SITE"
bench --site "$SITE" backup --with-files --compress
BK="$(ls -t "sites/$SITE/private/backups/"*-database.sql.gz | head -1)"
info "saved: $BK (and the files next to it) — restore with: bench --site $SITE restore $BK"

# ------------------------------------------------------------------------------------------------ 3. core apps
if [ "$CORE_OLD" = "1" ] || [ "$UPGRADE_CORE" = "1" ]; then
	step "Frappe, ERPNext, HRMS → latest ${CORE_BRANCH} (all sites)"
	bench backup-all-sites
	info "all sites backed up"
	for a in frappe erpnext hrms payments; do
		if [ -d "apps/$a" ]; then pull_app "$a" "$CORE_BRANCH"; fi
	done
	bench setup requirements
	MIGRATE_ALL=1
else
	MIGRATE_ALL=0
fi

# ------------------------------------------------------------------------------------------------ 4. our apps
step "baogee_textile and biometric_sync"
pull_app baogee_textile main
pull_app biometric_sync main
bench setup requirements --python baogee_textile >/dev/null
if [ "$SKIP_FRONTEND" != "1" ]; then
	( cd apps/baogee_textile/frontend && npm ci --no-audit --no-fund && npm run build ) || die "HR & Payroll React build failed"
	( cd apps/biometric_sync/frontend && npm ci --no-audit --no-fund && npm run build ) || die "Biometric console build failed"
	info "React apps built"
fi

# ------------------------------------------------------------------------------------------------ 5. insights
[ -z "$DATA_DIR" ] || INSIGHTS=1   # the development data has Insights installed
if [ "$INSIGHTS" = "1" ]; then
	step "Frappe Insights ${INSIGHTS_REF}"
	if [ -d apps/insights ] && grep -qx insights sites/apps.txt; then
		info "insights already on the bench ($(git -C apps/insights describe --tags --always))"
	else
		[ -d apps/insights ] && rm -rf apps/insights   # left over from a failed get-app
		bench get-app --branch "$INSIGHTS_REF" "$INSIGHTS_REPO"
		info "insights fetched"
	fi
fi

# ------------------------------------------------------------------------------------------------ 6. data
if [ -n "$DATA_DIR" ]; then
	step "Replace the data of $SITE with $DATA_DIR"
	DB_ROOT_PASSWORD="$(grep -E '^DB_ROOT_PASSWORD=' "$SECRETS" | cut -d= -f2- || true)"
	if [ -z "$DB_ROOT_PASSWORD" ]; then read -rsp "   MariaDB root password: " DB_ROOT_PASSWORD; echo; fi
	pick() { find "$DATA_DIR" -maxdepth 1 -name "$1" | sort | tail -1; }
	DB_FILE="$(pick '*-database.sql.gz')"
	PUB_FILE="$(find "$DATA_DIR" -maxdepth 1 \( -name '*-files.tgz' -o -name '*-files.tar' \) ! -name '*-private-files.*' | sort | tail -1)"
	PRIV_FILE="$(find "$DATA_DIR" -maxdepth 1 \( -name '*-private-files.tgz' -o -name '*-private-files.tar' \) | sort | tail -1)"
	CFG_FILE="$(pick '*site_config_backup.json')"
	if [ -n "$CFG_FILE" ]; then
		KEY="$(env/bin/python -c "import json,sys; print(json.load(open(sys.argv[1])).get('encryption_key',''))" "$CFG_FILE")"
		[ -z "$KEY" ] || { bench --site "$SITE" set-config encryption_key "$KEY"; info "encryption key carried over"; }
	fi
	bench --site "$SITE" restore "$DB_FILE" ${PUB_FILE:+--with-public-files "$PUB_FILE"} ${PRIV_FILE:+--with-private-files "$PRIV_FILE"} \
		--db-root-username root --db-root-password "$DB_ROOT_PASSWORD" --force
	ADMIN_PASSWORD="$(grep -E '^BAOGEE_ADMIN_PASSWORD=' "$SECRETS" | cut -d= -f2- || true)"
	if [ -n "$ADMIN_PASSWORD" ]; then bench --site "$SITE" set-admin-password "$ADMIN_PASSWORD"; info "Administrator password = this server's (secrets file)"; fi
	bench --site "$SITE" set-config developer_mode 0
	touch "sites/$SITE/.restored"
	info "data restored"
fi

# ------------------------------------------------------------------------------------------------ 7. migrate
step "Install, migrate, build"
if [ "$INSIGHTS" = "1" ] && ! bench --site "$SITE" list-apps | grep -qE '^insights( |$)'; then
	bench --site "$SITE" install-app insights
fi
MIGRATE_SITES=("$SITE")
if [ "$MIGRATE_ALL" = "1" ]; then
	MIGRATE_SITES=()
	for s in sites/*/site_config.json; do MIGRATE_SITES+=("$(basename "$(dirname "$s")")"); done
fi
for pass in 1 2; do   # two passes: modules / doctypes added in the first are completed in the second
	for s in "${MIGRATE_SITES[@]}"; do
		info "migrate $s (pass $pass)"
		bench --site "$s" migrate || die "migrate failed on $s — its backup is in sites/$s/private/backups"
	done
done
if [ "$MIGRATE_ALL" = "1" ]; then
	bench build --production
else
	bench build --app baogee_textile
	bench build --app biometric_sync
	if [ "$INSIGHTS" = "1" ]; then bench build --app insights; fi
fi
bench --site "$SITE" clear-cache

# ------------------------------------------------------------------------------------------------ 8. setup
step "Leave policies, desk analytics, Insights dashboards"
run baogee_textile.leave_setup.setup_policies
run baogee_textile.leave_setup.assign_policies
if [ "$INSIGHTS" = "1" ]; then run baogee_textile.insights_hr.build; fi   # also creates the "Baogee …" query reports
run baogee_textile.bi_dashboards.build

# ------------------------------------------------------------------------------------------------ 9. restart
step "Restart and check"
sudo supervisorctl restart all >/dev/null
sleep 8
for p in /api/method/ping /baogee/home /app /insights; do
	code="$(curl -sk -o /dev/null -w '%{http_code}' -H "Host: $SITE" "http://127.0.0.1$p" || true)"
	case "$code" in 200|301|302) info "$p → $code" ;; *) warn "$p → $code" ;; esac
done

step "Done"
cat <<EOF
   https://$SITE/baogee/home         HR & Payroll (React)  ·  /baogee/hr/analytics
   https://$SITE/app/hr-payroll-analytics    desk workspace
   https://$SITE/insights/dashboard  Insights dashboards
   Backup taken before the update: $BK
   Log: $LOG
EOF
