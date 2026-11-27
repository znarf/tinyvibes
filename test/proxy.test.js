import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decode, get, guardedLookup, isPublic } from '../server/proxy.js';
import { toJsonFeed } from '../server/feed.js';

const none = {}; // no network interface

test('only public addresses are public', () => {
  for (const address of ['93.184.215.14', '1.1.1.1', '2606:4700::1111']) assert.ok(isPublic(address, none), address);
  for (const address of [
    '127.0.0.1',
    '127.9.9.9',
    '0.0.0.0',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '192.0.2.1',
    '198.18.0.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fec0::1',
    '::ffff:127.0.0.1',
    '::ffff:192.168.1.1',
    '::127.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    '2001:db8::1',
    'ff02::1',
    'localhost',
    '',
  ]) {
    assert.equal(isPublic(address, none), false, address);
  }
});

test('a public address of a local network is not', () => {
  const interfaces = { en0: [{ cidr: '2a01:e0a:1:2::10/64' }, { cidr: '93.184.215.14/24' }] };
  assert.equal(isPublic('2a01:e0a:1:2::99', interfaces), false);
  assert.equal(isPublic('93.184.215.200', interfaces), false);
  assert.ok(isPublic('2a01:e0a:1:3::99', interfaces));
});

// A stand-in for the network: `answers` maps an address to a response.
const network = (answers) => async (url) => answers[url.href]();
const redirect = (location) => () => new Response(null, { status: 302, headers: { location } });

test('local addresses are refused as written, whatever the spelling', async () => {
  const request = () => assert.fail('asked');
  for (const url of [
    'http://localhost/',
    'http://LOCALHOST./',
    'http://a.localhost/',
    'http://printer.local/',
    'http://127.1/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://[::1]/',
    'http://[::ffff:7f00:1]/',
    'http://192.168.1.1/',
    'https://user:password@example.com/',
    'file:///etc/passwd',
    'ftp://example.com/',
    'data:text/plain,x',
  ]) {
    await assert.rejects(get(url, { request }), { message: 'Refused address', status: 403 }, url);
  }
  await assert.rejects(get('http://example.com/', { request, httpsOnly: true }), { status: 403 });
  await assert.rejects(get('nonsense', { request }), { status: 400 });
});

test('a name resolving to this machine is refused as the connection is made', async () => {
  for (const all of [true, false]) {
    const error = await new Promise((resolve) => guardedLookup('localhost', { all }, resolve));
    assert.equal(error.message, 'Refused address');
  }
});

test('every redirect is checked, and they end', async () => {
  const request = network({
    'https://a.example/': redirect('/next'),
    'https://a.example/next': redirect('http://169.254.169.254/'),
    'https://b.example/': redirect('https://b.example/'),
  });
  await assert.rejects(get('https://a.example/', { request }), { message: 'Refused address' });
  await assert.rejects(get('https://b.example/', { request }), { message: 'Too many redirects' });
});

test('a success is read, up to a size; a failure says its status', async () => {
  const request = network({
    'https://a.example/': redirect('https://a.example/there'),
    'https://a.example/there': () => new Response('hello'),
    'https://a.example/gone': () => new Response('secret', { status: 404 }),
  });
  const response = await get('https://a.example/', { request });
  assert.equal(response.url, 'https://a.example/there');
  assert.equal(response.bytes.toString(), 'hello');
  await assert.rejects(get('https://a.example/there', { request, maxBytes: 4 }), { message: 'Response too large' });
  await assert.rejects(get('https://a.example/gone', { request }), { message: 'HTTP 404' });
});

test('text is read in its charset', () => {
  const latin = Buffer.from([0xe9]);
  assert.equal(decode(latin, 'text/xml; charset=ISO-8859-1'), 'é');
  const xml = Buffer.concat([Buffer.from('<?xml version="1.0" encoding="latin1"?>'), latin]);
  assert.ok(decode(xml).endsWith('é'));
  assert.equal(decode(Buffer.from('é'), 'text/plain; charset=nobody'), 'é');
});

test('RSS, Atom and JSON Feed are given as JSON Feed 1.1', async () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>https://a.example/</link>
    <item><title>One</title><link>/one</link><pubDate>Wed, 25 Nov 2026 10:00:00 GMT</pubDate>
    <description>&lt;p&gt;Hello &lt;b&gt;you&lt;/b&gt;&lt;/p&gt;</description></item>
    <item><title>No address, no id</title></item></channel></rss>`;
  const feed = await toJsonFeed(rss, 'https://a.example/feed');
  assert.equal(feed.version, 'https://jsonfeed.org/version/1.1');
  assert.equal(feed.title, 'T');
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].url, 'https://a.example/one');
  assert.equal(feed.items[0].id, 'https://a.example/one');
  assert.equal(feed.items[0].summary, 'Hello you');
  assert.equal(feed.items[0].date_published, '2026-11-25T10:00:00.000Z');

  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title type="html">A &amp;amp; &lt;b&gt;B&lt;/b&gt;</title>
    <entry><id>urn:1</id><title>E</title><link href="javascript:alert(1)"/></entry></feed>`;
  const atomFeed = await toJsonFeed(atom, 'https://a.example/');
  assert.equal(atomFeed.title, 'A & B', 'markup and entities, as text');
  const [entry] = atomFeed.items;
  assert.equal(entry.id, 'urn:1');
  assert.equal(entry.url, undefined);

  const json = JSON.stringify({ items: [{ url: '/j', date_published: 'never' }, { title: 'nothing' }, null] });
  assert.deepEqual((await toJsonFeed(json, 'https://a.example/')).items, [
    { url: 'https://a.example/j', id: 'https://a.example/j' },
  ]);
  await assert.rejects(toJsonFeed('<html><body>No</body></html>', 'https://a.example/'));
  await assert.rejects(toJsonFeed('{"no":"items"}', 'https://a.example/'));
});
