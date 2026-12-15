import { api } from '../api.js';
import { esc, icon, toast } from '../ui.js';
import { saveTheme, store } from '../store.js';

export async function mount(root, { user, theme, onTheme } = {}) {
  let settings = {};
  try { settings = (await api.get('/settings')).settings; } catch {}
  const isAdmin = user?.role === 'admin';
  root.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">SYSTEM</div><h1>设置</h1><p>扫描默认值、外观与账号信息。写操作仅管理员可用。</p></div></div>
    <div class="settings-grid">
      <section class="card card-pad">
        <h2 class="card-title">${icon('user', 17)} 账号</h2>
        <div class="info-list">
          <div class="info-row"><span>姓名</span><b>${esc(user?.name || '—')}</b></div>
          <div class="info-row"><span>邮箱</span><b>${esc(user?.email || '—')}</b></div>
          <div class="info-row"><span>角色</span><b>${isAdmin ? '管理员' : '成员'}</b></div>
        </div>
        <p class="tool-note">退出登录后会话立即失效。</p>
      </section>

      <section class="card card-pad">
        <h2 class="card-title">${icon('sun', 17)} 外观</h2>
        <div class="theme-options">
          ${[['system', '跟随系统'], ['light', '亮色'], ['dark', '暗色']].map(([v, l]) => `<button class="theme-option ${theme === v ? 'active' : ''}" data-theme-value="${v}"><span class="theme-swatch ${v}"></span>${l}</button>`).join('')}
        </div>
        <p class="tool-note">主题保存在本机浏览器，不影响其他成员。</p>
      </section>

      <section class="card card-pad">
        <h2 class="card-title">${icon('search', 17)} 扫描默认值</h2>
        <form data-settings-form class="form-stack">
          <label class="field">默认网段<input class="input" name="scanCidr" value="${esc(settings.scanCidr || '192.168.1.0/24')}" ${isAdmin ? '' : 'disabled'}></label>
          <label class="field">默认端口<input class="input" name="scanPorts" value="${esc(settings.scanPorts || '')}" ${isAdmin ? '' : 'disabled'}></label>
          <button class="btn btn-primary btn-sm" type="submit" ${isAdmin ? '' : 'disabled'}>保存默认值</button>
          ${isAdmin ? '' : '<p class="tool-note">仅管理员可修改。</p>'}
        </form>
      </section>

      <section class="card card-pad">
        <h2 class="card-title">${icon('database', 17)} 关于</h2>
        <div class="info-list">
          <div class="info-row"><span>版本</span><b>LanMesh 1.0.1</b></div>
          <div class="info-row"><span>存储</span><b>SQLite · data/app.db</b></div>
          <div class="info-row"><span>扫描范围</span><b>仅私有网段</b></div>
          <div class="info-row"><span>外部依赖</span><b>无（Node.js 内置）</b></div>
        </div>
        <p class="tool-note">本工具只做发现、台账与策略推演，不修改路由器或设备配置。</p>
      </section>
    </div>`;

  root.querySelectorAll('[data-theme-value]').forEach((btn) => btn.addEventListener('click', () => {
    const value = btn.dataset.themeValue;
    saveTheme(value);
    store.set({ theme: value });
    onTheme?.(value);
    root.querySelectorAll('[data-theme-value]').forEach((b) => b.classList.toggle('active', b === btn));
  }));

  const form = root.querySelector('[data-settings-form]');
  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!isAdmin) return;
    const data = Object.fromEntries(new FormData(form));
    try {
      await api.patch('/settings', data);
      toast('默认值已保存');
    } catch (error) { toast(error.message, 'error'); }
  });
}
