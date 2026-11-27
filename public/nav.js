// The "Add content" panel, on the left: "Add my feed" (a feed's address, or an OPML file), then the folder's modules and the files opened.
import { announce, element } from './dom.js';
import { iconOf, keptUrl, parse, readSource } from './source.js';

/** The module a feed added from the panel becomes; its `feed` setting is the feed's address. */
export const FEED = 'file:feed.swa.html';

const MAX_FILE = 1_000_000; // bytes of a widget file kept in the browser

/**
 * `add(source, values)` puts a module on the page; `forgotten(source)` follows a kept file forgotten.
 */
export function createNav({ panel, button, store, add, forgotten }) {
  const list = panel.querySelector('.widget-list');
  const feedBox = panel.querySelector('.add-feed');
  const feedForm = feedBox.querySelector('form');
  const opml = feedBox.querySelector('input[type="file"]');
  const openFile = panel.querySelector('.open-file');
  const fileInput = panel.querySelector('.open-file + input[type="file"]');
  let draw = 0;

  async function refresh() {
    if (panel.hidden) return;
    const turn = ++draw;
    const names = await fetch('/api/widgets')
      .then((response) => response.json())
      .catch(() => []);
    const sources = [
      ...names.map((name) => ({ source: `file:${name}` })).filter(({ source }) => source !== FEED),
      ...store.files().map(({ id }) => ({ source: `local:${id}`, local: id })),
    ];
    const entries = await Promise.all(
      sources.map(async (entry) => {
        try {
          return { ...entry, doc: parse(await readSource(entry.source, store)) };
        } catch {
          return null;
        }
      }),
    );
    if (turn !== draw) return;
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    list.replaceChildren(...entries.filter(Boolean).map(row));
    if (!list.children.length) list.append(element('li', {}, 'No module in the folder.'));
    if (focused) list.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
  }

  function row({ source, local, doc }) {
    const id = `about-${crypto.randomUUID()}`;
    const choose = element(
      'button',
      { type: 'button', 'data-key': source, 'aria-describedby': id },
      iconOf(doc),
      element('span', {}, doc.title),
    );
    choose.addEventListener('click', () => {
      add(source);
      announce(`${doc.title} added.`);
    });
    const about = doc.metas.description?.trim() || doc.title;
    const item = element('li', {}, choose, element('span', { class: 'about', id, role: 'tooltip' }, about));
    if (local) {
      const forget = element(
        'button',
        {
          type: 'button',
          class: 'forget',
          'data-key': `forget:${source}`,
          'aria-label': `Forget ${doc.title}`,
          title: 'Forget this file',
        },
        element('img', { src: '/img/close.svg', alt: '' }),
      );
      forget.addEventListener('click', () => {
        store.forgetFile(local);
        forgotten(source);
        announce(`${doc.title} forgotten.`);
        openFile.focus();
        refresh();
      });
      item.append(forget);
    }
    return item;
  }

  // Widget files opened from the panel: kept in the browser, each added to the page.
  async function addFiles(files) {
    for (const file of files) {
      if (file.size > MAX_FILE) {
        announce(`${file.name} is too large to keep in the browser.`);
        continue;
      }
      const text = await file.text();
      try {
        parse({ text, url: keptUrl(file.name) });
      } catch (error) {
        announce(`${file.name}: ${error.message}`);
        continue;
      }
      const id = store.addFile(file.name, text);
      if (!id) {
        announce(`No room left in this browser for ${file.name}.`);
        continue;
      }
      add(`local:${id}`);
      announce(`${file.name} added.`);
    }
    refresh();
  }
  openFile.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    await addFiles(files);
  });

  function addFeed(url) {
    add(FEED, { feed: url });
  }

  feedForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = feedForm.elements.url;
    const url = URL.parse(input.value.trim()) ?? URL.parse(`http://${input.value.trim()}`);
    if (!url || !/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) {
      announce('Enter the address of an RSS or Atom feed.');
      return;
    }
    addFeed(url.href);
    input.value = '';
    announce('Feed added.');
  });

  // An OPML file: each of its feeds, a module.
  opml.addEventListener('change', async () => {
    const [file] = opml.files;
    opml.value = '';
    if (!file) return;
    const doc = new DOMParser().parseFromString(await file.text(), 'text/xml');
    const urls = [...doc.querySelectorAll('outline[xmlUrl]')]
      .map((outline) => URL.parse(outline.getAttribute('xmlUrl')))
      .filter((url) => url && /^https?:$/.test(url.protocol));
    if (!urls.length) {
      announce("hum, something went wrong with your file, it doesn't look like a valid OPML file");
      return;
    }
    for (const url of urls) addFeed(url.href);
    announce(`${urls.length} ${urls.length === 1 ? 'feed' : 'feeds'} added.`);
  });

  function show(open) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', open);
    if (open) {
      panel.querySelector('.close').focus();
      refresh();
    } else button.focus();
  }

  button.addEventListener('click', () => show(panel.hidden));
  panel.querySelector('.close').addEventListener('click', () => show(false));
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') show(false);
  });

  return { refresh, show };
}
