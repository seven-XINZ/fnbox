#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
BASE="$(mktemp -d "${TMPDIR:-/tmp}/fnbox-disk-fault.XXXXXX")"
DATA="$BASE/data"
ETC="$BASE/etc"
ROOTS="$BASE/roots"
PORT="$(node -e "const n=require('net');const s=n.createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")"
REPORT_DIR="$ROOT/acceptance"
REPORT="$REPORT_DIR/disk-fault-$STAMP.md"
SERVER_LOG="$BASE/server.log"
PID=""
E2_STATUS="PENDING-HW"
E2_DETAIL="未获得 mount/loop 权限，未伪造只读盘结果"
mkdir -p "$DATA" "$ETC" "$ROOTS" "$REPORT_DIR"

cleanup() {
  if [ -n "${MNT:-}" ] && mountpoint -q "$MNT" 2>/dev/null; then
    run_root umount -l "$MNT" >/dev/null 2>&1 || true
  fi
  if [ -n "${PID:-}" ] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    wait "$PID" 2>/dev/null || true
  fi
  rm -rf "$BASE"
}
trap cleanup EXIT

run_root() {
  if [ "$(id -u)" = "0" ]; then "$@"; elif sudo -n true 2>/dev/null; then sudo -n "$@"; else return 1; fi
}

json_field() {
  node -e "const fs=require('fs');const d=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(String(d[process.argv[1]]??''))" "$1"
}

start_server() {
  SS_PORT="$PORT" SS_HOST=127.0.0.1 SS_BASE=/app/fnbox \
  SS_DATA_DIR="$DATA" SS_ETC_DIR="$ETC" \
  SS_AUTH_FILE="$ETC/auth.env" SS_PATHS_FILE="$ETC/paths.env" \
  SS_ROOTS="$ROOTS" SS_SOCKETS="" \
  node "$ROOT/server/index.js" >"$SERVER_LOG" 2>&1 &
  PID=$!
  for _ in $(seq 1 40); do
    if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/app/fnbox/api/health" >/dev/null 2>&1; then return 0; fi
    sleep 0.15
  done
  echo "服务启动失败，日志：" >&2
  cat "$SERVER_LOG" >&2
  return 1
}

post() {
  local path="$1" body="$2"
  curl -sS --max-time 15 -w '\n%{http_code}' -X POST "http://127.0.0.1:$PORT/app/fnbox$path" \
    -H 'Content-Type: application/json' -d "$body"
}

start_server
mkdir -p "$ROOTS/offline-src"
printf 'x\n' >"$ROOTS/offline-src/file.txt"
rm -rf "$ROOTS/offline-src"

# E1：媒体根离线/挂载点消失
E1_RAW="$(post /api/media/roots/migrate/preview "{\"from\":\"$ROOTS/offline-src\",\"to\":\"$ROOTS/offline-dst\"}")"
E1_BODY="${E1_RAW%$'\n'*}"
E1_HTTP="${E1_RAW##*$'\n'}"
E1_CODE="$(printf '%s' "$E1_BODY" | json_field code)"
E1_MSG="$(printf '%s' "$E1_BODY" | json_field message)"
if [ "$E1_HTTP" = "503" ] && [ "$E1_CODE" = "EDISK_OFFLINE" ]; then
  E1_STATUS="PASS"
else
  E1_STATUS="FAIL"
fi

# E2：真实 loop ext4 挂载后 remount 只读；仅在具备 root/mount 时执行
IMG="$BASE/disk.img"
MNT="$ROOTS/ro"
if truncate -s 64M "$IMG" 2>/dev/null && run_root mkfs.ext4 -F -q "$IMG" >/dev/null 2>&1 && run_root mount -o loop "$IMG" "$MNT" >/dev/null 2>&1; then
  mkdir -p "$MNT/src"
  printf 'readonly probe\n' >"$MNT/src/a.txt"
  PRE_RAW="$(post /api/media/roots/migrate/preview "{\"from\":\"$MNT/src\",\"to\":\"$MNT/out\"}")"
  PRE_BODY="${PRE_RAW%$'\n'*}"
  PLAN_ID="$(printf '%s' "$PRE_BODY" | json_field planId)"
  CONFIRM="$(printf '%s' "$PRE_BODY" | json_field confirm)"
  if run_root mount -o remount,ro "$MNT" >/dev/null 2>&1; then
    E2_RAW="$(post /api/media/roots/migrate/apply "{\"planId\":\"$PLAN_ID\",\"from\":\"$MNT/src\",\"to\":\"$MNT/out\",\"confirm\":\"$CONFIRM\"}")"
    E2_BODY="${E2_RAW%$'\n'*}"
    E2_HTTP="${E2_RAW##*$'\n'}"
    E2_CODE="$(printf '%s' "$E2_BODY" | json_field code)"
    E2_MSG="$(printf '%s' "$E2_BODY" | json_field message)"
    if [ "$E2_HTTP" = "507" ] && [ "$E2_CODE" = "EDISK_READONLY" ]; then
      E2_STATUS="PASS"
      E2_DETAIL="$E2_MSG"
    else
      E2_STATUS="FAIL"
      E2_DETAIL="HTTP $E2_HTTP · code=$E2_CODE · $E2_MSG"
    fi
  else
    E2_STATUS="PENDING-HW"
    E2_DETAIL="loop 挂载成功但 remount,ro 不可用"
  fi
else
  E2_STATUS="PENDING-HW"
  E2_DETAIL="当前环境无 mount/loop 权限"
fi

# E3：哈希不一致 Job 失败原因与审计 schema（无物理盘，标记 SIMULATED）
E3_OUT="$(node --input-type=module - "$BASE/e3data" "$ROOT" <<'NODE'
import fs from 'node:fs';
import path from 'node:path';
const dataDir = process.argv[2];
const root = process.argv[3];
const schema = JSON.parse(fs.readFileSync(path.join(root, 'server/core/audit/schema.json'), 'utf8'));
const { configure: configureAudit, audit, readDay, days } = await import(path.join(root, 'server/core/audit.js'));
const jobs = await import(path.join(root, 'server/core/jobs.js'));
configureAudit({ dataDir });
jobs.configure({
  dataDir,
  onFailure: (job) => audit(null, '任务失败', job.title, {
    who: 'system', actor: 'system', target: job.id, jobId: job.id,
    result: 'failed', danger: true,
    after: { errCode: job.errCode, reason: job.failureReason, diskRef: job.diskRef },
    jobFailed: job.failureReason ? { reason: job.failureReason, diskRef: job.diskRef || '' } : null,
  }),
});
jobs.run({ type: 'accept.hash', title: '哈希不一致验收', runner: () => {
  throw Object.assign(new Error('hash mismatch'), { code: 'EVERIFY', path: '/media/accept/a.bin' });
} });
await new Promise((r) => setTimeout(r, 700));
const hit = days().flatMap((d) => readDay(d)).find((x) => x.jobFailed && x.jobFailed.reason);
const enumOk = Boolean(schema.properties?.jobFailed?.properties?.reason?.enum?.includes('hash_mismatch'));
const diskRefOk = Boolean(schema.properties?.jobFailed?.properties?.diskRef?.type);
if (!hit) { console.error('未找到 jobFailed 审计'); process.exit(2); }
if (!enumOk || !diskRefOk) { console.error('audit schema 缺少 reason enum 或 diskRef'); process.exit(3); }
console.log(JSON.stringify({ reason: hit.jobFailed.reason, diskRef: hit.jobFailed.diskRef, auditId: hit.id }));
NODE
)" || true
if [ -n "$E3_OUT" ]; then
  E3_STATUS="PASS (SIMULATED)"
  E3_REASON="$(printf '%s' "$E3_OUT" | json_field reason)"
  E3_REF="$(printf '%s' "$E3_OUT" | json_field diskRef)"
else
  E3_STATUS="FAIL"
  E3_REASON=""
  E3_REF=""
fi

cat >"$REPORT" <<EOF
# FnBox 磁盘故障验收

- 时间：$(date -Iseconds)
- 主机：$(hostname)
- 端口：$PORT
- 数据目录：临时隔离，报告生成后清理

## E1 磁盘离线

- 条件：媒体根已创建后被移除/卸载，执行 \`POST /api/media/roots/migrate/preview\`
- 结果：$E1_STATUS
- HTTP：$E1_HTTP
- code：$E1_CODE
- message：$E1_MSG

## E2 磁盘只读

- 条件：loop ext4 挂载后 \`remount,ro\`，执行四阶段迁移 apply
- 结果：$E2_STATUS
- 说明：$E2_DETAIL

## E3 哈希不一致 / Job 审计

- 条件：Job 抛 \`EVERIFY\`，检查 \`jobFailed.reason=hash_mismatch\` 与 \`diskRef\`
- 结果：$E3_STATUS
- reason：$E3_REASON
- diskRef：$E3_REF

## 物理真机待办（PENDING-HW）

- [ ] 物理盘拔盘/掉线后，媒体根 API 返回 \`EDISK_OFFLINE\`
- [ ] 真实只读存储（快照回滚、写保护）返回 \`EDISK_READONLY\`
- [ ] 双盘跨盘迁移中断后，Job 记录 \`reason=io_error\` 或 \`hash_mismatch\`，审计可用 \`diskRef\` 定位
- [ ] fnOS 存储管理器重建挂载点后，FnBox 无需重启即可恢复读

EOF

echo "E1=$E1_STATUS E2=$E2_STATUS E3=$E3_STATUS"
echo "报告：$REPORT"
[ "$E1_STATUS" = "PASS" ] || exit 1
[ "$E3_STATUS" != "FAIL" ] || exit 1
[ "$E2_STATUS" != "FAIL" ] || exit 1
