// Study session: show a card, reveal, rate, save immediately (so you can stop any time).
import { get, getAll, put, add, del, getReviewsSince, getSettings, saveSettings } from './db.js';
import { mountCard, speak, faces, directionLabels } from './card-view.js';
import { pickNext, schedule, nextLabel, progressOf, dayStart, dayKey, DAY, RATINGS } from './srs.js';
import { esc } from './ui.js';

export async function newLeftToday(settings) {
  const reviews = await getReviewsSince(dayStart());
  const seen = reviews.filter((r) => r.prevState === 'new').length;
  return Math.max(0, settings.newPerDay + (settings.extraNew[dayKey()] ?? 0) - seen);
}

// kind is "deck" (one lesson) or "book" (a whole imported collection).
export async function loadScope(kind, id) {
  if (kind === 'deck') {
    const deck = await get('decks', id);
    if (!deck) return null;
    const col = await get('collections', deck.collectionId);
    return { title: deck.name, subtitle: col.name, col, cards: await getAll('cards', 'deckId', id) };
  }
  const col = await get('collections', id);
  if (!col) return null;
  return { title: col.name, subtitle: 'Whole book', col, cards: await getAll('cards', 'collectionId', id) };
}

export const studyHash = (kind, id, dir) => `#/study/${kind}/${encodeURIComponent(id)}/${dir}`;

export async function renderStudy(view, kind, id, dir) {
  const scope = await loadScope(kind, id);
  if (!scope || !scope.cards.length) return void (location.hash = '#/');
  const settings = await saveSettings({
    lastSession: { kind, id, dir, title: scope.title, subtitle: scope.subtitle },
    lastDir: dir,
  });
  let newLeft = await newLeftToday(settings);
  const labels = directionLabels(scope.cards[0]);
  const session = { answered: 0, correct: 0 };
  const undoStack = [];
  let alternate = false;
  let aheadUntil = 0;
  let current = null;
  let revealed = false;
  let shownAt = 0;
  let busy = false;

  view.innerHTML = `
    <div class="study">
      <header class="study-top">
        <a href="#/" class="icon-btn close" aria-label="End session"></a>
        <div class="study-title">
          <span class="name">${esc(scope.title)}</span>
          <span class="dir">${esc(labels[dir])}</span>
        </div>
        <button type="button" class="icon-btn undo" aria-label="Undo last answer" disabled><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg></button>
      </header>
      <div class="counts" aria-live="polite"></div>
      <div class="stage">
        <div class="face"></div>
        <div class="done" hidden></div>
      </div>
      <footer class="answer-bar"></footer>
    </div>`;

  const root = view.querySelector('.study');
  const face = root.querySelector('.face');
  const doneEl = root.querySelector('.done');
  const stage = root.querySelector('.stage');
  const bar = root.querySelector('.answer-bar');
  const undoBtn = root.querySelector('.undo');
  const css = (card) => scope.col.css[card.mid] ?? '';

  const replaceCard = (card) => {
    const i = scope.cards.findIndex((c) => c.id === card.id);
    scope.cards[i] = card;
  };

  function renderCounts(counts) {
    root.querySelector('.counts').innerHTML = `
      <span class="c new"><b>${counts.new}</b> new</span>
      <span class="c learn"><b>${counts.learning}</b> learning</span>
      <span class="c rev"><b>${counts.review}</b> to review</span>`;
  }

  function showQuestion(card) {
    current = card;
    revealed = false;
    shownAt = Date.now();
    face.hidden = false;
    doneEl.hidden = true;
    const f = faces(card, dir);
    mountCard(face, f.q, css(card), f.qTts);
    stage.scrollTop = 0;
    bar.innerHTML = `<button type="button" class="primary reveal">Show answer</button>`;
    bar.querySelector('.reveal').onclick = reveal;
    if (dir === 'rev' && settings.autoSpeak) speak(f.qTts[0]);
  }

  function next() {
    const { card, counts, laterToday } = pickNext(scope.cards, dir, newLeft, Math.max(Date.now(), aheadUntil), alternate);
    alternate = !alternate;
    renderCounts(counts);
    if (card) showQuestion(card);
    else renderDone(counts, laterToday);
  }

  function reveal() {
    if (!current || revealed) return;
    revealed = true;
    const f = faces(current, dir);
    mountCard(face, f.a, css(current), f.aTts);
    if (dir === 'fwd' && settings.autoSpeak) speak(f.aTts[0]);
    const p = progressOf(current, dir);
    const now = Date.now();
    bar.innerHTML = `<div class="ratings">${RATINGS.map((r, i) => `
      <button type="button" class="rate r${i + 1}" data-rating="${i + 1}">
        <span>${r}</span><small>${nextLabel(p, i + 1, now)}</small>
      </button>`).join('')}</div>`;
    bar.querySelectorAll('.rate').forEach((b) => (b.onclick = () => answer(Number(b.dataset.rating))));
  }

  async function answer(rating) {
    if (!current || !revealed || busy) return;
    busy = true;
    try {
      const card = current;
      const prev = progressOf(card, dir);
      const now = Date.now();
      const updated = { ...card, [dir]: schedule(prev, rating, now) };
      await put('cards', updated);
      const reviewId = await add('reviews', {
        cardId: card.id, collectionId: card.collectionId, deckId: card.deckId, dir, ts: now, rating,
        prevState: prev.state, ivl: updated[dir].ivl, ms: now - shownAt,
      });
      replaceCard(updated);
      if (prev.state === 'new') newLeft--;
      session.answered++;
      if (rating > 1) session.correct++;
      undoStack.push({ before: card, reviewId, rating, wasNew: prev.state === 'new' });
      undoBtn.disabled = false;
      next();
    } finally {
      busy = false;
    }
  }

  async function undo() {
    const last = undoStack.pop();
    if (!last || busy) return;
    busy = true;
    try {
      await put('cards', last.before);
      await del('reviews', last.reviewId);
      replaceCard(last.before);
      if (last.wasNew) newLeft++;
      session.answered--;
      if (last.rating > 1) session.correct--;
      undoBtn.disabled = !undoStack.length;
      renderCounts(pickNext(scope.cards, dir, newLeft).counts);
      showQuestion(last.before);
    } finally {
      busy = false;
    }
  }

  function renderDone(counts, laterToday) {
    current = null;
    face.hidden = true;
    doneEl.hidden = false;
    const pct = session.answered ? Math.round((session.correct / session.answered) * 100) : 0;
    const limitHit = counts.new === 0 && counts.freshTotal > 0;
    const soonest = laterToday[0] && Math.max(1, Math.round((laterToday[0][1].due - Date.now()) / 60_000));
    doneEl.innerHTML = `
      <h2>${session.answered ? 'Done for now' : limitHit ? 'Today’s new words are done' : 'Nothing due right now'}</h2>
      ${session.answered ? `<p>You answered ${session.answered} cards. ${pct}% without “Again”.</p>` : ''}
      ${limitHit ? `
        <div class="more">
          <p>You reached today’s limit of new words. ${counts.freshTotal} new cards are waiting here.</p>
          <div class="more-btns">
            <button type="button" class="ghost" data-more="10">Learn 10 more</button>
            <button type="button" class="ghost" data-more="20">Learn 20 more</button>
          </div>
        </div>` : ''}
      ${laterToday.length ? `
        <div class="more">
          <p>${laterToday.length} ${laterToday.length === 1 ? 'card comes' : 'cards come'} back in about ${soonest} min.</p>
          <button type="button" class="ghost" data-ahead>Study them now</button>
        </div>` : ''}
      ${!limitHit && !laterToday.length && !counts.freshTotal ? '<p>You have seen every card here. Reviews come back on their due days.</p>' : ''}`;
    bar.innerHTML = `<a href="#/" class="primary">Back to decks</a>`;

    doneEl.querySelectorAll('[data-more]').forEach((b) => (b.onclick = async () => {
      const n = Number(b.dataset.more);
      const key = dayKey();
      settings.extraNew = { ...settings.extraNew, [key]: (settings.extraNew[key] ?? 0) + n };
      await saveSettings({ extraNew: settings.extraNew });
      newLeft += n;
      next();
    }));
    const ahead = doneEl.querySelector('[data-ahead]');
    if (ahead) ahead.onclick = () => { aheadUntil = dayStart() + DAY - 1; next(); };
  }

  face.addEventListener('click', reveal);
  undoBtn.addEventListener('click', undo);

  const onKey = (e) => {
    if (!document.body.contains(root)) return document.removeEventListener('keydown', onKey);
    if (e.target.closest?.('input, textarea') || document.querySelector('dialog[open]')) return;
    if ((e.key === ' ' || e.key === 'Enter') && current) {
      e.preventDefault();
      revealed ? answer(3) : reveal();
    } else if (/^[1-4]$/.test(e.key)) answer(Number(e.key));
    else if (e.key === 'z' && (e.metaKey || e.ctrlKey)) undo();
  };
  document.addEventListener('keydown', onKey);

  next();
}
