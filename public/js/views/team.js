import { api } from '../api.js';
import { avatar, confirmDialog, emptyState, esc, icon, openModal, toast } from '../ui.js';

function roleLabel(role) {
  return role === 'admin' ? '管理员' : '成员';
}

function row(member, currentUser) {
  const isSelf = member.id === currentUser.id;
  const isAdmin = currentUser.role === 'admin';
  const rate = member.taskCount ? Math.round((member.doneCount / member.taskCount) * 100) : 0;

  return `<tr>
    <td>
      <span class="cell-user" style="gap:10px">
        ${avatar(member.name)}
        <span>
          <span style="display:block;font-weight:600;color:var(--text)">${esc(member.name)}${isSelf ? '（我）' : ''}</span>
          <span class="cell-sub">${esc(member.email)}</span>
        </span>
      </span>
    </td>
    <td>
      ${isAdmin && !isSelf
        ? `<select class="select" style="height:32px;width:110px;font-size:12px" data-role="${member.id}" aria-label="修改 ${esc(member.name)} 的角色">
             <option value="admin"${member.role === 'admin' ? ' selected' : ''}>管理员</option>
             <option value="member"${member.role === 'member' ? ' selected' : ''}>成员</option>
           </select>`
        : `<span class="badge badge-role ${member.role}">${roleLabel(member.role)}</span>`}
    </td>
    <td style="font-variant-numeric:tabular-nums">${member.taskCount}</td>
    <td style="font-variant-numeric:tabular-nums">${member.doneCount}</td>
    <td>
      <div style="display:flex;align-items:center;gap:9px;min-width:130px">
        <div class="progress-track" style="flex:1"><div class="progress-fill" style="width:${rate}%;background:var(--accent)"></div></div>
        <span class="cell-sub" style="width:34px;text-align:right">${rate}%</span>
      </div>
    </td>
    <td>
      <div class="row-actions">
        ${isAdmin && !isSelf
          ? `<button type="button" class="icon-btn danger" data-remove="${member.id}" data-name="${esc(member.name)}" aria-label="移除 ${esc(member.name)}">${icon('trash', 15)}</button>`
          : ''}
      </div>
    </td>
  </tr>`;
}

function inviteForm() {
  return `<form id="invite-form" class="form-grid" novalidate>
    <div class="field" data-field="name">
      <label for="invite-name">姓名</label>
      <input class="input" id="invite-name" name="name" maxlength="40" placeholder="例如：周予安" />
      <span class="field-error" data-error="name"></span>
    </div>
    <div class="field" data-field="role">
      <label for="invite-role">角色</label>
      <select class="select" id="invite-role" name="role">
        <option value="member">成员</option>
        <option value="admin">管理员</option>
      </select>
      <span class="field-error" data-error="role"></span>
    </div>
    <div class="field full" data-field="email">
      <label for="invite-email">邮箱</label>
      <input class="input" id="invite-email" name="email" type="email" placeholder="name@company.com" />
      <span class="field-error" data-error="email"></span>
    </div>
    <div class="field full" data-field="password">
      <label for="invite-password">初始密码</label>
      <input class="input" id="invite-password" name="password" type="text" placeholder="至少 8 位，成员首次登录后可修改" />
      <span class="field-error" data-error="password"></span>
    </div>
  </form>`;
}

export async function mount(container, { user }) {
  container.innerHTML = `
    <header class="page-head">
      <div>
        <h1>团队</h1>
        <p>查看成员分工与完成情况；管理员可以调整角色或邀请新成员。</p>
      </div>
      ${user.role === 'admin'
        ? `<div class="page-actions"><button type="button" class="btn btn-primary btn-sm" data-invite>${icon('userPlus', 15)}邀请成员</button></div>`
        : ''}
    </header>

    <div class="grid grid-12" data-team>
      <div class="skeleton sk-card span-4"></div>
      <div class="skeleton sk-card span-4"></div>
      <div class="skeleton sk-card span-4"></div>
      <div class="card span-12" style="padding:20px"><div class="skeleton sk-chart"></div></div>
    </div>`;

  const root = container.querySelector('[data-team]');
  let members = [];

  async function load() {
    try {
      const data = await api.get('/users');
      members = data.items;
      const admins = members.filter((m) => m.role === 'admin').length;
      const totalTasks = members.reduce((sum, m) => sum + m.taskCount, 0);
      const doneTasks = members.reduce((sum, m) => sum + m.doneCount, 0);
      const activeMembers = members.filter((m) => m.taskCount > 0).length;

      root.innerHTML = `
        <article class="card span-4 kpi">
          <div class="kpi-top"><span class="kpi-icon tone-indigo">${icon('users', 19)}</span></div>
          <p class="kpi-label">团队成员</p>
          <p class="kpi-value">${members.length}</p>
          <p class="kpi-foot">${activeMembers} 人当前有任务在身 · ${admins} 位管理员</p>
        </article>
        <article class="card span-4 kpi">
          <div class="kpi-top"><span class="kpi-icon tone-sky">${icon('briefcase', 19)}</span></div>
          <p class="kpi-label">分配任务</p>
          <p class="kpi-value">${totalTasks}</p>
          <p class="kpi-foot">人均 ${members.length ? (totalTasks / members.length).toFixed(1) : 0} 个任务</p>
        </article>
        <article class="card span-4 kpi">
          <div class="kpi-top"><span class="kpi-icon tone-emerald">${icon('check', 19)}</span></div>
          <p class="kpi-label">已完成</p>
          <p class="kpi-value">${doneTasks}</p>
          <p class="kpi-foot">整体完成率 ${totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0}%</p>
        </article>

        <section class="card span-12">
          <div class="card-head">
            <div>
              <h2 class="card-title">成员列表</h2>
              <p class="card-sub">${user.role === 'admin' ? '下拉即可调整角色，改动立即生效。' : '只有管理员可以调整成员角色。'}</p>
            </div>
          </div>
          <div class="card-body">
            ${members.length ? `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>成员</th><th>角色</th><th>任务数</th><th>已完成</th><th>完成率</th><th style="text-align:right">操作</th>
                  </tr>
                </thead>
                <tbody>${members.map((member) => row(member, user)).join('')}</tbody>
              </table>
            </div>` : emptyState({ title: '还没有成员', description: '邀请第一位成员加入协作。' })}
          </div>
        </section>`;
    } catch (error) {
      root.innerHTML = `<div class="card span-12">${emptyState({
        title: '团队信息加载失败',
        description: error.message,
        action: '<button type="button" class="btn btn-secondary btn-sm" data-retry>重试</button>',
      })}</div>`;
      root.querySelector('[data-retry]')?.addEventListener('click', load);
      toast(error.message, 'error');
    }
  }

  function openInvite() {
    openModal({
      title: '邀请成员',
      description: '创建账号后，把邮箱和初始密码发给对方即可登录。',
      body: inviteForm(),
      footer: `
        <button type="button" class="btn btn-secondary" data-close>取消</button>
        <button type="submit" form="invite-form" class="btn btn-primary" data-save>创建账号</button>`,
      onMount({ el, close }) {
        const form = el.querySelector('#invite-form');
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
          form.querySelectorAll('[data-field]').forEach((node) => node.classList.remove('has-error'));
          form.querySelectorAll('[data-error]').forEach((node) => { node.textContent = ''; });

          const data = new FormData(form);
          const payload = {
            name: String(data.get('name') || '').trim(),
            email: String(data.get('email') || '').trim(),
            password: String(data.get('password') || ''),
            role: data.get('role'),
          };
          if (payload.name.length < 2) { setError('name', '姓名至少 2 个字符'); return; }
          if (!payload.email.includes('@')) { setError('email', '请输入有效邮箱'); return; }
          if (payload.password.length < 8) { setError('password', '初始密码至少 8 位'); return; }

          save.disabled = true;
          save.innerHTML = `${icon('refresh', 15, 'spin')}创建中…`;
          try {
            await api.post('/users', payload);
            close();
            toast('成员已创建，可以分享登录信息了');
            load();
          } catch (error) {
            if (error.fields) {
              for (const [field, message] of Object.entries(error.fields)) setError(field, message);
            } else {
              toast(error.message, 'error');
            }
            save.disabled = false;
            save.textContent = '创建账号';
          }
        });
      },
    });
  }

  container.querySelector('[data-invite]')?.addEventListener('click', openInvite);

  root.addEventListener('change', async (event) => {
    const select = event.target.closest('[data-role]');
    if (!select) return;
    const id = select.dataset.role;
    const role = select.value;
    select.disabled = true;
    try {
      await api.patch(`/users/${id}/role`, { role });
      toast('角色已更新');
      load();
    } catch (error) {
      toast(error.message, 'error');
      select.disabled = false;
      load();
    }
  });

  root.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-remove]');
    if (!btn) return;
    const ok = await confirmDialog({
      title: `移除「${btn.dataset.name}」？`,
      message: '该成员创建的任务会保留，但负责人会变为未指派。此操作无法撤销。',
      confirmText: '确认移除',
    });
    if (!ok) return;
    try {
      await api.delete(`/users/${btn.dataset.remove}`);
      toast('成员已移除');
      load();
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  await load();
}