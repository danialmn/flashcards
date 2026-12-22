// Progress screen: headline numbers, activity calendar, upcoming reviews, progress per book.
import { getAll } from './db.js';
import { progressOf, dayKey, dayStart, DAY } from './srs.js';
import { esc, splitLevel } from './ui.js';

const WEEKS = 18;
const FORECAST_DAYS = 14;
const fmtDay = (ts) => new Date(ts).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

export async function renderStats(view) {
  const [cards, reviews, collections] = await Promise.all([getAll('cards'), getAll('reviews'), getAll('collections')]);
  const now = Date.now();
  const today = dayStart(now);

  // Reviews per study day.
  const perDay = new Map();
  for (const r of reviews) perDay.set(dayKey(r.ts), (perDay.get(dayKey(r.ts)) ?? 0) + 1);

  // Streak: consecutive days with at least one review, counting today only once it has one.
  let streak = 0;
  for (let d = perDay.has(dayKey(today)) ? today : today - DAY; perDay.has(dayKey(d)); d -= DAY) streak++;

  const learned = cards.filter((c) => ['fwd', 'rev'].some((d) => progressOf(c, d).state === 'review')).length;
  const recent = reviews.filter((r) => r.ts >= today - 29 * DAY);
  const accuracy = recent.length ? Math.round((recent.filter((r) => r.rating > 1).length / recent.length) * 100) : null;
  const minutesToday = Math.round(reviews.filter((r) => r.ts >= today).reduce((n, r) => n + Math.min(r.ms ?? 0, 60_000), 0) / 60_000);

  view.innerHTML = `
    <header class="top"><h1>Progress</h1></header>
    <section class="tiles">
      <div class="tile"><b>${streak}</b><span>${streak === 1 ? 'day' : 'days'} in a row</span></div>
      <div class="tile"><b>${learned}</b><span>words learned</span></div>
      <div class="tile"><b>${accuracy ?? '–'}${accuracy === null ? '' : '%'}</b><span>remembered, last 30 days</span></div>
      <div class="tile"><b>${minutesToday}</b><span>minutes today</span></div>
    </section>
    ${reviews.length ? '' : '<p class="hint stats-hint">Study a few cards and your progress will show up here.</p>'}
    ${activityChart(perDay, today)}
    ${forecastChart(cards, now, today)}
    ${booksChart(cards, collections)}`;

  // Tap or hover a mark to read its value in the caption under the chart.
  view.querySelectorAll('.chart').forEach((chart) => {
    const caption = chart.querySelector('.caption');
    const initial = caption.textContent;
    const show = (e) => {
      const mark = e.target.closest('[data-tip]');
      chart.querySelectorAll('.active').forEach((m) => m.classList.remove('active'));
      if (!mark) return void (caption.textContent = initial);
      mark.classList.add('active');
      caption.textContent = mark.dataset.tip;
    };
    chart.addEventListener('click', show);
    chart.addEventListener('pointerover', (e) => e.pointerType === 'mouse' && show(e));
  });
}

function activityChart(perDay, today) {
  // Columns are weeks (Monday first), the last column is the current week.
  const dow = (new Date(today).getDay() + 6) % 7;
  const start = today - (dow + (WEEKS - 1) * 7) * DAY;
  const max = Math.max(1, ...perDay.values());
  const level = (n) => (n === 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4)));
  let cells = '';
  let total = 0;
  for (let i = 0; i < WEEKS * 7; i++) {
    const ts = start + i * DAY;
    if (ts > today) { cells += '<span class="cell future"></span>'; continue; }
    const n = perDay.get(dayKey(ts)) ?? 0;
    total += n;
    const tip = `${fmtDay(ts)}: ${n} ${n === 1 ? 'card' : 'cards'}`;
    cells += `<button type="button" class="cell l${level(n)}" data-tip="${tip}" aria-label="${tip}"></button>`;
  }
  return `
    <section class="chart">
      <h2>Activity</h2>
      <div class="heatmap" style="--weeks:${WEEKS}">${cells}</div>
      <div class="chart-foot">
        <p class="caption">${total} cards in the last ${WEEKS} weeks. Tap a day for details.</p>
        <span class="scale" aria-hidden="true">Less <i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i> More</span>
      </div>
    </section>`;
}

function forecastChart(cards, now, today) {
  const counts = new Array(FORECAST_DAYS).fill(0);
  for (const c of cards) for (const d of ['fwd', 'rev']) {
    const p = progressOf(c, d);
    if (p.state === 'new') continue;
    const day = p.due <= now ? 0 : Math.floor((dayStart(p.due) - today) / DAY);
    if (day < FORECAST_DAYS) counts[day]++;
  }
  const max = Math.max(1, ...counts);
  const label = (i) => new Date(today + i * DAY).toLocaleDateString('en-GB', { weekday: 'narrow' });
  const peak = counts.indexOf(max);
  const bars = counts.map((n, i) => {
    const day = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : fmtDay(today + i * DAY);
    const tip = `${day}: ${n} ${n === 1 ? 'review' : 'reviews'}`;
    return `
      <button type="button" class="col${i === 0 ? ' today' : ''}" data-tip="${tip}" aria-label="${tip}">
        <span class="val">${(i === 0 || i === peak) && n ? n : ''}</span>
        <span class="bar-fill" style="height:${n ? Math.max(4, (n / max) * 100) : 0}%"></span>
        <span class="day">${label(i)}</span>
      </button>`;
  }).join('');
  const week = counts.slice(0, 7).reduce((a, b) => a + b, 0);
  return `
    <section class="chart">
      <h2>Coming up</h2>
      <div class="forecast">${bars}</div>
      <p class="caption">${counts[0]} reviews today (first bar), ${week} in the next 7 days.</p>
    </section>`;
}

function booksChart(cards, collections) {
  if (!collections.length) return '';
  const rows = collections
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map((col) => {
      const cc = cards.filter((c) => c.collectionId === col.id);
      let learned = 0;
      let learning = 0;
      for (const c of cc) {
        const states = ['fwd', 'rev'].map((d) => progressOf(c, d).state);
        if (states.includes('review')) learned++;
        else if (states.some((s) => s !== 'new')) learning++;
      }
      const pct = (n) => (n / cc.length) * 100;
      const { level, title } = splitLevel(col.name);
      const tip = `${col.name}: ${learned} learned, ${learning} learning, ${cc.length - learned - learning} not started`;
      return `
        <button type="button" class="book-row" data-tip="${esc(tip)}" aria-label="${esc(tip)}">
          <span class="book-name"><b>${esc(level)}</b> ${esc(title)}</span>
          <span class="book-pct">${Math.round(pct(learned))}%</span>
          <span class="stack">
            ${learned ? `<span class="seg learned" style="width:${pct(learned)}%"></span>` : ''}
            ${learning ? `<span class="seg learning" style="width:${pct(learning)}%"></span>` : ''}
          </span>
        </button>`;
    }).join('');
  return `
    <section class="chart">
      <h2>Books</h2>
      <div class="legend">
        <span><i class="seg learned"></i>Learned</span>
        <span><i class="seg learning"></i>Learning</span>
        <span><i class="seg rest"></i>Not started</span>
      </div>
      <div class="books">${rows}</div>
      <p class="caption">A word counts as learned once it reaches review in either direction.</p>
    </section>`;
}
