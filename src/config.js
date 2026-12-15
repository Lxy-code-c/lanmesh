import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 轻量 .env 加载：不覆盖已有环境变量，不引入第三方依赖。
const envFile = join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index <= 0) continue;
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

const env = process.env;

export const config = {
  root,
  publicDir: join(root, 'public'),
  dataDir: env.DATA_DIR ? resolve(env.DATA_DIR) : join(root, 'data'),
  dbPath: env.DB_PATH ? resolve(env.DB_PATH) : join(root, 'data', 'app.db'),
  port: Number(env.PORT || 3100),
  host: env.HOST || '127.0.0.1',
  appName: env.APP_NAME || 'LanMesh 局域网控制台',
  env: env.NODE_ENV || 'development',
  sessionDays: Number(env.SESSION_DAYS || 7),
  version: '1.0.1',
  demoMode: env.DEMO_MODE !== 'false',
  adminEmail: env.ADMIN_EMAIL || 'admin@demo.local',
  adminName: env.ADMIN_NAME || '林晓',
  adminPassword: env.ADMIN_PASSWORD || '',
  allowDemoRemote: env.ALLOW_DEMO_REMOTE === 'true',
};