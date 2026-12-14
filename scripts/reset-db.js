/**
 * 重建数据库：删除现有数据文件后重新建表并写入演示数据。
 * 用法：npm run seed
 */
import { rmSync } from 'node:fs';
import { config } from '../src/config.js';
import { openDb } from '../src/db.js';

for (const suffix of ['', '-wal', '-shm']) {
  try {
    rmSync(`${config.dbPath}${suffix}`, { force: true });
  } catch {}
}

openDb(config.dbPath);
console.log(`[reset] 数据库已重建：${config.dbPath}`);
console.log('[reset] 管理员 admin@demo.local / Admin@12345');
console.log('[reset] 成员   member@demo.local / Member@12345');
process.exit(0);