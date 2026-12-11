#!/usr/bin/env bash
set -u
APP_DIR="${TRIM_APPDEST:-$(cd "$(dirname "$0")/.." && pwd)}"
APP_ROOT="$APP_DIR"
[ -d "$APP_DIR/app/server" ] && APP_ROOT="$APP_DIR/app"
DATA_DIR="${TRIM_PKGVAR:-$APP_DIR/var}"
ETC_DIR="${TRIM_PKGETC:-$APP_DIR/etc}"
LOG_DIR="$DATA_DIR/logs"
PID_FILE="$DATA_DIR/app.pid"
SETTINGS="$ETC_DIR/settings.json"
mkdir -p "$DATA_DIR" "$ETC_DIR" "$LOG_DIR" "$DATA_DIR/run" 2>/dev/null || true
log() { printf '%s %s\n' "$(date -Iseconds)" "$*" >>"$LOG_DIR/lifecycle.log" 2>/dev/null || true; }
json_get() { node -e 'try{const s=require(process.argv[1]);let v=s;for(const k of process.argv[2].split("."))v=v?.[k];process.stdout.write(String(v??""))}catch(e){}' "$SETTINGS" "$1" 2>/dev/null; }
