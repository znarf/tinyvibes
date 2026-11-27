// Three columns of modules, fewer on a narrow screen; a module moved by its title bar, or by arrow keys.
import Sortable from '/vendor/sortable/sortable.esm.js';
import { announce } from './dom.js';

const COLUMNS = 3;
const NARROWEST = 260; // a column's least width
// Moving an iframe reloads it, except with moveBefore (not in every browser).
const keepsFrames = 'moveBefore' in Element.prototype;

/** `widgets` is the page's map of widgets by id. */
export function createColumns(container, store, widgets) {
  let columns = [];

  function move(column, node, before) {
    if (keepsFrames && node.isConnected && column.isConnected) column.moveBefore(node, before);
    else Node.prototype.insertBefore.call(column, node, before);
  }

  function createColumn() {
    const column = document.createElement('div');
    column.className = 'column';
    // Sortable moves the widget with these two.
    column.insertBefore = (node, before) => (move(column, node, before), node);
    column.appendChild = (node) => (move(column, node, null), node);
    container.append(column);
    column.sortable = Sortable.create(column, {
      group: 'widgets',
      draggable: '.widget',
      handle: '.widget-bar',
      filter: 'button',
      preventOnFilter: false,
      forceFallback: true, // pointer events: the same with a mouse and a finger
      fallbackOnBody: true,
      fallbackTolerance: 4,
      onStart(event) {
        document.body.classList.add('dragging'); // frames must not catch the pointer
        // The copy that follows the pointer must not run the widget a second time.
        for (const frame of document.querySelectorAll('.sortable-fallback iframe')) frame.remove();
        if (!keepsFrames) widgets.get(event.item.dataset.id)?.stop();
      },
      onUnchoose: () => document.body.classList.remove('dragging'),
      onEnd(event) {
        document.body.classList.remove('dragging');
        moved(event.item);
        if (!keepsFrames) widgets.get(event.item.dataset.id)?.start();
      },
    });
    return column;
  }

  // Saves where a widget was put: its column, and its place before the widget now under it.
  function moved(card) {
    const column = columns.indexOf(card.parentElement);
    if (column < 0) return;
    const list = store.page().widgets;
    const record = list.find((widget) => widget.id === card.dataset.id);
    if (!record) return;
    const others = list.filter((widget) => widget !== record);
    const index = (node) => others.findIndex((widget) => widget.id === node?.dataset.id);
    const next = index(card.nextElementSibling);
    const previous = index(card.previousElementSibling);
    const at = next >= 0 ? next : previous >= 0 ? previous + 1 : others.length;
    others.splice(at, 0, { ...record, column });
    store.savePage({ widgets: others });
  }

  /** Puts every widget in its column, moving only those that aren't there. */
  function layout() {
    const list = store.page().widgets;
    const count = Math.min(COLUMNS, Math.max(1, Math.floor(container.clientWidth / NARROWEST)));
    while (columns.length < count) columns.push(createColumn());
    const placed = list.filter(({ id }) => widgets.has(id));
    // From the last, so that each goes before one already in its place.
    const after = [];
    for (const { id, column } of placed.toReversed()) {
      const index = column % count;
      const target = columns[index];
      const { card } = widgets.get(id);
      if (card.parentElement !== target) {
        const reload = card.isConnected && !keepsFrames;
        move(target, card, after[index] ?? null);
        if (reload) widgets.get(id).start();
      }
      after[index] = card;
    }
    for (const column of columns.splice(count)) {
      column.sortable.destroy();
      column.remove();
    }
    columns.forEach((column, i) => column.setAttribute('data-column', i + 1));
  }

  /** Arrow keys on a title: up and down in its column, left and right to the next. */
  function key(event) {
    const card = event.target.closest('.title')?.closest('.widget');
    const direction = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!card || !direction || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const [across, down] = direction;
    const column = card.parentElement;
    const from = [...column.children].indexOf(card);
    const target = columns[columns.indexOf(column) + across];
    const to = across ? Math.min(from, target?.children.length ?? 0) : from + down;
    if (!target || to < 0 || (!across && to >= column.children.length)) return;
    // Moving down, past the widget after it.
    const before = target.children[!across && down > 0 ? to + 1 : to] ?? null;
    move(target, card, before);
    moved(card);
    const widget = widgets.get(card.dataset.id);
    if (!keepsFrames) widget.start();
    event.target.focus();
    announce(
      `${widget.heading.textContent} moved to column ${columns.indexOf(target) + 1}, ` +
        `position ${to + 1} of ${target.children.length}.`,
    );
  }

  container.addEventListener('keydown', key);
  let width = 0;
  new ResizeObserver(() => {
    if (container.clientWidth !== width) {
      width = container.clientWidth;
      layout();
    }
  }).observe(container);

  return {
    layout,
    /** The title of the widget next to `card` in an arrow's direction, if there is one. */
    next(card, key) {
      const column = card.parentElement;
      const from = [...column.children].indexOf(card);
      const across = { ArrowLeft: -1, ArrowRight: 1 }[key];
      const target = across ? columns[columns.indexOf(column) + across] : column;
      if (!target?.children.length) return null;
      const to = across ? Math.min(from, target.children.length - 1) : from + (key === 'ArrowDown' ? 1 : -1);
      return target.children[to]?.querySelector('.title') ?? null;
    },
    /** The displayed column with the least in it. */
    shortest() {
      const heights = columns.map((column) => [...column.children].reduce((sum, card) => sum + card.offsetHeight, 0));
      return Math.max(0, heights.indexOf(Math.min(...heights)));
    },
  };
}
