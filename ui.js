// Shared UI helpers.
const toastEl = document.getElementById('toast');

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function toast(message, ms = 4000) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toast.t);
  if (ms) toast.t = setTimeout(() => toastEl.classList.remove('show'), ms);
}

export function splitLevel(name) {
  const m = name.match(/\b([ABC][12](?:\.\d|plus|\+)?)(?!\w)/i);
  if (!m) return { level: name.slice(0, 2), title: name };
  return { level: m[1].replace(/plus/i, '+'), title: name.replace(m[0], '').trim() || name };
}

const TABS = [
  ['#/', 'Learn', '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z"/><path d="M13 4h5.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H13z"/>'],
  ['#/practice', 'Practice', '<path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z"/>'],
  ['#/stats', 'Progress', '<path d="M5 20V11"/><path d="M12 20V4"/><path d="M19 20v-6"/>'],
];

export function tabBar(active) {
  return `<nav class="tabs" aria-label="Main">${TABS.map(([href, label, icon]) => `
    <a href="${href}" ${href === active ? 'aria-current="page"' : ''}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>
      <span>${label}</span>
    </a>`).join('')}</nav>`;
}

// localStorage is only for small UI conveniences; it can be unavailable in private mode.
export function localGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
export function localSet(key, value) { try { localStorage.setItem(key, value); } catch {} }
