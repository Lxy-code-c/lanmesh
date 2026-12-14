import { api } from '../api.js';
import { navigate } from '../router.js';
import { avatar, esc, formatDate, icon, relativeTime, toast } from '../ui.js';

function greeting() {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

const ACTION_ICON = {
  'task.created': 'plus',
  'task.completed': 'check',
  'task.updated': 'edit',
  'task.deleted': 'trash',
  'project.created': 'layers',
  'member.invited': 'userPlus',
  'member.role_changed': 'shield',
  'auth.login': 'lock',
};

function kpi({ label, value, foot, iconName, tone, trend }) {
  return `
    <article class="card kpi span-3">
      <div class="kpi-top">
        <span class="kpi-icon tone-${tone}">${icon(iconName, 19)}</span>
        ${trend || ''}
      </div>
      <p class="kpi-label">${esc(label)}</p>
      <p class="kpi-value">${value}</p>
      <p class="kpi-foot">${foot}</p>
    </article>`;
}

function skeleton() {
  return `
    ${Array.from({ length: 4 }, () => '<div class="skeleton sk-card span-3"></div>').join('')}
    <div class="card span-8" style="padding:20px"><div class="skeleton sk-chart"></div></div>
    <div class="card span-4" style="padding:20px"><div class="skeleton sk-chart"></div></div>
    <div class="card span-12" style="padding:20px"><div class="skeleton sk-chart"></div></div>`;
}

function weeklyChart(weekly) {
  const max = Math.max(...weekly.map((day) => day.count), 1);
  return `<div class="chart-bars" role="img" aria-label="最近七天每日完成任务数">
    ${weekly.map((day) => {
      const height = Math.max(5, Math.round((day.count / max) * 138));
      return `<div class="chart-col" title="${esc(day.date)} 完成 ${day.count} 个任务">
        <span class="chart-value">${day.count || ''}</span>
        <div class="chart-bar ${day.count ? '' : 'is-zero'}" style="height:${height}px"></div>
        <span class="chart-label">${esc(day.label)}</span>
      </div>`;
    }).join('')}
  </div>`;
}

function donut(stats) {
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const rate = stats.completionRate;
  const offset = circumference * (1 - rate / 100);
  const legend = [
    ['已完成', stats.byStatus.done, 'var(--success)'],
    ['进行中', stats.byStatus.in_progress, 'var(--info)'],
    ['待评审', stats.byStatus.review, 'var(--warning)'],
    ['待开始', stats.byStatus.todo, 'var(--text-muted)'],
  ];
  return `
    <div class="donut-wrap">
      <div class="donut">
        <svg width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
          <defs>
            <linearGradient id="donut-grad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" style="stop-color:var(--accent)" />
              <stop offset="1" style="stop-color:#d946ef" />
            </linearGradient>
          </defs>
          <circle cx="66" cy="66" r="${radius}" fill="none" stroke="var(--bg-inset)" stroke-width="12" />
          <circle cx="66" cy="66" r="${radius}" fill="none" stroke="url(#donut-grad)" stroke-width="12"
            stroke-linecap="round" stroke-dasharray="${circumference.toFixed(1)}"
            stroke-dashoffset="${offset.toFixed(1)}" />
        </svg>
        <div class="donut-center">
          <span class="donut-value">${rate}%</span>
          <span class="donut-label">完成率</span>
        </div>
      </div>
      <div class="legend">
        ${legend.map(([label, count, color]) => `
          <div class="legend-row">
            <i class="legend-dot" style="background:${color}"></i>
            <span>${label}</span>
            <b>${count}</b>
          </div>`).join('')}
      </div>
    </div>`;
}

function projectsCard(projects) {
  if (!projects.length) {
    return '<p class="card-sub" style="padding:12px 0">还没有项目，创建任务时可以先建立项目。</p>';
  }
  return `<div class="progress-list">
    ${projects.map((project) => `
      <div class="progress-item">
        <div class="progress-top">
          <span class="progress-name">${esc(project.name)}</span>
          <span class="progress-count">${project.done}/${project.total} · ${project.percent}%</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${project.percent}%;background:${esc(project.color)}"></div>
        </div>
      </div>`).join('')}
  </div>`;
}

function activityCard(recent) {
  if (!recent.length) {
    return '<p class="card-sub" style="padding:12px 0">暂时没有动态。</p>';
  }
  return `<ul class="timeline">
    ${recent.map((item) => `
      <li>
        <span class="timeline-icon">${icon(ACTION_ICON[item.action] || 'clock', 15)}</span>
        <div>
          <p class="timeline-text"><strong>${esc(item.actorName)}</strong> ${esc(item.detail)}</p>
          <p class="timeline-time">${relativeTime(item.createdAt)}</p>
        </div>
      </li>`).join('')}
  </ul>`;
}

export async function mount(container, { user }) {
  const now = new Date();
  const dateText = now
    .toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
    .replace('星期', ' 星期');

  container.innerHTML = `
    <header class="page-head">
      <div>
        <h1>${greeting()}，${esc(user.name)}</h1>
        <p>${dateText} · 先看看今天的进度，再决定先做哪件事。</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-refresh>${icon('refresh', 15)}刷新</button>
        <button type="button" class="btn btn-primary btn-sm" data-goto-tasks>${icon('tasks', 15)}查看任务</button>
      </div>
    </header>
    <div class="grid grid-12" data-dash>${skeleton()}</div>`;

  const dash = container.querySelector('[data-dash]');
  container.querySelector('[data-goto-tasks]').addEventListener('click', () => navigate('/tasks'));
  container.querySelector('[data-refresh]').addEventListener('click', () => load());

  async function load() {
    dash.innerHTML = skeleton();
    try {
      const stats = await api.get('/stats/overview');
      const trendClass = stats.trend === null ? 'flat' : stats.trend > 0 ? 'up' : stats.trend < 0 ? 'down' : 'flat';
      const trendText = stats.trend === null ? '上周 0' : stats.trend > 0 ? `+${stats.trend}%` : `${stats.trend}%`;
      const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const doneToday = stats.weekly.find((day) => day.date === todayKey)?.count ?? 0;

      dash.innerHTML = `
        ${kpi({
          label: '总任务',
          value: stats.totals.tasks,
          foot: `分布在 ${stats.totals.projects} 个项目 · ${stats.totals.members} 位成员`,
          iconName: 'tasks',
          tone: 'indigo',
        })}
        ${kpi({
          label: '进行中',
          value: stats.totals.inProgress,
          foot: `${stats.totals.review} 个待评审，${stats.totals.todo} 个待开始`,
          iconName: 'clock',
          tone: 'sky',
        })}
        ${kpi({
          label: '本周完成',
          value: stats.weekDone,
          foot: `今天完成 ${doneToday} 个`,
          iconName: 'trending',
          tone: 'emerald',
          trend: `<span class="trend ${trendClass}">${trendText}</span>`,
        })}
        ${kpi({
          label: '已逾期',
          value: stats.totals.overdue,
          foot: stats.totals.overdue ? '需要尽快处理，避免拖慢节奏' : '节奏很好，暂无逾期任务',
          iconName: 'alert',
          tone: stats.totals.overdue ? 'rose' : 'emerald',
        })}

        <section class="card span-8">
          <div class="card-head">
            <div>
              <h2 class="card-title">本周完成趋势</h2>
              <p class="card-sub">最近 7 天完成的任务数，灰色表示当天没有完成记录</p>
            </div>
            <span class="card-link">共 ${stats.weekDone} 个</span>
          </div>
          <div class="card-body">${weeklyChart(stats.weekly)}</div>
        </section>

        <section class="card span-4">
          <div class="card-head">
            <div>
              <h2 class="card-title">整体完成率</h2>
              <p class="card-sub">全部任务的状态分布</p>
            </div>
          </div>
          <div class="card-body">${donut(stats)}</div>
        </section>

        <section class="card span-4">
          <div class="card-head">
            <div>
              <h2 class="card-title">项目进度</h2>
              <p class="card-sub">按已完成任务占比计算</p>
            </div>
          </div>
          <div class="card-body">${projectsCard(stats.projects)}</div>
        </section>

        <section class="card span-8">
          <div class="card-head">
            <div>
              <h2 class="card-title">最近动态</h2>
              <p class="card-sub">团队最近的任务与成员变更</p>
            </div>
            <a class="card-link" href="#/team">查看团队</a>
          </div>
          <div class="card-body">${activityCard(stats.recent)}</div>
        </section>`;
    } catch (error) {
      dash.innerHTML = `
        <div class="card span-12">
          <div class="empty">
            <div class="empty-icon">${icon('alert', 22)}</div>
            <h3>概览加载失败</h3>
            <p>${esc(error.message)}</p>
            <button type="button" class="btn btn-secondary btn-sm" data-retry>${icon('refresh', 15)}重试</button>
          </div>
        </div>`;
      dash.querySelector('[data-retry]').addEventListener('click', () => load());
      toast(error.message, 'error');
    }
  }

  await load();
}