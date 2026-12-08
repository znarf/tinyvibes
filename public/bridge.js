// What a frame asks of its host (host.md, "Messages"). Every field is checked: the sender is anyone's code.

const MAX_URL = 8000;
// After a refresh the person asked for (the menu's, or a force reload), requests skip the browser's cache for a
// while (SWA 8.5: 10 seconds).
export const FRESH = 10_000;

// A force reload of the page, as the server saw it (server.js): read once, and forgotten.
const forced = document.cookie.split('; ').includes('tinyvibes-force-reload=1');
if (forced) document.cookie = 'tinyvibes-force-reload=; Path=/; Max-Age=0; SameSite=Strict';

/**
 * `widget` is `{ id, source, doc, signal, post, setHeight, setTitle, setCount, setLoading, keyBack, unhandled,
 * fresh, openSettings, setAutoRefresh, mayAct }`; `store` is the page's. `fresh()` says whether its requests skip
 * the browser's cache, as after a force reload of the page.
 */
export function receive(message, widget, store) {
  const { id, source } = widget;
  const { type, reqId } = message;

  switch (type) {
    case 'fetch':
      if (Number.isFinite(reqId)) respond(message, widget);
      break;
    case 'height':
      if (Number.isFinite(message.height)) widget.setHeight(Math.min(Math.max(message.height, 0), 20_000));
      break;
    case 'setTitle':
      if (typeof message.title === 'string') widget.setTitle(message.title.slice(0, 200));
      break;
    case 'setUnreadCount':
      if (Number.isFinite(message.count)) widget.setCount(Math.max(0, Math.round(message.count)));
      break;
    case 'loading':
      widget.setLoading(message.on === true);
      break;
    case 'unusedKey':
      if (['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(message.key)) {
        widget.keyBack(message.key);
      }
      break;
    case 'setSetting':
      if (typeof message.name === 'string') store.setValue(id, message.name, String(message.value ?? ''));
      break;
    case 'resetSetting':
      store.setValue(id, message.name, undefined);
      break;
    case 'setMemory':
      store.remember(id, message.key, message.value);
      break;
    case 'setLocal':
      store.setStored(source, message.key, message.value);
      break;
    case 'setRead':
      store.setRead(id, message.keys, message.read === true);
      break;
    case 'openPreferences':
      if (widget.mayAct()) widget.openSettings(); // it takes the focus
      break;
    case 'autoRefresh':
      if (Number.isFinite(message.minutes)) widget.setAutoRefresh(message.minutes);
      break;
    case 'openURL':
      open(message.url, widget);
      break;
    // What the core has and tinyvibes leaves out (README, "Left out"), its member then doing nothing; the features
    // not named in the config (sound) the runtime refuses itself.
    case 'setChromeColor':
    case 'setTitleLinks':
    case 'setIcon':
    case 'setMaxValue':
    case 'audioStarted':
    case 'audioStopped':
    case 'audioInfo':
    case 'sendTo':
      break;
    default:
      // A message of a release newer than the packages', or one tinyvibes forgot: said once per widget.
      widget.unhandled(String(type));
  }
}

// Opens a page of the web, after a click in the widget; never this page's origin, nor this machine.
function open(address, widget) {
  const url = typeof address === 'string' ? URL.parse(address, widget.doc.url) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.origin === location.origin) return;
  if (/^(localhost|127\.|0\.|\[::)|\.localhost$/.test(url.hostname)) return;
  if (widget.mayAct()) window.open(url.href, '_blank', 'noopener,noreferrer');
}

async function respond({ reqId, kind, url, method }, widget) {
  const { post, signal } = widget; // of this load: a reloaded frame starts its request ids again
  try {
    // A write (POST, PUT, PATCH, DELETE) goes to a site with the person's key for it: tinyvibes keeps none.
    if (method !== undefined) throw new Error('Not supported');
    if (!['text', 'json', 'jsonfeed', 'image'].includes(kind)) throw new Error('Not supported');
    const address = typeof url === 'string' && url.length <= MAX_URL ? URL.parse(url, widget.doc.url) : null;
    if (!address) throw new Error('Invalid address');
    const query = new URLSearchParams({ url: address.href, kind });
    const path = kind === 'jsonfeed' ? '/api/feed' : '/api/proxy';
    const skip = (forced && performance.now() < FRESH) || widget.fresh();
    const cache = skip ? 'reload' : 'default';
    const response = await fetch(`${path}?${query}`, { headers: { 'X-Tinyvibes': '1' }, cache, signal });
    if (!response.ok) {
      const { error } = await response.json().catch(() => ({}));
      throw new Error(error ?? 'Failed to fetch');
    }
    let data;
    if (kind === 'jsonfeed') data = await response.json();
    else if (kind === 'image')
      data = { type: response.headers.get('x-image-type'), bytes: await response.arrayBuffer() };
    else data = await response.text();
    post({ type: 'fetchResult', reqId, ok: true, data });
  } catch (error) {
    post({ type: 'fetchResult', reqId, ok: false, error: error.message });
  }
}
