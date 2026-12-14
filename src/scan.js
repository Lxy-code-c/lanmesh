import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PORT_NAMES = {
  22: 'SSH', 23: 'Telnet', 53: 'DNS', 80: 'HTTP', 139: 'NetBIOS', 443: 'HTTPS',
  445: 'SMB', 554: 'RTSP', 631: 'IPP', 1883: 'MQTT', 3000: '开发服务', 3389: '远程桌面',
  5000: 'Web 管理', 5900: '屏幕共享', 8000: 'HTTP 备用', 8080: 'HTTP 代理',
  8123: 'Home Assistant', 9100: 'RAW 打印', 62078: 'iPhone 同步',
};
export const DEFAULT_PORTS = [22, 80, 443, 445, 3389, 5900, 8080, 8000, 5000, 9100];

function toInt(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((nums[0] << 24) >>> 0) + (nums[1] << 16) + (nums[2] << 8) + nums[3];
}

function toIp(n) {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export function isPrivateIp(ip) {
  const n = toInt(ip);
  if (n === null) return false;
  const first = n >>> 24;
  const second = (n >>> 16) & 255;
  return first === 10 || first === 127 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31);
}

export function parseCidr(cidr) {
  const value = String(cidr || '').trim();
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(value);
  if (!match) throw new Error('网段格式应为 192.168.1.0/24');
  const ip = match[1];
  const prefix = Number(match[2]);
  if (!isPrivateIp(ip)) throw new Error('只允许扫描内网私有地址（10/8、172.16/12、192.168/16、127/8）');
  if (prefix < 24 || prefix > 32) throw new Error('为避免误扫，只支持 /24 及更小的网段');
  const base = toInt(ip);
  const mask = prefix === 32 ? 0xffffffff : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (base & mask) >>> 0;
  const size = 2 ** (32 - prefix);
  const hosts = [];
  if (prefix === 32) hosts.push(toIp(network));
  else {
    for (let i = 1; i < size - 1; i += 1) hosts.push(toIp((network + i) >>> 0));
  }
  return { cidr: `${toIp(network)}/${prefix}`, hosts, network: toIp(network), prefix, size };
}

function connectProbe(ip, port, timeout = 700) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = new net.Socket();
    let done = false;
    const finish = (open) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ open, latency: Date.now() - started });
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    try {
      socket.connect(port, ip);
    } catch {
      finish(false);
    }
  });
}

export function parsePorts(input) {
  if (Array.isArray(input)) {
    const list = input.map(Number).filter((p) => Number.isInteger(p) && p > 0 && p < 65536);
    return [...new Set(list)].slice(0, 32);
  }
  const parts = String(input || '').split(/[,，\s]+/).filter(Boolean).map(Number);
  const list = parts.filter((p) => Number.isInteger(p) && p > 0 && p < 65536);
  return [...new Set(list)].slice(0, 32);
}

export function portName(port) {
  return PORT_NAMES[port] || `端口 ${port}`;
}

export async function scanHost(ip, ports, timeout = 700) {
  const found = [];
  let bestLatency = null;
  for (const port of ports) {
    const result = await connectProbe(ip, port, timeout);
    if (result.open) {
      found.push({ port, proto: 'tcp', name: portName(port), state: 'open' });
      if (bestLatency === null || result.latency < bestLatency) bestLatency = result.latency;
    }
  }
  return { ip, online: found.length > 0, services: found, latency: bestLatency };
}

export async function scanNetwork(cidr, ports = DEFAULT_PORTS, { concurrency = 24, timeout = 550 } = {}) {
  const parsed = parseCidr(cidr);
  const results = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, parsed.hosts.length) }, async () => {
    while (cursor < parsed.hosts.length) {
      const index = cursor;
      cursor += 1;
      const ip = parsed.hosts[index];
      const host = await scanHost(ip, ports, timeout);
      if (host.online) results.push(host);
    }
  });
  await Promise.all(workers);
  results.sort((a, b) => toInt(a.ip) - toInt(b.ip));
  return { ...parsed, ports, results, scannedAt: new Date().toISOString() };
}

export async function arpTable() {
  try {
    const { stdout } = await execFileAsync('ip', ['neigh', 'show'], { timeout: 3000 });
    const map = new Map();
    for (const line of stdout.split('\n')) {
      const m = /^(\d{1,3}(?:\.\d{1,3}){3})\s+dev\s+\S+\s+(?:lladdr\s+([0-9a-f:]{17}))?/i.exec(line.trim());
      if (m) map.set(m[1], (m[2] || '').toUpperCase());
    }
    return map;
  } catch {
    return new Map();
  }
}

export async function serviceScan(ip, ports) {
  const found = [];
  for (const port of ports) {
    const result = await connectProbe(ip, port, 800);
    if (result.open) found.push({ port, proto: 'tcp', name: portName(port), state: 'open' });
  }
  return found;
}
