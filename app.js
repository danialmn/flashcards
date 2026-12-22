import { get, getAll, deleteCollection, requestPersistence, getSettings, saveSettings } from './db.js';
import { importApkg } from './importer.js';
import { openViewer, directionLabels } from './card-view.js';
import { renderStudy, loadScope, newLeftToday, studyHash } from './study.js';
import { status, progressOf, isLearned, pickNext, DAY } from './srs.js';
import { saveBackup, readBackup, restoreBackup } from './backup.js';
import { esc, toast, splitLevel, localGet, localSet, tabBar } from './ui.js';
import { renderStats } from './stats.js';
import { renderPractice, renderQuiz, renderHard, nounOf } from './practice.js';

const view = document.getElementById('view');
const fileInput = document.getElementById('file-input');

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
const DIRS = ['fwd', 'rev'];

// Cards due today (learning + review) across both directions.
function dueCount(cards, now = Date.now()) {
  let n = 0;
  for (const c of cards) for (const d of DIRS) {
    const s = status(progressOf(c, d), now);
    if (s === 'review' || s === 'learning') n++;
  }
  return n;
}

function ago(ts) {
  if (!ts) return 'never';
  const days = Math.floor((Date.now() - ts) / DAY);
  return days < 1 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

const pctLearned = (cards) => (cards.length ? Math.round((cards.filter(isLearned).length / cards.length) * 100) : 0);

// ---------- Home ----------

async function renderHome() {
  const [collections, decks, cards, settings] = await Promise.all([
    getAll('collections'), getAll('decks'), getAll('cards'), getSettings(),
  ]);
  const openIds = JSON.parse(localGet('openCollections') ?? '[]');
  const newLeft = await newLeftToday(settings);
  const totalDue = dueCount(cards);

  const last = settings.lastSession;
  const lastExists = last && (last.kind === 'deck' ? decks.some((d) => d.id === last.id) : collections.some((c) => c.id === last.id));
  const lastLabel = last && directionLabels(cards.find((c) => c.collectionId === (last.kind === 'deck' ? last.id.split('/')[0] : last.id)))[last.dir];

  const backupDue = cards.some((c) => c.fwd || c.rev) && Date.now() - (settings.lastBackup ?? 0) > 7 * DAY;

  const today = collections.length ? `
    <section class="today" aria-label="Today">
      <div class="today-stats">
        <div><b>${totalDue}</b><span>to review today</span></div>
        <div><b>${newLeft}</b><span>new words left today</span></div>
      </div>
      ${lastExists ? `
        <a class="primary continue" href="${studyHash(last.kind, last.id, last.dir)}">
          <span>Continue ${esc(last.title)}</span>
          <small>${esc(last.kind === 'deck' ? last.subtitle : 'Whole book')}, ${esc(lastLabel)}</small>
        </a>` : '<p class="hint">Open a book below and pick a lesson to start.</p>'}
      ${backupDue ? `<button type="button" class="text-btn backup-hint" data-action="settings">Last backup: ${ago(settings.lastBackup)}. Save a backup</button>` : ''}
    </section>` : '';

  const body = collections.length
    ? collections.sort(byName).map((col) => {
        const colDecks = decks.filter((d) => d.collectionId === col.id).sort(byName);
        const colCards = cards.filter((c) => c.collectionId === col.id);
        const pct = pctLearned(colCards);
        const due = dueCount(colCards);
        const { level, title } = splitLevel(col.name);
        return `
          <details class="coll" data-id="${esc(col.id)}" ${openIds.includes(col.id) ? 'open' : ''}>
            <summary>
              <span class="level">${esc(level)}</span>
              <span class="coll-text">
                <span class="coll-name">${esc(title)}</span>
                <span class="coll-meta">${colCards.length} cards, ${pct}% learned</span>
              </span>
              ${due ? `<span class="due-chip">${due}</span>` : ''}
              <span class="chev" aria-hidden="true"></span>
            </summary>
            <div class="bar" role="img" aria-label="${pct}% learned"><span style="width:${pct}%"></span></div>
            <button type="button" class="book-study" data-action="start" data-kind="book" data-id="${esc(col.id)}">Study the whole book</button>
            <ul class="lessons">
              ${colDecks.map((d) => {
                const dc = colCards.filter((c) => c.deckId === d.id);
                const p = pctLearned(dc);
                const n = dueCount(dc);
                return `<li><a href="#/deck/${encodeURIComponent(d.id)}">
                  <span class="lesson-name">${esc(d.name)}</span>
                  ${n ? `<span class="due-chip" aria-label="${n} due">${n}</span>` : ''}
                  <span class="ring" style="--p:${p}" role="img" aria-label="${p}% learned"></span>
                </a></li>`;
              }).join('')}
            </ul>
            <button type="button" class="text-btn danger" data-action="remove" data-id="${esc(col.id)}" data-name="${esc(col.name)}">Remove ${esc(col.name)}</button>
          </details>`;
      }).join('')
    : `<div class="empty">
         <h2>Add your first deck</h2>
         <p>Pick one or more Anki files (.apkg) from Files or iCloud Drive. Cards and progress are saved on this phone.</p>
       </div>`;

  view.innerHTML = `
    <header class="top">
      <h1>Kartei</h1>
      <button type="button" class="icon-btn gear" data-action="settings" aria-label="Settings"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg></button>
    </header>
    ${today}
    <section class="collections">${body}</section>
    ${collections.length
      ? '<button type="button" class="ghost import-more" data-action="import">Import more decks</button>'
      : '<div class="dock"><button type="button" class="primary" data-action="import">Import decks</button></div>'}`;

  view.querySelectorAll('details.coll').forEach((el) =>
    el.addEventListener('toggle', () => {
      const ids = [...view.querySelectorAll('details.coll[open]')].map((d) => d.dataset.id);
      localSet('openCollections', JSON.stringify(ids));
    })
  );
}

// ---------- Lesson ----------

async function renderDeck(deckId) {
  const deck = await get('decks', deckId);
  if (!deck) return void (location.hash = '#/');
  const [col, cards] = await Promise.all([get('collections', deck.collectionId), getAll('cards', 'deckId', deckId)]);
  cards.sort((a, b) => a.order - b.order);
  const learned = cards.filter(isLearned).length;

  view.innerHTML = `
    <header class="top sub">
      <a href="#/" class="back" aria-label="Back to decks"></a>
      <div>
        <h1>${esc(deck.name)}</h1>
        <p class="meta">${esc(col.name)}, ${learned} of ${cards.length} learned</p>
      </div>
    </header>
    ${cards.some(nounOf) ? `<a class="quiz-link" href="#/quiz/deck/${encodeURIComponent(deckId)}"><span class="arts" aria-hidden="true"><i class="der">der</i><i class="die">die</i><i class="das">das</i></span>Article quiz for this lesson</a>` : ''}
    <h2 class="list-title">All cards</h2>
    <ol class="card-list">
      ${cards.map((c, i) => `
        <li><button type="button" data-index="${i}">
          <span class="fa" dir="auto">${esc(c.preview)}</span>
          <span class="de" dir="auto">${esc(c.answerPreview)}</span>
        </button></li>`).join('')}
    </ol>
    <div class="dock"><button type="button" class="primary" data-action="start" data-kind="deck" data-id="${esc(deckId)}">Study this lesson</button></div>`;

  view.querySelector('.card-list').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-index]');
    if (btn) openViewer(cards, Number(btn.dataset.index), (c) => col.css[c.mid] ?? '');
  });
}

// ---------- Sheets ----------

function sheet(html) {
  const dlg = document.createElement('dialog');
  dlg.className = 'sheet';
  dlg.innerHTML = html;
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.showModal();
  return dlg;
}

async function openStartSheet(kind, id) {
  const [scope, settings] = await Promise.all([loadScope(kind, id), getSettings()]);
  if (!scope) return;
  const newLeft = await newLeftToday(settings);
  const labels = directionLabels(scope.cards[0]);
  const option = (dir) => {
    const { counts } = pickNext(scope.cards, dir, newLeft);
    return `
      <label class="dir-option">
        <input type="radio" name="dir" value="${dir}" ${settings.lastDir === dir ? 'checked' : ''}>
        <span class="dir-text">
          <strong>${esc(labels[dir])}</strong>
          <span>${counts.review + counts.learning} to review, ${counts.new} new</span>
        </span>
      </label>`;
  };
  const dlg = sheet(`
    <form method="dialog">
      <h2>${esc(scope.title)}</h2>
      <p class="meta">${esc(scope.subtitle)}</p>
      <fieldset class="dir-pick">
        <legend>Direction</legend>
        ${option('fwd')}${option('rev')}
      </fieldset>
      <button class="primary" value="start" autofocus>Start studying</button>
      <button class="text-btn" value="cancel" formnovalidate>Cancel</button>
    </form>`);
  dlg.addEventListener('close', () => {
    if (dlg.returnValue !== 'start') return;
    const dir = dlg.querySelector('input[name=dir]:checked')?.value ?? 'fwd';
    location.hash = studyHash(kind, id, dir);
  });
}

async function openSettings() {
  let settings = await getSettings();
  const dlg = sheet(`
    <form method="dialog">
      <h2>Settings</h2>
      <div class="setting">
        <span id="npd-label">New words per day</span>
        <div class="stepper" role="group" aria-labelledby="npd-label">
          <button type="button" class="icon-btn minus" aria-label="Fewer"></button>
          <output>${settings.newPerDay}</output>
          <button type="button" class="icon-btn plus" aria-label="More"></button>
        </div>
      </div>
      <p class="meta">You can always learn more from the end of a session.</p>
      <label class="setting">
        <span>Read words aloud automatically</span>
        <input type="checkbox" class="switch" ${settings.autoSpeak ? 'checked' : ''}>
      </label>
      <h3 class="setting-group">Backup</h3>
      <p class="meta">Last backup: <span class="last-backup">${ago(settings.lastBackup)}</span>. Save it to iCloud Drive so your decks and progress are safe, or to move them to another device.</p>
      <div class="backup-btns">
        <button type="button" class="ghost save-backup">Save backup</button>
        <button type="button" class="ghost restore-backup">Restore backup</button>
      </div>
      <button class="primary" value="done" autofocus>Done</button>
    </form>`);
  dlg.querySelector('.save-backup').onclick = async (e) => {
    e.target.disabled = true;
    try {
      if (await saveBackup()) {
        dlg.querySelector('.last-backup').textContent = 'today';
        toast('Backup saved');
      }
    } catch (err) {
      console.error(err);
      toast(`Backup failed: ${err.message}`, 7000);
    } finally {
      e.target.disabled = false;
    }
  };
  dlg.querySelector('.restore-backup').onclick = () => pickFile(async (file) => {
    try {
      const data = await readBackup(file);
      const when = new Date(data.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      if (!confirm(`Restore the backup from ${when}? It replaces all decks and progress on this phone.`)) return;
      await restoreBackup(data);
      dlg.close();
      toast(`Restored backup from ${when}`);
    } catch (err) {
      console.error(err);
      toast(err.message, 7000);
    }
  });
  const out = dlg.querySelector('output');
  const change = async (delta) => {
    const newPerDay = Math.min(200, Math.max(0, settings.newPerDay + delta));
    settings = await saveSettings({ newPerDay });
    out.textContent = newPerDay;
  };
  dlg.querySelector('.minus').onclick = () => change(-5);
  dlg.querySelector('.plus').onclick = () => change(5);
  dlg.querySelector('.switch').onchange = async (e) => { settings = await saveSettings({ autoSpeak: e.target.checked }); };
  dlg.addEventListener('close', route);
}

function pickFile(onPick) {
  const input = document.createElement('input');
  input.type = 'file';
  input.hidden = true;
  document.body.append(input);
  input.addEventListener('change', () => {
    if (input.files[0]) onPick(input.files[0]);
    input.remove();
  });
  input.click();
}

// ---------- Actions ----------

view.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, id, kind } = btn.dataset;
  if (action === 'import') fileInput.click();
  if (action === 'settings') openSettings();
  if (action === 'start') openStartSheet(kind, id);
  if (action === 'remove') {
    const name = btn.dataset.name;
    if (!confirm(`Remove ${name}? Its cards and learning progress will be deleted from this phone.`)) return;
    await deleteCollection(id);
    toast(`Removed ${name}`);
    route();
  }
});

fileInput.addEventListener('change', async () => {
  const files = [...fileInput.files];
  fileInput.value = '';
  if (!files.length) return;
  const results = [];
  const errors = [];
  for (const [i, file] of files.entries()) {
    toast(`Importing ${file.name} (${i + 1} of ${files.length})`, 0);
    try {
      results.push(await importApkg(file));
    } catch (err) {
      console.error(err);
      errors.push(err.message);
    }
  }
  const added = results.reduce((n, r) => n + r.added, 0);
  const names = results.flatMap((r) => r.names);
  let msg = names.length ? `Added ${added} new cards from ${names.join(', ')}.` : '';
  if (errors.length) msg += ` ${errors.join(' ')}`;
  toast(msg.trim(), 7000);
  requestPersistence().catch(() => {});
  route();
});

// ---------- Router ----------

function route() {
  const hash = location.hash;
  let m;
  let render;
  if ((m = hash.match(/^#\/study\/(deck|book)\/([^/]+)\/(fwd|rev)$/))) {
    render = renderStudy(view, m[1], decodeURIComponent(m[2]), m[3]);
  } else if ((m = hash.match(/^#\/quiz\/(deck|book|studied)\/([^/]+)$/))) {
    render = renderQuiz(view, m[1], decodeURIComponent(m[2]));
  } else if ((m = hash.match(/^#\/deck\/(.+)$/))) {
    render = renderDeck(decodeURIComponent(m[1]));
  } else if (hash === '#/hard') {
    render = renderHard(view);
  } else if (hash === '#/practice') {
    render = renderPractice(view).then(() => view.insertAdjacentHTML('beforeend', tabBar('#/practice')));
  } else if (hash === '#/stats') {
    render = renderStats(view).then(() => view.insertAdjacentHTML('beforeend', tabBar('#/stats')));
  } else {
    render = renderHome().then(() => view.insertAdjacentHTML('beforeend', tabBar('#/')));
  }
  render.catch((err) => {
    console.error(err);
    toast(`Something went wrong: ${err.message}`, 0);
  });
  window.scrollTo(0, 0);
}

addEventListener('hashchange', route);
route();

// Offline support (needs https or localhost).
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((err) => console.warn(err));
