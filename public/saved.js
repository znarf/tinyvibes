// The page exported to a file, and imported from one: its modules and their settings, the widget files opened.
import { announce } from './dom.js';
import { createStore, memoryStorage, readSaved } from './store.js';

const MAX_FILE = 20_000_000;
const IMPORTED = 'tinyvibes-imported'; // in sessionStorage: says, after the reload, which file was imported

/** The footer's Export and Import, and the dialog that asks before an imported page replaces this one. */
export function createSaved({ store, exportButton, importButton, input, dialog }) {
  let pending; // the page waiting for an answer: { name, entries }

  exportButton.addEventListener('click', save);
  importButton.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    if (input.files[0]) load(input.files[0]);
    input.value = '';
  });

  const saveFirst = dialog.querySelector('.save-first');
  saveFirst.addEventListener('click', () => {
    save();
    saveFirst.disabled = true;
    saveFirst.textContent = 'Exported';
  });
  dialog.addEventListener('close', () => {
    const chosen = pending;
    pending = undefined;
    if (dialog.returnValue !== 'replace' || !chosen) return importButton.focus();
    if (!store.replace(chosen.entries)) {
      announce(`No room in this browser for ${chosen.name}: this page is kept as it was.`);
      return importButton.focus();
    }
    try {
      sessionStorage.setItem(IMPORTED, chosen.name);
    } catch {
      // only the announcement is lost
    }
    location.reload();
  });

  function save() {
    const text = JSON.stringify(store.save(), null, 1);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    link.download = `tinyvibes-${new Date().toLocaleDateString('sv')}.json`; // 2026-11-27
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    announce(`The page is exported to ${link.download}.`);
  }

  /** Reads an exported page and asks before it replaces this one. */
  async function load(file) {
    let saved = null;
    if (file.size <= MAX_FILE) {
      try {
        saved = readSaved(JSON.parse(await file.text()));
      } catch {
        // not JSON: said below
      }
    }
    if (!saved) return announce(`${file.name} is not a page exported by tinyvibes.`);

    const coming = createStore(memoryStorage(saved.entries));
    const modules = coming.page().widgets.length;
    const files = coming.files().length;
    const when = saved.saved ? `, exported ${new Date(saved.saved).toLocaleString()}` : '';
    dialog.querySelector('.what').textContent =
      `${file.name}${when}, has ${count(modules, 'module')}` +
      (files ? ` and ${count(files, 'widget file')} of your own.` : '.');
    saveFirst.disabled = false;
    saveFirst.textContent = 'Export this page first';
    pending = { name: file.name, entries: saved.entries };
    dialog.returnValue = '';
    dialog.showModal();
  }

  // Said once the page is back, after the reload.
  try {
    const imported = sessionStorage.getItem(IMPORTED);
    if (imported) {
      sessionStorage.removeItem(IMPORTED);
      announce(`The page from ${imported} is imported.`);
    }
  } catch {
    // no sessionStorage: nothing to say
  }
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
