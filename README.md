# LanMesh · 局域网控制台

一个自托管的「类 Tailscale 控制台」：把局域网里的设备、开放端口、访问策略和常用运维动作收进一个网页。**不是 Tailscale 官方产品，也不做 VPN 组网**；它解决的是“我家里/教室里到底有哪些设备、开了什么服务、谁能访问什么”。

零 npm 依赖，Node.js 22.5+ 内置 SQLite，`bash run.sh` 即跑。

## 能做什么

- **网络概览**：在线/离线设备、开放服务、生效 ACL、远程入口风险一屏看完；SVG 拓扑按网关居中展开。
- **设备台账**：手工录入 + 扫描结果合并；搜索、状态/类型/失联筛选、分页；详情里看服务、MAC、延迟、子网路由。
- **失联看得见**：非在线且 7 天以上没出现的设备标注「失联 N 天」，可按 7/30 天筛出「长期没响应的机器」，`sort=silent` 直接按最久没响应排序。
- **真实扫描**：只用 TCP connect 探测，仅允许私有网段（10/8、172.16/12、192.168/16、127/8）的 /24 或更小范围；最多 32 个端口；结果自动写入台账。
- **访问控制**：用 `来源 → 目标 + 协议/端口` 写规则，支持 `*`、CIDR、`tag:xxx`；按优先级匹配，未命中默认拒绝；自带策略模拟器，不写路由器。
- **扩展工具箱**：网络体检、Wake-on-LAN 魔术包、服务目录、CSV 导出。
- **工程能力**：cookie 会话、scrypt 密码、管理员/成员权限、限流、参数校验、亮暗主题、三档响应式。

## 快速开始

```bash
bash run.sh
# 打开 http://127.0.0.1:3100
```

演示账号（首次启动自动写入）：

- 管理员 `admin@demo.local` / `Admin@12345`
- 成员 `member@demo.local` / `Member@12345`

自定义端口：`PORT=3201 bash run.sh`。

默认演示账号带公开密码，因此服务默认只监听 `127.0.0.1`；改成 `HOST=0.0.0.0` 时，如果演示模式仍开启，会直接拒绝启动。局域网部署请先 `DEMO_MODE=false`；首次启动若未设置 `ADMIN_PASSWORD`，会生成随机管理员密码并在控制台打印一次。确需带演示账号远程访问才设 `ALLOW_DEMO_REMOTE=true`。

## 扫描边界（重要）

- 只接受私有 IPv4 网段，前缀必须 ≥ /24，单次最多 254 个地址；手工录入和单机端口扫描也限制为私有 IPv4，不能借设备台账探测公网。
- 只做 TCP 连接探测，不发 SYN 扫描、不改路由、不抓包。
- 开放了指定端口的设备才会被判在线；全端口关闭的设备可能显示离线。
- MAC 来自本机 `ip neigh`，跨网段设备通常拿不到。
- 扫描间隔至少 15 秒；所有数据只写本机 `data/app.db`。

## 测试与体检

```bash
bash scripts/smoke.sh          # 26 项接口闭环，含真实 127.0.0.1/32 扫描
python3 <fullstack-web-studio>/scripts/audit.py .
```

## 目录

```
server.js               HTTP 服务与路由注册
src/db.js               SQLite 表结构（users/sessions/devices/acls/settings/activity）
src/seed.js             12 台演示设备与 6 条 ACL
src/scan.js             CIDR 校验、TCP 探测、ARP 读取、端口识别
src/routes/devices.js   设备 CRUD、扫描、单机端口扫描、WoL、CSV
src/routes/network.js   概览、ACL CRUD/推演、活动、设置
public/js/views/        overview / devices / network / acls / extensions / settings
public/css/lan.css      设备、拓扑、扫描、ACL 等自定义样式
```

## 限制

- 单进程 SQLite，适合家庭、教室、小团队；多实例请换 Postgres。
- 不做真实 VPN、NAT 穿透、MagicDNS、Taildrop；这些需要系统级网络栈与多节点。
- ACL 只是控制台推演，不会下发到路由器/防火墙。
- 云主机上只能扫到本机与容器网段，真实家庭设备需要在同一局域网的电脑上运行。

## License

MIT
