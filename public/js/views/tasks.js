import { api } from '../api.js';
import {
  avatar, confirmDialog, dueTag, emptyState, esc, icon, openModal, priorityTag,
  skeletonRows, statusBadge, toast, today,
} from '../ui.js';

const state = {
  q: '',
  status: '',
  priority: '',
  projectId: '',
  mine: false,
  page: 1,
  pageSize: 8,
  sort: 'updatedAt',
  order: 'desc',
};

let meta = { projects: [], members: [] };
let currentUser = null;
let searchTimer = null;

const STATUS_OPTIONS = [
  ['', '全部状态'], ['todo', '待开始'], ['in_progress', '进行中'], ['review', '待评审'], ['done', '已完成'],
];
const PRIORITY_OPTIONS = [
  ['', '全部优先级'], ['urgent', '紧急'], ['high', '高'], ['medium', '中'], ['low', '低'],
];

function options(list, value, placeholder) {
  return `<option value="">${placeholder}</option>` + list.map(([key, label]) =>
    `<option value="${esc(key)}"${String(value) === String(key) ? ' selected' : ''}>${esc(label)}</option>`
  ).join('');
}

function projectOptions(value) {
  return `<option value="">未归档项目</option>` + meta.projects.map((project) =>
    `<option value="${project.id}"${String(value) === String(project.id) ? ' selected' : ''}>${esc(project.name)}</option>`
  ).join('');
}

function memberOptions(value) {
  return `<option value="">暂不指派</option>` + meta.members.map((member) =>
    `<option value="${member.id}"${String(value) === String(member.id) ? ' selected' : ''}>${esc(member.name)}${member.role === 'admin' ? '（管理员）' : ''}</option>`
  ).join('');
}

function row(task) {
  const canDelete = currentUser && (currentUser.role === 'admin' || task.createdBy === currentUser.id);
  return `<tr>
    <td>
      <div class="cell-title">
        <i class="dot" style="background:${esc(task.projectColor || 'var(--text-muted)')}"></i>
        <span>${esc(task.title)}</span>
      </div>
      ${task.description ? `<div class="cell-sub">${esc(task.description)}</div>` : ''}
    </td>
    <td><span class="cell-sub">${esc(task.projectName || '未归档')}</span></td>
    <td>
      <span class="cell-user">${avatar(task.assigneeName || '?', 'sm')}${esc(task.assigneeName || '未指派')}</span>
    </td>
    <td>${priorityTag(task.priority)}</td>
    <td>${statusBadge(task.status)}</td>
    <td>${dueTag(task.dueDate, task.status)}</td>
    <td>
      <div class="row-actions">
        <button type="button" class="icon-btn" data-edit="${task.id}" aria-label="编辑任务">${icon('edit', 15)}</button>
        ${canDelete ? `<button type="button" class="icon-btn danger" data-del="${task.id}" aria-label="删除任务">${icon('trash', 15)}</button>` : ''}
      </div>
    </td>
  </tr>`;
}

function pagination(data) {
  const pages = [];
  const total = data.totalPages;
  const start = Math.max(1, Math.min(data.page - 2, total - 4));
  const end = Math.min(total, start + 4);
  for (let i = start; i <= end; i += 1) pages.push(i);

  return `<div class="pagination">
    <span>共 ${data.total} 条 · 第 ${data.page} / ${total} 页</span>
    <div class="pagination-btns">
      <button type="button" class="page-btn" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''} aria-label="上一页">${icon('chevronLeft', 15)}</button>
      ${pages.map((page) => `<button type="button" class="page-btn ${page === data.page ? 'is-active' : ''}" data-page="${page}">${page}</button>`).join('')}
      <button type="button" class="page-btn" data-page="${data.page + 1}" ${data.page >= total ? 'disabled' : ''} aria-label="下一页">${icon('chevronRight', 15)}</button>
    </div>
  </div>`;
}

function taskForm(task = {}) {
  return `<form id="task-form" class="form-grid" novalidate>
    <div class="field full" data-field="title">
      <label for="task-title">任务标题</label>
      <input class="input" id="task-title" name="title" maxlength="120" autocomplete="off"
        placeholder="例如：官网首页改版评审" value="${esc(task.title || '')}" />
      <span class="field-error" data-error="title"></span>
    </div>
    <div class="field full" data-field="description">
      <label for="task-desc">任务描述</label>
      <textarea class="textarea" id="task-desc" name="description" maxlength="2000"
        placeholder="补充背景、验收标准或注意事项（可选）">${esc(task.description || '')}</textarea>
      <span class="field-error" data-error="description"></span>
    </div>
    <div class="field" data-field="projectId">
      <label for="task-project">所属项目</label>
      <select class="select" id="task-project" name="projectId">${projectOptions(task.projectId)}</select>
      <span class="field-error" data-error="projectId"></span>
    </div>
    <div class="field" data-field="assigneeId">
      <label for="task-assignee">负责人</label>
      <select class="select" id="task-assignee" name="assigneeId">${memberOptions(task.assigneeId)}</select>
      <span class="field-error" data-error="assigneeId"></span>
    </div>
    <div class="field" data-field="status">
      <label for="task-status">状态</label>
      <select class="select" id="task-status" name="status">
        ${STATUS_OPTIONS.filter(([key]) => key).map(([key, label]) =>
          `<option value="${key}"${(task.status || 'todo') === key ? ' selected' : ''}>${label}</option>`).join('')}
      </select>
      <span class="field-error" data-error="status"></span>
    </div>
    <div class="field" data-field="priority">
      <label for="task-priority">优先级</label>
      <select class="select" id="task-priority" name="priority">
        ${PRIORITY_OPTIONS.filter(([key]) => key).map(([key, label]) =>
          `<option value="${key}"${(task.priority || 'medium') === key ? ' selected' : ''}>${label}</option>`).join('')}
      </select>
      <span class="field-error" data-error="priority"></span>
    </div>
    <div class="field full" data-field="dueDate">
      <label for="task-due">截止日期</label>
      <input class="input" id="task-due" name="dueDate" type="date" value="${esc(task.dueDate || '')}" />
      <span class="field-error" data-error="dueDate"></span>
    </div>
  </form>`;
}

function openTaskModal(task = null, onSaved) {
  const isEdit = Boolean(task);
  const modal = openModal({
    title: isEdit ? '编辑任务' : '新建任务',
    description: isEdit ? '修改后会自动记录到最近动态。' : '先建任务，再逐步补齐细节。',
    size: 'lg',
    body: taskForm(task || { dueDate: today() }),
    footer: `
      <button type="button" class="btn btn-secondary" data-close>取消</button>
      <button type="submit" form="task-form" class="btn btn-primary" data-save>${isEdit ? '保存修改' : '创建任务'}</button>`,
    onMount({ el, close }) {
      const form = el.querySelector('#task-form');
      const save = el.querySelector('[data-save]');

      const setError = (field, message) => {
        const wrap = form.querySelector(`[data-field="${field}"]`);
        const slot = form.querySelector(`[data-error="${field}"]`);
        if (!wrap || !slot) return;
        wrap.classList.toggle('has-error', Boolean(message));
        slot.textContent = message || '';
      };

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        form.querySelectorAll('[data-field]').forEach((el2) => el2.classList.remove('has-error'));
        form.querySelectorAll('[data-error]').forEach((el2) => { el2.textContent = ''; });

        const data = new FormData(form);
        const title = String(data.get('title') || '').trim();
        if (title.length < 2) {
          setError('title', '标题至少需要 2 个字符');
          form.elements.namedItem('title').focus();
          return;
        }

        const payload = {
          title,
          description: String(data.get('description') || '').trim(),
          projectId: data.get('projectId') ? Number(data.get('projectId')) : null,
          assigneeId: data.get('assigneeId') ? Number(data.get('assigneeId')) : null,
          status: data.get('status'),
          priority: data.get('priority'),
          dueDate: data.get('dueDate') || null,
        };

        save.disabled = true;
        save.innerHTML = `${icon('refresh', 15, 'spin')}保存中…`;
        try {
          if (isEdit) {
            await api.patch(`/tasks/${task.id}`, payload);
          } else {
            await api.post('/tasks', payload);
          }
          close();
          toast(isEdit ? '任务已更新' : '任务已创建');
          onSaved();
        } catch (error) {
          if (error.fields) {
            for (const [field, message] of Object.entries(error.fields)) setError(field, message);
          } else {
            toast(error.message, 'error');
          }
          save.disabled = false;
          save.textContent = isEdit ? '保存修改' : '创建任务';
        }
      });
    },
  });
  return modal;
}

export async function mount(container, { user }) {
  currentUser = user;
  state.page = 1;

  container.innerHTML = `
    <header class="page-head">
      <div>
        <h1>任务</h1>
        <p>按项目、状态和负责人筛选，快速找到下一步要做的事。</p>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-primary btn-sm" data-new>${icon('plus', 15)}新建任务</button>
      </div>
    </header>

    <div class="toolbar">
      <label class="search">
        <span class="sr-only">搜索任务</span>
        ${icon('search', 16)}
        <input class="input" type="search" placeholder="搜索任务标题或描述…" data-search autocomplete="off" />
      </label>
      <select class="select" data-filter="status" aria-label="按状态筛选">${options(STATUS_OPTIONS.filter(([k]) => k).map(([k, l]) => [k, l]), '', '全部状态')}</select>
      <select class="select" data-filter="priority" aria-label="按优先级筛选">${options(PRIORITY_OPTIONS.filter(([k]) => k).map(([k, l]) => [k, l]), '', '全部优先级')}</select>
      <select class="select" data-filter="project" aria-label="按项目筛选"><option value="">全部项目</option></select>
      <div class="segmented" role="group" aria-label="任务范围">
        <button type="button" class="is-active" data-mine="0">全部</button>
        <button type="button" data-mine="1">只看我的</button>
      </div>
      <span class="toolbar-spacer"></span>
      <span class="result-count" data-count></span>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>任务</th>
              <th>项目</th>
              <th>负责人</th>
              <th>优先级</th>
              <th>状态</th>
              <th class="sortable" data-sort="dueDate">截止 ${icon('chevronRight', 12)}</th>
              <th style="text-align:right">操作</th>
            </tr>
          </thead>
          <tbody data-tbody>${skeletonRows(6)}</tbody>
        </table>
      </div>
      <div data-pagination></div>
    </div>`;

  const tbody = container.querySelector('[data-tbody]');
  const paginationEl = container.querySelector('[data-pagination]');
  const countEl = container.querySelector('[data-count]');
  const projectFilter = container.querySelector('[data-filter="project"]');
  const searchInput = container.querySelector('[data-search]');

  try {
    meta = await api.get('/meta');
    projectFilter.innerHTML = '<option value="">全部项目</option>' + meta.projects.map((project) =>
      `<option value="${project.id}">${esc(project.name)}</option>`).join('');
  } catch (error) {
    toast(`项目与成员加载失败：${error.message}`, 'error');
  }

  async function loadTasks() {
    tbody.innerHTML = skeletonRows(6);
    countEl.textContent = '加载中…';
    try {
      const data = await api.get('/tasks', {
        q: state.q,
        status: state.status,
        priority: state.priority,
        projectId: state.projectId,
        mine: state.mine ? '1' : '',
        page: state.page,
        pageSize: state.pageSize,
        sort: state.sort,
        order: state.order,
      });
      state.page = data.page;
      countEl.textContent = `共 ${data.total} 条`;
      if (!data.items.length) {
        tbody.innerHTML = `<tr><td colspan="7">${emptyState({
          title: '没有找到任务',
          description: '试试换个关键词，或调整筛选条件；也可以直接新建一个任务。',
          action: '<button type="button" class="btn btn-primary btn-sm" data-empty-new>新建任务</button>',
        })}</td></tr>`;
        tbody.querySelector('[data-empty-new]')?.addEventListener('click', () => openTaskModal(null, loadTasks));
        paginationEl.innerHTML = '';
        return;
      }
      tbody.innerHTML = data.items.map(row).join('');
      paginationEl.innerHTML = pagination(data);
    } catch (error) {
      tbody.innerHTML = `<tr><td colspan="7">${emptyState({
        title: '任务加载失败',
        description: error.message,
        action: '<button type="button" class="btn btn-secondary btn-sm" data-retry>重试</button>',
      })}</td></tr>`;
      tbody.querySelector('[data-retry]')?.addEventListener('click', loadTasks);
      countEl.textContent = '';
      paginationEl.innerHTML = '';
      toast(error.message, 'error');
    }
  }

  container.querySelector('[data-new]').addEventListener('click', () => openTaskModal(null, loadTasks));

  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.q = searchInput.value.trim();
      state.page = 1;
      loadTasks();
    }, 250);
  });

  container.querySelectorAll('[data-filter]').forEach((select) => {
    select.addEventListener('change', () => {
      const key = select.dataset.filter === 'project' ? 'projectId' : select.dataset.filter;
      state[key] = select.value;
      state.page = 1;
      loadTasks();
    });
  });

  container.querySelectorAll('[data-mine]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mine = btn.dataset.mine === '1';
      container.querySelectorAll('[data-mine]').forEach((el) => el.classList.toggle('is-active', el === btn));
      state.page = 1;
      loadTasks();
    });
  });

  container.querySelector('[data-sort="dueDate"]').addEventListener('click', () => {
    if (state.sort === 'dueDate') {
      state.order = state.order === 'asc' ? 'desc' : 'asc';
    } else {
      state.sort = 'dueDate';
      state.order = 'asc';
    }
    state.page = 1;
    loadTasks();
  });

  tbody.addEventListener('click', async (event) => {
    const editBtn = event.target.closest('[data-edit]');
    if (editBtn) {
      const task = await api.get(`/tasks/${editBtn.dataset.edit}`).then((res) => res.task).catch(() => null);
      if (task) openTaskModal(task, loadTasks);
      return;
    }
    const delBtn = event.target.closest('[data-del]');
    if (delBtn) {
      const id = delBtn.dataset.del;
      const ok = await confirmDialog({
        title: '删除这个任务？',
        message: '删除后无法恢复，相关的完成记录仍会保留在最近动态中。',
      });
      if (!ok) return;
      try {
        await api.delete(`/tasks/${id}`);
        toast('任务已删除');
        if (state.page > 1) state.page -= 1;
        loadTasks();
      } catch (error) {
        toast(error.message, 'error');
      }
    }
  });

  paginationEl.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-page]');
    if (!btn || btn.disabled) return;
    state.page = Number(btn.dataset.page);
    loadTasks();
  });

  await loadTasks();
}