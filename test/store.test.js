import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore, memoryStorage, readSaved } from '../public/store.js';

const storage = (entries = {}) => memoryStorage(Object.entries(entries));

test('a new page is new until it is saved', () => {
  const store = createStore(storage());
  assert.equal(store.isNew(), true);
  assert.deepEqual(store.page(), { title: '', widgets: [] });
  store.savePage({ widgets: [] });
  assert.equal(store.isNew(), false);
});

test('whatever is kept reads as a usable page', () => {
  for (const value of ['nonsense', '[]', '{"widgets":"x","title":3}', 'null']) {
    const store = createStore(storage({ 'tinyvibes:page': value }));
    assert.deepEqual(store.page(), { title: '', widgets: [] }, value);
  }
  const widgets = [
    { id: 'a', source: 'file:feed.swa.html', column: 2, collapsed: true },
    { id: 'a', source: 'file:twice.swa.html' },
    { id: 'b', source: 'local:x' },
    { id: 'f', source: 'http://x' },
    { id: 'c d', source: 'file:x.swa.html' },
    { id: 'e', source: 'file:notes.swa.html', column: -1, collapsed: 'yes', other: 1 },
  ];
  const store = createStore(storage({ 'tinyvibes:page': JSON.stringify({ title: 'Mine', widgets }) }));
  assert.deepEqual(store.page(), {
    title: 'Mine',
    widgets: [
      { id: 'a', source: 'file:feed.swa.html', column: 2, collapsed: true },
      { id: 'b', source: 'local:x', column: 0, collapsed: false },
      { id: 'e', source: 'file:notes.swa.html', column: 0, collapsed: false },
    ],
  });
});

test('a module is collapsed, and removed with what it kept', () => {
  const kept = storage();
  const store = createStore(kept);
  store.savePage({ widgets: [{ id: 'a', source: 'file:feed.swa.html' }] });
  store.saveWidget('a', { collapsed: true });
  assert.equal(store.page().widgets[0].collapsed, true);
  store.setValue('a', 'feed', 'https://example.com/feed');
  assert.deepEqual(store.data('a').values, { feed: 'https://example.com/feed' });
  store.removeWidget('a');
  assert.deepEqual(store.page().widgets, []);
  assert.deepEqual([kept.length, kept.key(0)], [1, 'tinyvibes:page']);
});

test('a file opened is kept once, until forgotten with all that is of it', () => {
  const kept = storage();
  const store = createStore(kept);
  const id = store.addFile('a.swa.html', 'text');
  assert.equal(store.addFile('a.swa.html', 'text'), id);
  assert.deepEqual(store.files(), [{ id, name: 'a.swa.html', text: 'text' }]);
  store.savePage({ widgets: [{ id: 'w', source: `local:${id}` }] });
  store.setValue('w', 'x', 'y');
  store.setStored(`local:${id}`, 'k', 1);
  store.forgetFile(id);
  assert.deepEqual(store.page().widgets, []);
  assert.deepEqual([kept.length, kept.key(0)], [1, 'tinyvibes:page']);
});

test('settings are strings, memory and read keys are bounded', () => {
  const store = createStore(storage());
  assert.equal(store.setValue('a', 'n', 3), false);
  assert.equal(store.setValue('a', 'n', 'x'.repeat(100_001)), false);
  assert.equal(store.remember('a', '__proto__', 1), false);
  assert.equal(store.remember('a', 'k', { v: 1 }), true);
  assert.deepEqual(store.data('a').memory, { k: { v: 1 } });
  store.setRead(
    'a',
    Array.from({ length: 600 }, (_, i) => `k${i}`),
    true,
  );
  assert.equal(store.data('a').read.length, 500);
  assert.equal(store.data('a').read.at(-1), 'k599');
  store.setRead('a', ['k599'], false);
  assert.equal(store.data('a').read.includes('k599'), false);
});

test("a file's stored data is shared by its modules", () => {
  const store = createStore(storage());
  store.setStored('file:a.swa.html', 'opened', 2);
  assert.deepEqual(store.stored('file:a.swa.html'), { opened: 2 });
  assert.deepEqual(store.stored('file:b.swa.html'), {});
});

test('an exported page is imported whole, in place of what was there', () => {
  const from = createStore(storage({ unrelated: 'kept' }));
  from.savePage({ title: 'Mine', widgets: [{ id: 'a', source: 'file:a.swa.html', column: 1 }] });
  from.setValue('a', 'feed', 'https://example.com/feed');
  from.remember('a', 'note', 'remember me');
  from.setStored('file:a.swa.html', 'kept', 'yes');
  const file = from.addFile('mine.swa.html', '<html></html>');
  const saved = JSON.parse(JSON.stringify(from.save()));
  assert.equal(saved.tinyvibes, 1);
  assert.ok(!('unrelated' in saved.keys), "only what is tinyvibes'");

  const there = storage({ 'tinyvibes:widget:old': '{}', 'tinyvibes:page': '{"widgets":[]}', other: 'kept' });
  const to = createStore(there);
  assert.equal(to.replace(readSaved(saved).entries), true);
  assert.deepEqual(to.page(), from.page());
  assert.deepEqual(to.data('a').values, { feed: 'https://example.com/feed' });
  assert.deepEqual(to.data('a').memory, {}, 'not the memory, a cache');
  assert.equal(to.stored('file:a.swa.html').kept, 'yes');
  assert.equal(to.file(file).name, 'mine.swa.html');
  assert.equal(there.getItem('tinyvibes:widget:old'), null, 'what was there is gone');
  assert.equal(there.getItem('other'), 'kept', "what is not tinyvibes' stays");
});

test('an exported page is read only if it is one, and only its tinyvibes keys', () => {
  for (const value of [null, [], 'text', { keys: {} }, { tinyvibes: 2, keys: {} }, { tinyvibes: 1, keys: [] }]) {
    assert.equal(readSaved(value), null, JSON.stringify(value));
  }
  const read = readSaved({
    tinyvibes: 1,
    saved: 'yesterday',
    keys: { 'tinyvibes:page': { widgets: 'nonsense' }, 'other:key': 1, 'tinyvibes:widget:a': null },
  });
  assert.equal(read.saved, null);
  assert.deepEqual(read.entries, [
    ['tinyvibes:page', '{"widgets":"nonsense"}'],
    ['tinyvibes:widget:a', 'null'],
  ]);
  assert.deepEqual(createStore(memoryStorage(read.entries)).page().widgets, []);
});
