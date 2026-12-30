// The composer: prepare media and caption here, then hand both to Instagram's own upload window. You press Share.
const RATIOS = { Original: 0, Square: 1, Portrait: 4 / 5, Tall: 3 / 4, Landscape: 1.91 };
const CAPTION_MAX = 2200, MEDIA_MAX = 10, ALT_MAX = 1000, SLIDE_MAX = 280;
const TAGS_MAX = 5; // Instagram is bringing this in account by account, so it's a hint and never blocks
const LOOKS = { light: ['Light', 0.5, 1.5], contrast: ['Contrast', 0.5, 1.5], colour: ['Colour', 0, 2] }; // 1 leaves the photo as it is
let composer = null, drafts = [], templates = [], ideas = [];

const refreshDrafts = async () => { ({ drafts, templates, ideas } = await ask({ do: 'library' }) ?? { drafts, templates, ideas }); render(); };

const toDataUrl = blob => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => no(r.error);
  r.readAsDataURL(blob);
});

const draw = (bitmap, width, height, place) => {
  const canvas = new OffscreenCanvas(Math.round(width), Math.round(height)), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, ...place);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.93 });
};

const filterOf = look => look ? `brightness(${look.light}) contrast(${look.contrast}) saturate(${look.colour})` : '';
// The same sums as the CSS filter in the preview. WebKit, so the Mac app, has no filters on a canvas.
function toned(bitmap, look) {
  if (!look) return bitmap;
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height), d = image.data, s = look.colour;
  const tone = Uint8ClampedArray.from({ length: 256 }, (_, v) => (Math.min(255, v * look.light) - 127.5) * look.contrast + 127.5);
  for (let i = 0; i < d.length; i += 4) {
    const r = tone[d[i]], g = tone[d[i + 1]], b = tone[d[i + 2]], grey = (0.213 * r + 0.715 * g + 0.072 * b) * (1 - s);
    d[i] = grey + r * s; d[i + 1] = grey + g * s; d[i + 2] = grey + b * s;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

// Words as a picture, as large as they fit. Chinese and Japanese can break after any character.
async function textSlide(text, ratio, dark) {
  const w = 1080, h = Math.round(w / ratio), room = w - 200, canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext('2d');
  let size = 128, lines;
  for (; ; size -= 4) {
    ctx.font = `700 ${size}px -apple-system, system-ui, sans-serif`;
    let fits = true;
    lines = text.split('\n').flatMap(paragraph => {
      const rows = [''];
      for (const word of paragraph.split(/(?<=[\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/u)) {
        if (rows.at(-1) && ctx.measureText((rows.at(-1) + word).trimEnd()).width > room) rows.push('');
        rows[rows.length - 1] += word;
        if (ctx.measureText(rows.at(-1).trimEnd()).width > room) fits = false;
      }
      return rows;
    });
    if (size <= 20 || (fits && lines.length * size * 1.25 <= h - 200)) break;
  }
  ctx.fillStyle = dark ? '#111' : '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = dark ? '#fff' : '#111'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  lines.forEach((line, i) => ctx.fillText(line.trimEnd(), w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.25, room));
  return photo(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.93 }), w, h, text);
}

// Instagram never shows more than 1440 pixels across, so shrink first. It also keeps drafts small.
async function readMedia(file) {
  if (file.type.startsWith('video/')) return { video: true, blob: file, url: URL.createObjectURL(file), x: 0.5, y: 0.5 };
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1440 / Math.min(bitmap.width, bitmap.height));
  const w = bitmap.width * scale, h = bitmap.height * scale;
  return photo(await draw(bitmap, w, h, [0, 0, w, h]), w, h);
}

// Chrome's own AI. It runs on this computer, so no photo leaves it. The Mac app's WebKit doesn't have it.
const SEES = { expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
const canDescribe = async () => typeof LanguageModel === 'undefined' ? 'unavailable' : LanguageModel.availability(SEES).catch(() => 'unavailable');
async function askAI(kind, prompt, progress) {
  const session = await LanguageModel.create({ ...kind, monitor: m => m.addEventListener('downloadprogress', e => progress(Math.round(e.loaded * 100))) });
  try { return (await session.prompt(prompt)).trim(); } finally { session.destroy(); }
}
const withPhoto = (value, blob) => [{ role: 'user', content: [{ type: 'text', value }, { type: 'image', value: blob }] }];
const linesOf = text => text.split('\n').map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replaceAll('**', '').trim().replace(/^["“]|["”]$/g, '')).filter(Boolean);

const describe = async (blob, progress) => (await askAI(SEES, withPhoto('Write alt text for this photo, for someone who can’t see it. One or two plain sentences, under 200 characters. Say only what is visible, and include any text in the photo. Don’t guess who people are, or their age, race, religion or feelings. Don’t start with “Image of”. Reply with the alt text only.', blob), progress))
  .replace(/^["“]|["”]$/g, '').slice(0, ALT_MAX);

async function writeCaptions(blob, notes, posts, progress) {
  const own = bestCaptions(posts);
  return linesOf(await askAI(SEES, withPhoto(`Write three different Instagram captions for this photo. Each is one line: one or two short, plain sentences with a strong first few words. ${own ? 'Match the tone of the captions below. ' : ''}Say nothing that the photo or the notes don’t show. Don’t guess who people are. No hashtags. One caption per line, no numbering.\n\nNotes: ${notes || 'none'}\n\nTheir own captions, as examples of tone only:\n${own || 'none'}`, blob), progress)).slice(0, 3);
}

const photo = (blob, w, h, alt = '', look) => ({ blob, url: URL.createObjectURL(blob), w, h, x: 0.5, y: 0.5, alt, look: look && { ...look } });

async function rotated(m) {
  const bitmap = await createImageBitmap(m.blob), { width: w, height: h } = bitmap;
  const canvas = new OffscreenCanvas(h, w), ctx = canvas.getContext('2d');
  ctx.translate(h, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(bitmap, 0, 0);
  return [photo(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.93 }), h, w, m.alt, m.look)];
}

// One wide photo as slides that line up when you swipe.
const slidesFor = m => Math.min(3, Math.round(m.w / m.h));
async function sliced(m) {
  const bitmap = await createImageBitmap(m.blob), { width, height: h } = bitmap, n = slidesFor(m), w = Math.floor(width / n);
  return Promise.all(Array.from({ length: n }, async (_, i) => photo(await draw(bitmap, w, h, [-i * w, 0, width, h]), w, h, i ? '' : m.alt, m.look)));
}

async function finished(m, ratio, fit) {
  if (m.video || (!ratio && !m.look)) return m.blob;
  const bitmap = toned(await createImageBitmap(m.blob), m.look), { width: w, height: h } = bitmap;
  if (!ratio) return draw(bitmap, w, h, [0, 0, w, h]);
  const wide = w / h > ratio;
  const [cw, ch] = wide !== fit ? [h * ratio, h] : [w, w / ratio];
  return draw(bitmap, cw, ch, [(cw - w) * (fit ? 0.5 : m.x), (ch - h) * (fit ? 0.5 : m.y), w, h]);
}

function openComposer(draft = {}) {
  const owner = state.active; // a post belongs to the account it was started on, and can't change hands
  const c = { id: draft.id || crypto.randomUUID(), media: draft.media || [], ratio: draft.ratio || 'Original', fit: draft.fit || false, at: draft.at || null };
  let selected = 0, message = '', sent = false, dirty = false, busy = false, adjusting = false;

  const caption = el('textarea', { value: draft.caption || '', rows: 7, placeholder: draft.idea || 'Write a caption', ariaLabel: 'Caption', maxLength: CAPTION_MAX });
  const picker = el('input', { type: 'file', accept: 'image/*,video/mp4,video/quicktime', multiple: true, hidden: true, onchange: () => { addFiles([...picker.files]); picker.value = ''; } });
  const when = el('input', { type: 'datetime-local', ariaLabel: 'Remind me to post at' });
  if (c.at) when.value = new Date(c.at - new Date(c.at).getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  const chip = (text, on, onclick) => { const b = el('button', { type: 'button', className: 'chip', textContent: text, onclick }); b.setAttribute('aria-pressed', on); return b; };
  // Today's evening is left out once it has passed.
  const quick = [['Tonight, 7 pm', 0, 19], ['Tomorrow, 9 am', 1, 9], ['In a week, 9 am', 7, 9]].map(([name, days, hour]) => {
    const at = new Date(); at.setDate(at.getDate() + days); at.setHours(hour, 0, 0, 0);
    return at > Date.now() && [name, at.getTime()];
  }).filter(Boolean);
  const plan = at => { c.at = at; when.value = at ? new Date(at - new Date(at).getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : ''; dirty = true; };
  const times = el('div', { className: 'chips' }, ...quick.map(([name, at]) => chip(name, false, () => plan(at))), chip('No reminder', false, () => plan(null)));
  ask({ do: 'posts', id: owner }).then(posts => {
    const hour = insights(posts ?? []).hour?.key;
    if (hour === undefined) return;
    const at = new Date(); at.setHours(hour, 0, 0, 0); if (at <= Date.now()) at.setDate(at.getDate() + 1);
    times.prepend(chip(`Your best time, ${hourName(hour)}`, false, () => plan(at.getTime())));
  });
  when.onchange = () => { c.at = when.value ? new Date(when.value).getTime() : null; dirty = true; };

  const stage = el('div'), controls = el('div'), counter = el('span', { className: 'soft' }), saved = el('div', { className: 'chips' });
  const status = el('div', { role: 'status' }), preview = el('p', { className: 'preview' }), foot = el('div', { className: 'foot' });

  const say = text => { message = text; paint(); };

  async function addFiles(files) {
    const failed = [];
    for (const file of files) {
      if (c.media.length >= MEDIA_MAX) { failed.push(`Only ${MEDIA_MAX} photos or videos fit in one post.`); break; }
      if (!/^(image|video)\//.test(file.type)) { failed.push(`${file.name} isn’t a photo or video.`); continue; }
      try { c.media.push(await readMedia(file)); selected = c.media.length - 1; dirty = true; } catch { failed.push(`Chrome can’t open ${file.name}. Save it as JPG or PNG and try again.`); }
    }
    say(failed.join(' '));
  }

  function move(step) {
    const to = selected + step;
    if (to < 0 || to >= c.media.length) return;
    [c.media[selected], c.media[to]] = [c.media[to], c.media[selected]];
    selected = to; dirty = true; paint();
  }

  async function edit(change) {
    const m = c.media[selected], next = await change(m).catch(() => null), at = c.media.indexOf(m);
    if (!next) return say('Chrome couldn’t change this photo. It’s still as it was.');
    if (at < 0) return next.forEach(p => URL.revokeObjectURL(p.url)); // removed or already changed meanwhile
    c.media.splice(at, 1, ...next);
    URL.revokeObjectURL(m.url);
    selected = at; dirty = true; paint();
  }

  function paintStage() {
    const m = c.media[selected];
    if (!m) return stage.replaceChildren(el('button', { type: 'button', className: 'drop', onclick: () => picker.click() }, el('strong', { textContent: 'Add photos or a video' }), el('span', { textContent: 'Drop them anywhere, paste, or click to choose' })));
    const ratio = m.video ? 0 : RATIOS[c.ratio];
    const view = el(m.video ? 'video' : 'img', { src: m.url, className: 'shot', ...(m.video ? { controls: true, muted: true } : { alt: `Photo ${selected + 1} of ${c.media.length}`, draggable: false }) });
    view.style.filter = filterOf(m.look);
    if (ratio) Object.assign(view.style, { aspectRatio: String(ratio), objectFit: c.fit ? 'contain' : 'cover', objectPosition: c.fit ? '' : `${m.x * 100}% ${m.y * 100}%` });
    if (ratio && !c.fit) {
      const nudge = (dx, dy) => {
        const box = view.getBoundingClientRect(), scale = Math.max(box.width / m.w, box.height / m.h);
        const shift = (at, d, over) => over > 1 ? Math.min(1, Math.max(0, at - d / over)) : at;
        m.x = shift(m.x, dx, m.w * scale - box.width); m.y = shift(m.y, dy, m.h * scale - box.height);
        view.style.objectPosition = `${m.x * 100}% ${m.y * 100}%`; dirty = true;
      };
      view.classList.add('movable');
      view.tabIndex = 0;
      view.onpointerdown = e => view.setPointerCapture(e.pointerId);
      view.onpointermove = e => { if (view.hasPointerCapture(e.pointerId)) nudge(e.movementX, e.movementY); };
      view.onkeydown = e => {
        const step = { ArrowLeft: [10, 0], ArrowRight: [-10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key];
        if (step) { e.preventDefault(); nudge(...step); }
      };
    }
    stage.replaceChildren(el('div', { className: 'mat' }, view));
  }

  function paint() {
    paintStage();
    controls.replaceChildren(...(c.media.length ? [
      el('div', { className: 'thumbs' }, ...c.media.map((m, i) => {
        const b = el('button', { type: 'button', ariaLabel: `Show ${m.video ? 'video' : 'photo'} ${i + 1}`, onclick: () => { selected = i; paint(); } }, el(m.video ? 'video' : 'img', { src: m.url }));
        b.firstChild.style.filter = filterOf(m.look);
        if (i === selected) b.setAttribute('aria-current', 'true');
        return b;
      }), c.media.length < MEDIA_MAX && el('button', { type: 'button', className: 'more', ariaLabel: 'Add more', textContent: '+', onclick: () => picker.click() })),
      adjustField(),
      !c.media[selected].video && el('div', { className: 'chips' }, ...Object.keys(RATIOS).map(r => chip(r, c.ratio === r, () => { c.ratio = r; dirty = true; paint(); })),
        c.ratio !== 'Original' && chip('Add white border', c.fit, () => { c.fit = !c.fit; dirty = true; paint(); })),
      el('div', { className: 'chips' },
        c.media.length > 1 && chip('Move left', false, () => move(-1)), c.media.length > 1 && chip('Move right', false, () => move(1)),
        !c.media[selected].video && chip('Rotate', false, () => edit(rotated)),
        !c.media[selected].video && slidesFor(c.media[selected]) > 1 && c.media.length + slidesFor(c.media[selected]) - 1 <= MEDIA_MAX && chip(`Split into ${slidesFor(c.media[selected])} slides`, false, () => edit(sliced)),
        chip('Remove', false, () => { URL.revokeObjectURL(c.media.splice(selected, 1)[0].url); selected = Math.max(0, selected - 1); dirty = true; paint(); })),
      altField(),
    ].filter(Boolean) : []));
    status.replaceChildren(...(message ? [el('div', { className: 'note', textContent: message })] : []));
    foot.replaceChildren(...(sent ? [
      el('strong', { textContent: 'Did it go out?' }),
      el('button', { type: 'button', className: 'main', textContent: 'Yes, clear the draft', onclick: async () => { await ask({ do: 'deleteDraft', id: c.id }); close(); } }),
      el('button', { type: 'button', className: 'add', textContent: 'Not yet', onclick: () => { sent = false; paint(); } }),
    ] : [
      el('button', { type: 'button', className: 'main', textContent: busy ? 'Opening Instagram…' : `Continue as ${label(account())}`, disabled: busy || !c.media.length, onclick: send }),
      el('button', { type: 'button', className: 'add', textContent: 'Save draft', onclick: async () => { if (await save()) close(); } }),
    ]));
    paintCaption();
  }

  function adjustField() {
    const m = c.media[selected];
    if (m.video) return;
    const set = look => {
      m.look = Object.values(look).every(v => v === 1) ? undefined : look; dirty = true;
      for (const shown of [stage.querySelector('.shot'), controls.querySelector('.thumbs [aria-current] img')]) shown.style.filter = filterOf(m.look);
    };
    const now = () => m.look || { light: 1, contrast: 1, colour: 1 };
    return el('details', { open: adjusting, ontoggle: e => { adjusting = e.target.open; } }, el('summary', { textContent: 'Light and colour' }),
      ...Object.entries(LOOKS).map(([key, [name, min, max]]) => el('label', { className: 'slide' }, el('span', { textContent: name }),
        el('input', { type: 'range', min, max, step: 0.05, value: now()[key], oninput: e => set({ ...now(), [key]: Number(e.target.value) }) }))),
      el('div', { className: 'chips' }, chip('Black and white', false, () => { set({ ...now(), colour: 0 }); paint(); }), chip('Reset', false, () => { set({ light: 1, contrast: 1, colour: 1 }); paint(); }),
        c.media.filter(x => !x.video).length > 1 && chip('Use on every photo', false, () => { c.media.forEach(x => { if (!x.video) x.look = m.look && { ...m.look }; }); dirty = true; paint(); })));
  }

  const words = el('textarea', { rows: 3, maxLength: SLIDE_MAX, placeholder: 'A question, a tip, a list', ariaLabel: 'Text for the slide' });
  const addSlide = async dark => {
    if (!words.value.trim()) return words.focus();
    if (c.media.length >= MEDIA_MAX) return say(`Only ${MEDIA_MAX} photos or videos fit in one post.`);
    const first = c.media.find(m => !m.video); // slides in one post share a shape
    const slide = await textSlide(words.value.trim(), RATIOS[c.ratio] || (first ? Math.min(1.91, Math.max(3 / 4, first.w / first.h)) : 4 / 5), dark);
    c.media.push(slide); selected = c.media.length - 1; words.value = ''; dirty = true; paint(); node.scrollTo(0, 0);
  };
  const slideField = el('details', {}, el('summary', { textContent: 'Add a text slide' }), words,
    el('div', { className: 'chips' }, chip('Dark on white', false, () => addSlide(false)), chip('White on dark', false, () => addSlide(true))));

  // For people who use a screen reader. Instagram has no alt text for videos.
  function altField() {
    const m = c.media[selected], photos = c.media.filter(x => !x.video);
    if (m.video) return;
    const missing = el('p', { className: 'hint' });
    const count = () => { const n = photos.filter(x => !x.alt?.trim()).length; missing.textContent = n && n < photos.length ? `${n} more photo${n > 1 ? 's have' : ' has'} no alt text yet.` : ''; };
    count();
    const area = el('textarea', { value: m.alt || '', rows: 2, maxLength: ALT_MAX, placeholder: 'Describe this photo for people who can’t see it', ariaLabel: `Alt text for photo ${selected + 1}`, oninput: e => { m.alt = e.target.value; dirty = true; count(); } });
    const told = el('p', { className: 'hint', role: 'status' });
    const suggest = el('button', { type: 'button', className: 'chip', textContent: 'Suggest alt text', hidden: true, onclick: async () => {
      const before = m.alt || '';
      suggest.disabled = true; told.textContent = 'Looking at your photo…';
      try {
        const text = await describe(m.blob, done => { told.textContent = `Chrome is downloading its AI: ${done}%`; });
        if ((m.alt || '') === before) { // you may have typed your own meanwhile
          m.alt = area.value = text; dirty = true; count();
          if (!area.isConnected && c.media[selected] === m) paint();
        }
        told.textContent = 'Written by AI on your computer. Check it before you post.';
      } catch (error) { console.warn(error); told.textContent = 'Chrome couldn’t describe this photo. You can write it yourself.'; }
      suggest.disabled = false;
    } });
    canDescribe().then(ready => { suggest.hidden = ready === 'unavailable'; if (!suggest.hidden && ready !== 'available') told.textContent = 'For suggestions, Chrome first downloads its AI. It’s large, so use Wi-Fi.'; });
    return el('div', {}, el('h2', { textContent: photos.length > 1 ? `Alt text for photo ${selected + 1}` : 'Alt text' }), area, el('div', { className: 'chips' }, suggest), told, missing);
  }

  function paintCaption() {
    const text = caption.value.trim(), short = text.length > 125;
    const tags = tagsOf(text).length;
    counter.textContent = `${caption.value.length.toLocaleString()} of ${CAPTION_MAX.toLocaleString()}${tags ? ` · ${tags} hashtag${tags > 1 ? 's' : ''}${tags > TAGS_MAX ? `. Instagram may allow only ${TAGS_MAX}` : ''}` : ''}`;
    preview.replaceChildren(el('b', { textContent: (account()?.name || '') + ' ' }), short ? text.slice(0, 125) + '… ' : text, short && el('span', { className: 'soft', textContent: 'more' }) || '');
    preview.hidden = !text;
    saved.replaceChildren(...templates.map((t, i) => el('span', { className: 'pair' },
      chip(t.length > 28 ? t.slice(0, 28) + '…' : t, false, () => insert(t)),
      el('button', { type: 'button', className: 'forget', textContent: '×', ariaLabel: `Delete saved text: ${t.slice(0, 28)}`, onclick: () => keep(templates.filter((_, j) => j !== i)) }))),
      ...(text && !templates.includes(text) ? [chip('Save this text for next time', false, () => keep([...templates, text]))] : []));
  }
  async function keep(next) { const done = await ask({ do: 'templates', templates: next }); if (done) { templates = done.templates; paintCaption(); } }
  function insert(t) { caption.setRangeText(t, caption.selectionStart, caption.selectionEnd, 'end'); caption.value = caption.value.slice(0, CAPTION_MAX); dirty = true; caption.focus(); paintCaption(); }

  const written = el('div'), told = el('p', { className: 'hint', role: 'status' });
  const suggest = el('button', { type: 'button', className: 'chip', textContent: 'Suggest captions', hidden: true, onclick: async () => {
    const m = c.media[selected];
    if (!m || m.video) { told.textContent = 'Add or pick a photo first.'; return; }
    suggest.disabled = true; told.textContent = 'Looking at your photo…';
    try {
      const options = await writeCaptions(m.blob, caption.value.trim() || draft.idea, await ask({ do: 'posts', id: owner }) ?? [], done => { told.textContent = `Chrome is downloading its AI: ${done}%`; });
      if (!options.length) throw new Error('no captions');
      written.replaceChildren(...options.map(t => el('div', { className: 'row' }, el('span', { className: 'who', textContent: t }),
        el('button', { type: 'button', className: 'forget', textContent: 'Use', ariaLabel: `Use: ${t}`, onclick: () => insert(t) }))));
      told.textContent = 'Written by AI on your computer. Change it so it sounds like you.';
    } catch (error) { console.warn(error); told.textContent = 'Chrome couldn’t write captions this time.'; }
    suggest.disabled = false;
  } });
  canDescribe().then(ready => { suggest.hidden = ready === 'unavailable'; });
  caption.oninput = () => { dirty = true; paintCaption(); };

  // shortcut: videos are too big for extension storage, so a draft keeps its photos and caption only
  async function save() {
    if (c.media.some(m => m.video) && !confirm('Drafts can’t keep videos. Save the photos and caption, and add the video again later?')) return false;
    const photos = c.media.filter(m => !m.video);
    const media = await Promise.all(photos.map(async ({ blob, w, h, x, y, alt = '', look }) => ({ src: await toDataUrl(blob), w, h, x, y, alt, look })));
    let thumb = '';
    if (photos[0]) {
      const p = photos[0], s = Math.max(270 / p.w, 360 / p.h); // 3:4, like the profile grid
      thumb = await toDataUrl(await draw(toned(await createImageBitmap(p.blob), p.look), 270, 360, [(270 - p.w * s) / 2, (360 - p.h * s) / 2, p.w * s, p.h * s]));
    }
    const done = await ask({ do: 'saveDraft', draft: { id: c.id, account: owner, caption: caption.value, ratio: c.ratio, fit: c.fit, at: c.at, media, thumb } });
    if (!done) { say('The draft couldn’t be saved. Try again before you close this tab.'); return false; }
    dirty = false;
    return true;
  }

  function close() {
    c.media.forEach(m => URL.revokeObjectURL(m.url));
    composer = null;
    refreshDrafts();
  }

  async function send() {
    if (busy) return;
    update(await ask({ do: 'state' })); // the login may have changed in another tab
    if (state?.active !== owner) return say('You’re now logged in to a different account, so nothing was sent. Save this draft or switch back first.');
    busy = true; say('');
    try {
      const blobs = await Promise.all(c.media.map(m => finished(m, RATIOS[c.ratio], c.fit)));
      const files = blobs.map((b, i) => new File([b], `outbox-${i + 1}.${b.type === 'video/quicktime' ? 'mov' : b.type.startsWith('video/') ? 'mp4' : 'jpg'}`, { type: b.type }));
      sent = await handOver(files, caption.value.trim(), c.media.map(m => m.video ? null : (m.alt || '').trim()));
      message = sent ? '' : 'Instagram’s upload window didn’t open. Everything is still here, so try again. If it keeps happening, reload the page after saving the draft.';
    } catch (error) {
      console.error(error);
      message = 'Something went wrong while preparing your post. Nothing was sent.';
    }
    busy = false;
    paint();
  }

  const node = el('div', { className: 'panel sheet' }, el('div', { className: 'in wide' },
    el('header', {}, el('h1', { textContent: 'New post' }), el('button', { type: 'button', className: 'forget', textContent: 'Close', onclick: () => { if (!dirty || confirm('Close without saving this draft?')) close(); } })),
    status,
    el('div', { className: 'cols' },
      el('div', {}, stage, controls, slideField, preview, picker),
      el('div', {},
        el('h2', { textContent: 'Posting as' }), el('div', { className: 'owner' }, avatar(account()), el('span', { textContent: label(account()) })),
        el('h2', {}, 'Caption ', counter), caption, saved, el('div', { className: 'chips' }, suggest), told, written,
        el('h2', { textContent: 'Remind me to post' }), when,
        times,
        foot))));
  node.ondragover = e => e.preventDefault();
  node.ondrop = e => { e.preventDefault(); addFiles([...e.dataTransfer.files]); };
  node.onpaste = e => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles([...e.clipboardData.files]); } };
  // Instagram's own shortcuts must not react to typing in here.
  for (const type of ['keydown', 'keyup', 'keypress']) node.addEventListener(type, e => e.stopPropagation());

  composer = { node, addFiles, isDirty: () => dirty };
  paint();
  render();
  return composer;
}

async function openDraft(id) {
  const d = await ask({ do: 'draft', id });
  if (!d) return;
  if (d.account && d.account !== state?.active) {
    const whose = state?.accounts.find(a => a.id === d.account);
    note = `This draft belongs to ${whose ? label(whose) : 'another account'}. Switch to that account to post it.`;
    return render();
  }
  const media = await Promise.all(d.media.map(async ({ src, ...m }) => {
    const bytes = Uint8Array.from(atob(src.split(',')[1]), ch => ch.charCodeAt(0));
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    return { ...m, blob, url: URL.createObjectURL(blob) };
  }));
  openComposer({ ...d, media });
}

// ---- handing over to Instagram ----

const wait = ms => new Promise(r => setTimeout(r, ms));
const press = name => {
  const button = document.querySelector(`svg[aria-label="${name}"]`)?.closest('a, button, [role=button], [role=link]');
  button?.click();
  return Boolean(button);
};

// shortcut: finds the sidebar's create button by its English label, add other languages if the Instagram UI isn't in English
async function handOver(files, text, alts) {
  const before = new Set(document.querySelectorAll('[role=dialog]')); // such as Instagram's own notification prompt
  const dialog = () => [...document.querySelectorAll('[role=dialog]')].some(d => !before.has(d));
  posting = { guard: true, say: `Posting as ${label(account())}. ${text ? 'Enough fills in your caption. ' : ''}Check each step, then press Share.`,
    buttons: text ? [['Copy caption', e => navigator.clipboard.writeText(text).then(() => { e.target.textContent = 'Copied'; })]] : [] };
  gate();
  try {
    let input = null;
    for (let i = 0; i < 40 && !input; i++) {
      if (i % 8 === 0 && !dialog()) press('Post') || press('New post');
      await wait(250);
      input = document.querySelector('[role=dialog] input[type=file]');
    }
    if (!input) return false;
    const transfer = new DataTransfer();
    files.forEach(f => transfer.items.add(f));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));

    let filled = !text, described = !alts.some(Boolean);
    for (let gone = 0; gone < 5;) { // the window blinks between steps, so only a lasting absence means it closed
      await wait(300);
      gone = dialog() ? 0 : gone + 1;
      const box = !filled && document.querySelector('[role=dialog] [contenteditable=true]');
      if (box) { filled = true; await fillCaption(box, text); }
      if (!described && document.querySelector('[role=dialog] [contenteditable=true]')) {
        described = true;
        if (!await fillAlt(alts) && dialog()) {
          posting.say = 'Enough couldn’t fill in your alt text. Paste it under Accessibility, then press Share.';
          posting.buttons.push(['Copy alt text', e => navigator.clipboard.writeText(alts.filter(Boolean).join('\n')).then(() => { e.target.textContent = 'Copied'; })]);
          render();
        }
      }
    }
    return true;
  } finally {
    posting = null;
    gate();
  }
}

// The last stop before a post goes out: Instagram's Share button waits until you confirm the account.
// shortcut: knows Share by its English label, add other languages if the Instagram UI isn't in English
addEventListener('click', e => {
  if (!posting?.guard) return;
  const button = e.target.closest?.('[role=dialog] button, [role=dialog] [role=button]');
  if (button?.textContent.trim() !== 'Share') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const close = () => { posting.confirm = null; render(); };
  posting.confirm = { yes: () => { posting.guard = false; close(); button.click(); }, no: close };
  render();
}, true);

// Instagram keeps alt text in a folded Accessibility section, with one field per photo.
// shortcut: finds both by their English labels, add other languages if the Instagram UI isn't in English
async function fillAlt(alts) {
  const fields = () => [...document.querySelectorAll('[role=dialog] :is(input, textarea)')].filter(x => /alt text/i.test(x.placeholder));
  if (!fields().length) [...document.querySelectorAll('[role=dialog] :is(span, div, button):not(:has(*))')].find(x => x.textContent.trim() === 'Accessibility')?.click();
  for (let i = 0; i < 12 && !fields().length; i++) await wait(250);
  const found = fields(), photos = alts.filter(a => a !== null);
  const wanted = found.length === alts.length ? alts : found.length === photos.length ? photos : null; // never guess which photo a field is for
  if (!wanted) return false;
  found.forEach((field, i) => {
    if (!wanted[i]) return;
    field.value = wanted[i];
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return true;
}

async function fillCaption(box, text) {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  box.focus();
  box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  await wait(200);
  if (!box.textContent.trim()) document.execCommand('insertText', false, text);
}

// ---- start ----

document.addEventListener('paste', e => { if (blocked && !composer && account()?.name && e.clipboardData.files.length) openComposer().addFiles([...e.clipboardData.files]); });
addEventListener('beforeunload', e => { if (composer?.isDirty()) e.preventDefault(); });
refreshDrafts();
if (location.hash === '#outbox-new') {
  history.replaceState(history.state, '', '/');
  ask({ do: 'state' }).then(async s => {
    if (!s) return;
    state = s;
    if (!account()?.name) return render();
    const { addFiles } = openComposer(), files = [];
    for (let f; (f = await ask({ do: 'dropped' }))?.data;) files.push(new File([Uint8Array.from(atob(f.data), ch => ch.charCodeAt(0))], f.name, { type: f.type }));
    if (files.length) addFiles(files);
  });
}
const wanted = location.hash.match(/^#outbox=([\w-]+)$/)?.[1];
if (wanted) {
  history.replaceState(history.state, '', location.pathname + location.search);
  ask({ do: 'state' }).then(s => { if (s) { state = s; openDraft(wanted); } });
}
