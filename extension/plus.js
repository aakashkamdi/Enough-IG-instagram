// Two more screens: who follows you back, and how your drafts will look on your profile.

function openScreen(title, ...body) {
  const node = el('div', { className: 'panel sheet' }, el('div', { className: 'in' },
    el('header', {}, el('h1', { textContent: title }), el('button', { type: 'button', className: 'forget', textContent: 'Close', onclick: () => { people = null; render(); } })), ...body));
  for (const type of ['keydown', 'keyup', 'keypress']) node.addEventListener(type, e => e.stopPropagation());
  people = { node };
  render();
}

// ---- who follows you back, from the copy of your data Instagram gives you ----

const LISTS = /(?:^|\/)(followers_\d+|following)\.json$/;

// Reads only the files it needs, so a large export with photos is fine.
// shortcut: no zip64, so an export over 4 GB must be unzipped first
async function unzip(file) {
  const view = async (from, to) => new DataView(await file.slice(from, to).arrayBuffer());
  const start = Math.max(0, file.size - 65557), tail = await view(start, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  const size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true), index = await view(at, at + size), found = [];
  for (let i = 0; i + 46 <= index.byteLength && index.getUint32(i, true) === 0x02014b50;) {
    const [name, extra, comment] = [28, 30, 32].map(o => index.getUint16(i + o, true));
    const path = new TextDecoder().decode(new Uint8Array(index.buffer, i + 46, name));
    if (LISTS.test(path)) {
      const from = index.getUint32(i + 42, true), head = await view(from, from + 30);
      const data = from + 30 + head.getUint16(26, true) + head.getUint16(28, true), part = file.slice(data, data + index.getUint32(i + 20, true));
      const plain = index.getUint16(i + 10, true) ? part.stream().pipeThrough(new DecompressionStream('deflate-raw')) : part.stream();
      found.push([path, await new Response(plain).text()]);
    }
    i += 46 + name + extra + comment;
  }
  return found;
}

// Instagram has put the username in different places over the years.
const namesIn = data => (Array.isArray(data) ? data : Object.values(data || {}).find(Array.isArray) || []).map(x => {
  const one = x?.string_list_data?.[0];
  return String(x?.title || one?.value || one?.href?.split('/').filter(Boolean).pop() || '').toLowerCase();
}).filter(n => NAME.test(n));

async function readExport(files) {
  const texts = (await Promise.all([...files].map(async f => /\.zip$/i.test(f.name) ? unzip(f) : LISTS.test(f.name) ? [[f.name, await f.text()]] : []))).flat();
  const pick = kind => texts.filter(([path]) => LISTS.exec(path)[1].startsWith(kind));
  if (!pick('followers').length || !pick('following').length) return null;
  const all = kind => new Set(pick(kind).flatMap(([, text]) => namesIn(JSON.parse(text))));
  const result = { followers: all('followers'), following: all('following') };
  return result.followers.size || result.following.size ? result : null; // an empty result means a format it doesn't know
}

function openFollows() {
  const out = el('div', { role: 'status' }), me = account();
  const picker = el('input', { type: 'file', accept: '.zip,.json', multiple: true, hidden: true, ariaLabel: 'Instagram export', onchange: () => read(picker.files) });
  const say = text => out.replaceChildren(el('div', { className: 'note', textContent: text }));
  const group = (title, names, empty) => el('section', {}, el('h2', { textContent: `${title} (${names.length.toLocaleString()})` }),
    ...(names.length ? names.map(n => el('div', { className: 'row' }, el('span', { className: 'who', textContent: '@' + n }))) : [el('p', { className: 'hint', textContent: empty })]));

  async function read(files) {
    if (!files.length) return;
    out.replaceChildren(el('p', { textContent: 'Reading…' }));
    const lists = await readExport(files).catch(error => { console.warn(error); return null; });
    picker.value = '';
    if (!lists) return say('Your followers and following weren’t in there. Ask Instagram for “Followers and following” in the JSON format, over all time, then choose the zip.');
    const before = await ask({ do: 'followers', id: me.id, names: [...lists.followers] });
    const { followers, following } = lists;
    out.replaceChildren(...[
      before?.at && group(`Gone since ${new Date(before.at).toLocaleDateString()}`, before.names.filter(n => !followers.has(n)), 'Nobody left.'),
      group('Don’t follow you back', [...following].filter(n => !followers.has(n)).sort(), 'Everyone follows you back.'),
      group('You don’t follow back', [...followers].filter(n => !following.has(n)).sort(), 'You follow everyone back.'),
      following.size && el('a', { className: 'add gap', href: `/${me.name}/following/`, textContent: 'Open your following list' }),
    ].filter(Boolean));
  }

  openScreen('Who follows you back',
    el('p', { textContent: 'This reads the copy of your data that Instagram gives you. Nothing is sent anywhere, and Enough never opens your follower list to collect names.' }),
    el('ol', { className: 'how' }, ...['Ask Instagram for your data. Choose “Followers and following”, the JSON format and all time.', 'Instagram tells you when it’s ready. Download the zip.', 'Choose the zip here, without opening it.'].map(t => el('li', { textContent: t }))),
    el('div', { className: 'pairs' }, el('a', { className: 'add', href: 'https://accountscenter.instagram.com/info_and_permissions/dyi/', target: '_blank', rel: 'noreferrer', textContent: 'Ask Instagram' }),
      el('button', { type: 'button', className: 'main', textContent: 'Choose the zip', onclick: () => picker.click() })), picker, out);
}

// ---- how your drafts will look on your profile ----

// The pictures on your own profile, remembered from the last time you opened it.
setInterval(() => {
  const me = account()?.name;
  if (!me || state.active !== pageAccount || path().length !== 1 || path()[0].toLowerCase() !== me) return;
  const grid = [...document.querySelectorAll('main a[href*="/p/"] img, main a[href*="/reel/"] img')].slice(0, 12).map(i => i.src).filter(src => src.startsWith('https://'));
  if (grid.length && grid.join() !== account().grid?.join()) ask({ do: 'grid', id: state.active, grid }).then(next => { if (next) state = next; });
}, 2000);

function openGrid() {
  const mine = drafts.filter(d => d.thumb && (!d.account || d.account === state.active)).sort((x, y) => (y.at || Infinity) - (x.at || Infinity) || y.updated - x.updated); // the last to go out ends up first
  const grid = account().grid || [];
  openScreen('Grid preview',
    el('p', { textContent: mine.length ? 'Your drafts on top of your profile, in the order you planned them. To move one, change its date.' : 'Save a draft with a photo, and it shows up here on top of your profile.' }),
    el('div', { className: 'grid' },
      ...mine.map(d => el('button', { type: 'button', ariaLabel: `Draft: ${d.caption.trim().split('\n')[0].slice(0, 60) || 'no caption'}`, onclick: () => { people = null; openDraft(d.id); } }, el('img', { src: d.thumb, alt: '' }),
        el('small', { textContent: d.at ? new Date(d.at).toLocaleDateString([], { day: 'numeric', month: 'short' }) : 'No date' }))),
      ...grid.map(src => el('div', {}, el('img', { src, alt: '', onerror: e => e.target.remove() })))),
    el('p', { className: 'hint', textContent: grid.length ? 'If your older posts are blank, open your profile once to refresh them.' : 'Open your profile once, and your posts show up here too.' }));
}
