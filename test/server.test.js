import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { ProxyError } from '../server/proxy.js';
import { createTinyvibes } from '../server/server.js';

// A request as written: `fetch` would tidy the path and refuse to set Host.
function ask(port, path, { headers = {}, method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const options = { host: '127.0.0.1', port, path, method, headers };
    request(options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }),
      );
    })
      .on('error', reject)
      .end();
  });
}

async function start(options) {
  const app = createTinyvibes(options);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return { app, port: app.server.address().port };
}

const image = { 'content-type': 'image/png', 'access-control-allow-origin': '*' };
const remote = {
  'https://a.example/page': { text: '<script>alert(1)</script>', headers: { 'content-type': 'text/html' } },
  'https://a.example/feed': { text: '<rss version="2.0"><channel><title>T</title></channel></rss>' },
  'https://a.example/picture': { text: 'PNG', headers: image },
  'https://a.example/private': { text: 'PNG', headers: { 'content-type': 'image/png' } },
  'https://a.example/svg': { text: '<svg/>', headers: { ...image, 'content-type': 'image/svg+xml' } },
};
async function fetchRemote(url) {
  const found = remote[url];
  if (!found) throw new ProxyError('HTTP 404');
  return { url, bytes: Buffer.from(found.text), headers: new Headers(found.headers) };
}

describe('the server', () => {
  let root, app, port;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'tinyvibes-'));
    const folder = join(root, 'widgets');
    await mkdir(join(folder, '.git'), { recursive: true });
    await mkdir(join(folder, 'folder.swa.html'));
    for (const [name, text] of [
      ['../secret', 'secret'],
      ['.env', 'secret'],
      ['.git/config', 'secret'],
      ['.hidden.swa.html', 'hidden'],
      ['a.swa.html', 'widget a'],
      ['b.rwa.html', 'widget b'],
      ['lib.js', 'code'],
      ['notes.txt', 'notes'],
    ]) {
      await writeFile(join(folder, name), text);
    }
    ({ app, port } = await start({ folder, fetchRemote }));
  });
  after(async () => {
    await app.close();
    await rm(root, { recursive: true });
  });

  const get = (path, options) => ask(port, path, options);
  const proxy = (path, headers = {}) => get(path, { headers: { 'X-Tinyvibes': '1', ...headers } });
  const address = (path) => `url=${encodeURIComponent(`https://a.example/${path}`)}`;

  test('serves the page, refusing to be framed', async () => {
    const page = await get('/');
    assert.equal(page.status, 200);
    assert.match(page.body, /<title>tinyvibes/);
    assert.equal(page.headers['content-security-policy'], "frame-ancestors 'none'");
    assert.equal(page.headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal((await get('/app.js')).status, 200);
  });

  test('lists the widget files', async () => {
    assert.deepEqual(JSON.parse((await get('/api/widgets')).body), ['a.swa.html', 'b.rwa.html']);
  });

  test('serves the folder sandboxed, and only its scripts to other origins', async () => {
    const widget = await get('/widgets/a.swa.html');
    assert.equal(widget.body, 'widget a');
    assert.equal(widget.headers['content-security-policy'], 'sandbox');
    assert.equal(widget.headers['access-control-allow-origin'], undefined);
    assert.equal((await get('/widgets/lib.js')).headers['access-control-allow-origin'], '*');
  });

  test("serves the packages' runtimes and the dragging library to frames", async () => {
    for (const path of ['/swa/1.0/frame.js', '/rwa/1.0/compiler.js', '/vendor/sortable/sortable.esm.js']) {
      const response = await get(path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers['access-control-allow-origin'], '*', path);
    }
  });

  test('serves nothing else', async () => {
    for (const path of [
      '/widgets/.env',
      '/widgets/.git/config',
      '/widgets/%2eenv',
      '/widgets/../secret',
      '/widgets/%2e%2e/secret',
      '/widgets/..%2fsecret',
      '/widgets/x%2f..%2f..%2fsecret',
      '/widgets/..%5csecret',
      '/widgets/%00',
      '/widgets/',
      '/widgets/missing',
      '/../package.json',
      '/package.json',
      '/server/main.js',
      '/swa/1.0/../../package.json',
      '/node_modules/sirv/package.json',
      '/api/',
      '/api/toString',
      '//api/widgets',
      '/%',
    ]) {
      const response = await get(path);
      assert.equal(response.status, 404, path);
      assert.doesNotMatch(response.body, /secret|"name"/, path);
    }
    assert.equal((await get('//')).status, 200); // the page, and the server still there
  });

  test('answers only to its own names, and only reads', async () => {
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`]) {
      assert.equal((await get('/', { headers: { host } })).status, 200);
    }
    for (const host of ['evil.example', `evil.example:${port}`, 'localhost', `localhost.evil.example:${port}`]) {
      assert.equal((await get('/api/widgets', { headers: { host } })).status, 403, host);
    }
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const response = await get('/api/proxy', { method });
      assert.equal(response.status, 405);
      assert.equal(response.headers['access-control-allow-origin'], undefined);
    }
  });

  test('refuses its proxies to anyone but its page', async () => {
    for (const path of ['/api/proxy', '/api/feed']) {
      const url = `${path}?${address('feed')}`;
      assert.equal((await get(url)).status, 403, 'without the header');
      for (const site of ['cross-site', 'same-site', 'none']) {
        assert.equal((await proxy(url, { 'sec-fetch-site': site })).status, 403, site);
      }
      assert.equal((await proxy(url, { 'sec-fetch-site': 'same-origin' })).status, 200);
    }
  });

  test('gives what it fetched as inert text', async () => {
    const response = await proxy(`/api/proxy?${address('page')}&kind=text`);
    assert.equal(response.body, remote['https://a.example/page'].text);
    assert.equal(response.headers['content-type'], 'text/plain; charset=utf-8');
    assert.equal(response.headers['content-security-policy'], 'sandbox');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
  });

  test('gives pictures that are raster and open to any origin', async () => {
    const picture = await proxy(`/api/proxy?${address('picture')}&kind=image`);
    assert.equal(picture.headers['content-type'], 'application/octet-stream');
    assert.equal(picture.headers['x-image-type'], 'image/png');
    for (const path of ['private', 'svg', 'page']) {
      assert.equal((await proxy(`/api/proxy?${address(path)}&kind=image`)).status, 403, path);
    }
  });

  test('gives a feed as JSON, and says why not', async () => {
    assert.equal(JSON.parse((await proxy(`/api/feed?${address('feed')}`)).body).title, 'T');
    const page = await proxy(`/api/feed?${address('page')}`);
    assert.deepEqual([page.status, JSON.parse(page.body)], [502, { error: 'Not a feed' }]);
    const missing = await proxy(`/api/proxy?${address('missing')}`);
    assert.deepEqual(JSON.parse(missing.body), { error: 'HTTP 404' });
  });

  test('lets the browser keep what was fetched a while, never a failure', async () => {
    const page = await proxy(`/api/proxy?${address('page')}&kind=text`);
    assert.equal(page.headers['cache-control'], 'private, max-age=300');
    const feed = await proxy(`/api/feed?${address('feed')}`);
    assert.equal(feed.headers['cache-control'], 'private, max-age=300');
    const missing = await proxy(`/api/feed?${address('missing')}`);
    assert.equal(missing.headers['cache-control'], 'no-store');
  });

  test('tells the page of a force reload, and of nothing else', async () => {
    const asked = (headers) => get('/', { headers: { 'sec-fetch-dest': 'document', ...headers } });
    const forced = await asked({ 'cache-control': 'no-cache' });
    assert.match(forced.headers['set-cookie'][0], /^tinyvibes-force-reload=1; Path=\/; SameSite=Strict$/);
    assert.equal((await asked({ 'cache-control': 'max-age=0' })).headers['set-cookie'], undefined, 'a reload');
    assert.equal((await asked({})).headers['set-cookie'], undefined, 'a visit');
    const script = await get('/app.js', { headers: { 'sec-fetch-dest': 'script', 'cache-control': 'no-cache' } });
    assert.equal(script.headers['set-cookie'], undefined, 'not a page');
  });

  test('tells the page of a file changed', async () => {
    const told = new Promise((resolve) => {
      request({ host: '127.0.0.1', port, path: '/api/events' }, (response) => {
        response.on('data', (chunk) => {
          if (String(chunk).startsWith('retry:')) writeFile(join(root, 'widgets', 'a.swa.html'), 'widget a, changed');
          if (!String(chunk).includes('a.swa.html')) return;
          resolve(String(chunk));
          response.destroy();
        });
      }).end();
    });
    assert.match(await told, /^data: \{"name":"a\.swa\.html"\}\n\n/m);
  });
});

test('a missing folder is an empty one', async () => {
  const { app, port } = await start({ folder: join(tmpdir(), 'tinyvibes-nowhere', 'at-all') });
  const list = await ask(port, '/api/widgets');
  assert.deepEqual([list.status, list.body], [200, '[]']);
  assert.equal((await ask(port, '/widgets/a.swa.html')).status, 404);
  assert.equal((await ask(port, '/')).status, 200);
  await app.close();
});
