import { api } from '../api.js';
import { confirmDialog, esc, icon, openModal, relativeTime, toast } from '../ui.js';

const KINDS = [
  ['desktop', '台式机'], ['laptop', '笔记本'], ['server', '服务器'], ['router', '路由器'],
  ['nas', 'NAS'], ['phone', '手机'], ['printer', '打印机'], ['camera', '摄像头'],
  ['iot', 'IoT'], ['tv', '电视'], ['other', '其他'],
];
const KIND_ICON = { desktop: 'grid', laptop: 'briefcase', server: 'database', router: 'layers', nas: 'database', phone: 'user', printer: 'inbox', camera: 'eye', iot: 'sparkles', tv: 'eye', other: 'layers' };
const state = { q: '', status: '', kind: '', stale: '', page: 1, pageSize: 20, sort: 'updatedAt', order: 'desc' };

function kindLabel(kind) {
  return KINDS.find(([value]) => value === kind)?.[1] || kind;
}

function deviceForm(device = {}) {
  return `
    <div class="form-grid">
      <label class="field">名称<input class="input" name="name" maxlength="40" required value="${esc(device.name || '')}" placeholder="例如：工作台式机"></label>
      <label class="field">IP 地址<input class="input" name="ip" required value="${esc(device.ip || '')}" placeholder="192.168.1.10"></label>
      <label class="field">主机名<input class="input" name="hostname" maxlength="40" value="${esc(device.hostname || '')}" placeholder="studio-pc"></label>
      <label class="field">MAC 地址<input class="input" name="mac" maxlength="17" value="${esc(device.mac || '')}" placeholder="AA:BB:CC:DD:EE:FF"></label>
      <label class="field">系统<input class="input" name="os" maxlength="48" value="${esc(device.os || '')}" placeholder="Windows 11 / Ubuntu 24.04"></label>
      <label class="field">类型<select class="input" name="kind">${KINDS.map(([v, l]) => `<option value="${v}" ${device.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field">状态<select class="input" name="status">${[['online', '在线'], ['offline', '离线'], ['unknown', '未知']].map(([v, l]) => `<option value="${v}" ${device.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field">DNS 名<input class="input" name="dnsName" maxlength="40" value="${esc(device.dnsName || '')}" placeholder="nas.lan"></label>
      <label class="field field-wide">标签<input class="input" name="tags" value="${esc((device.tags || []).join(', '))}" placeholder="admin, infra（逗号分隔）"></label>
      <label class="field field-wide">备注<textarea class="input" name="notes" rows="3" maxlength="300">${esc(device.notes || '')}</textarea></label>
    </div>`;
}

function readForm(form) {
  const data = new FormData(form);
  return {
    name: data.get('name'), ip: data.get('ip'), hostname: data.get('hostname'), mac: data.get('mac'),
    os: data.get('os'), kind: data.get('kind'), status: data.get('status'), dnsName: data.get('dnsName'),
    tags: data.get('tags'), notes: data.get('notes'),
  };
}

function showForm(device, onDone) {
  openModal({
    title: device ? '编辑设备' : '添加设备',
    description: '手工录入适合扫描不到、但确实在网里的设备。',
    size: 'lg',
    body: `<form data-device-form>${deviceForm(device)}<div class="form-error" data-form-error hidden></div></form>`,
    footer: `<button class="btn btn-secondary btn-sm" data-cancel>取消</button><button class="btn btn-primary btn-sm" data-save>保存</button>`,
    onMount({ el, close }) {
      const form = el.querySelector('[data-device-form]');
      const errorEl = el.querySelector('[data-form-error]');
      el.querySelector('[data-cancel]').addEventListener('click', close);
      el.querySelector('[data-save]').addEventListener('click', async () => {
        if (!form.reportValidity()) return;
        const btn = el.querySelector('[data-save]');
        btn.disabled = true; btn.textContent = '保存中…';
        try {
          const payload = readForm(form);
          if (device) await api.patch(`/devices/${device.id}`, payload);
          else await api.post('/devices', payload);
          close();
          toast(device ? '设备已更新' : '设备已添加');
          onDone();
        } catch (error) {
          errorEl.hidden = false;
          errorEl.textContent = Object.values(error.fields || {})[0] || error.message;
          btn.disabled = false; btn.textContent = '保存';
        }
      });
    },
  });
}

function detailModal(device, reload) {
  const services = device.services || [];
  openModal({
    title: device.name,
    description: `${device.ip} · ${kindLabel(device.kind)} · ${device.os || '系统未知'}`,
    size: 'lg',
    body: `
      <div class="detail-head">
        <span class="status-pill ${device.status}"><span class="status-dot ${device.status}"></span>${device.status === 'online' ? '在线' : device.status === 'offline' ? '离线' : '未知'}</span>
        <span class="chip">${esc(device.source === 'scan' ? '扫描发现' : device.source === 'manual' ? '手工录入' : '演示数据')}</span>
        ${device.isExitNode ? '<span class="chip accent">出口节点</span>' : ''}
        ${device.tags.map((t) => `<span class="chip">#${esc(t)}</span>`).join('')}
        <button class="icon-btn" data-copy title="复制 IP">${icon('copy', 15)}</button>
      </div>
      <div class="detail-grid">
        <div><span>MAC</span><strong>${esc(device.mac || '未记录')}</strong></div>
        <div><span>主机名</span><strong>${esc(device.hostname || '—')}</strong></div>
        <div><span>DNS</span><strong>${esc(device.dnsName || '—')}</strong></div>
        <div><span>延迟</span><strong>${device.latencyMs != null ? `${device.latencyMs} ms` : '—'}</strong></div>
        <div><span>最后在线</span><strong>${device.lastSeen ? esc(relativeTime(device.lastSeen)) : '—'}</strong></div>
        <div><span>子网路由</span><strong>${device.subnetRoutes?.length ? esc(device.subnetRoutes.join(', ')) : '—'}</strong></div>
      </div>
      <h3 class="detail-section">开放服务 <small>${services.length} 个</small></h3>
      <div class="service-grid">${services.length ? services.map((s) => `<span class="service-chip"><b>${s.port}</b><span>${esc(s.name || 'TCP')}</span></span>`).join('') : '<p class="muted-text">还没有发现开放端口，点下方“扫描端口”试试。</p>'}</div>
      ${device.notes ? `<h3 class="detail-section">备注</h3><p class="muted-text">${esc(device.notes)}</p>` : ''}`,
    footer: `
      <button class="btn btn-secondary btn-sm" data-edit>${icon('edit', 14)} 编辑</button>
      <button class="btn btn-secondary btn-sm" data-wol>${icon('zap', 14)} 唤醒</button>
      <button class="btn btn-secondary btn-sm" data-scan-port>${icon('search', 14)} 扫描端口</button>
      <button class="btn btn-danger btn-sm" data-delete>${icon('trash', 14)} 删除</button>
      <button class="btn btn-primary btn-sm" data-close2>关闭</button>`,
    onMount({ el, close }) {
      el.querySelector('[data-close2]').addEventListener('click', close);
      el.querySelector('[data-copy]').addEventListener('click', async () => {
        await navigator.clipboard?.writeText(device.ip).catch(() => {});
        toast('IP 已复制', 'info');
      });
      el.querySelector('[data-edit]').addEventListener('click', () => { close(); showForm(device, reload); });
      el.querySelector('[data-scan-port]').addEventListener('click', async (event) => {
        const btn = event.currentTarget; btn.disabled = true; btn.textContent = '扫描中…';
        try {
          const res = await api.post(`/devices/${device.id}/scan-services`, {});
          toast(`扫描完成，发现 ${res.services.length} 个开放端口`);
          close(); reload();
        } catch (error) { toast(error.message, 'error'); btn.disabled = false; btn.textContent = '扫描端口'; }
      });
      el.querySelector('[data-wol]').addEventListener('click', async (event) => {
        const btn = event.currentTarget; btn.disabled = true;
        try { const res = await api.post(`/devices/${device.id}/wol`, {}); toast(res.message); }
        catch (error) { toast(error.message, 'error'); }
        finally { btn.disabled = false; }
      });
      el.querySelector('[data-delete]').addEventListener('click', async () => {
        const ok = await confirmDialog({ title: `删除「${device.name}」？`, message: '只删除台账记录，不会改动真实设备。' });
        if (!ok) return;
        try { await api.delete(`/devices/${device.id}`); close(); toast('设备已删除'); reload(); }
        catch (error) { toast(error.message, 'error'); }
      });
    },
  });
}

export async function mount(root) {
  let timer;
  const load = async () => {
    const body = root.querySelector('[data-list]');
    if (body) body.innerHTML = '<div class="muted-text" style="padding:20px">加载中…</div>';
    try {
      const data = await api.get('/devices', state);
      const list = root.querySelector('[data-list]');
      if (!list) return;
      list.innerHTML = data.items.length ? `
        <div class="table-wrap"><table>
          <thead><tr><th>设备</th><th>IP / MAC</th><th>类型</th><th>状态</th><th>服务</th><th>最后在线</th><th></th></tr></thead>
          <tbody>${data.items.map((d) => `
            <tr data-row="${esc(d.id)}">
              <td><div class="device-name"><span class="kind-tile">${icon(KIND_ICON[d.kind] || 'layers', 16)}</span><span><strong>${esc(d.name)}</strong><small>${esc(d.os || d.hostname || '—')}</small></span></div></td>
              <td><div class="mono">${esc(d.ip)}</div><small class="cell-sub">${esc(d.mac || 'MAC 未记录')}</small></td>
              <td>${kindLabel(d.kind)}</td>
              <td><span class="status-pill ${d.status}"><span class="status-dot ${d.status}"></span>${d.status === 'online' ? '在线' : d.status === 'offline' ? '离线' : '未知'}</span></td>
              <td>${d.services.length ? `<span class="service-count">${d.services.length} 个</span>` : '<span class="cell-sub">无</span>'}</td>
              <td>${d.lastSeen ? esc(relativeTime(d.lastSeen)) : '—'}${d.stale ? ` <span class="stale-tag" title="超过 7 天没有响应">失联 ${d.silentDays} 天</span>` : ''}</td>
              <td><button class="icon-btn" data-open="${esc(d.id)}" aria-label="查看 ${esc(d.name)}">${icon('chevronRight', 16)}</button></td>
            </tr>`).join('')}</tbody>
        </table></div>
        <div class="pager"><span>共 ${data.total} 台</span><div><button class="btn btn-secondary btn-sm" data-prev ${state.page <= 1 ? 'disabled' : ''}>上一页</button><span class="pager-num">${state.page}</span><button class="btn btn-secondary btn-sm" data-next ${state.page * state.pageSize >= data.total ? 'disabled' : ''}>下一页</button></div></div>`
        : `<div class="empty"><span class="empty-icon">${icon('layers', 24)}</span><h3>没有匹配的设备</h3><p>换个关键词，或清空筛选条件。</p><button class="btn btn-secondary btn-sm" data-reset>清空筛选</button></div>`;
      list.querySelector('[data-reset]')?.addEventListener('click', () => { state.q = ''; state.status = ''; state.kind = ''; state.page = 1; root.querySelector('[data-q]').value = ''; root.querySelector('[data-status]').value = ''; root.querySelector('[data-kind]').value = ''; load(); });
      list.querySelectorAll('[data-row]').forEach((row) => row.addEventListener('click', () => {
        const device = data.items.find((d) => d.id === row.dataset.row);
        if (device) detailModal(device, load);
      }));
      list.querySelectorAll('[data-open]').forEach((btn) => btn.addEventListener('click', (event) => {
        event.stopPropagation();
        const device = data.items.find((d) => d.id === btn.dataset.open);
        if (device) detailModal(device, load);
      }));
      list.querySelector('[data-prev]')?.addEventListener('click', () => { state.page -= 1; load(); });
      list.querySelector('[data-next]')?.addEventListener('click', () => { state.page += 1; load(); });
    } catch (error) {
      const list = root.querySelector('[data-list]');
      if (list) list.innerHTML = `<div class="empty"><h3>设备加载失败</h3><p>${esc(error.message)}</p><button class="btn btn-secondary btn-sm" data-retry>重试</button></div>`;
      list?.querySelector('[data-retry]')?.addEventListener('click', load);
    }
  };

  root.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">ASSETS</div><h1>设备</h1><p>手工台账与扫描结果合并展示；点任意一行查看服务与操作。</p></div>
      <div class="page-actions">
        <a class="btn btn-secondary btn-sm" href="/api/export/devices.csv" download>${icon('download', 15)} 导出 CSV</a>
        <button class="btn btn-primary btn-sm" data-add>${icon('plus', 15)} 添加设备</button>
      </div>
    </div>
    <div class="card">
      <div class="toolbar">
        <label class="search-field">${icon('search', 15)}<input class="input" data-q placeholder="搜索名称、IP、系统、标签" value="${esc(state.q)}"></label>
        <select class="input" data-status><option value="">全部状态</option><option value="online" ${state.status === 'online' ? 'selected' : ''}>在线</option><option value="offline" ${state.status === 'offline' ? 'selected' : ''}>离线</option><option value="unknown" ${state.status === 'unknown' ? 'selected' : ''}>未知</option></select>
        <select class="input" data-kind><option value="">全部类型</option>${KINDS.map(([v, l]) => `<option value="${v}" ${state.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select class="input" data-stale title="按最后在线时间筛出很久没响应的设备">
          <option value="">最后在线：不限</option>
          <option value="7" ${state.stale === '7' ? 'selected' : ''}>失联 7 天以上</option>
          <option value="30" ${state.stale === '30' ? 'selected' : ''}>失联 30 天以上</option>
        </select>
        <span class="toolbar-spacer"></span><span class="muted-text" data-count></span>
      </div>
      <div data-list><div class="muted-text" style="padding:24px">加载中…</div></div>
    </div>`;

  root.querySelector('[data-add]').addEventListener('click', () => showForm(null, load));
  root.querySelector('[data-q]').addEventListener('input', (event) => {
    state.q = event.target.value.trim(); state.page = 1;
    clearTimeout(timer); timer = setTimeout(load, 250);
  });
  root.querySelector('[data-status]').addEventListener('change', (event) => { state.status = event.target.value; state.page = 1; load(); });
  root.querySelector('[data-kind]').addEventListener('change', (event) => { state.kind = event.target.value; state.page = 1; load(); });
  root.querySelector('[data-stale]').addEventListener('change', (event) => { state.stale = event.target.value; state.page = 1; load(); });
  await load();
}
