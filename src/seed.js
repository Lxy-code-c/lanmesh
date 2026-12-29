import { randomUUID } from 'node:crypto';
import { hashPassword } from './security.js';
import { config } from './config.js';

const DAY = 24 * 60 * 60 * 1000;
const now = () => new Date().toISOString();
const ago = (min) => new Date(Date.now() - min * 60 * 1000).toISOString();

function device(db, data) {
  const id = randomUUID();
  db.prepare(`INSERT INTO devices
    (id,name,hostname,ip,mac,os,kind,status,dns_name,tags,notes,services,is_exit_node,subnet_routes,latency_ms,source,last_seen,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, data.name, data.hostname || '', data.ip, data.mac || '', data.os || '', data.kind,
    data.status || 'online', data.dns || '', JSON.stringify(data.tags || []), data.notes || '',
    JSON.stringify(data.services || []), data.exit ? 1 : 0, JSON.stringify(data.routes || []),
    data.latency ?? 4, 'demo',
    // silentDays 用来演示「失联多久」：给了就按天回拨，否则离线 10 小时 / 在线 1 分钟
    data.silentDays ? ago(data.silentDays * 24 * 60) : data.status === 'offline' ? ago(600) : ago(1),
    ago(2400), now(),
  );
  return id;
}

export function seedDatabase(db, adminPassword) {
  const insertUser = db.prepare('INSERT INTO users (email,name,role,password_hash,created_at) VALUES (?,?,?,?,?)');
  insertUser.run(config.adminEmail, config.adminName, 'admin', hashPassword(adminPassword), ago(60 * 24 * 60));

  if (!config.demoMode) {
    db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('scanCidr', '192.168.1.0/24');
    db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('scanPorts', '22,80,443,445,3389,5900,8080,8000,5000,9100');
    db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('siteName', 'LanMesh');
    console.log('[seed] 非演示模式：只创建管理员账号，不写入演示设备与成员');
    return;
  }

  insertUser.run('member@demo.local', '陈默', 'member', hashPassword('Member@12345'), ago(45 * 24 * 60));

  const d = (data) => device(db, data);
  const gw = d({ name: '客厅路由', hostname: 'router', ip: '192.168.1.1', mac: 'A4:5E:60:11:22:33', os: 'OpenWrt 23.05', kind: 'router', dns: 'gw.lan', tags: ['core', 'infra'], services: [{ port: 80, proto: 'tcp', name: 'Web 管理', state: 'open' }, { port: 443, proto: 'tcp', name: 'HTTPS', state: 'open' }], latency: 1, exit: true, notes: '主路由，负责 DHCP 与出口' });
  const desk = d({ name: '工作台式机', hostname: 'studio-pc', ip: '192.168.1.10', mac: '3C:7C:3F:AA:BB:01', os: 'Windows 11 23H2', kind: 'desktop', dns: 'studio.lan', tags: ['admin', 'work'], services: [{ port: 3389, proto: 'tcp', name: '远程桌面', state: 'open' }, { port: 445, proto: 'tcp', name: 'SMB', state: 'open' }], latency: 2, notes: '主要开发机，开了 RDP' });
  const mac = d({ name: 'MacBook Pro', hostname: 'mbp-14', ip: '192.168.1.23', mac: 'F0:18:98:CC:DD:02', os: 'macOS 15.2', kind: 'laptop', dns: 'mbp.lan', tags: ['work'], services: [{ port: 22, proto: 'tcp', name: 'SSH', state: 'open' }, { port: 5900, proto: 'tcp', name: '屏幕共享', state: 'open' }], latency: 6 });
  d({ name: '备用手提', hostname: 'old-thinkpad', ip: '192.168.1.35', mac: '54:EE:75:33:44:05', os: 'Windows 10 LTSC', kind: 'laptop', tags: ['lab'], status: 'offline', latency: null, notes: '放假才开机' });
  // 一台真的很久没出现的设备：用来演示「失联 N 天」筛选（离线 45 天）
  d({ name: '老款 iPad', hostname: 'ipad-air2', ip: '192.168.1.88', mac: 'A4:83:E7:11:22:33', os: 'iPadOS 15', kind: 'other', tags: ['old'], status: 'offline', silentDays: 45, latency: null, notes: '早就收进抽屉了，留着台账' });
  const nas = d({ name: '家庭 NAS', hostname: 'nas', ip: '192.168.1.40', mac: '24:5E:BE:55:66:07', os: 'TrueNAS Scale', kind: 'nas', dns: 'nas.lan', tags: ['storage', 'infra'], services: [{ port: 445, proto: 'tcp', name: 'SMB 共享', state: 'open' }, { port: 5000, proto: 'tcp', name: 'Web 管理', state: 'open' }, { port: 22, proto: 'tcp', name: 'SSH', state: 'open' }], latency: 3, routes: ['192.168.1.0/24'], notes: '4×8TB，存照片与备份' });
  const srv = d({ name: 'Ubuntu 实验机', hostname: 'lab-ubuntu', ip: '192.168.1.50', mac: '52:54:00:77:88:09', os: 'Ubuntu 24.04 LTS', kind: 'server', dns: 'lab.lan', tags: ['lab', 'admin'], services: [{ port: 22, proto: 'tcp', name: 'SSH', state: 'open' }, { port: 3000, proto: 'tcp', name: '开发服务', state: 'open' }, { port: 8080, proto: 'tcp', name: 'HTTP', state: 'open' }], latency: 4, notes: '跑 Docker 与定时任务' });
  d({ name: 'Raspberry Pi', hostname: 'pi-node', ip: '192.168.1.61', mac: 'DC:A6:32:99:AA:0B', os: 'Debian 12', kind: 'server', dns: 'pi.lan', tags: ['iot', 'lab'], services: [{ port: 22, proto: 'tcp', name: 'SSH', state: 'open' }, { port: 8123, proto: 'tcp', name: 'Home Assistant', state: 'open' }], latency: 8 });
  d({ name: '激光打印机', hostname: 'printer', ip: '192.168.1.70', mac: '00:1B:A9:BB:CC:0D', os: 'HP LaserJet', kind: 'printer', dns: 'print.lan', tags: ['office'], services: [{ port: 631, proto: 'tcp', name: 'IPP', state: 'open' }, { port: 9100, proto: 'tcp', name: 'RAW 打印', state: 'open' }], latency: 12 });
  d({ name: 'iPhone 15', hostname: 'iphone', ip: '192.168.1.82', mac: '8C:85:90:DD:EE:0F', os: 'iOS 18', kind: 'phone', tags: ['family'], services: [], latency: 9 });
  d({ name: '客厅电视', hostname: 'tv-living', ip: '192.168.1.90', mac: '64:B5:C6:FF:00:11', os: 'Android TV', kind: 'tv', tags: ['family'], services: [{ port: 8000, proto: 'tcp', name: '投屏', state: 'open' }], latency: 15 });
  d({ name: '书房音箱', hostname: 'speaker-study', ip: '192.168.1.95', mac: 'B8:27:EB:66:77:15', os: 'HomePod mini', kind: 'iot', tags: ['family', 'iot'], services: [{ port: 8000, proto: 'tcp', name: 'AirPlay', state: 'open' }], latency: 11 });
  d({ name: '门口摄像头', hostname: 'cam-door', ip: '192.168.1.101', mac: '44:19:B6:22:33:14', os: 'IoT Camera', kind: 'camera', dns: 'cam.lan', tags: ['iot', 'security'], services: [{ port: 554, proto: 'tcp', name: 'RTSP', state: 'open' }, { port: 80, proto: 'tcp', name: 'Web', state: 'open' }], latency: 22, notes: '仅内网，禁止访问外网' });

  const insertAcl = db.prepare(`INSERT INTO acls (id,name,action,src,dst,proto,ports,enabled,priority,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const acl = (name, action, src, dst, ports, proto = 'tcp', enabled = 1, priority = 100) =>
    insertAcl.run(randomUUID(), name, action, src, dst, proto, ports, enabled, priority, ago(1440), now());
  acl('管理员远程运维', 'accept', 'tag:admin', 'tag:infra', '22,3389,5900', 'tcp', 1, 10);
  acl('家庭设备访问 NAS', 'accept', '192.168.1.0/24', '192.168.1.40', '445,5000', 'tcp', 1, 20);
  acl('打印服务', 'accept', '192.168.1.0/24', '192.168.1.70', '631,9100', 'tcp', 1, 30);
  acl('访客禁止进实验机', 'drop', 'tag:guest', '192.168.1.50', '22,3389', 'tcp', 1, 40);
  acl('关闭公网 RDP', 'drop', '0.0.0.0/0', '192.168.1.10', '3389', 'tcp', 1, 50);
  acl('摄像头只许内网', 'accept', '192.168.1.0/24', '192.168.1.101', '554,80', 'tcp', 1, 60);

  db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('scanCidr', '192.168.1.0/24');
  db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('scanPorts', '22,80,443,445,3389,5900,8080,8000,5000,9100');
  db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('siteName', 'LanMesh');

  const log = (action, entity, entityId, detail, min) =>
    db.prepare('INSERT INTO activity (actor_id,action,entity,entity_id,detail,created_at) VALUES (?,?,?,?,?,?)')
      .run(1, action, entity, entityId, detail, ago(min));
  log('device.online', 'device', gw, '客厅路由 恢复在线', 2);
  log('acl.created', 'acl', 'a1', '新增 ACL「管理员远程运维」', 80);
  log('scan.completed', 'network', '', '扫描 192.168.1.0/24，发现 11 台在线设备', 180);
  log('device.updated', 'device', nas, '更新标签：storage, infra', 300);

  console.log('[seed] 演示数据：12 台设备、6 条 ACL、2 个账号');
}
