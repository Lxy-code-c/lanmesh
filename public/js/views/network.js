import { api } from '../api.js';
import { esc, icon, toast } from '../ui.js';
import { navigate } from '../router.js';

function resultTable(results) {
  if (!results.length) {
    return `<div class="empty"><span class="empty-icon">${icon('wifi', 24)}</span><h3>这个网段没有扫到在线设备</h3><p>确认电脑和设备在同一网段、防火墙没拦 ICMP/TCP；也可以换一个端口列表再试。</p></div>`;
  }
  return `<div class="table-wrap"><table>
    <thead><tr><th>IP</th><th>延迟</th><th>开放端口</th><th></th></tr></thead>
    <tbody>${results.map((r) => `
      <tr><td class="mono">${esc(r.ip)}</td><td>${r.latency != null ? `<span class="latency">${r.latency} ms</span>` : '—'}</td>
      <td><div class="service-grid compact">${r.services.map((s) => `<span class="service-chip"><b>${s.port}</b><span>${esc(s.name)}</span></span>`).join('')}</div></td>
      <td><button class="btn btn-secondary btn-sm" data-copy-ip="${esc(r.ip)}">复制</button></td></tr>`).join('')}
    </tbody></table></div>`;
}

export async function mount(root) {
  let settings = { scanCidr: '192.168.1.0/24', scanPorts: '22,80,443,445,3389,5900,8080,8000,5000,9100' };
  try { settings = { ...settings, ...(await api.get('/settings')).settings }; } catch {}
  root.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">DISCOVERY</div><h1>网段扫描</h1><p>只用 TCP 连接探测，不发 SYN、不改路由；仅允许 /24 以内的私有网段。</p></div>
    </div>
    <div class="scan-layout">
      <section class="card card-pad scan-form-card">
        <h2 class="card-title">${icon('search', 17)} 新建扫描</h2>
        <p class="card-sub">默认扫描本机常见办公端口；扫描结果会自动写入设备台账，已有设备只更新状态与服务。</p>
        <form data-scan-form class="form-stack">
          <label class="field">网段（CIDR）<input class="input" name="cidr" value="${esc(settings.scanCidr)}" placeholder="192.168.1.0/24"><small>仅支持 10/8、172.16/12、192.168/16、127/8 的 /24 或更小范围</small></label>
          <label class="field">端口列表<input class="input" name="ports" value="${esc(settings.scanPorts)}" placeholder="22,80,443"><small>逗号分隔，最多 32 个，范围 1–65535</small></label>
          <div class="scan-note">${icon('shield', 14)} 不会扫描公网地址；每次扫描间隔至少 15 秒。</div>
          <button class="btn btn-primary" data-scan-btn type="submit">${icon('search', 16)} 开始扫描</button>
        </form>
      </section>
      <section class="card scan-result-card">
        <div class="card-head"><h2 class="card-title">扫描结果</h2><span class="card-sub" data-scan-meta>等待开始</span></div>
        <div data-scan-result><div class="scan-placeholder"><div class="radar">${icon('wifi', 30)}</div><h3>还没有扫描记录</h3><p>左侧填好网段与端口，点“开始扫描”。局域网设备越多，耗时越长，通常 10–40 秒。</p></div></div>
      </section>
    </div>
    <section class="card card-pad">
      <div class="card-head" style="padding:0 0 10px"><h2 class="card-title">扫描说明</h2></div>
      <div class="info-grid">
        <div><b>能发现什么</b><span>开放了指定端口的设备。关闭所有端口的设备可能显示为离线。</span></div>
        <div><b>为什么只扫 /24</b><span>避免误扫公司或运营商大网段，控制耗时与影响面。</span></div>
        <div><b>数据会去哪</b><span>写入本机 data/app.db，不发送到任何云端。</span></div>
        <div><b>MAC 从哪来</b><span>读取本机 ARP 邻居表；跨网段设备通常拿不到 MAC。</span></div>
      </div>
    </section>`;

  const resultEl = root.querySelector('[data-scan-result]');
  const metaEl = root.querySelector('[data-scan-meta]');
  const form = root.querySelector('[data-scan-form]');
  const btn = root.querySelector('[data-scan-btn]');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const cidr = form.elements.cidr.value.trim();
    const ports = form.elements.ports.value;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 扫描中…';
    metaEl.textContent = '正在探测主机与端口…';
    resultEl.innerHTML = `<div class="scan-progress"><div class="scan-radar"><span></span><span></span><span></span>${icon('wifi', 26)}</div><p>正在扫描 ${esc(cidr)}，请不要关闭页面。</p><div class="progress-track"><i></i></div></div>`;
    try {
      const res = await api.post('/network/scan', { cidr, ports });
      metaEl.textContent = `${res.cidr} · ${res.online} 台在线 · 新增 ${res.added} · 更新 ${res.updated}`;
      resultEl.innerHTML = `
        <div class="scan-summary">
          <div><strong>${res.online}</strong><span>在线设备</span></div>
          <div><strong>${res.added}</strong><span>新增台账</span></div>
          <div><strong>${res.updated}</strong><span>更新设备</span></div>
          <div><strong>${res.offline}</strong><span>标记离线</span></div>
        </div>
        ${resultTable(res.results)}
        <div class="scan-foot"><button class="btn btn-primary btn-sm" data-go-devices>查看设备台账 ${icon('chevronRight', 14)}</button></div>`;
      resultEl.querySelector('[data-go-devices]')?.addEventListener('click', () => navigate('/devices'));
      resultEl.querySelectorAll('[data-copy-ip]').forEach((b) => b.addEventListener('click', async () => {
        await navigator.clipboard?.writeText(b.dataset.copyIp).catch(() => {});
        toast('IP 已复制', 'info');
      }));
      toast(`扫描完成：${res.online} 台在线`);
    } catch (error) {
      metaEl.textContent = '扫描失败';
      resultEl.innerHTML = `<div class="empty"><span class="empty-icon">${icon('alert', 24)}</span><h3>扫描没有完成</h3><p>${esc(error.message)}</p><button class="btn btn-secondary btn-sm" data-retry>再试一次</button></div>`;
      resultEl.querySelector('[data-retry]').addEventListener('click', () => form.requestSubmit());
      toast(error.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = `${icon('search', 16)} 开始扫描`;
    }
  });
}
