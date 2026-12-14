import { createServer } from 'node:http';
import { config } from './src/config.js';
import { openDb } from './src/db.js';
import { createRouter, sendJson } from './src/http.js';
import { registerAuthRoutes } from './src/routes/auth.js';
import { registerDeviceRoutes } from './src/routes/devices.js';
import { registerNetworkRoutes } from './src/routes/network.js';

const db = openDb(config.dbPath);
const router = createRouter({ publicDir: config.publicDir, appName: config.appName });

router.get('/api/health', async (req, res) => {
  sendJson(res, 200, {
    ok: true,
    name: config.appName,
    version: config.version,
    env: config.env,
    time: new Date().toISOString(),
  });
});

registerAuthRoutes(router);
registerDeviceRoutes(router);
registerNetworkRoutes(router);

const ctx = { db, sessionDays: config.sessionDays, config };
const server = createServer((req, res) => router.handler(req, res, ctx));

server.listen(config.port, config.host, () => {
  const shownHost = config.host === '0.0.0.0' ? 'localhost' : config.host;
  console.log('');
  console.log(`  ${config.appName} 已启动`);
  console.log(`  ➜  本地访问: http://${shownHost}:${config.port}`);
  console.log(`  ➜  数据文件: ${config.dbPath}`);
  console.log('');
  if (config.demoMode) {
    console.log('  演示账号（首次启动自动写入）：');
    console.log('  管理员  admin@demo.local  / Admin@12345');
    console.log('  成员    member@demo.local / Member@12345');
    console.log('');
  }
});

function shutdown(signal) {
  console.log(`\n[${signal}] 正在关闭服务...`);
  server.close(() => {
    try {
      db.close();
    } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));