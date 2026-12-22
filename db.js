// Small IndexedDB wrapper. All app data (decks, cards, progress) lives here, on the device.
const DB_NAME = 'kartei';
const DB_VERSION = 2;
let dbPromise;

export function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      if (e.oldVersion < 2) db.createObjectStore('settings', { keyPath: 'key' });
      if (e.oldVersion >= 1) return;
      db.createObjectStore('collections', { keyPath: 'id' });
      const decks = db.createObjectStore('decks', { keyPath: 'id' });
      decks.createIndex('collectionId', 'collectionId');
      const cards = db.createObjectStore('cards', { keyPath: 'id' });
      cards.createIndex('deckId', 'deckId');
      cards.createIndex('collectionId', 'collectionId');
      const reviews = db.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true });
      reviews.createIndex('cardId', 'cardId');
      reviews.createIndex('collectionId', 'collectionId');
      reviews.createIndex('ts', 'ts');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function done(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function get(store, key) {
  const db = await openDb();
  return done(db.transaction(store).objectStore(store).get(key));
}

export async function getAll(store, index, key) {
  const db = await openDb();
  const s = db.transaction(store).objectStore(store);
  return done(index ? s.index(index).getAll(key) : s.getAll());
}

export async function putMany(store, items) {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  const s = tx.objectStore(store);
  for (const item of items) s.put(item);
  return txDone(tx);
}

export async function put(store, item) {
  return putMany(store, [item]);
}

export async function del(store, key) {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  return txDone(tx);
}

export async function add(store, item) {
  const db = await openDb();
  return done(db.transaction(store, 'readwrite').objectStore(store).add(item));
}

export async function getReviewsSince(ts) {
  const db = await openDb();
  return done(db.transaction('reviews').objectStore('reviews').index('ts').getAll(IDBKeyRange.lowerBound(ts)));
}

// Settings and "where I left off" live in IndexedDB so they survive like the cards do.
const DEFAULT_SETTINGS = { key: 'settings', newPerDay: 20, autoSpeak: true, extraNew: {}, lastSession: null, lastDir: 'fwd' };

export async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(await get('settings', 'settings')) };
}

export async function saveSettings(patch) {
  const settings = { ...(await getSettings()), ...patch };
  await put('settings', settings);
  return settings;
}

export async function deleteCollection(collectionId) {
  const db = await openDb();
  const tx = db.transaction(['collections', 'decks', 'cards', 'reviews'], 'readwrite');
  tx.objectStore('collections').delete(collectionId);
  for (const store of ['decks', 'cards', 'reviews']) {
    const index = tx.objectStore(store).index('collectionId');
    const keys = await done(index.getAllKeys(collectionId));
    for (const key of keys) tx.objectStore(store).delete(key);
  }
  return txDone(tx);
}

// Replaces everything in the given stores (used when restoring a backup).
export async function replaceAll(data) {
  const stores = Object.keys(data);
  const db = await openDb();
  const tx = db.transaction(stores, 'readwrite');
  for (const name of stores) {
    const store = tx.objectStore(name);
    store.clear();
    for (const item of data[name]) store.put(item);
  }
  return txDone(tx);
}

// Ask the browser not to evict our data when storage runs low (iOS honours this for home-screen apps).
export async function requestPersistence() {
  if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
    await navigator.storage.persist();
  }
}
