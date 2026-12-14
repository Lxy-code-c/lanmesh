import { HttpError, readJson, sendJson } from '../http.js';
import { logActivity, publicUser } from '../db.js';
import { requireAdmin, requireUser } from '../auth.js';
import { hashPassword } from '../security.js';
import { email as checkEmail, oneOf, password as checkPassword, text } from '../validate.js';

const ROLES = ['admin', 'member'];

function projectRows(db) {
  return db
    .prepare(
      `SELECT p.id, p.name, p.color, p.created_at,
              COUNT(t.id) AS task_count,
              SUM(CASE WHEN t.status != 'done' THEN 1 ELSE 0 END) AS open_count
       FROM projects p LEFT JOIN tasks t ON t.project_id = p.id
       GROUP BY p.id ORDER BY p.id`
    )
    .all()
    .map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      createdAt: row.created_at,
      taskCount: row.task_count,
      openCount: row.open_count || 0,
    }));
}

export function registerWorkspaceRoutes(router) {
  router.get('/api/projects', async (req, res, ctx) => {
    requireUser(req, ctx);
    sendJson(res, 200, { items: projectRows(ctx.db) });
  });

  router.post('/api/projects', async (req, res, ctx) => {
    const user = requireAdmin(req, ctx);
    const body = await readJson(req);
    const name = text(body.name, 'name', { min: 1, max: 40 });
    const color = typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color) ? body.color : '#5b5bd6';
    const result = ctx.db
      .prepare('INSERT INTO projects (name, color, created_at) VALUES (?, ?, ?)')
      .run(name, color, new Date().toISOString());
    logActivity(ctx.db, user.id, 'project.created', 'project', Number(result.lastInsertRowid), `创建了项目「${name}」`);
    sendJson(res, 201, { project: { id: Number(result.lastInsertRowid), name, color } });
  });

  router.get('/api/meta', async (req, res, ctx) => {
    requireUser(req, ctx);
    const projects = ctx.db.prepare('SELECT id, name, color FROM projects ORDER BY id').all();
    const members = ctx.db.prepare('SELECT id, name, role FROM users ORDER BY id').all();
    sendJson(res, 200, { projects, members });
  });

  router.get('/api/users', async (req, res, ctx) => {
    requireUser(req, ctx);
    const rows = ctx.db
      .prepare(
        `SELECT u.id, u.email, u.name, u.role, u.created_at,
                COUNT(t.id) AS task_count,
                SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END) AS done_count
         FROM users u LEFT JOIN tasks t ON t.assignee_id = u.id
         GROUP BY u.id ORDER BY u.id`
      )
      .all();
    sendJson(res, 200, {
      items: rows.map((row) => ({
        ...publicUser(row),
        taskCount: row.task_count,
        doneCount: row.done_count || 0,
      })),
    });
  });

  router.post('/api/users', async (req, res, ctx) => {
    const admin = requireAdmin(req, ctx);
    const body = await readJson(req);
    const name = text(body.name, 'name', { min: 2, max: 40 });
    const email = checkEmail(body.email);
    const password = checkPassword(body.password, 'password');
    const role = oneOf(body.role, 'role', ROLES, 'member');

    const exists = ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (exists) throw new HttpError(422, 'VALIDATION_ERROR', '请检查表单填写', { email: '该邮箱已被使用' });

    const result = ctx.db
      .prepare('INSERT INTO users (email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(email, name, role, hashPassword(password), new Date().toISOString());
    logActivity(ctx.db, admin.id, 'member.invited', 'user', Number(result.lastInsertRowid), `邀请了成员「${name}」`);
    sendJson(res, 201, { user: { id: Number(result.lastInsertRowid), name, email, role } });
  });

  router.patch('/api/users/:id/role', async (req, res, ctx) => {
    const admin = requireAdmin(req, ctx);
    const id = Number(req.params.id);
    const body = await readJson(req);
    const role = oneOf(body.role, 'role', ROLES);

    const target = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!target) throw new HttpError(404, 'NOT_FOUND', '成员不存在');
    if (target.id === admin.id) throw new HttpError(400, 'INVALID_OPERATION', '不能修改自己的角色');
    if (target.role === 'admin' && role !== 'admin') {
      const admins = ctx.db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;
      if (admins <= 1) throw new HttpError(400, 'LAST_ADMIN', '至少需要保留一名管理员');
    }

    ctx.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
    logActivity(ctx.db, admin.id, 'member.role_changed', 'user', id, `将「${target.name}」设为${role === 'admin' ? '管理员' : '成员'}`);
    sendJson(res, 200, { user: { ...publicUser(target), role } });
  });

  router.delete('/api/users/:id', async (req, res, ctx) => {
    const admin = requireAdmin(req, ctx);
    const id = Number(req.params.id);
    if (id === admin.id) throw new HttpError(400, 'INVALID_OPERATION', '不能删除自己的账号');
    const target = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!target) throw new HttpError(404, 'NOT_FOUND', '成员不存在');
    if (target.role === 'admin') {
      const admins = ctx.db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get().c;
      if (admins <= 1) throw new HttpError(400, 'LAST_ADMIN', '至少需要保留一名管理员');
    }
    ctx.db.prepare('DELETE FROM users WHERE id = ?').run(id);
    logActivity(ctx.db, admin.id, 'member.removed', 'user', id, `移除了成员「${target.name}」`);
    sendJson(res, 200, { ok: true });
  });
}