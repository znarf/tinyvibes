// Requests made for widgets: to public addresses only, at every redirect, limited in time and size.
import { lookup } from 'node:dns';
import { networkInterfaces } from 'node:os';
import ipaddr from 'ipaddr.js';
import { Agent, fetch } from 'undici';

const TIMEOUT = 15_000;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = 'tinyvibes/1.0 (feed reader and widget host)';

/** A failure whose message the widget may be told. */
export class ProxyError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const refused = () => new ProxyError('Refused address', 403);

/** Whether an address is on the public Internet, and not on a network of this machine. */
export function isPublic(address, interfaces = networkInterfaces()) {
  if (!ipaddr.isValid(address)) return false;
  const ip = ipaddr.process(address); // an IPv4-mapped IPv6 address is read as IPv4
  if (ip.range() !== 'unicast') return false;
  if (ip.kind() === 'ipv6' && !ip.match(ipaddr.parseCIDR('2000::/3'))) return false;
  // A local network can have public addresses (most do in IPv6).
  return !Object.values(interfaces)
    .flat()
    .some(({ cidr }) => {
      if (!cidr) return false;
      const [network, prefix] = ipaddr.parseCIDR(cidr);
      return prefix >= 8 && network.kind() === ip.kind() && ip.match(network, prefix);
    });
}

/** Checks an address as written. A name is checked again once resolved (`guardedLookup`). */
function checkUrl(url, { httpsOnly = false } = {}) {
  if (url.protocol !== 'https:' && (httpsOnly || url.protocol !== 'http:')) throw refused();
  if (url.username || url.password) throw refused();
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (ipaddr.isValid(host) ? !isPublic(host) : /(^|\.)(localhost|local)\.?$/i.test(host)) throw refused();
}

// The address is checked as the connection is made, so a name can't resolve to something else in between.
export function guardedLookup(hostname, options, callback) {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || !addresses.every(({ address }) => isPublic(address))) return callback(refused());
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

const agent = new Agent({ connect: { lookup: guardedLookup } });

/** GETs a public address: `{ url, headers, bytes }` of a success, else throws a `ProxyError`. */
export async function get(address, options = {}) {
  const { accept = '*/*', httpsOnly = false, maxBytes = MAX_BYTES, signal, request = fetch } = options;
  const signals = [AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])];
  const init = {
    dispatcher: agent,
    redirect: 'manual', // each hop is checked
    signal: AbortSignal.any(signals),
    headers: { accept, 'user-agent': USER_AGENT },
  };
  try {
    let url = parseUrl(address);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      checkUrl(url, { httpsOnly });
      const response = await request(url, init);
      const location = response.headers.get('location');
      if ([301, 302, 303, 307, 308].includes(response.status) && location) {
        await response.body?.cancel();
        url = parseUrl(location, url);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new ProxyError(`HTTP ${response.status}`);
      }
      return { url: url.href, headers: response.headers, bytes: await read(response, maxBytes) };
    }
    throw new ProxyError('Too many redirects');
  } catch (error) {
    if (error instanceof ProxyError) throw error;
    if (error.cause instanceof ProxyError) throw error.cause;
    throw new ProxyError(error.name === 'TimeoutError' ? 'Timed out' : 'Failed to fetch');
  }
}

function parseUrl(address, base) {
  try {
    return new URL(address, base);
  } catch {
    throw new ProxyError('Invalid address', 400);
  }
}

async function read(response, maxBytes) {
  const chunks = [];
  let size = 0;
  // Counted as received, decompressed: Content-Length says nothing of either.
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > maxBytes) throw new ProxyError('Response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The text of a response, in the charset its headers or its XML or HTML declaration name. */
export function decode(bytes, contentType = '') {
  const head = bytes.subarray(0, 1024).toString('latin1');
  const charset =
    /charset\s*=\s*"?([\w.:-]+)/i.exec(contentType)?.[1] ??
    /<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)/i.exec(head)?.[1] ??
    /<meta[^>]*charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1];
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes); // a charset nobody knows
  }
}
