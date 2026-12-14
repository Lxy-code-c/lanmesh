import { api } from '../api.js';
import { icon, esc } from '../ui.js';

const APP_NAME = document.title;

export function mount(container, { onLogin }) {
  container.innerHTML = `
    <section class="auth">
      <div class="auth-brand">
        <div class="brand-lockup">
          <span class="brand-tile-lg">${icon('sparkles', 20)}</span>
          <span>
            <span class="name">${esc(APP_NAME)}</span>
            <span class="sub">LAN Control Plane</span>
          </span>
        </div>
        <div class="auth-copy">
          <h1>局域网里的设备，<br />终于看得见了。</h1>
          <p>扫描、台账、访问策略与扩展工具集中在一个控制台；扫描只走私有网段，数据只留在本机。</p>
          <ul class="auth-points">
            <li><span class="tick">${icon('check', 13)}</span>真实扫描发现设备与开放端口</li>
            <li><span class="tick">${icon('check', 13)}</span>设备台账、服务目录与在线状态</li>
            <li><span class="tick">${icon('check', 13)}</span>ACL 策略推演与操作留痕</li>
          </ul>
        </div>
        <div class="auth-quote">
          “先看清网络里有什么，再决定谁能访问什么。”
          <span>— 内网安全的第一性原理</span>
        </div>
      </div>

      <div class="auth-panel">
        <div class="auth-card">
          <div class="auth-mobile-brand">
            <span class="brand-tile">${icon('check', 17)}</span>
            <span>
              <span class="brand-name">${esc(APP_NAME)}</span>
              <span class="brand-sub">LAN Control Plane</span>
            </span>
          </div>
          <h2>欢迎回来</h2>
          <p class="sub">登录后继续管理你的设备、服务与访问策略。</p>

          <form id="login-form" class="form-stack" novalidate>
            <div class="field" data-field="email">
              <label for="email">邮箱</label>
              <div class="input-icon">
                ${icon('mail', 16)}
                <input class="input" id="email" name="email" type="email" inputmode="email"
                  autocomplete="username" placeholder="you@company.com" required />
              </div>
              <span class="field-error" data-error="email"></span>
            </div>
            <div class="field" data-field="password">
              <label for="password">密码</label>
              <div class="input-icon">
                ${icon('lock', 16)}
                <input class="input" id="password" name="password" type="password"
                  autocomplete="current-password" placeholder="至少 8 位" required />
              </div>
              <span class="field-error" data-error="password"></span>
            </div>
            <button class="btn btn-primary btn-block" type="submit" data-submit>登录</button>
          </form>

          <div class="demo-box">
            <p>演示账号 · 数据保存在本机 SQLite</p>
            <div class="demo-btns">
              <button type="button" class="btn btn-secondary btn-sm" data-demo="admin">管理员 · 林晓</button>
              <button type="button" class="btn btn-secondary btn-sm" data-demo="member">成员 · 陈默</button>
            </div>
          </div>
        </div>
      </div>
    </section>`;

  const form = container.querySelector('#login-form');
  const submit = container.querySelector('[data-submit]');

  const setError = (field, message) => {
    const wrap = form.querySelector(`[data-field="${field}"]`);
    const slot = form.querySelector(`[data-error="${field}"]`);
    if (!wrap || !slot) return;
    wrap.classList.toggle('has-error', Boolean(message));
    slot.textContent = message || '';
  };

  const clearErrors = () => {
    form.querySelectorAll('[data-field]').forEach((el) => el.classList.remove('has-error'));
    form.querySelectorAll('[data-error]').forEach((el) => { el.textContent = ''; });
  };

  async function login(email, password) {
    clearErrors();
    submit.disabled = true;
    submit.innerHTML = `${icon('refresh', 15, 'spin')}正在登录…`;
    try {
      const { user } = await api.post('/auth/login', { email, password });
      onLogin(user);
    } catch (error) {
      if (error.fields) {
        for (const [field, message] of Object.entries(error.fields)) setError(field, message);
      }
      submit.disabled = false;
      submit.textContent = '登录';
      if (error.status === 401) {
        setError('password', '邮箱或密码不正确');
      } else if (error.status === 429) {
        setError('password', error.message);
      } else {
        setError('email', error.message);
      }
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const email = form.email.value.trim();
    const password = form.password.value;
    let valid = true;
    if (!email) { setError('email', '请输入邮箱'); valid = false; }
    if (!password) { setError('password', '请输入密码'); valid = false; }
    if (!valid) return;
    login(email, password);
  });

  const demos = {
    admin: ['admin@demo.local', 'Admin@12345'],
    member: ['member@demo.local', 'Member@12345'],
  };
  container.querySelectorAll('[data-demo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [email, password] = demos[btn.dataset.demo];
      form.email.value = email;
      form.password.value = password;
      login(email, password);
    });
  });

  form.email.focus();
}