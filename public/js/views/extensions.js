import { api } from '../api.js';
import { esc, icon, toast } from '../ui.js';

function buildCatalog(devices) {
  const map = new Map();
  for (const d of devices) {
    for (const s of d.services) {
      const key = `${s.port}/${s.proto}`;
      if (!map.has(key)) map.set(key, { port: s.port, proto: s.proto, name: s.name, devices: [] });
      map.get(key).devices.push(d.name);
    }
  }
  return [...map.values()].sort((a, b) => a.port - b.port);
}

function diagnostics(devices) {
  const issues = [];
  const rdp = devices.filter((d) => d.status === 'online' && d.services.some((s) => s.port === 3389));
  const ssh = devices.filter((d) => d.status === 'online' && d.services.some((s) => s.port === 22));
  const telnet = devices.filter((d) => d.services.some((s) => s.port === 23));
  const noMac = devices.filter((d) => !d.mac);
  if (rdp.length) issues.push({ level: 'high', title: `${rdp.length} 台在线设备开放远程桌面`, detail: rdp.map((d) => `${d.name} (${d.ip})`).join('、'), tip: '非必要请关闭 3389，或限制来源 IP。' });
  if (telnet.length) issues.push({ level: 'high', title: '发现 Telnet 端口 23', detail: telnet.map((d) => d.name).join('、'), tip: 'Telnet 明文传输，建议改用 SSH。' });
  if (ssh.length) issues.push({ level: 'medium', title: `${ssh.length} 台设备开放 SSH`, detail: ssh.map((d) => d.name).join('、'), tip: '确认都使用密钥登录并关闭密码登录。' });
  if (noMac.length) issues.push({ level: 'low', title: `${noMac.length} 台设备缺少 MAC`, detail: '影响 Wake-on-LAN 与资产唯一标识。', tip: '在设备详情里补全 MAC。' });
  return issues;
}

export async function mount(root) {
  root.innerHTML = '<div class="card card-pad muted-text">正在读取设备与策略…</div>';
  let data;
  try { data = await api.get('/overview'); } catch (error) {
    root.innerHTML = `<div class="card card-pad"><h2 class="card-title">加载失败</h2><p class="card-sub">${esc(error.message)}</p><button class="btn btn-secondary btn-sm" data-retry>重试</button></div>`;
    root.querySelector('[data-retry]').addEventListener('click', () => mount(root));
    return;
  }
  const devices = data.devices;
  const catalog = buildCatalog(devices);
  const wolDevices = devices.filter((d) => d.mac);
  const issues = diagnostics(devices);

  root.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">TOOLBOX</div><h1>工具箱</h1><p>在设备台账之上做的扩展动作：体检、唤醒、服务目录、导出。</p></div></div>
    <div class="tool-grid">
      <section class="card card-pad tool-card">
        <div class="tool-head"><span class="tool-icon">${icon('shield', 20)}</span><div><h2 class="card-title">网络体检</h2><p class="card-sub">按当前台账与端口结果给出可执行建议</p></div></div>
        <div class="issue-list" data-issues>${issues.length ? issues.map((i) => `
          <div class="issue ${i.level}"><span class="issue-dot"></span><div><strong>${esc(i.title)}</strong><p>${esc(i.detail)}</p><small>${esc(i.tip)}</small></div></div>`).join('') : '<div class="empty small"><h3>没有发现明显问题</h3><p>台账里没有高风险远程入口。</p></div>'}</div>
        <button class="btn btn-secondary btn-sm" data-recheck>${icon('refresh', 14)} 重新体检</button>
      </section>

      <section class="card card-pad tool-card">
        <div class="tool-head"><span class="tool-icon">${icon('zap', 20)}</span><div><h2 class="card-title">Wake-on-LAN</h2><p class="card-sub">向有 MAC 的设备发 6 轮魔术包</p></div></div>
        <label class="field">选择设备<select class="input" data-wol-select>${wolDevices.map((d) => `<option value="${esc(d.id)}">${esc(d.name)} · ${esc(d.ip)} · ${esc(d.mac)}</option>`).join('')}</select></label>
        <button class="btn btn-primary btn-sm" data-wol>${icon('zap', 14)} 发送唤醒包</button>
        <p class="tool-note">需要目标设备主板与网卡开启 WOL，且与本机在同一广播域。</p>
      </section>

      <section class="card card-pad tool-card">
        <div class="tool-head"><span class="tool-icon">${icon('database', 20)}</span><div><h2 class="card-title">服务目录</h2><p class="card-sub">所有已识别端口的汇总视图</p></div></div>
        <div class="catalog-list">${catalog.length ? catalog.map((s) => `<div class="catalog-row"><span class="port-badge">${s.port}</span><div><strong>${esc(s.name)}</strong><small>${esc(s.proto.toUpperCase())} · ${esc(s.devices.join('、'))}</small></div><span class="catalog-count">${s.devices.length}</span></div>`).join('') : '<p class="muted-text">还没有识别到服务，先去扫描。</p>'}</div>
      </section>

      <section class="card card-pad tool-card">
        <div class="tool-head"><span class="tool-icon">${icon('download', 20)}</span><div><h2 class="card-title">导出与备份</h2><p class="card-sub">把台账带走，或给同事做交接</p></div></div>
        <p class="muted-text">CSV 含名称、IP、MAC、系统、类型、状态、标签、DNS 与最后在线时间。</p>
        <a class="btn btn-secondary btn-sm" href="/api/export/devices.csv" download>${icon('download', 14)} 下载 devices.csv</a>
        <p class="tool-note">数据只在本机数据库；导出文件请自行妥善保管。</p>
      </section>
    </div>`;

  root.querySelector('[data-recheck]').addEventListener('click', () => mount(root));
  root.querySelector('[data-wol]').addEventListener('click', async (event) => {
    const select = root.querySelector('[data-wol-select]');
    const id = select.value;
    if (!id) return toast('没有带 MAC 的设备可唤醒', 'info');
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      const res = await api.post(`/devices/${id}/wol`, {});
      toast(res.message);
    } catch (error) { toast(error.message, 'error'); }
    finally { btn.disabled = false; }
  });
}
