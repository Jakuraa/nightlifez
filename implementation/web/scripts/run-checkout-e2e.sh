#!/usr/bin/env bash
# Checkout gate (R0): runs every checkout e2e suite against a built Next.js server.
#
#   E2E_PG_ADMIN_URL=postgres://user:pass@127.0.0.1:5432/postgres \
#   bash implementation/web/scripts/run-checkout-e2e.sh
#
# Requires `npm --prefix implementation/web run build` first. For each pay variant (yano,
# applaunch) it creates a fresh throwaway database, starts a Preview-mode server with
# CHECKOUT_PAY_VARIANT set, and runs tests/e2e-linear-checkout.mjs. A second server with
# VERCEL_ENV=production proves /lab/upi-launch 404s there. Then tests/e2e-upi-mobile-hardening.mjs
# runs against the yano server. Databases must be local; the script refuses anything else.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ADMIN_URL="${E2E_PG_ADMIN_URL:?set E2E_PG_ADMIN_URL to a local Postgres admin URL}"
HOST="$(node -e 'console.log(new URL(process.argv[1]).hostname)' "$ADMIN_URL")"
case "$HOST" in 127.0.0.1|localhost) ;; *) echo "E2E_PG_ADMIN_URL must be local (got $HOST)" >&2; exit 2 ;; esac
LOG_DIR="${E2E_LOG_DIR:-${TMPDIR:-/tmp}/nlz-checkout-e2e}"
mkdir -p "$LOG_DIR"
export NIGHTLIFEZ_AUTH_SECRET="${NIGHTLIFEZ_AUTH_SECRET:-ci-test-secret-with-at-least-32-bytes-entropy}"
export NIGHTLIFEZ_SESSION_SECRET="${NIGHTLIFEZ_SESSION_SECRET:-ci-test-session-secret-with-at-least-32-bytes}"

PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT

db_url() { node -e 'const u=new URL(process.argv[1]); u.pathname="/"+process.argv[2]; console.log(u.toString())' "$ADMIN_URL" "$1"; }
fresh_db() {
  node -e '
    import("pg").then(async ({ default: pg }) => {
      const c = new pg.Client({ connectionString: process.argv[1] });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS "${process.argv[2]}" WITH (FORCE)`);
      await c.query(`CREATE DATABASE "${process.argv[2]}"`);
      await c.end();
    });' "$ADMIN_URL" "$1"
}

NEXT_BIN="$(cd "$ROOT" && node -p 'require.resolve("next/dist/bin/next")')"
SERVER_PID=""
start_server() { # port log env... ; sets SERVER_PID
  local port="$1" log="$2"; shift 2
  (cd "$ROOT" && exec env "$@" node "$NEXT_BIN" start -p "$port" -H 127.0.0.1 >"$log" 2>&1) &
  SERVER_PID=$!
  PIDS+=("$SERVER_PID")
  for _ in $(seq 1 60); do
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then cat "$log"; return 1; fi
    curl -sf "http://127.0.0.1:$port/api/health" >/dev/null && return 0
    sleep 1
  done
  cat "$log"; return 1
}

PROD_DB="nlz_checkout_e2e_prod"
fresh_db "$PROD_DB"
start_server 3211 "$LOG_DIR/prod.log" VERCEL_ENV=production NODE_ENV=production \
  DATABASE_URL="$(db_url "$PROD_DB")"

for VARIANT in yano applaunch; do
  DB="nlz_checkout_e2e_${VARIANT}"
  fresh_db "$DB"
  start_server 3210 "$LOG_DIR/$VARIANT.log" VERCEL_ENV=preview CHECKOUT_PAY_VARIANT="$VARIANT" \
    DATABASE_URL="$(db_url "$DB")"
  PID="$SERVER_PID"
  echo "── e2e-linear-checkout ($VARIANT)"
  (cd "$ROOT" && E2E_BASE_URL=http://127.0.0.1:3210 E2E_VARIANT="$VARIANT" E2E_DATABASE_URL="$(db_url "$DB")" \
    E2E_PROD_BASE_URL=http://127.0.0.1:3211 E2E_SCREENSHOT_DIR="$LOG_DIR/shots-$VARIANT" \
    node tests/e2e-linear-checkout.mjs)
  if [ "$VARIANT" = yano ]; then
    echo "── e2e-upi-mobile-hardening (yano)"
    (cd "$ROOT" && E2E_BASE_URL=http://127.0.0.1:3210 E2E_SCREENSHOT_DIR="$LOG_DIR/shots-upi-hardening" \
      node tests/e2e-upi-mobile-hardening.mjs)
    echo "── e2e-upi-p2m-intent (flag OFF)"
    (cd "$ROOT" && E2E_BASE_URL=http://127.0.0.1:3210 E2E_MODE=off E2E_SCREENSHOT_DIR="$LOG_DIR/shots-p2m-off" \
      node tests/e2e-upi-p2m-intent.mjs)
  fi
  kill "$PID" 2>/dev/null || true
  wait "$PID" 2>/dev/null || true
done

P2M_DB="nlz_checkout_e2e_p2m"
fresh_db "$P2M_DB"
start_server 3210 "$LOG_DIR/p2m.log" VERCEL_ENV=preview CHECKOUT_PAY_VARIANT=yano UPI_P2M_INTENT_CHECKOUT_ENABLED=true \
  DATABASE_URL="$(db_url "$P2M_DB")"
P2M_PID="$SERVER_PID"
echo "── e2e-upi-p2m-intent (flag ON)"
(cd "$ROOT" && E2E_BASE_URL=http://127.0.0.1:3210 E2E_MODE=on E2E_SCREENSHOT_DIR="$LOG_DIR/shots-p2m-on" \
  node tests/e2e-upi-p2m-intent.mjs)
kill "$P2M_PID" 2>/dev/null || true
wait "$P2M_PID" 2>/dev/null || true

ONETAP_DB="nlz_checkout_e2e_onetap"
fresh_db "$ONETAP_DB"
start_server 3210 "$LOG_DIR/onetap.log" VERCEL_ENV=preview CHECKOUT_PAY_VARIANT=yano UPI_ONE_TAP_INTENT_ENABLED=true \
  DATABASE_URL="$(db_url "$ONETAP_DB")"
ONETAP_PID="$SERVER_PID"
echo "── e2e-upi-p2m-intent (one-tap standard UPI ON)"
(cd "$ROOT" && E2E_BASE_URL=http://127.0.0.1:3210 E2E_MODE=onetap E2E_SCREENSHOT_DIR="$LOG_DIR/shots-onetap-on" \
  node tests/e2e-upi-p2m-intent.mjs)
kill "$ONETAP_PID" 2>/dev/null || true
wait "$ONETAP_PID" 2>/dev/null || true

echo "checkout e2e gate: all suites passed"
