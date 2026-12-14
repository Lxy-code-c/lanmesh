import { api } from './api.js';
import { saveTheme, store } from './store.js';
import { currentRoute, ROUTES, startRouter } from './router.js';
import { avatar, esc, icon, initials, toast } from './ui.js';
import * as LoginView from './views/login.js';
import * as DashboardView from './views/overview.js';
import * as DevicesView from './views/devices.js';
import * as NetworkView from './views/network.js';
import * as AclsView from './views/acls.js';
import * as ExtensionsView from './views/extensions.js';
import * as SettingsView from './views/settings.js';

const APP_NAME = document.title;
const VIEWS = {
  '/dashboard': DashboardView,
  '/devices': DevicesView,
  '/network': NetworkView,
  '/acls': AclsView,
  '/extensions': ExtensionsView,
  '/settings': SettingsView,
};

const GROUPS = [
  { label: '控制台', paths: ['/dashboard'] },
  { label: '资产', paths: ['/devices'] },
  { label: '发现与策略', paths: ['/network', '/acls'] },
  { label: '系统', paths: ['/extensions', '/settings'] },
];

const appEl = document.getElementById('app');
const bootEl = document.getElementById('boot');

let shellMounted = false;
let viewToken = 0;

function prefersDark() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyTheme(preference) {
  const dark = preference === 'dark' || (preference === 'system' && prefersDark());
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#090c15' : '#5b5bd6');
}

function updateThemeToggle() {
  const btn = document.querySelector('[data-theme-toggle]');
  if (!btn) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  btn.innerHTML = icon(dark ? 'sun' : 'moon', 17);
  btn.setAttribute('aria-label', dark ? '切换到亮色主题' : '切换到暗色主题');
  btn.setAttribute('title', dark ? '切换到亮色主题' : '切换到暗色主题');
}

function roleLabel(role) {
  return role === 'admin' ? '管理员' : '成员';
}

function shellHtml(user) {
  const nav = GROUPS.map((group) => `
    <div class="nav-label">${group.label}</div>
    <nav class="nav" aria-label="${group.label}">
      ${group.paths.map((path) => {
        const route = ROUTES.find((item) => item.path === path);
        return `<a class="nav-link" href="#${route.path}" data-nav="${route.path}">
          ${icon(route.icon, 17)}<span>${route.title}</span>
        </a>`;
      }).join('')}
    </nav>`).join('');

  return `
    <div class="app-shell" data-shell>
      <div class="nav-scrim" data-scrim></div>
      <aside class="sidebar">
        <div class="brand">
          <span class="brand-tile">${icon('check', 17)}</span>
          <span style="min-width:0">
            <span class="brand-name">${esc(APP_NAME)}</span>
            <span class="brand-sub">LAN Control Plane</span>
          </span>
        </div>
        ${nav}
        <div class="sidebar-foot">
          <div class="sidebar-user">
            <span class="avatar" data-user-avatar>${esc(initials(user.name))}</span>
            <span class="meta">
              <span class="name" data-user-name>${esc(user.name)}</span>
              <span class="role">${roleLabel(user.role)}</span>
            </span>
            <button type="button" class="icon-btn" data-logout aria-label="退出登录" title="退出登录">${icon('logout', 16)}</button>
          </div>
        </div>
      </aside>

      <div class="main">
        <header class="topbar">
          <button type="button" class="icon-btn menu-btn" data-menu aria-label="打开导航">${icon('menu', 18)}</button>
          <div style="min-width:0">
            <div class="topbar-title" data-title></div>
            <div class="topbar-crumb" data-crumb></div>
          </div>
          <div class="topbar-spacer"></div>
          <button type="button" class="icon-btn" data-theme-toggle aria-label="切换主题">${icon('moon', 17)}</button>
          <a href="#/settings" class="avatar avatar-sm" aria-label="个人设置" data-topbar-avatar>${esc(initials(user.name))}</a>
        </header>
        <main class="content" id="view" tabindex="-1"></main>
      </div>
    </div>`;
}

function updateChrome(route) {
  document.querySelectorAll('[data-nav]').forEach((link) => {
    link.classList.toggle('is-active', link.dataset.nav === route.path);
  });
  const title = document.querySelector('[data-title]');
  const crumb = document.querySelector('[data-crumb]');
  if (title) title.textContent = route.title;
  if (crumb) crumb.textContent = route.crumb;
  document.title = `${route.title} · ${APP_NAME}`;
}

function updateUserChrome(user) {
  document.querySelectorAll('[data-user-name]').forEach((el) => { el.textContent = user.name; });
  document.querySelectorAll('[data-user-avatar], [data-topbar-avatar]').forEach((el) => {
    el.textContent = initials(user.name);
  });
}

function bindShell() {
  const shell = document.querySelector('[data-shell]');
  const closeNav = () => shell.classList.remove('nav-open');

  document.querySelector('[data-menu]')?.addEventListener('click', () => {
    shell.classList.toggle('nav-open');
  });
  document.querySelector('[data-scrim]')?.addEventListener('click', closeNav);
  shell.querySelectorAll('.nav-link').forEach((link) => link.addEventListener('click', closeNav));

  document.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    onTheme(next);
  });

  document.querySelector('[data-logout]')?.addEventListener('click', async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      /* 即使请求失败，也清空本地状态 */
    }
    store.set({ user: null });
    history.replaceState(null, '', window.location.pathname);
    renderLogin();
    toast('已退出登录', 'info');
  });
}

function renderLogin() {
  shellMounted = false;
  viewToken += 1;
  appEl.hidden = false;
  appEl.innerHTML = '';
  document.title = APP_NAME;
  LoginView.mount(appEl, {
    onLogin: async (user) => {
      store.set({ user });
      if (!currentRoute()) history.replaceState(null, '', '#/dashboard');
      await renderShell();
    },
  });
}

async function mountView(route, user) {
  const token = (viewToken += 1);
  const view = document.getElementById('view');
  if (!view) return;
  view.innerHTML = '';
  try {
    await VIEWS[route.path].mount(view, {
      user,
      theme: store.state.theme,
      onUser: (updated) => {
        store.set({ user: updated });
        updateUserChrome(updated);
      },
      onTheme: (value) => onTheme(value),
    });
  } catch (error) {
    if (token !== viewToken) return;
    view.innerHTML = `<div class="card card-pad" style="text-align:center">
      <div class="empty-icon" style="margin:0 auto 10px">${icon('alert', 22)}</div>
      <h2 class="card-title">页面加载失败</h2>
      <p class="card-sub" style="margin-top:6px">${esc(error.message)}</p>
      <button type="button" class="btn btn-secondary btn-sm" style="margin-top:14px" data-reload>刷新页面</button>
    </div>`;
    view.querySelector('[data-reload]')?.addEventListener('click', () => window.location.reload());
    return;
  }
  if (token !== viewToken) return;
  window.scrollTo({ top: 0, behavior: 'auto' });
}

async function renderShell() {
  const { user } = store.state;
  if (!user) {
    renderLogin();
    return;
  }
  if (!shellMounted) {
    appEl.hidden = false;
    appEl.innerHTML = shellHtml(user);
    bindShell();
    shellMounted = true;
    updateThemeToggle();
  }
  const route = currentRoute() || ROUTES[0];
  updateChrome(route);
  await mountView(route, user);
}

function onTheme(value) {
  store.set({ theme: value });
  saveTheme(value);
  applyTheme(value);
  updateThemeToggle();
}

async function boot() {
  applyTheme(store.state.theme);

  let user = null;
  try {
    const result = await api.get('/auth/session');
    user = result.user;
  } catch (error) {
    if (error.status !== 401) console.warn('[boot]', error.message);
  }

  store.set({ user, ready: true });
  bootEl?.remove();
  appEl.hidden = false;

  if (user) {
    if (!currentRoute()) history.replaceState(null, '', '#/dashboard');
    await renderShell();
  } else {
    renderLogin();
  }

  startRouter(async () => {
    if (store.state.user) await renderShell();
  });

  window.addEventListener('auth:expired', () => {
    if (!store.state.user) return;
    store.set({ user: null });
    renderLogin();
    toast('登录状态已过期，请重新登录', 'info');
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (store.state.theme === 'system') applyTheme('system');
  });
}

boot();