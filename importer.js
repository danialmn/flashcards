// Reads Anki .apkg files (zip + SQLite) and turns them into plain card records.
// Uses the globals JSZip and initSqlJs from vendor/.
import { getAll, putMany } from './db.js';

let sqlPromise;
const loadSql = () => (sqlPromise ??= initSqlJs({ locateFile: (f) => `vendor/${f}` }));

const FIELD_SEP = '\x1f';

export async function importApkg(file) {
  const parsed = await readApkg(file);
  return saveParsed(parsed);
}

export async function readApkg(file) {
  let zip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error(`${file.name} is not an Anki deck file (.apkg).`);
  }
  // .anki21 is the full collection; if only .anki21b exists, the .anki2 next to it is a placeholder.
  let entry = zip.file('collection.anki21');
  if (!entry && zip.file('collection.anki21b')) {
    throw new Error(
      `${file.name} uses the newest Anki format. Export it again in Anki with "Support older Anki versions" turned on.`
    );
  }
  entry ??= zip.file('collection.anki2');
  if (!entry) throw new Error(`${file.name} has no cards inside.`);

  const SQL = await loadSql();
  const db = new SQL.Database(new Uint8Array(await entry.async('arraybuffer')));
  try {
    return parseCollection(db);
  } finally {
    db.close();
  }
}

function rows(db, sql) {
  const res = db.exec(sql);
  if (!res.length) return [];
  const { columns, values } = res[0];
  return values.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
}

function parseCollection(db) {
  const [col] = rows(db, 'select models, decks from col');
  const models = JSON.parse(col.models || '{}');
  const ankiDecks = JSON.parse(col.decks || '{}');
  if (!Object.keys(models).length) throw new Error('This deck format is not supported yet.');

  const notes = new Map(rows(db, 'select id, guid, mid, flds from notes').map((n) => [n.id, n]));
  const ankiCards = rows(db, 'select id, nid, did, ord from cards order by due, id');

  const collections = new Map();
  const decks = new Map();
  const cards = [];
  let skipped = 0;

  for (const c of ankiCards) {
    const note = notes.get(c.nid);
    const model = note && models[note.mid];
    // Cloze cards (type 1) are not supported in v1.
    if (!model || model.type === 1) { skipped++; continue; }
    const tmpl = model.tmpls.find((t) => t.ord === c.ord) ?? model.tmpls[c.ord];
    if (!tmpl) { skipped++; continue; }

    const deckName = ankiDecks[c.did]?.name ?? 'Default';
    const collectionName = deckName.split('::')[0];
    const collectionId = slug(collectionName);
    const deckId = `${collectionId}/${slug(deckName)}`;

    if (!collections.has(collectionId)) {
      collections.set(collectionId, { id: collectionId, name: collectionName, css: {}, importedAt: Date.now() });
    }
    collections.get(collectionId).css[note.mid] = model.css;
    if (!decks.has(deckId)) {
      const parts = deckName.split('::');
      decks.set(deckId, {
        id: deckId,
        collectionId,
        name: parts.length > 1 ? parts.slice(1).join(' / ') : parts[0],
        order: decks.size,
      });
    }

    const fields = Object.fromEntries(model.flds.map((f, i) => [f.name, note.flds.split(FIELD_SEP)[i] ?? '']));
    const qTts = [];
    const aTts = [];
    const q = render(tmpl.qfmt, fields, qTts);
    const a = render(tmpl.afmt.replace(/\{\{FrontSide\}\}/g, () => tmpl.qfmt), fields, aTts);

    cards.push({
      id: `${note.guid}:${c.ord}`,
      collectionId,
      deckId,
      mid: note.mid,
      order: cards.length,
      q,
      a,
      qTts,
      aTts,
      preview: firstText(q),
      answerPreview: aTts[0]?.text ?? firstText(fields[model.flds[1]?.name] ?? ''),
    });
  }

  return { collections: [...collections.values()], decks: [...decks.values()], cards, skipped };
}

// Minimal Anki template renderer: {{Field}}, {{#Field}}…{{/Field}}, {{^Field}}…{{/Field}},
// filters like {{text:Field}}, and {{tts lang:Field}} which becomes a play button.
function render(tmpl, fields, tts) {
  let out = tmpl;
  let prev;
  do {
    prev = out;
    out = out.replace(/\{\{([#^])\s*([^}]+?)\s*\}\}([\s\S]*?)\{\{\/\s*\2\s*\}\}/g, (_, kind, name, inner) => {
      const filled = toText(fields[name] ?? '').trim() !== '';
      return (kind === '#') === filled ? inner : '';
    });
  } while (out !== prev);

  out = out.replace(/\{\{([^}]+?)\}\}/g, (_, raw) => {
    const expr = raw.trim();
    if (expr.startsWith('tts ')) {
      const m = expr.match(/^tts\s+(\S+)[^:]*:(.+)$/);
      const text = m ? toText(fields[m[2].trim()] ?? '').trim() : '';
      if (!text) return '';
      tts.push({ lang: m[1].replace('_', '-'), text });
      return `<button type="button" class="tts-btn" data-tts="${tts.length - 1}" aria-label="Play pronunciation"></button>`;
    }
    return fields[expr.split(':').pop().trim()] ?? '';
  });

  return out.replace(/\[sound:[^\]]+\]/g, '');
}

const parser = new DOMParser();
const toText = (html) => parser.parseFromString(html, 'text/html').body.textContent ?? '';

function firstText(html) {
  const body = parser.parseFromString(html, 'text/html').body;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent.trim();
    if (t) return t;
  }
  return '';
}

const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '') || 'deck';

// Re-importing the same deck updates card content but keeps learning progress.
async function saveParsed({ collections, decks, cards, skipped }) {
  const existing = new Map((await getAll('cards')).map((c) => [c.id, c]));
  let added = 0;
  const merged = cards.map((card) => {
    const old = existing.get(card.id);
    if (old) return { ...old, ...card };
    added++;
    return card;
  });
  const oldCollections = new Map((await getAll('collections')).map((c) => [c.id, c]));
  await putMany('collections', collections.map((c) => ({ ...oldCollections.get(c.id), ...c,
    css: { ...oldCollections.get(c.id)?.css, ...c.css } })));
  await putMany('decks', decks);
  await putMany('cards', merged);
  return { names: collections.map((c) => c.name), added, updated: cards.length - added, skipped };
}
