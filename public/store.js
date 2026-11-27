// All tinyvibes keeps, in localStorage. What is read may come from another version or be edited by hand:
// every read gives a usable value, whatever is there.

const PREFIX = 'tinyvibes:';
const PAGE = 'tinyvibes:page';
const WIDGET = 'tinyvibes:widget:';
const STORED = 'tinyvibes:stored:';
const FILE = 'tinyvibes:file:';

const MAX_VALUE = 100_000; // characters of one setting
const MAX_AREA = 1_000_000; // characters of a widget's memory, or of a file's stored data
const MAX_ENTRIES = 500;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const object = (value) => (isObject(value) ? value : {});
const isKey = (key) => typeof key === 'string' && key.length <= 1000 && key !== '__proto__';

/** A storage kept in memory, as localStorage behaves: for a browser that refuses storage. */
export function memoryStorage(entries = []) {
  const map = new Map(entries);
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

/**
 * What an exported page (`store.save()`) holds: its keys, as a storage's entries `[key, text]`, and when it was saved;
 * null if it is no exported page. Its values are checked as they are read, like anything kept.
 */
export function readSaved(value) {
  if (!isObject(value) || value.tinyvibes !== 1 || !isObject(value.keys)) return null;
  const entries = Object.entries(value.keys)
    .filter(([key, kept]) => key.startsWith(PREFIX) && isKey(key) && kept !== undefined)
    .map(([key, kept]) => [key, JSON.stringify(kept)]);
  const saved = typeof value.saved === 'string' && !Number.isNaN(Date.parse(value.saved)) ? value.saved : null;
  return { saved, entries };
}

export function createStore(storage) {
  const read = (key) => {
    try {
      return JSON.parse(storage.getItem(key));
    } catch {
      return null; // not JSON, or no storage
    }
  };
  // False when the browser refuses (its quota, mostly).
  const write = (key, value) => {
    try {
      storage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      console.warn(`tinyvibes: ${key} not kept: ${error.message}`);
      return false;
    }
  };

  /** `{ title, widgets: [{ id, source, column, collapsed }] }`; `source` is `file:<name>` or `local:<id>`. */
  function page() {
    const raw = object(read(PAGE));
    const ids = new Set();
    const widgets = (Array.isArray(raw.widgets) ? raw.widgets : []).filter((widget) => {
      const { id, source } = object(widget);
      const ok =
        typeof id === 'string' && /^[\w-]+$/.test(id) && typeof source === 'string' && /^(file|local):./.test(source);
      if (!ok || ids.has(id)) return false;
      ids.add(id);
      return true;
    });
    return {
      title: typeof raw.title === 'string' ? raw.title.slice(0, 200) : '',
      widgets: widgets.map(({ id, source, column, collapsed }) => ({
        id,
        source,
        column: Number.isInteger(column) && column >= 0 ? column : 0,
        collapsed: collapsed === true,
      })),
    };
  }

  function data(id) {
    const raw = object(read(WIDGET + id));
    return {
      values: Object.fromEntries(Object.entries(object(raw.values)).filter(([, value]) => typeof value === 'string')),
      memory: object(raw.memory),
      read: Array.isArray(raw.read) ? raw.read.filter((key) => typeof key === 'string') : [],
    };
  }

  // A copy of `area` with a key set, or deleted when the value is undefined; null if it can't be kept.
  function changed(area, key, value) {
    if (!isKey(key)) return null;
    const next = { ...area };
    if (value === undefined) delete next[key];
    else next[key] = value;
    const fits = Object.keys(next).length <= MAX_ENTRIES && JSON.stringify(next).length <= MAX_AREA;
    return fits ? next : null;
  }

  const stored = (source) => object(read(STORED + source));
  const savePage = (changes) => write(PAGE, { ...page(), ...changes });

  function file(id) {
    const raw = object(read(FILE + id));
    return typeof raw.name === 'string' && typeof raw.text === 'string' ? { id, name: raw.name, text: raw.text } : null;
  }
  const ours = () =>
    Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((key) => key?.startsWith(PREFIX));
  const files = () =>
    ours()
      .filter((key) => key.startsWith(FILE))
      .map((key) => file(key.slice(FILE.length)))
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
  const removeWidget = (id) => {
    savePage({ widgets: page().widgets.filter((widget) => widget.id !== id) });
    storage.removeItem(WIDGET + id);
  };

  return {
    page,
    savePage,
    /** Whether the page was never saved: it gets the default modules. */
    isNew: () => !Array.isArray(object(read(PAGE)).widgets),
    /** Changes one widget's record, as `{ collapsed }`. */
    saveWidget(id, changes) {
      savePage({ widgets: page().widgets.map((widget) => (widget.id === id ? { ...widget, ...changes } : widget)) });
    },
    removeWidget,
    data,

    setValue(id, name, value) {
      if (typeof value !== 'string' && value !== undefined) return false;
      if (value?.length > MAX_VALUE) return false;
      const current = data(id);
      const values = changed(current.values, name, value);
      return values !== null && write(WIDGET + id, { ...current, values });
    },
    remember(id, key, value) {
      const current = data(id);
      const memory = changed(current.memory, key, value);
      return memory !== null && write(WIDGET + id, { ...current, memory });
    },
    setRead(id, keys, isRead) {
      if (!Array.isArray(keys)) return false;
      const valid = keys.filter(isKey);
      const current = data(id);
      const others = current.read.filter((key) => !valid.includes(key));
      const next = isRead ? [...others, ...valid] : others;
      return write(WIDGET + id, { ...current, read: next.slice(-MAX_ENTRIES) });
    },

    stored,
    setStored(source, key, value) {
      const next = changed(stored(source), key, value);
      return next !== null && write(STORED + source, next);
    },

    file,
    files,
    /** Keeps a widget file opened from the panel, once: its id, or null if the browser has no room for it. */
    addFile(name, text) {
      const same = files().find((kept) => kept.name === name && kept.text === text);
      if (same) return same.id;
      const id = crypto.randomUUID();
      return write(FILE + id, { name, text }) ? id : null;
    },
    /**
     * All tinyvibes keeps, to be written in a file and read by `readSaved`; not the modules' memory, a cache they fill
     * again (SWA 7.9).
     */
    save() {
      const keys = Object.fromEntries(
        ours()
          .map((key) => {
            const value = read(key);
            if (!key.startsWith(WIDGET) || !isObject(value)) return [key, value];
            const { memory, ...rest } = value; // eslint-disable-line no-unused-vars
            return [key, rest];
          })
          .filter(([, value]) => value !== null),
      );
      return { tinyvibes: 1, saved: new Date().toISOString(), keys };
    },
    /** Puts an exported page's entries in place of all that is kept; what was kept stays if they don't all fit. */
    replace(entries) {
      const before = ours().map((key) => [key, storage.getItem(key)]);
      const put = (list) => {
        for (const key of ours()) storage.removeItem(key);
        for (const [key, text] of list) storage.setItem(key, text);
      };
      try {
        put(entries);
        return true;
      } catch (error) {
        console.warn(`tinyvibes: the imported page doesn't fit: ${error.message}`);
        put(before);
        return false;
      }
    },
    /** Removes a kept file, what it stored and the modules made of it. */
    forgetFile(id) {
      const source = `local:${id}`;
      for (const widget of page().widgets) if (widget.source === source) removeWidget(widget.id);
      storage.removeItem(STORED + source);
      storage.removeItem(FILE + id);
    },
  };
}
