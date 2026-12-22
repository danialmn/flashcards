// Renders a card (with its deck's own CSS) inside a shadow root, plus the browse viewer.

// Extra rules applied on top of each deck's own CSS inside the card.
const CARD_OVERRIDES = `
  :host { display: block; }
  .card { background: transparent !important; color: var(--ink) !important; padding: 0 !important;
    font-family: Figtree, system-ui, sans-serif; }
  [dir=rtl], [dir=rtl] * { font-family: Vazirmatn, system-ui, sans-serif; }
  .footer { display: none; }
  hr#answer { border: 0; border-top: 1px dashed currentColor; opacity: .25; margin: 22px 0; }
  .tts-btn { display: inline-grid; place-items: center; width: 52px; height: 52px; border-radius: 50%;
    border: 0; background: var(--accent); color: var(--on-accent); cursor: pointer; vertical-align: middle; }
  .tts-btn::before { content: ""; width: 0; height: 0; margin-left: 4px;
    border-style: solid; border-width: 9px 0 9px 15px; border-color: transparent transparent transparent currentColor; }
  .tts-btn:focus-visible { outline: 3px solid var(--focus); outline-offset: 3px; }
  .pronLabel { border: 0 !important; background: none !important; color: var(--muted) !important; padding: 0 !important; }
  .nightMode [class$="Box"] { color: inherit !important; }
  .nightMode .infoBox { background: rgb(255 255 255 / .06) !important; }
  .nightMode .meaningBox { background: rgb(79 134 198 / .16) !important; }
  .nightMode .oppositeBox { background: rgb(208 107 82 / .16) !important; }
  .nightMode .registerBox, .nightMode .chunkBox { background: rgb(126 87 194 / .16) !important; }
  .nightMode .achtungBox { background: rgb(249 168 37 / .14) !important; }
  .nightMode .typeBadge { background: rgb(255 255 255 / .12) !important; color: inherit !important; }
`;

const isDark = () => matchMedia('(prefers-color-scheme: dark)').matches;

export function mountCard(host, html, css, tts) {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${css}${CARD_OVERRIDES}</style>
    <div class="${isDark() ? 'nightMode night_mode' : ''}"><div class="card">${html}</div></div>`;
  // ShadowRoot has no onclick property, so bind one listener per root and swap the data.
  root.tts = tts;
  if (!root.ttsBound) {
    root.ttsBound = true;
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('.tts-btn');
      if (!btn) return;
      e.stopPropagation();
      speak(root.tts[Number(btn.dataset.tts)]);
    });
  }
}

export function speak(item) {
  if (!item || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(item.text);
  u.lang = item.lang;
  speechSynthesis.speak(u);
}

// Question/answer HTML for a direction. "rev" shows the deck's back side as the question.
export function faces(card, dir) {
  if (dir === 'fwd') return { q: card.q, qTts: card.qTts, a: card.a, aTts: card.aTts };
  const [front, back] = card.a.split(/<hr id=["']?answer["']?\s*\/?>/i);
  if (back === undefined) return { q: card.a, qTts: card.aTts, a: card.a, aTts: card.aTts };
  return { q: back, qTts: card.aTts, a: `${back}<hr id=answer>${front}`, aTts: card.aTts };
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });

export function directionLabels(card) {
  const front = card && /[؀-ۿ]/.test(card.preview) ? 'Persian' : 'Front';
  const lang = card?.aTts?.[0]?.lang;
  const back = lang ? languageNames.of(lang.split('-')[0]) : 'Back';
  return { fwd: `${front} → ${back}`, rev: `${back} → ${front}` };
}

// Full-screen browser for a list of cards (no scheduling). cssFor(card) returns the deck CSS.
export function openViewer(cards, start, cssFor) {
  let index = start;
  let flipped = false;
  const dlg = document.createElement('dialog');
  dlg.className = 'viewer';
  dlg.innerHTML = `
    <header>
      <button type="button" class="icon-btn close" aria-label="Close"></button>
      <span class="pos"></span>
    </header>
    <div class="stage"><div class="face"></div></div>
    <footer>
      <button type="button" class="icon-btn prev" aria-label="Previous card"></button>
      <button type="button" class="primary flip" autofocus></button>
      <button type="button" class="icon-btn next" aria-label="Next card"></button>
    </footer>`;
  document.body.append(dlg);
  const face = dlg.querySelector('.face');

  const show = () => {
    const c = cards[index];
    mountCard(face, flipped ? c.a : c.q, cssFor(c), flipped ? c.aTts : c.qTts);
    dlg.querySelector('.pos').textContent = `${index + 1} of ${cards.length}`;
    dlg.querySelector('.flip').textContent = flipped ? 'Show question' : 'Show answer';
    dlg.querySelector('.prev').disabled = index === 0;
    dlg.querySelector('.next').disabled = index === cards.length - 1;
    dlg.querySelector('.stage').scrollTop = 0;
  };
  const go = (step) => {
    const next = index + step;
    if (next < 0 || next >= cards.length) return;
    index = next;
    flipped = false;
    show();
  };
  const flip = () => { flipped = !flipped; show(); };

  dlg.querySelector('.close').onclick = () => dlg.close();
  dlg.querySelector('.prev').onclick = () => go(-1);
  dlg.querySelector('.next').onclick = () => go(1);
  dlg.querySelector('.flip').onclick = flip;
  face.onclick = flip;
  dlg.addEventListener('close', () => { speechSynthesis?.cancel(); dlg.remove(); });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === ' ' && e.target === dlg) { e.preventDefault(); flip(); }
  });

  let touchX = null;
  face.addEventListener('touchstart', (e) => (touchX = e.touches[0].clientX), { passive: true });
  face.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 60) { e.preventDefault(); go(dx < 0 ? 1 : -1); }
  });

  show();
  dlg.showModal();
}
