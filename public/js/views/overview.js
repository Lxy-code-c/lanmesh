import { api } from '../api.js';
import { esc, icon, relativeTime, skeletonRows } from '../ui.js';
import { navigate } from '../router.js';

function kindLabel(kind) {
  return { desktop: '台式机', laptop: '笔记本', server: '服务器', router: '路由', nas: 'NAS', phone: '手机', printer: '打印机', camera: '摄像头', iot: 'IoT', tv: '电视', other: '其他' }[kind] || kind;
}

function topology(data) {
  const online = data.devices.filter((d) => d.status === 'online').slice(0, 10);
  const cx = 380;
  const cy = 182;
  const nodes = online.map((d, i) => {
    const angle = (Math.PI * 2 * i) / Math.max(1, online.length) - Math.PI / 2;
    const radius = i % 2 === 0 ? 132 : 152;
    return { ...d, x: cx + Math.cos(angle) * radius * 1.65, y: cy + Math.sin(angle) * radius * 0.82 };
  });
  const lines = nodes.map((n) => `<line x1="${cx}" y1="${cy}" x2="${n.x}" y2="${n.y}" stroke="var(--border-strong)" stroke-width="1.2" opacity="0.55"/>`).join('');
  const dots = nodes.map((n) => `
    <g class="topo-node" data-goto="${esc(n.id)}" transform="translate(${n.x},${n.y})" role="button" tabindex="0" aria-label="${esc(n.name)}">
      <circle r="17" fill="${n.status === 'online' ? 'rgba(16,185,129,.16)' : 'rgba(148,163,184,.16)'}" stroke="${n.status === 'online' ? '#10b981' : '#94a3b8'}" stroke-width="1.4"/>
      <circle r="4.5" cx="0" cy="0" fill="${n.status === 'online' ? '#10b981' : '#94a3b8'}"/>
      <text x="0" y="31" text-anchor="middle" font-size="10" fill="var(--text-secondary)">${esc(n.name.slice(0, 9))}</text>
      <text x="0" y="43" text-anchor="middle" font-size="8.5" fill="var(--text-muted)">${esc(n.ip)}</text>
    </g>`).join('');
  return `
    <svg class="topo-svg" viewBox="0 0 760 390" role="img" aria-label="设备拓扑">
      <defs><radialGradient id="hubGlow"><stop offset="0" stop-color="#5b5bd6" stop-opacity=".28"/><stop offset="1" stop-color="#5b5bd6" stop-opacity="0"/></radialGradient></defs>
      <circle cx="${cx}" cy="${cy}" r="66" fill="url(#hubGlow)"/>
      ${lines}
      <g transform="translate(${cx},${cy})">
        <circle r="30" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.5"/>
        ${icon('layers', 26).replace('<svg', '<svg x="-13" y="-13" width="26" height="26"')}
        <text x="0" y="48" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${esc(data.scanCidr)}</text>
        <text x="0" y="61" text-anchor="middle" font-size="9" fill="var(--text-muted)">${data.counts.online} 台在线</text>
      </g>
      ${dots}
    </svg>`;
}

export async function mount(root) {
  root.innerHTML = `<div class="card card-pad">${skeletonRows(5)}</div>`;
  try {
    const data = await api.get('/overview');
    const risk = data.counts.risky;
    root.innerHTML = `
      <div class="page-head">
        <div>
          <div class="eyebrow">LAN CONTROL PLANE</div>
          <h1>网络概览</h1>
          <p>设备、服务、访问策略集中在一处；所有数据来自本机数据库与真实扫描。</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary btn-sm" href="#/devices">${icon('layers', 15)} 设备清单</a>
          <button type="button" class="btn btn-primary btn-sm" data-scan>${icon('search', 15)} 扫描网段</button>
        </div>
      </div>

      <section class="hero-card">
        <div class="hero-copy">
          <span class="hero-chip">${icon('shield', 14)} ${risk ? `有 ${risk} 台设备暴露远程入口` : '未发现高风险远程入口'}</span>
          <h2>你的局域网，<br/>现在看得见了。</h2>
          <p>累计 ${data.counts.devices} 台设备、${data.counts.services} 个开放服务、${data.counts.acls} 条生效策略。扫描只允许私有网段，不会触碰公网地址。</p>
          <div class="hero-metrics">
            <div><strong>${data.counts.online}</strong><span>在线设备</span></div>
            <div><strong>${data.counts.services}</strong><span>开放端口</span></div>
            <div><strong>${data.counts.acls}</strong><span>访问规则</span></div>
          </div>
        </div>
        <div class="hero-visual">${topology(data)}</div>
      </section>

      <section class="stat-grid">
        <div class="stat-card"><span class="stat-icon ok">${icon('layers', 18)}</span><div><strong>${data.counts.online}<small>/${data.counts.devices}</small></strong><span>在线设备</span></div></div>
        <div class="stat-card"><span class="stat-icon info">${icon('database', 18)}</span><div><strong>${data.counts.services}</strong><span>已识别服务</span></div></div>
        <div class="stat-card"><span class="stat-icon warn">${icon('shield', 18)}</span><div><strong>${data.counts.acls}</strong><span>生效 ACL</span></div></div>
        <div class="stat-card"><span class="stat-icon ${risk ? 'danger' : 'ok'}">${icon(risk ? 'alert' : 'check', 18)}</span><div><strong>${risk}</strong><span>远程入口设备</span></div></div>
      </section>

      <div class="two-col">
        <section class="card">
          <div class="card-head"><h2 class="card-title">在线设备</h2><a class="card-link" href="#/devices">全部 ${icon('chevronRight', 13)}</a></div>
          <div class="device-mini-list">
            ${data.devices.filter((d) => d.status === 'online').slice(0, 6).map((d) => `
              <a class="device-mini" href="#/devices">
                <span class="status-dot online"></span>
                <span class="dm-main"><strong>${esc(d.name)}</strong><small>${esc(d.ip)} · ${kindLabel(d.kind)}</small></span>
                <span class="dm-meta">${d.latencyMs != null ? `${d.latencyMs} ms` : '—'}</span>
                <span class="dm-services">${d.services.length ? `${d.services.length} 服务` : '无开放端口'}</span>
              </a>`).join('')}
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2 class="card-title">最近动态</h2><span class="card-sub">自动留痕</span></div>
          <div class="activity-list">
            ${data.activity.map((a) => `
              <div class="activity-item">
                <span class="activity-dot">${icon('clock', 13)}</span>
                <div><strong>${esc(a.detail || a.action)}</strong><small>${esc(a.actor || '系统')} · ${esc(relativeTime(a.createdAt))}</small></div>
              </div>`).join('')}
          </div>
        </section>
      </div>`;

    root.querySelector('[data-scan]')?.addEventListener('click', () => navigate('/network'));
    root.querySelectorAll('[data-goto]').forEach((node) => {
      const go = () => navigate('/devices');
      node.addEventListener('click', go);
      node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
  } catch (error) {
    root.innerHTML = `<div class="card card-pad"><h2 class="card-title">概览加载失败</h2><p class="card-sub">${esc(error.message)}</p><button class="btn btn-secondary btn-sm" data-retry>重试</button></div>`;
    root.querySelector('[data-retry]').addEventListener('click', () => mount(root));
  }
}
