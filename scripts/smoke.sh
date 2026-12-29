#!/usr/bin/env bash
# 接口冒烟测试：用临时数据库和随机端口启动服务，跑完自动关闭并清理。
set -euo pipefail
cd "$(dirname "$0")/.."

TMP_DIR="$(mktemp -d)"
PORT="${SMOKE_PORT:-$((4200 + RANDOM % 500))}"
export PORT DB_PATH="$TMP_DIR/smoke.db" DEMO_MODE=true NODE_ENV=test

node --disable-warning=ExperimentalWarning server.js >"$TMP_DIR/server.log" 2>&1 &
SERVER_PID=$!

cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

READY=0
for _ in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 0.25
done

if [ "$READY" -ne 1 ]; then
  echo "❌ 服务未能在 15 秒内启动"
  cat "$TMP_DIR/server.log"
  exit 1
fi

python3 - "$PORT" <<'PY'
import http.cookiejar
import json
import sys
import urllib.error
import urllib.request

BASE = f"http://127.0.0.1:{sys.argv[1]}"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
passed = 0


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"} if data else {}
    request = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
    try:
        with opener.open(request, timeout=20) as response:
            text = response.read()
            ctype = response.headers.get('content-type', '')
            if 'application/json' not in ctype:
                return response.status, text.decode('utf-8', 'replace')
            return response.status, (json.loads(text) if text else {})
    except urllib.error.HTTPError as error:
        text = error.read()
        return error.code, (json.loads(text) if text else {})


def check(name, condition, detail=""):
    global passed
    if not condition:
        print(f"❌ {name} {detail}")
        sys.exit(1)
    passed += 1
    print(f"✅ {name}")


status, health = call("GET", "/api/health")
check("健康检查", status == 200 and health.get("ok") is True)

status, _ = call("GET", "/api/auth/me")
check("未登录访问被拒绝", status == 401)

status, session = call("GET", "/api/auth/session")
check("未登录会话探测", status == 200 and session.get("user") is None)

status, payload = call("POST", "/api/auth/login", {"email": "admin@demo.local", "password": "Admin@12345"})
check("管理员登录", status == 200 and payload.get("user", {}).get("role") == "admin")

status, overview = call("GET", "/api/overview")
check("概览读取", status == 200 and overview["counts"]["devices"] >= 12 and overview["counts"]["online"] >= 10)

status, devices = call("GET", "/api/devices?pageSize=100")
check("设备列表", status == 200 and devices["total"] >= 12)

status, created = call("POST", "/api/devices", {
    "name": "冒烟测试设备", "ip": "192.168.99.9", "kind": "server", "status": "online",
    "os": "TestOS", "tags": "test, smoke", "mac": "AA:BB:CC:DD:EE:99",
})
check("新增设备", status == 201 and created["device"]["name"] == "冒烟测试设备")
device_id = created["device"]["id"]

status, updated = call("PATCH", f"/api/devices/{device_id}", {"notes": "updated", "status": "offline"})
check("更新设备", status == 200 and updated["device"]["status"] == "offline")

status, public_device = call("POST", "/api/devices", {"name": "公网设备", "ip": "8.8.8.8"})
check("公网设备被拒绝", status == 422)

status, conflict = call("POST", "/api/devices", {"name": "重复 IP", "ip": "192.168.99.9"})
check("重复 IP 被拒绝", status == 422 and "ip" in (conflict.get("error", {}).get("fields") or {}))

status, scan = call("POST", "/api/network/scan", {"cidr": "127.0.0.1/32", "ports": [sys.argv[1]]})
check("真实扫描本机端口", status == 200 and scan["online"] == 1 and scan["added"] >= 1)
scan_ip = scan["results"][0]["ip"]
status, scanned = call("GET", f"/api/devices?q={scan_ip}")
check("扫描结果写入台账", status == 200 and scanned["total"] >= 1)

status, bad = call("POST", "/api/network/scan", {"cidr": "8.8.8.0/24", "ports": [80]})
check("公网网段被拒绝", status == 422)

status, services = call("POST", f"/api/devices/{device_id}/scan-services", {"ports": [sys.argv[1]]})
check("单机端口扫描", status == 200 and isinstance(services.get("services"), list))

status, acls = call("GET", "/api/acls")
check("ACL 列表", status == 200 and len(acls["items"]) >= 6)

status, rule = call("POST", "/api/acls", {"name": "冒烟规则", "action": "accept", "src": "192.168.99.0/24", "dst": "192.168.99.9", "ports": "22", "proto": "tcp", "priority": 5})
check("新增 ACL", status == 201 and rule["acl"]["action"] == "accept")
rule_id = rule["acl"]["id"]

status, sim = call("POST", "/api/acls/check", {"srcIp": "192.168.99.1", "dstIp": "192.168.99.9", "port": 22, "proto": "tcp"})
check("策略推演允许", status == 200 and sim["allowed"] is True and sim["matched"]["name"] == "冒烟规则")

status, sim2 = call("POST", "/api/acls/check", {"srcIp": "192.168.99.1", "dstIp": "192.168.99.9", "port": 23, "proto": "tcp"})
check("未命中默认拒绝", status == 200 and sim2["allowed"] is False and sim2["defaultDeny"] is True)

status, toggled = call("PATCH", f"/api/acls/{rule_id}", {"enabled": False})
check("停用 ACL", status == 200 and toggled["acl"]["enabled"] is False)

status, settings = call("GET", "/api/settings")
check("读取设置", status == 200 and "scanCidr" in settings["settings"])

status, saved = call("PATCH", "/api/settings", {"scanCidr": "192.168.1.0/24"})
check("保存设置", status == 200 and saved.get("ok") is True)

status, bad_settings = call("PATCH", "/api/settings", {"scanCidr": "not-a-cidr"})
check("非法网段设置被拒绝", status == 422)

status, activity = call("GET", "/api/activity")
check("操作留痕", status == 200 and activity["total"] >= 1)

status, csv = call("GET", "/api/export/devices.csv")
check("CSV 导出", status == 200)

status, removed = call("DELETE", f"/api/acls/{rule_id}")
check("删除 ACL", status == 200)
status, removed_device = call("DELETE", f"/api/devices/{device_id}")
check("删除设备", status == 200)

# 失联筛选：只要非在线、且距最后在线 ≥7 天的设备；从没在线过的不算
status, stale = call("GET", "/api/devices?stale=7&pageSize=100")
check("失联 7 天筛选", status == 200 and stale["total"] >= 1 and all(
    item["stale"] and item["status"] != "online" and item["silentDays"] >= 7 for item in stale["items"]),
    json.dumps([(i["name"], i["silentDays"], i["status"]) for i in stale.get("items", [])], ensure_ascii=False))

status, all_devices = call("GET", "/api/devices?pageSize=100")
check("失联标记与筛选一致", all(
    (item["stale"] == (item["status"] != "online" and item["silentDays"] is not None and item["silentDays"] >= 7))
    for item in all_devices["items"]))

# 按「最久没响应」排序：last_seen 升序，从没在线过的（last_seen 为空）排最后
status, bysilent = call("GET", "/api/devices?sort=silent&pageSize=100")
seen = [i["lastSeen"] for i in bysilent["items"]]
known = [t for t in seen if t]
nulls_at_end = all(t is None for t in seen[len(known):])
check("最久没响应排序", status == 200 and known == sorted(known) and nulls_at_end,
      str(seen[:4]))

call("POST", "/api/auth/logout")
status, after = call("GET", "/api/auth/me")
check("退出后会话失效", status == 401)

print(f"🎉 冒烟测试全部通过（{passed} 项）")
PY
