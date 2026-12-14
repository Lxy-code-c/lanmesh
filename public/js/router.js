export const ROUTES = [
  { path: '/dashboard', title: '网络概览', crumb: '控制台', icon: 'grid' },
  { path: '/devices', title: '设备', crumb: '资产', icon: 'layers' },
  { path: '/network', title: '扫描', crumb: '发现', icon: 'search' },
  { path: '/acls', title: '访问控制', crumb: '策略', icon: 'shield' },
  { path: '/extensions', title: '工具箱', crumb: '扩展', icon: 'sparkles' },
  { path: '/settings', title: '设置', crumb: '系统', icon: 'settings' },
];

export function currentRoute() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  const path = raw.split('?')[0] || '/dashboard';
  return ROUTES.find((route) => route.path === path) || null;
}

export function navigate(path) {
  const target = `#${path}`;
  if (window.location.hash === target) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else window.location.hash = target;
}

export function startRouter(onChange) {
  window.addEventListener('hashchange', () => {
    if (!currentRoute()) {
      window.location.replace('#/dashboard');
      return;
    }
    onChange();
  });
}
