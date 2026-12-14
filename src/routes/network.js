import { randomUUID } from 'node:crypto';
import { HttpError, readJson, sendJson } from '../http.js';
import { logActivity } from '../db.js';
import { requireAdmin, requireUser } from '../auth.js';
import { oneOf, optionalText, text } from '../validate.js';

const PROTOCOLS = ['tcp', 'udp', 'icmp', 'any'];
const ACTIONS = ['accept', 'drop'];

function ipToInt(ip) {
  const p = String(ip).split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

function inCidr(ip, cidr) {
  const [base, prefixText] = String(cidr).split('/');
  const prefix = Number(prefixText);
  const a = ipToInt(ip);
  const b = ipToInt(base);
  if (a === null || b === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (a & mask) === (b & mask);
}

function parsePorts(value) {
  const ranges = [];
  for (const part of String(value || '').split(/[,，\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) continue;
    const start = Number(m[1]);
    const end = Number(m[2] || m[1]);
    if (start >= 1 && end <= 65535 && start <= end) ranges.push([start, end]);
  }
  return ranges;
}

export function matchTarget(selector, ip, tags) {
  const value = String(selector || '').trim();
  if (!value || value === '*') return true;
  if (value.startsWith('tag:')) return tags.includes(value.slice(4).toLowerCase());
  if (value.includes('/')) return inCidr(ip, value);
  return value === ip;
}

function ruleMatches(rule, { srcIp, dstIp, srcTags, dstTags, port, proto }) {
  if (!matchTarget(rule.src, srcIp, srcTags)) return false;
  if (!matchTarget(rule.dst, dstIp, dstTags)) return false;
  if (rule.proto !== 'any' && proto && rule.proto !== proto) return false;
  const ranges = parsePorts(rule.ports);
  if (ranges.length && port) {
    if (!ranges.some(([s, e]) => port >= s && port <= e)) return false;
  }
  return true;
}

function toAcl(row) {
  return {
    id: row.id, name: row.name, action: row.action, src: row.src, dst: row.dst, proto: row.proto,
    ports: row.ports, enabled: Boolean(row.enabled), priority: row.priority,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export function registerNetworkRoutes(router) {
  router.get('/api/overview', async (req, res, ctx) => {
    requireUser(req, ctx);
    const db = ctx.db;
    const devices = db.prepare('SELECT * FROM devices').all();
    const online = devices.filter((d) => d.status === 'online').length;
    const kinds = {};
    for (const d of devices) kinds[d.kind] = (kinds[d.kind] || 0) + 1;
    const serviceCount = devices.reduce((n, d) => n + JSON.parse(d.services || '[]').length, 0);
    const acls = db.prepare('SELECT * FROM acls ORDER BY priority').all();
    const activeAcls = acls.filter((a) => a.enabled).length;
    const risky = devices.filter((d) => {
      const services = JSON.parse(d.services || '[]');
      return services.some((s) => [22, 23, 3389, 5900].includes(s.port));
    }).length;
    const recent = db.prepare(`SELECT a.*, u.name AS actor_name FROM activity a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.created_at DESC LIMIT 8`).all();
    const scanCidr = db.prepare("SELECT value FROM settings WHERE key='scanCidr'").get()?.value || '192.168.1.0/24';
    sendJson(res, 200, {
      counts: { devices: devices.length, online, offline: devices.length - online, services: serviceCount, acls: activeAcls, risky },
      kinds,
      acls: acls.length,
      devices: devices.sort((a, b) => ipToInt(a.ip) - ipToInt(b.ip)).map((d) => ({
        id: d.id, name: d.name, ip: d.ip, mac: d.mac, status: d.status, kind: d.kind, latencyMs: d.latency_ms,
        isExitNode: Boolean(d.is_exit_node), tags: JSON.parse(d.tags || '[]'),
        services: JSON.parse(d.services || '[]'),
      })).sort((a, b) => (a.isExitNode === b.isExitNode ? ipToInt(a.ip) - ipToInt(b.ip) : a.isExitNode ? -1 : 1)),
      scanCidr,
      activity: recent.map((r) => ({ id: r.id, action: r.action, detail: r.detail, actor: r.actor_name, createdAt: r.created_at })),
    });
  });

  router.get('/api/acls', async (req, res, ctx) => {
    requireUser(req, ctx);
    const rows = ctx.db.prepare('SELECT * FROM acls ORDER BY priority, created_at').all();
    sendJson(res, 200, { items: rows.map(toAcl) });
  });

  router.post('/api/acls', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const body = await readJson(req);
    const name = text(body.name, 'name', { min: 1, max: 50 });
    const action = oneOf(body.action, 'action', ACTIONS, 'accept');
    const src = optionalText(body.src, 'src', { max: 60 }) || '*';
    const dst = optionalText(body.dst, 'dst', { max: 60 }) || '*';
    const proto = oneOf(body.proto, 'proto', PROTOCOLS, 'tcp');
    const ports = optionalText(body.ports, 'ports', { max: 80 }) || '';
    const priority = Math.min(999, Math.max(1, Number(body.priority) || 100));
    const id = randomUUID();
    const now = new Date().toISOString();
    ctx.db.prepare('INSERT INTO acls (id,name,action,src,dst,proto,ports,enabled,priority,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, name, action, src, dst, proto, ports, body.enabled === false ? 0 : 1, priority, now, now);
    logActivity(ctx.db, user.id, 'acl.created', 'acl', id, `新增 ACL「${name}」：${action} ${src} → ${dst}`);
    sendJson(res, 201, { acl: toAcl(ctx.db.prepare('SELECT * FROM acls WHERE id = ?').get(id)) });
  });

  router.patch('/api/acls/:id', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const body = await readJson(req);
    const row = ctx.db.prepare('SELECT * FROM acls WHERE id = ?').get(req.params.id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '规则不存在');
    const fields = [];
    const params = [];
    const set = (col, value) => { fields.push(`${col} = ?`); params.push(value); };
    if ('name' in body) set('name', text(body.name, 'name', { min: 1, max: 50 }));
    if ('action' in body) set('action', oneOf(body.action, 'action', ACTIONS, row.action));
    if ('src' in body) set('src', optionalText(body.src, 'src', { max: 60 }) || '*');
    if ('dst' in body) set('dst', optionalText(body.dst, 'dst', { max: 60 }) || '*');
    if ('proto' in body) set('proto', oneOf(body.proto, 'proto', PROTOCOLS, row.proto));
    if ('ports' in body) set('ports', optionalText(body.ports, 'ports', { max: 80 }) || '');
    if ('enabled' in body) set('enabled', body.enabled ? 1 : 0);
    if ('priority' in body) set('priority', Math.min(999, Math.max(1, Number(body.priority) || row.priority)));
    if (!fields.length) throw new HttpError(422, 'VALIDATION_ERROR', '没有可更新的字段');
    set('updated_at', new Date().toISOString());
    ctx.db.prepare(`UPDATE acls SET ${fields.join(', ')} WHERE id = ?`).run(...params, row.id);
    logActivity(ctx.db, user.id, 'acl.updated', 'acl', row.id, `更新 ACL「${row.name}」`);
    sendJson(res, 200, { acl: toAcl(ctx.db.prepare('SELECT * FROM acls WHERE id = ?').get(row.id)) });
  });

  router.delete('/api/acls/:id', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const row = ctx.db.prepare('SELECT * FROM acls WHERE id = ?').get(req.params.id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '规则不存在');
    ctx.db.prepare('DELETE FROM acls WHERE id = ?').run(row.id);
    logActivity(ctx.db, user.id, 'acl.deleted', 'acl', row.id, `删除 ACL「${row.name}」`);
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/acls/check', async (req, res, ctx) => {
    requireUser(req, ctx);
    const body = await readJson(req);
    const srcIp = String(body.srcIp || '');
    const dstIp = String(body.dstIp || '');
    if (ipToInt(srcIp) === null || ipToInt(dstIp) === null) {
      throw new HttpError(422, 'VALIDATION_ERROR', '请填写合法的源和目标 IP');
    }
    const port = Math.min(65535, Math.max(1, Number(body.port) || 0));
    const proto = oneOf(body.proto, 'proto', PROTOCOLS, 'tcp');
    const src = ctx.db.prepare('SELECT tags FROM devices WHERE ip = ?').get(srcIp);
    const dst = ctx.db.prepare('SELECT tags FROM devices WHERE ip = ?').get(dstIp);
    const srcTags = src ? JSON.parse(src.tags || '[]') : [];
    const dstTags = dst ? JSON.parse(dst.tags || '[]') : [];
    const rules = ctx.db.prepare('SELECT * FROM acls WHERE enabled = 1 ORDER BY priority, created_at').all();
    for (const rule of rules) {
      if (ruleMatches(rule, { srcIp, dstIp, srcTags, dstTags, port, proto })) {
        return sendJson(res, 200, { allowed: rule.action === 'accept', matched: toAcl(rule), defaultDeny: false });
      }
    }
    sendJson(res, 200, { allowed: false, matched: null, defaultDeny: true });
  });

  router.get('/api/activity', async (req, res, ctx) => {
    requireUser(req, ctx);
    const page = Math.max(1, Number(req.query.get('page') || 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.get('pageSize') || 20) || 20));
    const total = ctx.db.prepare('SELECT COUNT(*) AS c FROM activity').get().c;
    const rows = ctx.db.prepare(`SELECT a.*, u.name AS actor_name FROM activity a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.created_at DESC LIMIT ? OFFSET ?`).all(pageSize, (page - 1) * pageSize);
    sendJson(res, 200, {
      total, page, pageSize,
      items: rows.map((r) => ({ id: r.id, action: r.action, entity: r.entity, entityId: r.entity_id, detail: r.detail, actor: r.actor_name, createdAt: r.created_at })),
    });
  });

  router.get('/api/settings', async (req, res, ctx) => {
    requireUser(req, ctx);
    const rows = ctx.db.prepare('SELECT key, value FROM settings').all();
    sendJson(res, 200, { settings: Object.fromEntries(rows.map((r) => [r.key, r.value])) });
  });

  router.patch('/api/settings', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const body = await readJson(req);
    const allowed = ['scanCidr', 'scanPorts', 'siteName'];
    const updates = [];
    for (const key of allowed) {
      if (!(key in body)) continue;
      let value = optionalText(body[key], key, { max: 120 }) || '';
      if (key === 'scanCidr' && value) {
        const m = /^\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2}$/.test(value);
        if (!m) throw new HttpError(422, 'VALIDATION_ERROR', '网段格式应为 192.168.1.0/24');
      }
      if (key === 'scanPorts' && value && !/^[\d,\s]+$/.test(value)) {
        throw new HttpError(422, 'VALIDATION_ERROR', '端口列表只能是数字和逗号');
      }
      updates.push([key, value]);
    }
    if (!updates.length) throw new HttpError(422, 'VALIDATION_ERROR', '没有可保存的设置');
    for (const [key, value] of updates) {
      ctx.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
    }
    logActivity(ctx.db, user.id, 'settings.updated', 'settings', '', `更新设置：${updates.map(([k]) => k).join(', ')}`);
    sendJson(res, 200, { ok: true });
  });
}
