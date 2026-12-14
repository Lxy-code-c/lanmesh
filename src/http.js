import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export class HttpError extends Error {
  constructor(status, code, message, fields = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

export async function readJson(req, limit = 1_000_000) {
  const type = req.headers['content-type'] || '';
  if (!type.includes('application/json')) {
    throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', '请求体必须是 application/json');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', '请求体过大');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'JSON 格式错误');
  }
}

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function sendError(res, err) {
  const isHttp = err instanceof HttpError;
  const status = isHttp ? err.status : 500;
  if (!isHttp) console.error('[error]', err);
  sendJson(res, status, {
    error: {
      code: isHttp ? err.code : 'INTERNAL_ERROR',
      message: isHttp ? err.message : '服务器开小差了，请稍后再试',
      ...(isHttp && err.fields ? { fields: err.fields } : {}),
    },
  });
}

export function createRouter({ publicDir, appName }) {
  const routes = [];

  const register = (method, path, handler) => {
    const keys = [];
    const pattern = path.replace(/\/:([A-Za-z_][A-Za-z0-9_]*)/g, (_, key) => {
      keys.push(key);
      return '/([^/]+)';
    });
    routes.push({ method, regex: new RegExp(`^${pattern}$`), keys, handler });
  };

  async function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      throw new HttpError(405, 'METHOD_NOT_ALLOWED', '不支持的请求方法');
    }
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      throw new HttpError(400, 'BAD_PATH', '路径无效');
    }
    if (rel.endsWith('/')) rel += 'index.html';
    let file = resolve(publicDir, `.${rel}`);
    const root = resolve(publicDir);
    if (file !== root && !file.startsWith(root + sep)) {
      throw new HttpError(403, 'FORBIDDEN', '禁止访问');
    }
    let info = null;
    try {
      info = await stat(file);
    } catch {
      info = null;
    }
    if (info && info.isDirectory()) {
      file = resolve(file, 'index.html');
      try {
        info = await stat(file);
      } catch {
        info = null;
      }
    }
    if (!info || !info.isFile()) {
      if (extname(rel)) throw new HttpError(404, 'NOT_FOUND', '文件不存在');
      file = resolve(publicDir, 'index.html');
      info = await stat(file);
    }
    const ext = extname(file).toLowerCase();
    const headers = {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': info.size,
      // 代码类资源每次都回源校验，避免改完前端刷新还是旧文件；图片字体可以放心缓存
      'Cache-Control': ['.html', '.js', '.css', '.json'].includes(ext)
        ? 'no-cache'
        : 'public, max-age=86400',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  }

  async function handler(req, res, ctx) {
    const started = Date.now();
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    req.cookies = parseCookies(req.headers.cookie || '');
    req.query = url.searchParams;

    res.on('finish', () => {
      if (url.pathname.startsWith('/api/')) {
        console.log(`${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`);
      }
    });

    if (!url.pathname.startsWith('/api/')) {
      try {
        await serveStatic(req, res, url.pathname);
      } catch (err) {
        if (res.headersSent) return res.end();
        if (err instanceof HttpError && err.status === 404) {
          res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Not Found');
        }
        sendError(res, err);
      }
      return;
    }

    try {
      const candidates = routes.filter((route) => route.method === req.method);
      for (const route of candidates) {
        const match = route.regex.exec(url.pathname);
        if (!match) continue;
        req.params = {};
        route.keys.forEach((key, i) => {
          req.params[key] = decodeURIComponent(match[i + 1]);
        });
        await route.handler(req, res, { ...ctx, appName });
        return;
      }
      const pathExists = routes.some((route) => route.regex.test(url.pathname));
      throw pathExists
        ? new HttpError(405, 'METHOD_NOT_ALLOWED', '不支持的请求方法')
        : new HttpError(404, 'NOT_FOUND', '接口不存在');
    } catch (err) {
      if (res.headersSent) return res.end();
      sendError(res, err);
    }
  }

  return {
    get: (path, handler) => register('GET', path, handler),
    post: (path, handler) => register('POST', path, handler),
    patch: (path, handler) => register('PATCH', path, handler),
    delete: (path, handler) => register('DELETE', path, handler),
    handler,
  };
}