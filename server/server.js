// The server: the page, the widgets folder and its changes, the packages' runtimes, and the two proxies.
import { createServer } from 'node:http';
import { watch } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';
import { toJsonFeed } from './feed.js';
import { ProxyError, decode, get } from './proxy.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIDGET = /^[^.].*\.(swa|rwa)\.html$/;
const RASTER = /^image\/(png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/;
// How long the browser keeps what the proxies fetched: 5 minutes (SWA 8.4).
const FRESH_FOR = 300;

export function createTinyvibes({ folder, fetchRemote = get }) {
  const clients = new Set();
  // A file saved is often several events: the page is told once they settle.
  const timers = new Map();
  const tell = (name) => {
    clearTimeout(timers.get(name));
    timers.set(
      name,
      setTimeout(() => {
        timers.delete(name);
        const data = JSON.stringify({ name });
        for (const client of clients) client.write(`data: ${data}\n\n`);
      }, 100),
    );
  };
  let watcher;
  try {
    watcher = watch(folder, (_event, name) => name && tell(basename(name)));
    watcher.on('error', (error) => console.warn(`Watching ${folder}: ${error.message}`));
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Watching ${folder}: ${error.message}`); // missing: an empty folder
  }

  const files = (dir, options) => sirv(dir, { dev: true, extensions: [], ...options });
  const packaged = (dir) =>
    files(join(root, 'node_modules', dir), {
      setHeaders: (res) => res.setHeader('Access-Control-Allow-Origin', '*'), // frames have an opaque origin
    });
  const mounts = {
    '/widgets/': files(folder, {
      setHeaders(res, path) {
        // Opened on its own, a widget file must not run as this origin.
        res.setHeader('Content-Security-Policy', 'sandbox');
        // Scripts only: another site open in the browser has no business reading widget files.
        if (/\.m?js$/.test(path)) res.setHeader('Access-Control-Allow-Origin', '*');
      },
    }),
    '/swa/1.0/': packaged('@startside/swa/swa/1.0'),
    '/rwa/1.0/': packaged('@startside/rwa/rwa/1.0'),
    '/vendor/sortable/': packaged('sortablejs/modular'),
    '/': sirv(join(root, 'public'), {
      dev: true,
      setHeaders(res) {
        res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      },
    }),
  };

  const api = {
    async '/api/widgets'(req, res) {
      const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
      const names = entries.filter((e) => !e.isDirectory() && WIDGET.test(e.name)).map((e) => e.name);
      json(res, 200, names.sort());
    },
    '/api/events'(req, res) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write('retry: 2000\n\n');
      clients.add(res);
      res.on('close', () => clients.delete(res));
    },
    '/api/proxy': proxied(FRESH_FOR, async (url, query, signal) => {
      const kind = query.get('kind');
      if (kind === 'image') {
        const image = await fetchRemote(url, { accept: 'image/*', httpsOnly: true, maxBytes: 2 * 1024 * 1024, signal });
        const type = (image.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        // As CORS allows (SWA 8.6): the widget gets the bytes.
        if (!RASTER.test(type) || image.headers.get('access-control-allow-origin') !== '*') {
          throw new ProxyError('Refused picture', 403);
        }
        return { body: image.bytes, headers: { 'Content-Type': 'application/octet-stream', 'X-Image-Type': type } };
      }
      const accept = kind === 'json' ? 'application/json' : '*/*';
      const { bytes, headers } = await fetchRemote(url, { accept, signal });
      // Always text: a page fetched for a widget never runs here.
      return {
        body: decode(bytes, headers.get('content-type') ?? ''),
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      };
    }),
    '/api/feed': proxied(FRESH_FOR, async (url, query, signal) => {
      const accept =
        'application/feed+json, application/atom+xml, application/rss+xml, application/xml;q=0.9, */*;q=0.8';
      const response = await fetchRemote(url, { accept, signal });
      let feed;
      try {
        feed = await toJsonFeed(decode(response.bytes, response.headers.get('content-type') ?? ''), response.url);
      } catch {
        throw new ProxyError('Not a feed');
      }
      return { body: JSON.stringify(feed), headers: { 'Content-Type': 'application/json; charset=utf-8' } };
    }),
  };

  async function handle(req, res) {
    // Only this machine's names: a site whose name resolves here (DNS rebinding) gets nothing.
    const port = server.address().port;
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) return plain(res, 403, 'Forbidden');
    if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405, 'Method not allowed');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const [path] = req.url.split('?', 1);
    if (path.startsWith('/api/')) {
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      return Object.hasOwn(api, path) ? api[path](req, res) : plain(res, 404, 'Not found');
    }
    if (/(^|\/|\\|%2f|%5c)(\.|%2e)/i.test(path)) return plain(res, 404, 'Not found'); // no dot files
    // A force reload asks for the page with no-cache (a plain reload, max-age=0) but doesn't reach the page's own
    // requests: the page is told by a cookie, and its widgets' requests skip the browser's cache (bridge.js).
    if (req.headers['sec-fetch-dest'] === 'document' && /no-cache/.test(req.headers['cache-control'] ?? '')) {
      res.setHeader('Set-Cookie', 'tinyvibes-force-reload=1; Path=/; SameSite=Strict');
    }
    const mount = Object.keys(mounts).find((prefix) => path.startsWith(prefix));
    if (!mount) return plain(res, 404, 'Not found');
    req.url = req.url.slice(mount.length - 1);
    mounts[mount](req, res, () => plain(res, 404, 'Not found'));
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(`${req.method} ${req.url}: ${error.message}`);
      if (res.headersSent) res.destroy();
      else plain(res, 500, 'Server error');
    });
  });
  server.on('close', () => {
    watcher?.close();
    for (const timer of timers.values()) clearTimeout(timer);
  });

  return {
    server,
    close() {
      for (const client of clients) client.end();
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

// A proxy answers this page only. Another site can't send the header without a CORS preflight, which gets nothing.
// The browser keeps a success for `maxAge` seconds, never a failure.
function proxied(maxAge, answer) {
  return async (req, res) => {
    const site = req.headers['sec-fetch-site'];
    if (req.headers['x-tinyvibes'] !== '1' || (site && site !== 'same-origin')) return plain(res, 403, 'Forbidden');
    const query = new URLSearchParams(req.url.slice(req.url.indexOf('?') + 1));
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const { body, headers } = await answer(query.get('url') ?? '', query, gone.signal);
      res.writeHead(200, { ...headers, 'Cache-Control': `private, max-age=${maxAge}` }).end(body);
    } catch (error) {
      if (!(error instanceof ProxyError)) throw error;
      json(res, error.status, { error: error.message });
    }
  };
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function plain(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}
