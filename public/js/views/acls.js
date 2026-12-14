import { api } from '../api.js';
import { confirmDialog, esc, icon, openModal, toast } from '../ui.js';

function ruleForm(rule = {}) {
  return `<div class="form-grid">
    <label class="field field-wide">规则名<input class="input" name="name" maxlength="50" required value="${esc(rule.name || '')}" placeholder="例如：只允许管理员 SSH"></label>
    <label class="field">动作<select class="input" name="action"><option value="accept" ${rule.action === 'drop' ? '' : 'selected'}>允许 accept</option><option value="drop" ${rule.action === 'drop' ? 'selected' : ''}>拒绝 drop</option></select></label>
    <label class="field">协议<select class="input" name="proto">${['tcp', 'udp', 'icmp', 'any'].map((p) => `<option value="${p}" ${rule.proto === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    <label class="field">来源<input class="input" name="src" value="${esc(rule.src || '*')}" placeholder="* / 192.168.1.0/24 / tag:admin"></label>
    <label class="field">目标<input class="input" name="dst" value="${esc(rule.dst || '*')}" placeholder="* / 192.168.1.50 / tag:infra"></label>
    <label class="field">端口<input class="input" name="ports" value="${esc(rule.ports || '')}" placeholder="22,3389 或 8000-8100，留空表示全部"></label>
    <label class="field">优先级<input class="input" name="priority" type="number" min="1" max="999" value="${rule.priority || 100}"></label>
  </div>
  <p class="muted-text" style="margin-top:10px">规则按优先级从小到大匹配，第一条命中即生效；全部未命中时默认拒绝。</p>`;
}

function openRuleForm(rule, reload) {
  openModal({
    title: rule ? '编辑访问规则' : '新增访问规则',
    size: 'lg',
    body: `<form data-rule-form>${ruleForm(rule)}<div class="form-error" data-form-error hidden></div></form>`,
    footer: '<button class="btn btn-secondary btn-sm" data-cancel>取消</button><button class="btn btn-primary btn-sm" data-save>保存</button>',
    onMount({ el, close }) {
      const form = el.querySelector('[data-rule-form]');
      const errorEl = el.querySelector('[data-form-error]');
      el.querySelector('[data-cancel]').addEventListener('click', close);
      el.querySelector('[data-save]').addEventListener('click', async () => {
        if (!form.reportValidity()) return;
        const data = Object.fromEntries(new FormData(form));
        data.priority = Number(data.priority);
        const btn = el.querySelector('[data-save]');
        btn.disabled = true; btn.textContent = '保存中…';
        try {
          if (rule) await api.patch(`/acls/${rule.id}`, data);
          else await api.post('/acls', data);
          close(); toast(rule ? '规则已更新' : '规则已创建'); reload();
        } catch (error) {
          errorEl.hidden = false;
          errorEl.textContent = Object.values(error.fields || {})[0] || error.message;
          btn.disabled = false; btn.textContent = '保存';
        }
      });
    },
  });
}

function simulatorModal(devices, reload) {
  const options = devices.map((d) => `<option value="${esc(d.ip)}">${esc(d.name)} · ${esc(d.ip)}</option>`).join('');
  openModal({
    title: '策略模拟器',
    description: '按当前生效规则推演一次连接，不会真的发包。',
    size: 'lg',
    body: `
      <div class="form-grid">
        <label class="field">来源设备<select class="input" name="srcIp">${options}</select></label>
        <label class="field">目标设备<select class="input" name="dstIp">${options}</select></label>
        <label class="field">端口<input class="input" name="port" type="number" min="1" max="65535" value="22"></label>
        <label class="field">协议<select class="input" name="proto"><option>tcp</option><option>udp</option><option>icmp</option></select></label>
      </div>
      <div data-sim-result style="margin-top:16px"></div>`,
    footer: '<button class="btn btn-secondary btn-sm" data-close2>关闭</button><button class="btn btn-primary btn-sm" data-run>推演</button>',
    onMount({ el, close }) {
      el.querySelector('[data-close2]').addEventListener('click', close);
      el.querySelector('[data-run]').addEventListener('click', async () => {
        const data = Object.fromEntries(new FormData(el.querySelector('.modal-body')));
        data.port = Number(data.port);
        const out = el.querySelector('[data-sim-result]');
        out.innerHTML = '<p class="muted-text">计算中…</p>';
        try {
          const res = await api.post('/acls/check', data);
          out.innerHTML = `<div class="sim-result ${res.allowed ? 'allow' : 'deny'}">
            <span class="sim-icon">${icon(res.allowed ? 'check' : 'lock', 22)}</span>
            <div><strong>${res.allowed ? '允许通过' : '拒绝连接'}</strong>
            <p>${res.matched ? `命中规则「${esc(res.matched.name)}」：${res.matched.action} ${esc(res.matched.src)} → ${esc(res.matched.dst)}` : '没有任何规则命中，按默认拒绝处理。'}</p></div>
          </div>`;
        } catch (error) { out.innerHTML = `<p class="form-error">${esc(error.message)}</p>`; }
      });
    },
  });
}

export async function mount(root, { user } = {}) {
  root.innerHTML = '<div class="card card-pad muted-text">加载访问规则…</div>';
  let items = [];
  let devices = [];
  try {
    const [aclRes, devRes] = await Promise.all([api.get('/acls'), api.get('/devices', { pageSize: 100 })]);
    items = aclRes.items;
    devices = devRes.items;
  } catch (error) {
    root.innerHTML = `<div class="card card-pad"><h2 class="card-title">规则加载失败</h2><p class="card-sub">${esc(error.message)}</p><button class="btn btn-secondary btn-sm" data-retry>重试</button></div>`;
    root.querySelector('[data-retry]').addEventListener('click', () => mount(root, { user }));
    return;
  }

  root.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">POLICY</div><h1>访问控制</h1><p>用“来源 → 目标 + 端口”描述谁可以访问什么；规则只在本控制台推演，不会写入路由器。</p></div>
      <div class="page-actions"><button class="btn btn-secondary btn-sm" data-sim>${icon('sparkles', 15)} 策略模拟器</button><button class="btn btn-primary btn-sm" data-add>${icon('plus', 15)} 新增规则</button></div>
    </div>
    <div class="acl-banner">${icon('shield', 16)} <span><b>${items.filter((a) => a.enabled).length}</b> 条规则生效 · 默认策略：<b>拒绝</b> · 规则按优先级顺序匹配</span></div>
    <div class="card">
      <div class="acl-list">${items.map((rule) => `
        <div class="acl-row ${rule.enabled ? '' : 'disabled'}" data-rule="${esc(rule.id)}">
          <span class="priority-badge">${rule.priority}</span>
          <span class="action-pill ${rule.action}">${rule.action === 'accept' ? '允许' : '拒绝'}</span>
          <div class="acl-main"><strong>${esc(rule.name)}</strong><div class="acl-flow"><code>${esc(rule.src)}</code><span>→</span><code>${esc(rule.dst)}</code><span class="acl-ports">${esc(rule.ports || '全部端口')} / ${esc(rule.proto)}</span></div></div>
          <label class="switch" title="${rule.enabled ? '点击停用' : '点击启用'}"><input type="checkbox" data-toggle="${esc(rule.id)}" ${rule.enabled ? 'checked' : ''}><span></span></label>
          <button class="icon-btn" data-edit="${esc(rule.id)}" aria-label="编辑">${icon('edit', 15)}</button>
          <button class="icon-btn" data-del="${esc(rule.id)}" aria-label="删除">${icon('trash', 15)}</button>
        </div>`).join('') || '<div class="empty"><h3>还没有访问规则</h3><p>默认拒绝所有连接，先加一条允许规则。</p></div>'}
      </div>
    </div>`;

  const reload = () => mount(root, { user });
  root.querySelector('[data-add]').addEventListener('click', () => openRuleForm(null, reload));
  root.querySelector('[data-sim]').addEventListener('click', () => simulatorModal(devices, reload));
  root.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => {
    openRuleForm(items.find((r) => r.id === btn.dataset.edit), reload);
  }));
  root.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', async () => {
    const rule = items.find((r) => r.id === btn.dataset.del);
    const ok = await confirmDialog({ title: `删除「${rule.name}」？`, message: '删除后该规则立即失效，默认拒绝仍生效。' });
    if (!ok) return;
    try { await api.delete(`/acls/${rule.id}`); toast('规则已删除'); reload(); } catch (error) { toast(error.message, 'error'); }
  }));
  root.querySelectorAll('[data-toggle]').forEach((input) => input.addEventListener('change', async () => {
    const rule = items.find((r) => r.id === input.dataset.toggle);
    try {
      await api.patch(`/acls/${rule.id}`, { enabled: input.checked });
      toast(input.checked ? '规则已启用' : '规则已停用', 'info');
      rule.enabled = input.checked;
      input.closest('.acl-row').classList.toggle('disabled', !input.checked);
    } catch (error) { input.checked = !input.checked; toast(error.message, 'error'); }
  }));
}
