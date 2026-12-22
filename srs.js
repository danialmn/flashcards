// Spaced repetition: a simplified version of Anki's SM-2 scheduler.
// Each card keeps separate progress per direction: card.fwd and card.rev.

const MIN = 60_000;
export const DAY = 86_400_000;
const LEARN_STEPS = [1, 10]; // minutes
const RELEARN_STEPS = [10];
const LEARN_AHEAD = 20 * MIN;
// A study day starts at 4 am, so late-night sessions count for the same day (as in Anki).
const ROLLOVER_HOUR = 4;

export const RATINGS = ['Again', 'Hard', 'Good', 'Easy'];

export function dayStart(ts = Date.now()) {
  const d = new Date(ts - ROLLOVER_HOUR * 3_600_000);
  d.setHours(ROLLOVER_HOUR, 0, 0, 0);
  return d.getTime();
}

export const dayKey = (ts = Date.now()) => new Date(dayStart(ts)).toLocaleDateString('sv');

export const progressOf = (card, dir) => card[dir] ?? { state: 'new' };

export const isLearned = (card) => ['fwd', 'rev'].some((d) => progressOf(card, d).state === 'review');

export function status(p, now = Date.now()) {
  if (p.state === 'new') return 'new';
  if (p.state === 'review') return p.due <= now ? 'review' : 'later';
  return p.due < dayStart(now) + DAY ? 'learning' : 'later';
}

// Returns the new progress for a card after answering with rating 1–4.
export function schedule(prev, rating, now = Date.now()) {
  const p = { ease: 2.5, ivl: 0, lapses: 0, step: 0, ...prev, reps: (prev.reps ?? 0) + 1, last: now };
  const inDays = (days) => dayStart(now) + days * DAY;
  const graduate = (ivl) => Object.assign(p, { state: 'review', step: 0, ivl, due: inDays(ivl) });

  if (p.state === 'new') Object.assign(p, { state: 'learning', step: 0 });

  if (p.state === 'learning' || p.state === 'relearning') {
    const steps = p.state === 'learning' ? LEARN_STEPS : RELEARN_STEPS;
    const relearn = p.state === 'relearning';
    if (rating === 1) {
      p.step = 0;
      p.due = now + steps[0] * MIN;
    } else if (rating === 2) {
      const next = steps[p.step + 1];
      p.due = now + (next ? (steps[p.step] + next) / 2 : steps[p.step] * 1.5) * MIN;
    } else if (rating === 3) {
      if (p.step + 1 < steps.length) {
        p.step++;
        p.due = now + steps[p.step] * MIN;
      } else {
        graduate(relearn ? Math.max(1, p.ivl) : 1);
      }
    } else {
      graduate(relearn ? Math.max(1, p.ivl) + 1 : 4);
    }
    return p;
  }

  // Review card.
  const ivl = p.ivl;
  if (rating === 1) {
    Object.assign(p, { state: 'relearning', step: 0, ivl: 1, lapses: p.lapses + 1,
      ease: Math.max(1.3, p.ease - 0.2), due: now + RELEARN_STEPS[0] * MIN });
    return p;
  }
  if (rating === 2) {
    p.ease = Math.max(1.3, p.ease - 0.15);
    return graduate(Math.max(ivl + 1, Math.round(ivl * 1.2)));
  }
  if (rating === 3) return graduate(Math.max(ivl + 1, Math.round(ivl * p.ease)));
  p.ease += 0.15;
  return graduate(Math.max(ivl + 1, Math.round(ivl * p.ease * 1.3)));
}

// Short label for when the card comes back, shown under each rating button.
export function nextLabel(prev, rating, now = Date.now()) {
  const p = schedule(prev, rating, now);
  if (p.state === 'review') return formatDays(p.ivl);
  const mins = Math.round((p.due - now) / MIN);
  return mins < 60 ? `${mins} min` : `${Math.round(mins / 60)} h`;
}

export function formatDays(days) {
  if (days < 30) return `${days} d`;
  if (days < 365) return `${Math.round(days / 30)} mo`;
  return `${(days / 365).toFixed(1)} y`;
}

// Picks the next card: due learning cards first, then reviews and new cards mixed,
// then learning cards that are due within 20 minutes so you are not left waiting.
export function pickNext(cards, dir, newLeft, now = Date.now(), alternate = false) {
  const learning = [];
  const review = [];
  const fresh = [];
  for (const c of cards) {
    const p = progressOf(c, dir);
    const s = status(p, now);
    if (s === 'learning') learning.push([c, p]);
    else if (s === 'review') review.push([c, p]);
    else if (s === 'new') fresh.push([c, p]);
  }
  learning.sort((a, b) => a[1].due - b[1].due);
  review.sort((a, b) => a[1].due - b[1].due);
  fresh.sort((a, b) => a[0].order - b[0].order);

  const counts = { new: Math.min(newLeft, fresh.length), learning: learning.length, review: review.length,
    freshTotal: fresh.length };
  const dueLearning = learning.find(([, p]) => p.due <= now);
  let next = dueLearning?.[0];
  if (!next) {
    const canNew = counts.new > 0;
    if (review.length && canNew) next = alternate ? fresh[0][0] : review[0][0];
    else if (review.length) next = review[0][0];
    else if (canNew) next = fresh[0][0];
  }
  if (!next && learning[0] && learning[0][1].due <= now + LEARN_AHEAD) next = learning[0][0];
  return { card: next ?? null, counts, laterToday: learning.filter(([, p]) => p.due > now + LEARN_AHEAD) };
}
