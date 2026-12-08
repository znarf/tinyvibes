// The page: its title, its modules in three columns, the "Add content" panel, and the folder's changes.
import { mayAct } from './activation.js';
import { createColumns } from './columns.js';
import { announce } from './dom.js';
import { FEED, createNav } from './nav.js';
import { createSaved } from './saved.js';
import { createStore, memoryStorage } from './store.js';
import { createWidget } from './widget.js';

// What a new page starts with, column by column: a module, or a feed's address.
const DEFAULT_PAGE = [
  ['file:search.swa.html', 'file:weather.swa.html', 'file:webnote.swa.html'],
  ['https://feeds.bbci.co.uk/news/rss.xml', 'https://boingboing.net/feed', 'file:flickr.swa.html'],
  ['https://techcrunch.com/feed/', 'https://www.theverge.com/rss/index.xml', 'file:todolist.swa.html'],
];

// A browser refusing storage still runs the modules, keeping nothing.
const store = createStore(storage());
const widgets = new Map();
const $ = (selector) => document.querySelector(selector);

const question = $('#confirm');

const page = {
  store,
  mayAct,
  next: (card, key) => columns.next(card, key),
  /** Asks before a module goes, as it takes what it holds with it; the answer that keeps it has the focus. */
  close(widget) {
    question.querySelector('h2').textContent = `Close ${widget.heading.textContent}?`;
    question.returnValue = 'cancel';
    question.addEventListener('close', () => question.returnValue === 'ok' && page.remove(widget), { once: true });
    question.showModal();
    question.querySelector('[value="cancel"]').focus();
  },
  remove(widget) {
    const cards = [...document.querySelectorAll('.widget')];
    const next = cards[cards.indexOf(widget.card) + 1] ?? cards[cards.indexOf(widget.card) - 1];
    const title = widget.heading.textContent;
    widgets.delete(widget.id);
    widget.dispose();
    store.removeWidget(widget.id);
    (next?.querySelector('.title') ?? $('#add')).focus();
    showEmpty();
    announce(`${title} removed.`);
  },
};

const columns = createColumns($('#columns'), store, widgets);

/** A new module's record, its settings given; it goes to `column`, else to the shortest. */
function record(source, values = {}, column = columns.shortest()) {
  const id = crypto.randomUUID();
  for (const [name, value] of Object.entries(values)) store.setValue(id, name, value);
  return { id, source, column, collapsed: false };
}

if (store.isNew()) {
  const list = DEFAULT_PAGE.flatMap((sources, column) =>
    sources.map((source) =>
      source.startsWith('file:') ? record(source, {}, column) : record(FEED, { feed: source }, column),
    ),
  );
  store.savePage({ widgets: list });
}

createNav({
  panel: $('#panel'),
  button: $('#add'),
  store,
  add(source, values) {
    const added = record(source, values);
    store.savePage({ widgets: [...store.page().widgets, added] });
    const widget = mount(added);
    columns.layout();
    showEmpty();
    widget.reload();
    widget.card.scrollIntoView({ block: 'nearest' });
  },
  // The store has already dropped their records.
  forgotten(source) {
    for (const widget of [...widgets.values()]) {
      if (widget.source !== source) continue;
      widgets.delete(widget.id);
      widget.dispose();
    }
    showEmpty();
  },
});

createSaved({
  store,
  exportButton: $('#export'),
  importButton: $('#import'),
  input: $('#import-file'),
  dialog: $('#replace'),
});

for (const saved of store.page().widgets) mount(saved);
columns.layout();
showEmpty();
for (const widget of widgets.values()) widget.reload();

function mount(saved) {
  const widget = createWidget(saved, page);
  widgets.set(saved.id, widget);
  return widget;
}

function showEmpty() {
  $('#empty').hidden = widgets.size > 0;
}

addEventListener('message', (event) => {
  for (const widget of widgets.values()) if (widget.receive(event)) return;
});

// Collapse all, Expand all: for now, each module keeping its own state for the next visit.
for (const [selector, on] of [
  ['#collapse-all', true],
  ['#expand-all', false],
]) {
  $(selector).addEventListener('click', () => {
    for (const widget of widgets.values()) widget.collapse(on, false);
  });
}

// The page title, in green, typed in place.
const title = $('#page-title');
const titleInput = $('#page-title-input');
function showTitle() {
  const text = store.page().title;
  title.textContent = text || 'Type your page title here';
  title.classList.toggle('placeholder', !text);
  document.title = text || 'tinyvibes';
}
showTitle();
title.addEventListener('click', () => {
  titleInput.value = store.page().title;
  title.hidden = true;
  titleInput.hidden = false;
  titleInput.focus();
});
function closeTitle(save) {
  if (titleInput.hidden) return;
  if (save) store.savePage({ title: titleInput.value.trim() });
  titleInput.hidden = true;
  title.hidden = false;
  showTitle();
  title.focus();
}
titleInput.addEventListener('blur', () => closeTitle(true));
titleInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') closeTitle(true);
  if (event.key === 'Escape') closeTitle(false);
});

// A module reloads when its file changes; after the server was away, whatever changed meanwhile.
const events = new EventSource('/api/events');
events.addEventListener('message', ({ data }) => {
  const { name } = JSON.parse(data);
  const isWidget = /\.(swa|rwa)\.html$/.test(name);
  for (const widget of widgets.values()) {
    if (isWidget && widget.source === `file:${name}`) widget.reload({ ifChanged: true });
    // Another file may be a module's script, style or picture.
    else if (!isWidget && widget.doc && uses(widget.doc, name)) widget.start();
  }
});
let connected = false;
events.addEventListener('open', () => {
  if (connected) for (const widget of widgets.values()) widget.reload({ ifChanged: true });
  connected = true;
});

const uses = (doc, name) =>
  [...doc.stylesheets, ...doc.scripts.map((script) => script.src ?? ''), doc.body, ...doc.styles].some((text) =>
    text.includes(encodeURIComponent(name)),
  );

function storage() {
  try {
    localStorage.getItem('tinyvibes:page');
    return localStorage;
  } catch {
    announce('This browser refuses storage: nothing will be kept.');
    return memoryStorage();
  }
}
