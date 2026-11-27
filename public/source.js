// A widget file, from the folder ('file:<name>') or opened from the panel and kept in the browser ('local:<id>').
import { parseWidget } from '/rwa/1.0/host.js';

export const fileName = (source, store) =>
  source.startsWith('file:') ? source.slice(5) : (store.file(source.slice(6))?.name ?? 'widget');

/** An address for what is relative in a file kept in the browser; nothing is served there. */
export const keptUrl = (name) => new URL(`/kept/${encodeURIComponent(name)}`, location.origin).href;

/** `{ text, url }`; throws when the file is gone. */
export async function readSource(source, store) {
  if (source.startsWith('local:')) {
    const file = store.file(source.slice(6));
    if (!file) throw new Error('Its file is no longer kept in this browser.');
    return { text: file.text, url: keptUrl(file.name) };
  }
  const url = new URL(`/widgets/${encodeURIComponent(fileName(source))}`, location.origin).href;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error('Its file is not in the folder.');
  return { text: await response.text(), url };
}

export function parse({ text, url }) {
  try {
    return parseWidget(text, url);
  } catch (error) {
    throw new Error('Not an SWA or RWA widget file.', { cause: error });
  }
}

/** The module's icon, carried in the file or beside it in the folder; the folder icon otherwise. */
export function iconOf(doc) {
  const url = doc?.icon;
  const ok = url && (/^(data:image\/|https:)/.test(url) || url.startsWith(`${location.origin}/widgets/`));
  const image = document.createElement('img');
  Object.assign(image, { className: 'icon', alt: '', src: ok ? url : '/img/module.svg', draggable: false });
  image.addEventListener('error', () => (image.src = '/img/module.svg'), { once: true });
  return image;
}
