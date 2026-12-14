import { sendJson } from '../http.js';
import { requireUser } from '../auth.js';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

export function registerStatsRoutes(router) {
  router.get('/api/stats/overview', async (req, res, ctx) => {
    const user = requireUser(req, ctx);
    const db = ctx.db;

    const statusRows = db.prepare('SELECT status, COUNT(*) AS c FROM tasks GROUP BY status').all();
    const byStatus = { todo: 0, in_progress: 0, review: 0, done: 0 };
    for (const row of statusRows) byStatus[row.status] = row.c;

    const priorityRows = db.prepare('SELECT priority, COUNT(*) AS c FROM tasks GROUP BY priority').all();
    const byPriority = { low: 0, medium: 0, high: 0, urgent: 0 };
    for (const row of priorityRows) byPriority[row.priority] = row.c;

    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const done = byStatus.done;
    const overdue = db
      .prepare("SELECT COUNT(*) AS c FROM tasks WHERE status != 'done' AND due_date IS NOT NULL AND due_date < date('now','localtime')")
      .get().c;
    const projects = db.prepare('SELECT COUNT(*) AS c FROM projects').get().c;
    const members = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;

    const doneRows = db
      .prepare("SELECT substr(updated_at, 1, 10) AS day, COUNT(*) AS c FROM tasks WHERE status = 'done' GROUP BY day")
      .all();
    const doneByDay = Object.fromEntries(doneRows.map((row) => [row.day, row.c]));

    const weekly = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = dayKey(d);
      weekly.push({
        date: key,
        label: WEEKDAYS[d.getDay()],
        short: `${d.getMonth() + 1}/${d.getDate()}`,
        count: doneByDay[key] || 0,
      });
    }

    const weekDone = weekly.reduce((sum, day) => sum + day.count, 0);
    const prevWeekDone = db
      .prepare(
        "SELECT COUNT(*) AS c FROM tasks WHERE status = 'done' AND updated_at >= datetime('now', '-14 days') AND updated_at < datetime('now', '-7 days')"
      )
      .get().c;
    // 上周为 0 时百分比没有意义，返回 null，前端显示「上周 0」
    const trend = prevWeekDone === 0 ? null : Math.round(((weekDone - prevWeekDone) / prevWeekDone) * 100);

    const projectRows = db
      .prepare(
        `SELECT p.id, p.name, p.color,
                COUNT(t.id) AS total,
                SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END) AS done
         FROM projects p LEFT JOIN tasks t ON t.project_id = p.id
         GROUP BY p.id ORDER BY p.id`
      )
      .all()
      .map((row) => ({
        id: row.id,
        name: row.name,
        color: row.color,
        total: row.total,
        done: row.done || 0,
        percent: row.total ? Math.round(((row.done || 0) / row.total) * 100) : 0,
      }));

    const recent = db
      .prepare(
        `SELECT a.id, a.action, a.entity, a.entity_id, a.detail, a.created_at,
                u.name AS actor_name, u.id AS actor_id
         FROM activity a LEFT JOIN users u ON u.id = a.actor_id
         ORDER BY a.created_at DESC LIMIT 8`
      )
      .all()
      .map((row) => ({
        id: row.id,
        action: row.action,
        entity: row.entity,
        entityId: row.entity_id,
        detail: row.detail,
        actorName: row.actor_name || '系统',
        actorId: row.actor_id,
        createdAt: row.created_at,
      }));

    const mine = db
      .prepare("SELECT COUNT(*) AS c FROM tasks WHERE assignee_id = ? AND status != 'done'")
      .get(user.id).c;

    sendJson(res, 200, {
      totals: { tasks: total, done, inProgress: byStatus.in_progress, review: byStatus.review, todo: byStatus.todo, overdue, projects, members },
      completionRate: total ? Math.round((done / total) * 100) : 0,
      weekly,
      weekDone,
      prevWeekDone,
      trend,
      byStatus,
      byPriority,
      projects: projectRows,
      recent,
      mine,
    });
  });
}