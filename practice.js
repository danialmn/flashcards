// Practice tab: der/die/das article quiz and the hard words list.
import { get, getAll, put, getSettings } from './db.js';
import { progressOf } from './srs.js';
import { openViewer, speak } from './card-view.js';
import { esc, splitLevel } from './ui.js';

const QUIZ_LENGTH = 20;
const HARD_AGAIN = 3;
const ARTICLES = ['der', 'die', 'das'];

// The decks' pronunciation field holds nouns as "der Name", which gives the article.
export function nounOf(card) {
  const m = card.answerPreview?.match(/^(der|die|das)\s+(.+)$/);
  return m && { article: m[1], word: m[2] };
}

const studied = (c) => ['fwd', 'rev'].some((d) => progressOf(c, d).state !== 'new');
const shuffle = (arr) => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

// Hard = forgotten ("Again") 3+ times, until answered correctly 3 times in a row.
export function hardWords(cards, reviews) {
  const ratings = new Map();
  for (const r of [...reviews].sort((a, b) => a.ts - b.ts)) {
    if (!ratings.has(r.cardId)) ratings.set(r.cardId, []);
    ratings.get(r.cardId).push(r.rating);
  }
  const out = [];
  for (const card of cards) {
    const list = ratings.get(card.id);
    if (!list) continue;
    const again = list.filter((r) => r === 1).length;
    const recovered = list.length >= 3 && list.slice(-3).every((r) => r > 1);
    if (again >= HARD_AGAIN && !recovered) out.push({ card, again });
  }
  return out.sort((a, b) => b.again - a.again);
}

// ---------- Practice tab ----------

export async function renderPractice(view) {
  const [cards, reviews, collections] = await Promise.all([getAll('cards'), getAll('reviews'), getAll('collections')]);
  const studiedNouns = cards.filter((c) => studied(c) && nounOf(c)).length;
  const hard = hardWords(cards, reviews).length;
  const arts = '<span class="arts" aria-hidden="true"><i class="der">der</i><i class="die">die</i><i class="das">das</i></span>';

  view.innerHTML = `
    <header class="top"><h1>Practice</h1></header>
    ${studiedNouns ? `
      <a class="practice-tile" href="#/quiz/studied/all">
        ${arts}
        <strong>Article quiz</strong>
        <span>${Math.min(QUIZ_LENGTH, studiedNouns)} of the ${studiedNouns} nouns you have studied</span>
      </a>` : `
      <div class="practice-tile off">
        ${arts}
        <strong>Article quiz</strong>
        <span>Study some words first, or pick a book below.</span>
      </div>`}
    <h2 class="list-title">Article quiz for a whole book</h2>
    <div class="book-chips">
      ${collections.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map((c) => {
        const { level, title } = splitLevel(c.name);
        return `<a href="#/quiz/book/${encodeURIComponent(c.id)}"><b>${esc(level)}</b> ${esc(title)}</a>`;
      }).join('')}
    </div>
    <a class="practice-tile" href="#/hard">
      <span class="hard-count">${hard}</span>
      <strong>Hard words</strong>
      <span>${hard ? `${hard === 1 ? 'word' : 'words'} you keep forgetting` : 'Words you forget 3 times will show up here'}</span>
    </a>`;
}

// ---------- Article quiz ----------

async function quizPool(kind, id) {
  if (kind === 'deck') {
    const deck = await get('decks', id);
    return deck && { name: deck.name, cards: await getAll('cards', 'deckId', id) };
  }
  if (kind === 'book') {
    const col = await get('collections', id);
    return col && { name: col.name, cards: await getAll('cards', 'collectionId', id) };
  }
  return { name: 'Words you have studied', cards: (await getAll('cards')).filter(studied) };
}

// Words you got wrong most (and haven't seen for longest) come first.
function pickQuiz(cards) {
  const score = (c) => (c.art?.wrong ?? 0) - (c.art?.right ?? 0);
  return shuffle(cards.filter(nounOf))
    .sort((a, b) => score(b) - score(a) || (a.art?.last ?? 0) - (b.art?.last ?? 0))
    .slice(0, QUIZ_LENGTH);
}

export async function renderQuiz(view, kind, id, onlyCards) {
  const pool = await quizPool(kind, id);
  if (!pool) return void (location.hash = '#/practice');
  const settings = await getSettings();
  const items = onlyCards ?? pickQuiz(pool.cards);
  if (!items.length) {
    view.innerHTML = `
      <header class="top sub"><a href="#/practice" class="back" aria-label="Back to practice"></a><h1>Article quiz</h1></header>
      <div class="empty"><h2>No nouns here</h2><p>This set has no words with der, die or das.</p></div>`;
    return;
  }

  let index = 0;
  let answered = false;
  const mistakes = [];

  view.innerHTML = `
    <div class="study quiz">
      <header class="study-top">
        <a href="#/practice" class="icon-btn close" aria-label="End quiz"></a>
        <div class="study-title">
          <span class="name">Article quiz</span>
          <span class="dir">${esc(pool.name)}</span>
        </div>
        <span class="quiz-pos"></span>
      </header>
      <div class="quiz-stage" aria-live="polite"></div>
      <footer class="answer-bar quiz-bar"></footer>
    </div>`;
  const root = view.querySelector('.quiz');
  const stage = root.querySelector('.quiz-stage');
  const bar = root.querySelector('.quiz-bar');

  function show() {
    const card = items[index];
    const { word } = nounOf(card);
    answered = false;
    root.querySelector('.quiz-pos').textContent = `${index + 1} / ${items.length}`;
    stage.innerHTML = `
      <p class="quiz-word" lang="de"><span class="art-slot">___</span> ${esc(word)}</p>
      <p class="quiz-hint" dir="auto">${esc(card.preview)}</p>`;
    bar.innerHTML = `<div class="art-btns">${ARTICLES.map((a) =>
      `<button type="button" class="art-btn ${a}" data-art="${a}" lang="de">${a}</button>`).join('')}</div>`;
    bar.querySelectorAll('.art-btn').forEach((b) => (b.onclick = () => answer(b.dataset.art)));
  }

  async function answer(choice) {
    if (answered) return;
    answered = true;
    const card = items[index];
    const { article, word } = nounOf(card);
    const right = choice === article;
    const art = card.art ?? { right: 0, wrong: 0 };
    const updated = { ...card, art: { right: art.right + (right ? 1 : 0), wrong: art.wrong + (right ? 0 : 1), last: Date.now() } };
    items[index] = updated;
    put('cards', updated);
    if (!right) mistakes.push(updated);

    const slot = stage.querySelector('.art-slot');
    slot.textContent = article;
    slot.className = `art-slot filled ${article}`;
    bar.querySelectorAll('.art-btn').forEach((b) => {
      b.disabled = true;
      if (b.dataset.art === article) b.classList.add('right');
      else if (b.dataset.art === choice) b.classList.add('wrong');
    });
    if (settings.autoSpeak) speak({ text: `${article} ${word}`, lang: 'de-DE' });

    if (right) {
      setTimeout(advance, 900);
    } else {
      bar.insertAdjacentHTML('beforeend', '<button type="button" class="primary next-btn">Next</button>');
      bar.querySelector('.next-btn').onclick = advance;
      bar.querySelector('.next-btn').focus();
    }
  }

  function advance() {
    if (!document.body.contains(root)) return;
    index++;
    if (index < items.length) show();
    else finish();
  }

  function finish() {
    const score = items.length - mistakes.length;
    root.querySelector('.quiz-pos').textContent = '';
    stage.innerHTML = `
      <div class="done">
        <h2>${score} of ${items.length} right</h2>
        ${mistakes.length ? `
          <p>Worth another look:</p>
          <ul class="mistakes">
            ${mistakes.map((c) => {
              const { article, word } = nounOf(c);
              return `<li><span lang="de"><b class="${article}">${article}</b> ${esc(word)}</span><span dir="auto">${esc(c.preview)}</span></li>`;
            }).join('')}
          </ul>` : '<p>Every article right. Nice work.</p>'}
      </div>`;
    bar.innerHTML = `
      <div class="finish-btns">
        ${mistakes.length ? '<button type="button" class="ghost retry">Quiz the mistakes</button>' : '<button type="button" class="ghost retry">New quiz</button>'}
        <a href="#/practice" class="primary">Done</a>
      </div>`;
    bar.querySelector('.retry').onclick = () => renderQuiz(view, kind, id, mistakes.length ? shuffle([...mistakes]) : undefined);
  }

  const onKey = (e) => {
    if (!document.body.contains(root)) return document.removeEventListener('keydown', onKey);
    if (/^[1-3]$/.test(e.key) && !answered) answer(ARTICLES[Number(e.key) - 1]);
    else if (e.key === 'Enter' && answered) bar.querySelector('.next-btn')?.click();
  };
  document.addEventListener('keydown', onKey);

  show();
}

// ---------- Hard words ----------

export async function renderHard(view) {
  const [cards, reviews, collections] = await Promise.all([getAll('cards'), getAll('reviews'), getAll('collections')]);
  const hard = hardWords(cards, reviews);
  const cssById = new Map(collections.map((c) => [c.id, c.css]));
  const cssFor = (card) => cssById.get(card.collectionId)?.[card.mid] ?? '';

  view.innerHTML = `
    <header class="top sub">
      <a href="#/practice" class="back" aria-label="Back to practice"></a>
      <div>
        <h1>Hard words</h1>
        <p class="meta">${hard.length} ${hard.length === 1 ? 'word' : 'words'} you forgot 3 or more times</p>
      </div>
    </header>
    ${hard.length ? `
      <ol class="card-list">
        ${hard.map(({ card, again }, i) => `
          <li><button type="button" data-index="${i}">
            <span class="fa" dir="auto">${esc(card.preview)}</span>
            <span class="de" dir="auto">${esc(card.answerPreview)}</span>
            <span class="forgot">Forgot ${again} times</span>
          </button></li>`).join('')}
      </ol>
      <div class="dock"><button type="button" class="primary practice-hard">Practice these</button></div>` : `
      <div class="empty">
        <h2>No hard words yet</h2>
        <p>Words you forget 3 times show up here. Once you get one right 3 times in a row, it leaves the list.</p>
      </div>`}`;

  const list = hard.map((h) => h.card);
  view.querySelector('.card-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-index]');
    if (btn) openViewer(list, Number(btn.dataset.index), cssFor);
  });
  const practice = view.querySelector('.practice-hard');
  if (practice) practice.onclick = () => openViewer(shuffle([...list]), 0, cssFor);
}
