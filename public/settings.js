// The settings form drawn from what the file declares, applied as it changes (SWA 5, 6.5).
import { prefShown } from '/rwa/1.0/host.js';
import { element } from './dom.js';

const GROUPED = 500;
const TYPING = 800;

// Hidden settings are the widget's. A password never reaches a framed widget, so asking for one would be idle.
export const editable = (doc) => doc.preferences.filter(({ type }) => type !== 'hidden' && type !== 'password');

/** Fills `form`. `values()` gives the current ones, `apply({ name: value })` saves them. Returns what flushes. */
export function drawSettings(form, doc, values, apply) {
  const live = doc.metas.livePreferences;
  let pending = {};
  let timer;
  const flush = () => {
    clearTimeout(timer);
    if (!Object.keys(pending).length) return;
    const changes = pending;
    pending = {};
    apply(changes);
    showByCondition();
  };

  const rows = editable(doc).map((pref) => {
    const id = `setting-${crypto.randomUUID()}`;
    const value = values()[pref.name];
    const input = control(pref, value);
    input.id = id;
    input.name = pref.name;
    const row = element('div', { class: `setting setting-${pref.type}` });
    row.append(element('label', { for: id }, pref.label), input);
    if (pref.type === 'range') row.append(element('output', { for: id }, value));
    if (pref.hint) {
      input.setAttribute('aria-describedby', `${id}-hint`);
      row.append(element('small', { id: `${id}-hint` }, pref.hint));
    }

    const atOnce = ['list', 'boolean', 'range'].includes(pref.type);
    const typed = pref.type === 'text' && pref.commit !== 'ok';
    const changed = (delay) => {
      if (input.validity.badInput || input.validity.rangeUnderflow || input.validity.rangeOverflow) return;
      pending[pref.name] = pref.type === 'boolean' ? String(input.checked) : input.value;
      if (pref.type === 'range') row.querySelector('output').value = input.value;
      clearTimeout(timer);
      if (live !== 'false') timer = setTimeout(flush, live === 'instant' ? 0 : delay);
    };
    if (atOnce) input.addEventListener('input', () => changed(GROUPED));
    else {
      if (typed) input.addEventListener('input', () => changed(TYPING));
      input.addEventListener('change', () => changed(0)); // Enter, or leaving the field
    }
    return { pref, row };
  });

  function showByCondition() {
    const now = values();
    for (const { pref, row } of rows) row.hidden = !prefShown(pref, now);
  }
  showByCondition();
  form.replaceChildren(...rows.map(({ row }) => row));
  return flush;
}

function control(pref, value) {
  if (pref.type === 'list') {
    const select = element('select');
    select.append(...pref.options.map((option) => element('option', { value: option.value }, option.label)));
    select.value = value;
    return select;
  }
  if (pref.type === 'text' && value.includes('\n')) return Object.assign(element('textarea', { rows: 4 }), { value });
  const type = { boolean: 'checkbox', range: 'range', number: 'number', url: 'url' }[pref.type] ?? 'text';
  const input = element('input', { type });
  for (const name of ['min', 'max', 'step']) if (Number.isFinite(pref[name])) input[name] = pref[name];
  if (type === 'checkbox') input.checked = value === 'true';
  else input.value = value;
  return input;
}
