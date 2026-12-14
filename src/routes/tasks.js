import { HttpError, readJson, sendJson } from '../http.js';
import { logActivity } from '../db.js';
import { requireUser } from '../auth.js';
import { integer, isoDate, oneOf, optionalText, text } from '../validate.js';

const STATUSES = ['todo', 'in_progress', 'review', 'done'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const SORT_COLUMNS = {
  updatedAt: 't.updated_at',
  createdAt: 't.created_at',
  dueDate: 't.due_date',
  title: 't.title',
  priority:
    "CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END",
};

function toTask(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    projectId: row.project_id,
    projectName: row.project_name,
    projectColor: row.project_color,
    assigneeId: row.assignee_id,
    assigneeName: row.assignee_name,
    createdBy: row.created_by,
    dueDate: row.due_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_TASK = `
  SELECT t.*, p.name AS project_name, p.color AS project_color, u.name AS assignee_name
  FROM tasks t
  LEFT JOIN projects p ON p.id = t.project_id
  LEFT JOIN users u ON u.id = t.assignee_id
`;

function ensureProject(db, id) {
  if (id === null || id === undefined) return null;
  const row = db.prepare('SELECT id FROM projects WHERE id = ?').get(id);
  if (!row) throw new HttpError(422, 'VALIDATION_ERROR', '请检查表单填写', { projectId: '项目不存在' });
  return id;
}

function ensureAssignee(db, id) {
  if (id === null || id === undefined) return null;
  const row = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
  if (!row) throw new HttpError(422, 'VALIDATION_ERROR', '请检查表单填写', { assigneeId: '成员不存在' });
  return id;
}

function normalizeDate(value, field) {
  return isoDate(value, field);
}

export function registerTaskRoutes(router) {
  router.get('/api/tasks', async (req, res, ctx) => {
    const user = requireUser(req, ctx);
    const q = req.query;
    const where = [];
    const params = [];

    const keyword = (q.get('q') || '').trim();
    if (keyword) {
      where.push('(t.title LIKE ? OR t.description LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`);
    }
    const status = q.get('status');
    if (status && STATUSES.includes(status)) {
      where.push('t.status = ?');
      params.push(status);
    }
    const priority = q.get('priority');
    if (priority && PRIORITIES.includes(priority)) {
      where.push('t.priority = ?');
      params.push(priority);
    }
    const projectId = Number(q.get('projectId'));
    if (Number.isInteger(projectId) && projectId > 0) {
      where.push('t.project_id = ?');
      params.push(projectId);
    }
    const assigneeId = Number(q.get('assigneeId'));
    if (Number.isInteger(assigneeId) && assigneeId > 0) {
      where.push('t.assignee_id = ?');
      params.push(assigneeId);
    }
    if (q.get('mine') === '1') {
      where.push('t.assignee_id = ?');
      params.push(user.id);
    }
    if (q.get('overdue') === '1') {
      where.push("t.due_date < date('now') AND t.status != 'done'");
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = ctx.db.prepare(`SELECT COUNT(*) AS c FROM tasks t ${whereSql}`).get(...params).c; // audit-ok 只拼固定片段

    const pageSize = Math.min(Math.max(Number(q.get('pageSize')) || 8, 1), 50);
    const totalPages = Math.max(Math.ceil(total / pageSize), 1);
    const page = Math.min(Math.max(Number(q.get('page')) || 1, 1), totalPages);
    const sortKey = SORT_COLUMNS[q.get('sort')] ? q.get('sort') : 'updatedAt';
    const order = q.get('order') === 'asc' ? 'ASC' : 'DESC';

    const items = ctx.db
      .prepare(
        `${SELECT_TASK} ${whereSql} ORDER BY ${SORT_COLUMNS[sortKey]} ${order}, t.id DESC LIMIT ? OFFSET ?` // audit-ok 排序字段走白名单
      )
      .all(...params, pageSize, (page - 1) * pageSize)
      .map(toTask);

    sendJson(res, 200, { items, page, pageSize, total, totalPages });
  });

  router.get('/api/tasks/:id', async (req, res, ctx) => {
    requireUser(req, ctx);
    const row = ctx.db.prepare(`${SELECT_TASK} WHERE t.id = ?`).get(Number(req.params.id));
    if (!row) throw new HttpError(404, 'NOT_FOUND', '任务不存在');
    sendJson(res, 200, { task: toTask(row) });
  });

  router.post('/api/tasks', async (req, res, ctx) => {
    const user = requireUser(req, ctx);
    const body = await readJson(req);

    const title = text(body.title, 'title', { min: 2, max: 120 });
    const description = optionalText(body.description, 'description', { max: 2000 }) || '';
    const status = oneOf(body.status, 'status', STATUSES, 'todo');
    const priority = oneOf(body.priority, 'priority', PRIORITIES, 'medium');
    const projectId = ensureProject(ctx.db, body.projectId ? integer(body.projectId, 'projectId', { min: 1 }) : null);
    const assigneeId = ensureAssignee(ctx.db, body.assigneeId ? integer(body.assigneeId, 'assigneeId', { min: 1 }) : null);
    const dueDate = normalizeDate(body.dueDate ?? null, 'dueDate');
    const now = new Date().toISOString();

    const result = ctx.db
      .prepare(
        `INSERT INTO tasks (title, description, status, priority, project_id, assignee_id, created_by, due_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(title, description, status, priority, projectId, assigneeId, user.id, dueDate, now, now);

    const row = ctx.db.prepare(`${SELECT_TASK} WHERE t.id = ?`).get(Number(result.lastInsertRowid));
    logActivity(ctx.db, user.id, 'task.created', 'task', row.id, `新建了「${title}」`);
    sendJson(res, 201, { task: toTask(row) });
  });

  router.patch('/api/tasks/:id', async (req, res, ctx) => {
    const user = requireUser(req, ctx);
    const id = Number(req.params.id);
    const existing = ctx.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'NOT_FOUND', '任务不存在');

    const body = await readJson(req);
    const sets = [];
    const params = [];

    if (body.title !== undefined) {
      sets.push('title = ?');
      params.push(text(body.title, 'title', { min: 2, max: 120 }));
    }
    if (body.description !== undefined) {
      sets.push('description = ?');
      params.push(optionalText(body.description, 'description', { max: 2000 }) || '');
    }
    if (body.status !== undefined) {
      sets.push('status = ?');
      params.push(oneOf(body.status, 'status', STATUSES));
    }
    if (body.priority !== undefined) {
      sets.push('priority = ?');
      params.push(oneOf(body.priority, 'priority', PRIORITIES));
    }
    if (body.projectId !== undefined) {
      sets.push('project_id = ?');
      params.push(ensureProject(ctx.db, body.projectId ? integer(body.projectId, 'projectId', { min: 1 }) : null));
    }
    if (body.assigneeId !== undefined) {
      sets.push('assignee_id = ?');
      params.push(ensureAssignee(ctx.db, body.assigneeId ? integer(body.assigneeId, 'assigneeId', { min: 1 }) : null));
    }
    if (body.dueDate !== undefined) {
      sets.push('due_date = ?');
      params.push(normalizeDate(body.dueDate, 'dueDate'));
    }

    if (!sets.length) throw new HttpError(400, 'EMPTY_UPDATE', '没有需要更新的字段');

    sets.push('updated_at = ?');
    params.push(new Date().toISOString(), id);
    ctx.db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...params); // audit-ok 列名固定

    const row = ctx.db.prepare(`${SELECT_TASK} WHERE t.id = ?`).get(id);
    const action = body.status === 'done' && existing.status !== 'done' ? 'task.completed' : 'task.updated';
    logActivity(ctx.db, user.id, action, 'task', id, `更新了「${row.title}」`);
    sendJson(res, 200, { task: toTask(row) });
  });

  router.delete('/api/tasks/:id', async (req, res, ctx) => {
    const user = requireUser(req, ctx);
    const id = Number(req.params.id);
    const existing = ctx.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'NOT_FOUND', '任务不存在');
    if (user.role !== 'admin' && existing.created_by !== user.id) {
      throw new HttpError(403, 'FORBIDDEN', '只有创建者或管理员可以删除任务');
    }
    ctx.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    logActivity(ctx.db, user.id, 'task.deleted', 'task', id, `删除了「${existing.title}」`);
    sendJson(res, 200, { ok: true });
  });
}