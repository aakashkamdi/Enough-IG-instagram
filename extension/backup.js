// Drafts, saved text, ideas, topics and hidden people as one file. Saved logins are never part of it.
const JPEG = 'data:image/jpeg;base64,';

function saveFile(text, type, name) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function saveBackup() {
  const library = await ask({ do: 'library' });
  const full = library && await Promise.all(library.drafts.map(d => ask({ do: 'draft', id: d.id }))); // one message each, since Chrome caps message size
  if (!full || full.includes(null)) { note = 'The backup couldn’t be made. Reload the page and try again.'; return render(); }
  saveFile(JSON.stringify({ enough: 1, drafts: full, templates: library.templates, ideas: library.ideas, topics: state.topics, people: state.people }), 'application/json', `enough-backup-${new Date().toISOString().slice(0, 10)}.json`);
}

// The file could come from anywhere, so only known fields in the expected shape get through.
const list = x => Array.isArray(x) ? x : [];
const isJpeg = src => { try { return src.startsWith(JPEG) && Boolean(atob(src.slice(JPEG.length))); } catch { return false; } };
const between = n => Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;
const cleanLook = look => look && Object.fromEntries(Object.entries(LOOKS).map(([key, [, min, max]]) => [key, Number.isFinite(look[key]) ? Math.min(max, Math.max(min, look[key])) : 1]));
const cleanDraft = d => ({
  id: d.id, account: typeof d.account === 'string' ? d.account : null, caption: String(d.caption ?? '').slice(0, CAPTION_MAX),
  ratio: Object.hasOwn(RATIOS, d.ratio) ? d.ratio : 'Original', fit: d.fit === true, at: Number.isFinite(d.at) ? d.at : null,
  thumb: isJpeg(d.thumb) ? d.thumb : '',
  media: list(d.media).filter(m => isJpeg(m?.src) && m.w > 0 && m.h > 0).slice(0, MEDIA_MAX).map(m => ({ src: m.src, w: +m.w, h: +m.h, x: between(m.x), y: between(m.y), alt: typeof m.alt === 'string' ? m.alt.slice(0, ALT_MAX) : '', look: cleanLook(m.look) || undefined })),
});

// Adds what is missing and never replaces what is already here.
async function restoreBackup(file) {
  const say = text => { note = text; render(); };
  const data = await file.text().then(JSON.parse).catch(() => null);
  if (data?.enough !== 1) return say('That file isn’t an Enough backup.');
  const library = await ask({ do: 'library' });
  if (!library) return say('Nothing was restored. Reload the page and try again.');
  const have = new Set(library.drafts.map(d => d.id)), results = [];
  for (const d of list(data.drafts)) {
    if (typeof d?.id !== 'string' || !/^[\w-]{1,64}$/.test(d.id) || have.has(d.id)) continue;
    have.add(d.id);
    results.push(await ask({ do: 'saveDraft', draft: cleanDraft(d) }));
  }
  const texts = list(data.templates).filter(t => typeof t === 'string' && t).map(t => t.slice(0, CAPTION_MAX));
  results.push(await ask({ do: 'templates', templates: [...new Set([...library.templates, ...texts])] }));
  results.push(await ask({ do: 'ideas', ideas: cleanIdeas([...library.ideas, ...list(data.ideas).filter(t => typeof t === 'string')]) }));
  const topics = new Map([...state.topics, ...list(data.topics).filter(t => typeof t === 'string' && t.trim()).map(t => t.trim().slice(0, 60))].reverse().map(t => [t.toLowerCase(), t]));
  results.push(await ask({ do: 'topics', topics: [...topics.values()].reverse() }));
  const hidden = new Set(hiddenNames()), added = [];
  for (const p of list(data.people)) {
    const name = String(p?.name).toLowerCase();
    if (!p?.name || !NAME.test(name) || hidden.has(name)) continue;
    hidden.add(name);
    added.push({ name, done: Object.fromEntries(Object.entries(p.done || {}).filter(([, v]) => v === 'Blocked' || v === 'Restricted')) });
  }
  const next = await ask({ do: 'people', people: [...state.people, ...added] });
  results.push(next);
  if (next) state = next;
  await refreshDrafts();
  say(results.every(Boolean) ? 'Backup restored. Drafts show up under the account they were made for.' : 'Some of the backup couldn’t be restored. You can safely try the same file again.');
}

function backupButtons() {
  const picker = el('input', { type: 'file', accept: '.json,application/json', hidden: true, ariaLabel: 'Backup file', onchange: () => picker.files[0] && restoreBackup(picker.files[0]) });
  return el('section', {}, el('h2', { textContent: 'Backup' }), el('div', { className: 'links' },
    el('button', { textContent: 'Save a backup file', onclick: saveBackup }),
    el('button', { textContent: 'Restore from a file', onclick: () => picker.click() })), picker,
  el('p', { className: 'hint', textContent: 'Has your drafts, saved text, ideas, topics and hidden people. Never your logins.' }));
}
