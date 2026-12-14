const listeners = new Set();

function initialTheme() {
  try {
    return localStorage.getItem('theme') || 'system';
  } catch {
    return 'system';
  }
}

export const store = {
  state: {
    user: null,
    theme: initialTheme(),
    ready: false,
  },

  set(patch) {
    this.state = { ...this.state, ...patch };
    for (const listener of listeners) listener(this.state);
  },

  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function saveTheme(theme) {
  try {
    localStorage.setItem('theme', theme);
  } catch {
    /* 隐私模式下忽略 */
  }
}