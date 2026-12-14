import { readJson, sendJson, HttpError } from '../http.js';
import { logActivity, publicUser } from '../db.js';
import { hashPassword, rateLimit, verifyPassword } from '../security.js';
import { clearSession, currentUser, issueSession, requireUser } from '../auth.js';
import { password as checkPassword, text } from '../validate.js';

export function registerAuthRoutes(router) {
  router.post('/api/auth/login', async (req, res, ctx) => {
    const { email, password } = await readJson(req);
    const emailValue = typeof email === 'string' ? email.trim().toLowerCase() : '';

    const key = `login:${req.socket.remoteAddress}:${emailValue}`;
    const limit = rateLimit(key, { limit: 8, windowMs: 10 * 60 * 1000 });
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfter));
      throw new HttpError(429, 'TOO_MANY_ATTEMPTS', `尝试次数过多，请 ${Math.ceil(limit.retryAfter / 60)} 分钟后再试`);
    }

    const user = emailValue
      ? ctx.db.prepare('SELECT * FROM users WHERE email = ?').get(emailValue)
      : null;
    const ok = user && typeof password === 'string' && verifyPassword(password, user.password_hash);
    if (!ok) throw new HttpError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');

    issueSession(req, res, ctx, user.id);
    logActivity(ctx.db, user.id, 'auth.login', 'user', user.id, '登录了工作台');
    sendJson(res, 200, { user: publicUser(user) });
  });

  router.post('/api/auth/logout', async (req, res, ctx) => {
    clearSession(req, res, ctx);
    sendJson(res, 200, { ok: true });
  });

  // 启动探测专用：未登录返回 user: null，不用 401，避免控制台出现无意义的报错
  router.get('/api/auth/session', async (req, res, ctx) => {
    const user = currentUser(req, ctx);
    sendJson(res, 200, { user: user ?? null });
  });

  router.get('/api/auth/me', async (req, res, ctx) => {
    const user = currentUser(req, ctx);
    if (!user) throw new HttpError(401, 'UNAUTHORIZED', '未登录');
    sendJson(res, 200, { user });
  });

  router.patch('/api/auth/profile', async (req, res, ctx) => {
    const user = requireUser(req, ctx);
    const body = await readJson(req);
    const name = text(body.name, 'name', { min: 2, max: 40 });
    ctx.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, user.id);
    const updated = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    logActivity(ctx.db, user.id, 'profile.updated', 'user', user.id, '更新了个人资料');
    sendJson(res, 200, { user: publicUser(updated) });
  });

  router.patch('/api/auth/password', async (req, res, ctx) => {
    const user = requireUser(req, ctx);
    const body = await readJson(req);
    const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const next = checkPassword(body.newPassword, 'newPassword');

    const row = ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
    if (!verifyPassword(current, row.password_hash)) {
      throw new HttpError(422, 'VALIDATION_ERROR', '请检查表单填写', { currentPassword: '当前密码不正确' });
    }
    if (current === next) {
      throw new HttpError(422, 'VALIDATION_ERROR', '请检查表单填写', { newPassword: '新密码不能与当前密码相同' });
    }

    ctx.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), user.id);
    const token = req.cookies.sid;
    ctx.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(user.id, token || '');
    logActivity(ctx.db, user.id, 'password.changed', 'user', user.id, '修改了登录密码');
    sendJson(res, 200, { ok: true });
  });
}