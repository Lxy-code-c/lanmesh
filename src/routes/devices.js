import { randomUUID } from 'node:crypto';
import dgram from 'node:dgram';
import { HttpError, readJson, sendJson } from '../http.js';
import { logActivity } from '../db.js';
import { requireAdmin, requireUser } from '../auth.js';
import { oneOf, optionalText, text } from '../validate.js';
import { DEFAULT_PORTS, isPrivateIp, parseCidr, parsePorts, scanNetwork, serviceScan, arpTable } from '../scan.js';

const KINDS = ['desktop', 'laptop', 'server', 'router', 'nas', 'phone', 'printer', 'camera', 'iot', 'tv', 'other'];
const STATUSES = ['online', 'offline', 'unknown'];
const SORT = { updatedAt: 'd.updated_at', name: 'd.name', ip: 'd.ip', status: 'd.status', kind: 'd.kind', silent: 'd.last_seen' };
// 「失联」判定：非在线，且距最后在线超过 N 天。last_seen 为空（从没在线过）不算失联，
// 那是「刚录进来还没扫到」，混进来只会让列表一片红。
const STALE_DAYS = 7;
const IP_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

function safeIp(value, field = 'ip') {
  const ip = String(value || '');
  if (!IP_RE.test(ip) || ip.split('.').some((p) => Number(p) > 255)) {
    throw new HttpError(422, 'VALIDATION_ERROR', '请检查表单填写', { [field]: 'IP 地址格式不正确' });
  }
  if (!isPrivateIp(ip)) {
    throw new HttpError(422, 'VALIDATION_ERROR', '请检查表单填写', { [field]: '只支持私有 IPv4 地址' });
  }
  return ip;
}

function parseTags(value) {
  if (Array.isArray(value)) return value.map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 8);
  return String(value || '').split(/[,，\s]+/).map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 8);
}

function silentDays(row, now = Date.now()) {
  if (!row.last_seen) return null;
  const ts = Date.parse(row.last_seen);
  if (Number.isNaN(ts)) return null;
  return Math.max(0, Math.floor((now - ts) / 86400000));
}

function toDevice(row) {
  if (!row) return null;
  const days = silentDays(row);
  return {
    id: row.id, name: row.name, hostname: row.hostname, ip: row.ip, mac: row.mac, os: row.os,
    kind: row.kind, status: row.status, dnsName: row.dns_name, tags: JSON.parse(row.tags || '[]'),
    notes: row.notes, services: JSON.parse(row.services || '[]'), isExitNode: Boolean(row.is_exit_node),
    subnetRoutes: JSON.parse(row.subnet_routes || '[]'), latencyMs: row.latency_ms, source: row.source,
    lastSeen: row.last_seen, createdAt: row.created_at, updatedAt: row.updated_at,
    silentDays: days,
    stale: days !== null && row.status !== 'online' && days >= STALE_DAYS,
  };
}

function createDevice(db, actor, body) {
  const name = text(body.name, 'name', { min: 1, max: 40 });
  const ip = safeIp(body.ip);
  if (db.prepare('SELECT id FROM devices WHERE ip = ?').get(ip)) {
    throw new HttpError(422, 'VALIDATION_ERROR', '请检查表单填写', { ip: '这个 IP 已经在设备列表里了' });
  }
  const kind = oneOf(body.kind, 'kind', KINDS, 'desktop');
  const status = oneOf(body.status, 'status', STATUSES, 'unknown');
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO devices
    (id,name,hostname,ip,mac,os,kind,status,dns_name,tags,notes,services,is_exit_node,subnet_routes,latency_ms,source,last_seen,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, name, optionalText(body.hostname, 'hostname', { max: 40 }) || '', ip,
    optionalText(body.mac, 'mac', { max: 17 }) || '', optionalText(body.os, 'os', { max: 48 }) || '',
    kind, status, optionalText(body.dnsName, 'dnsName', { max: 40 }) || '',
    JSON.stringify(parseTags(body.tags)), optionalText(body.notes, 'notes', { max: 300 }) || '',
    JSON.stringify(Array.isArray(body.services) ? body.services : []), body.isExitNode ? 1 : 0,
    JSON.stringify(Array.isArray(body.subnetRoutes) ? body.subnetRoutes : []), null, 'manual',
    status === 'online' ? now : null, now, now,
  );
  logActivity(db, actor.id, 'device.created', 'device', id, `新增设备「${name}」(${ip})`);
  return toDevice(db.prepare('SELECT * FROM devices WHERE id = ?').get(id));
}

export function registerDeviceRoutes(router) {
  router.get('/api/devices', async (req, res, ctx) => {
    requireUser(req, ctx);
    const q = req.query;
    const where = [];
    const params = [];
    const keyword = (q.get('q') || '').trim();
    if (keyword) {
      where.push('(d.name LIKE ? OR d.ip LIKE ? OR d.hostname LIKE ? OR d.os LIKE ? OR d.tags LIKE ?)');
      params.push(...Array(5).fill(`%${keyword}%`));
    }
    const status = q.get('status');
    if (status && STATUSES.includes(status)) { where.push('d.status = ?'); params.push(status); }
    const kind = q.get('kind');
    if (kind && KINDS.includes(kind)) { where.push('d.kind = ?'); params.push(kind); }
    // 失联筛选：stale=7 表示「非在线且 7 天以上没出现过」。
    // 从没在线过的设备（last_seen 为空）不算失联，否则刚建完台账全是红的。
    const stale = Number(q.get('stale') || 0);
    if (Number.isFinite(stale) && stale > 0) {
      where.push("d.status <> 'online' AND d.last_seen IS NOT NULL AND julianday('now') - julianday(d.last_seen) >= ?");
      params.push(Math.min(3650, Math.floor(stale)));
    }
    const page = Math.max(1, Number(q.get('page') || 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(q.get('pageSize') || 20) || 20));
    const sortKey = q.get('sort');
    const sort = SORT[sortKey] || SORT.updatedAt;
    // silent 排序固定「最久没见的在前」，并且从没在线过的排最后：
    // 让按“最久没响应”排序时给出确定答案，而不是随 order 参数翻来翻去。
    const order = sortKey === 'silent' ? 'ASC' : q.get('order') === 'asc' ? 'ASC' : 'DESC';
    const nullsLast = sortKey === 'silent' ? 'd.last_seen IS NULL, ' : '';
    const sql = `SELECT d.* FROM devices d ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const total = ctx.db.prepare(`SELECT COUNT(*) AS c FROM (${sql})`).get(...params).c;
    const rows = ctx.db.prepare(`${sql} ORDER BY ${nullsLast}${sort} ${order} LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize);
    sendJson(res, 200, { items: rows.map(toDevice), total, page, pageSize });
  });

  router.get('/api/devices/:id', async (req, res, ctx) => {
    requireUser(req, ctx);
    const row = ctx.db.prepare('SELECT * FROM devices WHERE id = ?').get(req.params.id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '设备不存在');
    sendJson(res, 200, { device: toDevice(row) });
  });

  router.post('/api/devices', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const body = await readJson(req);
    sendJson(res, 201, { device: createDevice(ctx.db, user, body) });
  });

  router.patch('/api/devices/:id', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const body = await readJson(req);
    const row = ctx.db.prepare('SELECT * FROM devices WHERE id = ?').get(req.params.id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '设备不存在');
    const fields = [];
    const params = [];
    const set = (col, value) => { fields.push(`${col} = ?`); params.push(value); };
    if ('name' in body) set('name', text(body.name, 'name', { min: 1, max: 40 }));
    if ('ip' in body) {
      const ip = safeIp(body.ip);
      const clash = ctx.db.prepare('SELECT id FROM devices WHERE ip = ? AND id != ?').get(ip, row.id);
      if (clash) throw new HttpError(422, 'VALIDATION_ERROR', '请检查表单填写', { ip: '这个 IP 已经被其他设备占用' });
      set('ip', ip);
    }
    if ('hostname' in body) set('hostname', optionalText(body.hostname, 'hostname', { max: 40 }) || '');
    if ('mac' in body) set('mac', optionalText(body.mac, 'mac', { max: 17 }) || '');
    if ('os' in body) set('os', optionalText(body.os, 'os', { max: 48 }) || '');
    if ('kind' in body) set('kind', oneOf(body.kind, 'kind', KINDS, row.kind));
    if ('status' in body) {
      const status = oneOf(body.status, 'status', STATUSES, row.status);
      set('status', status);
      if (status === 'online') set('last_seen', new Date().toISOString());
    }
    if ('dnsName' in body) set('dns_name', optionalText(body.dnsName, 'dnsName', { max: 40 }) || '');
    if ('tags' in body) set('tags', JSON.stringify(parseTags(body.tags)));
    if ('notes' in body) set('notes', optionalText(body.notes, 'notes', { max: 300 }) || '');
    if ('isExitNode' in body) set('is_exit_node', body.isExitNode ? 1 : 0);
    if ('subnetRoutes' in body) set('subnet_routes', JSON.stringify(Array.isArray(body.subnetRoutes) ? body.subnetRoutes : []));
    if ('services' in body) set('services', JSON.stringify(Array.isArray(body.services) ? body.services : []));
    if (!fields.length) throw new HttpError(422, 'VALIDATION_ERROR', '没有可更新的字段');
    set('updated_at', new Date().toISOString());
    ctx.db.prepare(`UPDATE devices SET ${fields.join(', ')} WHERE id = ?`).run(...params, row.id);
    logActivity(ctx.db, user.id, 'device.updated', 'device', row.id, `更新设备「${row.name}」`);
    sendJson(res, 200, { device: toDevice(ctx.db.prepare('SELECT * FROM devices WHERE id = ?').get(row.id)) });
  });

  router.delete('/api/devices/:id', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const row = ctx.db.prepare('SELECT * FROM devices WHERE id = ?').get(req.params.id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '设备不存在');
    ctx.db.prepare('DELETE FROM devices WHERE id = ?').run(row.id);
    logActivity(ctx.db, user.id, 'device.deleted', 'device', row.id, `删除设备「${row.name}」`);
    sendJson(res, 200, { ok: true });
  });

  // 真实内网扫描：只允许私有网段、/24 及更小、最多 32 个端口
  let lastScanAt = 0;
  router.post('/api/network/scan', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const body = await readJson(req);
    const cidr = body.cidr || ctx.db.prepare("SELECT value FROM settings WHERE key='scanCidr'").get()?.value || '192.168.1.0/24';
    const ports = parsePorts(body.ports || DEFAULT_PORTS);
    if (!ports.length) throw new HttpError(422, 'VALIDATION_ERROR', '至少选择一个端口');
    let parsed;
    try { parsed = parseCidr(cidr); } catch (error) {
      throw new HttpError(422, 'VALIDATION_ERROR', '扫描范围不合法', { cidr: error.message });
    }
    if (Date.now() - lastScanAt < 15000) {
      throw new HttpError(429, 'RATE_LIMITED', '扫描太频繁了，请 15 秒后再试');
    }
    lastScanAt = Date.now();
    const result = await scanNetwork(parsed.cidr, ports);
    const macs = await arpTable();
    const now = new Date().toISOString();
    const foundIps = new Set(result.results.map((r) => r.ip));
    const upserts = [];
    const inserts = [];
    const offline = [];
    for (const host of result.results) {
      const existing = ctx.db.prepare('SELECT * FROM devices WHERE ip = ?').get(host.ip);
      if (existing) {
        const merged = new Map();
        for (const s of JSON.parse(existing.services || '[]')) merged.set(s.port, s);
        for (const s of host.services) merged.set(s.port, s);
        ctx.db.prepare('UPDATE devices SET status=?,latency_ms=?,services=?,last_seen=?,updated_at=? WHERE id=?')
          .run('online', host.latency, JSON.stringify([...merged.values()]), now, now, existing.id);
        upserts.push(existing.name);
      } else {
        const id = randomUUID();
        ctx.db.prepare(`INSERT INTO devices
          (id,name,hostname,ip,mac,os,kind,status,dns_name,tags,notes,services,is_exit_node,subnet_routes,latency_ms,source,last_seen,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          id, `新设备 ${host.ip}`, '', host.ip, macs.get(host.ip) || '', '待识别', 'other', 'online',
          '', '[]', '扫描发现，待补充信息', JSON.stringify(host.services), 0, '[]', host.latency,
          'scan', now, now, now,
        );
        inserts.push(host.ip);
      }
    }
    // 只把此前由扫描发现、且本次网段内没找到的设备标离线；不碰手动录入和演示数据
    for (const row of ctx.db.prepare("SELECT id,name,ip FROM devices WHERE source='scan' AND status='online'").all()) {
      if (parsed.hosts.includes(row.ip) && !foundIps.has(row.ip)) {
        ctx.db.prepare('UPDATE devices SET status=?,updated_at=? WHERE id=?').run('offline', now, row.id);
        offline.push(row.name);
      }
    }
    logActivity(ctx.db, user.id, 'scan.completed', 'network', parsed.cidr,
      `扫描 ${parsed.cidr}：${result.results.length} 台在线，新增 ${inserts.length}，更新 ${upserts.length}，离线 ${offline.length}`);
    sendJson(res, 200, {
      cidr: parsed.cidr, scannedAt: result.scannedAt, ports, durationMs: 0,
      online: result.results.length, added: inserts.length, updated: upserts.length, offline: offline.length,
      results: result.results,
    });
  });

  router.post('/api/devices/:id/scan-services', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const row = ctx.db.prepare('SELECT * FROM devices WHERE id = ?').get(req.params.id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '设备不存在');
    if (!isPrivateIp(row.ip)) throw new HttpError(422, 'VALIDATION_ERROR', '只允许扫描私有 IPv4 设备');
    const body = await readJson(req).catch(() => ({}));
    const ports = parsePorts(body.ports || DEFAULT_PORTS);
    const services = await serviceScan(row.ip, ports);
    ctx.db.prepare('UPDATE devices SET services=?,status=?,latency_ms=?,last_seen=?,updated_at=? WHERE id=?')
      .run(JSON.stringify(services), services.length ? 'online' : 'unknown', services.length ? 0 : null,
        new Date().toISOString(), new Date().toISOString(), row.id);
    logActivity(ctx.db, user.id, 'services.scanned', 'device', row.id, `扫描「${row.name}」端口，开放 ${services.length} 个`);
    sendJson(res, 200, { services });
  });

  router.post('/api/devices/:id/wol', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const row = ctx.db.prepare('SELECT * FROM devices WHERE id = ?').get(req.params.id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '设备不存在');
    const mac = String(row.mac || '').replace(/[^0-9a-f]/gi, '');
    if (mac.length !== 12) throw new HttpError(422, 'VALIDATION_ERROR', '这台设备没有有效的 MAC 地址，无法唤醒');
    const payload = Buffer.alloc(102, 0xff);
    for (let i = 0; i < 6; i += 1) Buffer.from(mac, 'hex').copy(payload, 6 + i * 6);
    await new Promise((resolve, reject) => {
      const socket = dgram.createSocket('udp4');
      socket.once('error', (error) => { socket.close(); reject(error); });
      socket.bind(() => {
        socket.setBroadcast(true);
        socket.send(payload, 9, '255.255.255.255', (error) => {
          socket.close();
          if (error) reject(error); else resolve();
        });
      });
    }).catch((error) => {
      throw new HttpError(502, 'WOL_FAILED', `魔术包发送失败：${error.message}`);
    });
    logActivity(ctx.db, user.id, 'device.wol', 'device', row.id, `向「${row.name}」发送 Wake-on-LAN`);
    sendJson(res, 200, { ok: true, message: `已向 ${row.name} (${row.mac}) 发送 6 轮魔术包` });
  });

  router.get('/api/export/devices.csv', async (req, res, ctx) => {
    requireUser(req, ctx);
    const rows = ctx.db.prepare('SELECT * FROM devices ORDER BY ip').all();
    const header = ['name', 'ip', 'mac', 'os', 'kind', 'status', 'tags', 'dns', 'last_seen'];
    const csv = [header.join(',')].concat(rows.map((r) => [
      r.name, r.ip, r.mac, r.os, r.kind, r.status, JSON.parse(r.tags || '[]').join('|'), r.dns_name, r.last_seen || '',
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="lanmesh-devices.csv"');
    res.end('\ufeff' + csv);
  });
}
