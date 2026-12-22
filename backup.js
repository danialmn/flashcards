// One-file backup of everything (decks, cards, progress, history, settings), gzip-compressed.
import { getAll, replaceAll, saveSettings } from './db.js';
import { dayKey } from './srs.js';

const STORES = ['collections', 'decks', 'cards', 'reviews', 'settings'];
const FORMAT = 'kartei-backup';

const gzip = (blob) => new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
const gunzip = (blob) => new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();

// Opens the share sheet on iPhone (choose "Save to Files" → iCloud Drive); downloads elsewhere.
export async function saveBackup() {
  const data = { format: FORMAT, version: 1, createdAt: Date.now() };
  for (const s of STORES) data[s] = await getAll(s);
  const name = `kartei-backup-${dayKey()}.kartei`;
  const file = new File([await gzip(new Blob([JSON.stringify(data)]))], name, { type: 'application/octet-stream' });

  let shared = false;
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Kartei backup' });
      shared = true;
    } catch (err) {
      if (err.name === 'AbortError') return false;
      // NotAllowedError etc.: fall back to a normal download.
    }
  }
  if (!shared) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }
  await saveSettings({ lastBackup: Date.now() });
  return true;
}

export async function readBackup(file) {
  let text;
  try {
    text = await gunzip(file);
  } catch {
    text = await file.text();
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (data?.format !== FORMAT) throw new Error(`${file.name} is not a Kartei backup.`);
  return data;
}

export async function restoreBackup(data) {
  await replaceAll(Object.fromEntries(STORES.map((s) => [s, data[s] ?? []])));
  await saveSettings({ lastBackup: data.createdAt });
}
