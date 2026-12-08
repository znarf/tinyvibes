// A module on the page: its box and title bar, its frame, and its file read again as it changes.
import { accepts, buildSrcdoc, prefValues } from '/rwa/1.0/host.js';
import { FRESH, receive } from './bridge.js';
import { element } from './dom.js';
import { drawSettings, editable } from './settings.js';
import { fileName, iconOf, parse, readSource } from './source.js';

const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox'; // never allow-same-origin
const VARIABLES = ['text', 'muted', 'link', 'link-visited', 'bg', 'widget-bg', 'border', 'hover', 'font-body'];
const VARIABLES_ACCENT = ['accent', 'accent-ink', 'accent-glow'];

/** The page's current value of each variable, as `{ '--name': value }`. */
function pageVars(names) {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(names.map((v) => [`--${v}`, style.getPropertyValue(`--${v}`).trim()]));
}

const styles = new Map(); // each runtime's frame.css, asked once
function frameCss(format) {
  if (!styles.has(format))
    styles.set(
      format,
      fetch(`/${format}/1.0/frame.css`).then((r) => r.text()),
    );
  return styles.get(format);
}

const button = (className, label, ...children) =>
  element('button', { type: 'button', class: className, title: label, 'aria-label': label }, ...children);
const picture = (src) => element('img', { src, alt: '', draggable: 'false' });

/**
 * `page` is `{ store, mayAct(frame), close(widget), next(card, key) }`; `next` gives the title of the module an
 * arrow key leads to, `close` asks before removing it.
 */
export function createWidget({ id, source, collapsed }, page) {
  const { store } = page;
  const heading = element('span', {
    class: 'title',
    id: `title-${id}`,
    tabindex: '0',
    role: 'button',
    'aria-describedby': 'move-help',
  });
  // Its unread count, in red after its title: a click marks its items read.
  const count = button('count', 'Mark all as read');
  count.hidden = true;
  const toggle = button('toggle', 'Collapse', picture('/img/collapse.svg'));
  const refreshButton = button('refresh', 'Refresh', picture('/img/refresh.svg'));
  const editButton = button('edit', 'Edit', 'Edit');
  const closeButton = button('close', 'Close', picture('/img/close.svg'));
  const icon = element('span', { class: 'icon' });
  const bar = element(
    'header',
    { class: 'widget-bar' },
    toggle,
    icon,
    element('h2', {}, heading),
    count,
    refreshButton,
    editButton,
    closeButton,
  );
  const form = element('form', { class: 'settings-form' });
  const settings = element('div', { class: 'widget-settings', hidden: '', role: 'group' }, form);
  const body = element('div', { class: 'widget-body' });
  const card = element('article', { class: 'widget', 'aria-labelledby': heading.id }, bar, settings, body);
  card.dataset.id = id;

  let text; // the file as last read
  let reading = 0; // the reads of the file, and the starts: only the latest of each counts
  let starting = 0;
  let run; // the frame running now: { instance, frame, abort }
  let flush; // saves what the open settings hold
  let timer; // the automatic refresh
  let minutes = 0;
  let disposed = false;
  let freshUntil = 0; // its requests skip the browser's cache until then (performance.now())
  const unhandled = new Set(); // the messages said not handled, once each

  toggle.addEventListener('click', () => collapse(!card.classList.contains('collapsed')));
  refreshButton.addEventListener('click', () => {
    freshUntil = performance.now() + FRESH; // asked for: what the browser kept won't do
    refresh();
  });
  editButton.addEventListener('click', () => (settings.hidden ? openSettings() : closeSettings()));
  closeButton.addEventListener('click', () => page.close(widget));
  count.addEventListener('click', () => post({ type: 'readAll', read: true }));
  settings.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeSettings();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    flush?.();
  });

  /** Shows the title bar only, or the module again; kept, unless `save` is false (Collapse all, Expand all). */
  function collapse(on, save = true) {
    card.classList.toggle('collapsed', on);
    toggle.title = on ? 'Expand' : 'Collapse';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!on));
    toggle.firstChild.src = on ? '/img/expand.svg' : '/img/collapse.svg';
    if (on && !settings.hidden) closeSettings();
    if (save) store.saveWidget(id, { collapsed: on });
  }
  collapse(collapsed, false);

  function setTitle(title) {
    heading.textContent = title;
    settings.setAttribute('aria-label', `Settings of ${title}`);
    for (const control of [toggle, refreshButton, editButton, closeButton]) {
      control.setAttribute('aria-label', `${control.title} ${title}`);
    }
    if (run) run.frame.title = title;
  }

  const values = () => prefValues(widget.doc, store.data(id).values);

  function openSettings() {
    if (!widget.doc || !editable(widget.doc).length) return;
    if (card.classList.contains('collapsed')) collapse(false);
    flush?.();
    flush = drawSettings(form, widget.doc, values, (changes) => {
      for (const [name, value] of Object.entries(changes)) store.setValue(id, name, value);
      post({ type: 'settingsChanged', settings: framed(values()) });
    });
    settings.hidden = false;
    editButton.textContent = 'Close Edit';
    form.querySelector('input, select, textarea')?.focus();
  }

  function closeSettings() {
    flush?.();
    flush = undefined;
    settings.hidden = true;
    editButton.textContent = 'Edit';
    if (card.contains(document.activeElement)) editButton.focus();
  }

  // A password setting never reaches the frame (SWA 6.5).
  const framed = (all) => {
    const secret = new Set(widget.doc.preferences.filter((p) => p.type === 'password').map((p) => p.name));
    return Object.fromEntries(Object.entries(all).filter(([name]) => !secret.has(name)));
  };

  function post(message) {
    run?.frame.contentWindow?.postMessage({ ...message, instance: run.instance }, '*');
  }

  // A module whose file couldn't be read has no frame to ask: read it again.
  function refresh() {
    if (run) post({ type: 'refresh' });
    else reload();
  }

  function setAutoRefresh(every) {
    minutes = every > 0 ? Math.max(every, 1) : 0;
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (!minutes) return;
    timer = setTimeout(() => {
      // Due while the page is hidden: it waits to be shown.
      if (document.hidden) document.addEventListener('visibilitychange', schedule, { once: true });
      else post({ type: 'refresh' });
      if (!document.hidden) schedule();
    }, minutes * 60_000);
  }

  function setCount(unread) {
    count.textContent = unread > 0 ? `(${unread})` : '';
    count.hidden = !(unread > 0);
    count.setAttribute('aria-label', `${unread} unread in ${heading.textContent}: mark all as read`);
  }

  /** Stops the frame; the box keeps its height. */
  function stop() {
    run?.abort.abort();
    clearTimeout(timer);
    if (run) body.style.minHeight = `${run.frame.offsetHeight}px`;
    run?.frame.remove();
    run = undefined;
    card.removeAttribute('aria-busy');
  }

  /** Starts the module anew, in a new frame. */
  async function start() {
    if (!widget.doc) return;
    const turn = ++starting;
    const { doc } = widget;
    const css = await frameCss(doc.format);
    if (turn !== starting || disposed || widget.doc !== doc) return;
    const height = run?.frame.style.height ?? body.style.minHeight;
    stop();
    const instance = crypto.randomUUID();
    const saved = store.data(id);
    const frame = element('iframe', { sandbox: SANDBOX, title: heading.textContent });
    frame.style.height = height || '60px';
    frame.style.colorScheme = 'light'; // else the browser paints it opaque
    const config = {
      instance,
      lang: navigator.language,
      settings: framed(values()),
      memory: saved.memory,
      local: store.stored(source),
      read: saved.read,
      features: [], // host.md, "The config": no sound, the rest is left to the runtime
    };
    frame.srcdoc = buildSrcdoc(doc, config, {
      mode: 'light',
      vars: pageVars([...VARIABLES, ...VARIABLES_ACCENT]),
      css,
      runtime: { src: `${location.origin}/${doc.format}/1.0/frame.js` },
      origin: location.origin,
    });
    run = { instance, frame, abort: new AbortController() };
    body.replaceChildren(frame);
    body.style.minHeight = '';
    setAutoRefresh(Number(doc.metas.autoRefresh) || 0);
  }

  /** Reads the file again; starts the module if it changed. */
  async function reload({ ifChanged = false } = {}) {
    const turn = ++reading;
    try {
      const file = await readSource(source, store);
      if (turn !== reading || disposed) return;
      // The same file, though this read may have overtaken a start still waiting.
      if (ifChanged && file.text === text) return run ? undefined : start();
      const doc = parse(file);
      text = file.text;
      widget.doc = doc;
      setTitle(doc.title);
      icon.replaceChildren(iconOf(doc));
      editButton.hidden = !editable(doc).length;
      if (!settings.hidden) closeSettings();
      await start();
    } catch (error) {
      if (turn !== reading || disposed) return;
      stop();
      text = widget.doc = undefined;
      const name = fileName(source, store);
      if (!heading.textContent) setTitle(name);
      editButton.hidden = true;
      settings.hidden = true;
      body.style.minHeight = '';
      body.replaceChildren(element('p', { class: 'error' }, `${name}: ${error.message}`));
    }
  }

  new ResizeObserver(() => post({ type: 'resize' })).observe(body);

  const widget = {
    id,
    source,
    card,
    heading,
    doc: undefined,
    reload,
    refresh,
    start,
    stop,
    collapse,
    /** Takes a message if it is from this module's frame. */
    receive(event) {
      if (!run || !accepts(event, run.frame.contentWindow, run.instance)) return false;
      const { frame, abort, instance } = run;
      receive(
        event.data,
        {
          id,
          source,
          doc: widget.doc,
          signal: abort.signal,
          // To the frame that asked, if it is still the one.
          post: (message) => run?.instance === instance && post(message),
          setHeight: (height) => (frame.style.height = `${height}px`),
          setTitle,
          setCount,
          setLoading: (on) => card.setAttribute('aria-busy', String(on)),
          // A key the module left, while it has the focus: Escape back to its title, an arrow to the next module.
          keyBack(key) {
            if (document.activeElement !== frame) return;
            ((key !== 'Escape' && page.next(card, key)) || heading).focus();
          },
          unhandled(type) {
            if (unhandled.has(type)) return;
            unhandled.add(type);
            console.debug(`tinyvibes: ${widget.doc?.title ?? source} sent "${type}", not handled`);
          },
          fresh: () => performance.now() < freshUntil,
          openSettings,
          setAutoRefresh,
          mayAct: () => page.mayAct(frame),
        },
        store,
      );
      return true;
    },
    dispose() {
      disposed = true;
      stop();
      card.remove();
    },
  };
  return widget;
}
