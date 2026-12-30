// Pages needed to log in, post, reply and manage your account. Everything else is blocked unless it is yours.
const ALLOWED = new Set(['accounts', 'ad_center', 'ad_tools', 'api', 'archive', 'auth_platform', 'challenge',
  'consent', 'create', 'direct', 'insights', 'legal', 'notifications', 'oauth', 'privacy',
  'professional_dashboard', 'settings', 'two_factor', 'your_activity']);

const html = document.documentElement;
const mine = new Set(JSON.parse(sessionStorage.outboxMine || '[]')); // posts and highlights opened from your own grid
let state = null, blocked = true, favourites = false, empty = false, note = '';
let posting = null; // posting: Instagram's upload window is open on top of a hidden page

const ask = message => chrome.runtime.sendMessage(message).catch(() => null);
const account = () => state?.accounts.find(a => a.id === state.active);
const path = () => location.pathname.split('/').filter(Boolean);

function isAllowed() {
  if (!state) return false;
  const [first, second, third] = path(), me = account()?.name;
  if (!first) return !state.active; // logged out, the home page is the login form
  if (ALLOWED.has(first)) return true;
  if (!me) return false;
  if (first.toLowerCase() === me) return second !== 'saved';
  if (first === 'stories') return second === me || isFriendStory() || (second === 'highlights' && mine.has(third));
  // Collaborations on your grid open under the other person's name.
  return ((first === 'p' || first === 'reel') && mine.has(second)) || ((second === 'p' || second === 'reel') && mine.has(third));
}

// The one feed that gets through: Instagram's own list of accounts you picked as Favourites.
const wantsFavourites = () => Boolean(state?.active) && !path().length && new URLSearchParams(location.search).get('variant') === 'favorites';
const timeUp = () => state?.left === 0;
const isNight = () => Boolean(state?.night) && (new Date().getHours() >= state.night || new Date().getHours() < 6);
const isClosed = () => timeUp() || isNight();
const isFavourites = () => wantsFavourites() && !isClosed();
// Off unless you switch it on. When Instagram moves on to someone outside your Favourites, the address changes and it closes.
const friends = () => (account()?.friends || []).filter(n => !hiddenNames().includes(n));
const isFriendStory = () => Boolean(state?.stories) && path()[0] === 'stories' && !isClosed() && friends().includes(path()[1]?.toLowerCase());
const barText = () => 'Only your Favourites' + (state.limit ? ` · ${Math.ceil(state.left / 60)} min left today` : '');

// Counts only while Favourites or a friend's story is on screen. Updates the text in place, so nothing you are using loses focus.
const TICK = 5;
setInterval(async () => {
  if (!(favourites || isFriendStory()) || document.hidden) return;
  // Read here rather than as posts arrive, so a late Follow button has had time to rule them out.
  const names = favourites ? [...document.querySelectorAll('article[data-outbox-ok]')].map(post => [...post.querySelectorAll('a[href]')].map(a => a.getAttribute('href').match(/^\/([\w.]{1,30})\/$/)?.[1].toLowerCase()).find(Boolean)).filter(Boolean) : [];
  if (names.some(n => !account().friends?.includes(n))) await ask({ do: 'friends', id: state.active, names });
  const next = await ask({ do: 'spend', seconds: TICK });
  if (!next) return;
  state = next;
  if (isClosed()) return gate();
  const text = root.querySelector('.bar span');
  if (text && favourites) text.textContent = barText();
}, TICK * 1000);

function mark() {
  for (const [name, on] of [['data-outbox-blocked', blocked], ['data-outbox-favourites', favourites], ['data-outbox-posting', Boolean(posting)]]) {
    if (html.hasAttribute(name) !== on) html.toggleAttribute(name, on);
  }
}

// Posts stay hidden until checked. A Follow button or an ad label means Instagram slipped in someone you didn't pick.
// shortcut: reads English labels, add other languages if the Instagram UI isn't in English
function checkPosts() {
  if (!favourites) return;
  for (const post of document.querySelectorAll('article')) {
    const stranger = [...post.querySelectorAll('button, [role=button], span, a')]
      .some(x => /^(Follow|Sponsored|Ad|Suggested for you)$/.test(x.textContent.trim()));
    post.toggleAttribute('data-outbox-ok', !stranger && !mentions(post.textContent));
  }
  if (empty && document.querySelector('article[data-outbox-ok]')) { empty = false; render(); }
}
new MutationObserver(checkPosts).observe(document, { childList: true, characterData: true, subtree: true });

function gate() {
  const was = favourites;
  favourites = isFavourites();
  blocked = !favourites && !posting && !isAllowed();
  mark();
  if (!favourites) empty = false;
  else if (!was) {
    checkPosts();
    setTimeout(() => { empty = favourites && !document.querySelector('article[data-outbox-ok]'); render(); }, 8000);
  }
  if (blocked) document.querySelectorAll('video, audio').forEach(m => m.pause());
  if (state) hidePeople();
  render();
}

// Remember your own posts as you open them, since /p/… addresses don't say whose they are.
document.addEventListener('click', e => {
  const [first, second] = path(), grid = e.target.closest?.('main');
  if (!grid || !account()?.name || first?.toLowerCase() !== account().name || (second && second !== 'reels')) return;
  for (const a of grid.querySelectorAll('a[href]')) {
    const code = a.pathname.match(/\/(?:p|reel|highlights)\/([^/]+)/)?.[1];
    if (code) mine.add(code);
  }
  sessionStorage.outboxMine = JSON.stringify([...mine]);
}, true);

document.addEventListener('play', e => { if (blocked || ((favourites || posting) && !e.target.closest('article[data-outbox-ok], [role=dialog]'))) e.target.pause(); }, true);
if (globalThis.navigation) navigation.addEventListener('currententrychange', gate);
else { // older WebKit, in the Mac app
  let last = location.href;
  setInterval(() => { if (location.href !== last) { last = location.href; gate(); } }, 100);
}
chrome.runtime.onMessage.addListener(next => { update(next); });

async function update(next) {
  if (!next) { note = 'Something went wrong. Reload the page and try again.'; return render(); }
  state = next;
  note = '';
  gate();
  readName();
  saveProfile();
  saveLearned();
}

// Your username, from the profile link in Instagram's own sidebar.
// Only trusted for the account this page was loaded with, since the sidebar keeps the old one until a reload.
let pageAccount = null;
function readName() {
  if (!state?.active || state.active !== (pageAccount ??= state.active)) return;
  for (const link of document.querySelectorAll('a[href^="/"]:has(img[alt])')) {
    const name = link.getAttribute('href').match(/^\/([\w.]+)\/$/)?.[1].toLowerCase();
    if (!name || link.closest('main, [role=dialog]') || !link.querySelector('img').alt.toLowerCase().startsWith(name)) continue;
    const a = account(), photo = link.querySelector('img').src;
    if (a.name !== name || a.photo !== photo) { a.name = name; a.photo = photo; ask({ do: 'name', id: a.id, name, photo }).then(update); }
    return;
  }
}
new MutationObserver(readName).observe(document, { childList: true, subtree: true });

// Bio and counts, kept from the last time you opened your own profile.
const seenProfiles = new Map(); // may arrive before Enough knows whose account this is
function saveProfile() {
  const seen = seenProfiles.get(account()?.name);
  if (!seen) return;
  seenProfiles.delete(account().name);
  const { fullName, bio, posts, followers, following } = seen;
  const profile = { fullName: String(fullName || ''), bio: String(bio || ''), counts: [[+posts || 0, 'posts'], [+followers || 0, 'followers'], [+following || 0, 'following']] };
  if (JSON.stringify(profile) !== JSON.stringify(account().profile) || !account().seen?.[new Date().toDateString()]) ask({ do: 'profile', id: state.active, profile }).then(update);
}

function profileCard(a) {
  if (!a.photo) return;
  const { fullName, bio, counts } = a.profile || {};
  return el('section', { className: 'card', ariaLabel: 'Your profile' },
    el('div', { className: 'top' }, avatar(a),
      counts ? el('div', { className: 'counts' }, ...counts.map(([n, what]) => el('span', {}, el('b', { textContent: n < 10000 ? n.toLocaleString() : short(n) }), ' ' + what)))
        : el('div', { className: 'soft', textContent: 'Open your profile once to see your numbers here.' })),
    el('b', { textContent: fullName || label(a) }),
    bio && el('div', { className: 'bio', textContent: bio }),
    el('div', { className: 'pairs' }, el('a', { className: 'add', href: '/accounts/edit/', textContent: 'Edit profile' }), el('a', { className: 'add', href: '/archive/stories/', textContent: 'Story archive' })));
}

// ---- interface ----

const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter(Boolean));
  return node;
};
const icon = (...paths) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  svg.append(...paths.map(d => { const p = document.createElementNS(svg.namespaceURI, 'path'); p.setAttribute('d', d); return p; }));
  return svg;
};
const ICONS = {
  home: ['M4 10.5 12 4l8 6.5V20h-5.5v-6h-5v6H4z'],
  trends: ['M4 17l5.5-6 4 4L20 8', 'M14.5 8H20v5.5'],
  plus: ['M5 3.5h14A1.5 1.5 0 0 1 20.5 5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z', 'M12 8v8M8 12h8'],
  messages: ['M20 11.5c0 4-3.6 7-8 7-1 0-2-.2-2.9-.5L4.5 20l1.2-3.6A6.6 6.6 0 0 1 4 11.5c0-4 3.6-7 8-7s8 3 8 7z'],
};
// The tab bar, on Enough's own screens only: on Instagram's it would cover the message box.
function tabs(here) {
  const tab = (tag, name, props, picture) => {
    const t = el(tag, { ariaLabel: name, title: name, ...props }, picture);
    if (props.href === here) t.setAttribute('aria-current', 'page');
    return t;
  };
  return el('nav', { className: 'tabs', ariaLabel: 'Enough' }, el('div', {},
    tab('a', 'Home', { href: '/' }, icon(...ICONS.home)),
    tab('a', 'Trending on Instagram', { href: '/explore/' }, icon(...ICONS.trends)),
    tab('button', 'New post', { onclick: () => openComposer() }, icon(...ICONS.plus)),
    tab('a', 'Messages', { href: '/direct/inbox/' }, icon(...ICONS.messages)),
    tab('a', 'My profile', { href: `/${account().name}/` }, avatar(account()))));
}
const host = el('outbox-ui');
const root = host.attachShadow({ mode: 'open' });
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
  :host { --bg:#fff; --ink:#111; --soft:#666; --line:#e2e2e2; --fill:#f0f0f1; --glass:rgb(255 255 255/.86); --dot:#e5341d; --bad:#b3230f; all:initial; }
  @media (prefers-color-scheme:dark) { :host { --bg:#000; --ink:#f5f5f5; --soft:#a0a0a5; --line:#2a2a2c; --fill:#1c1c1e; --glass:rgb(0 0 0/.8); --dot:#ff5640; --bad:#ff8a78; } }
  * { box-sizing:border-box; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; }
  [hidden] { display:none !important; }

  /* page */
  .panel { position:fixed; inset:0; z-index:2147483646; overflow:hidden auto; background:var(--bg); color:var(--ink); padding:0 16px 100px; overscroll-behavior:contain; }
  .panel.sheet { animation:rise .32s cubic-bezier(.2,.8,.2,1); }
  @keyframes rise { from { transform:translateY(40px); opacity:0; } }
  .in { max-width:470px; margin:0 auto; }
  .in.wide { max-width:760px; }
  .cols { display:grid; grid-template-columns:1fr 1fr; gap:48px; align-items:start; }
  .cols > div { min-width:0; }
  @media (max-width:700px) { .cols { grid-template-columns:1fr; gap:32px; } }
  header { position:sticky; top:0; z-index:2; display:grid; grid-template-columns:1fr auto 1fr; align-items:center; min-height:52px; margin:0 calc(50% - 50vw) 16px; padding:0 calc(50vw - 50%); background:var(--glass); backdrop-filter:blur(20px); border-bottom:1px solid var(--line); }
  header .forget { grid-area:1/1; padding:10px 0; justify-self:start; font-size:16px; color:var(--ink); }
  header h1 { grid-column:2; font-size:17px; font-weight:600; text-align:center; }
  .logo { grid-column:1/-1; font-size:24px; font-weight:700; letter-spacing:-.03em; }

  /* tab bar */
  .tabs { position:fixed; inset:auto 0 0; z-index:3; padding-bottom:env(safe-area-inset-bottom); background:var(--glass); backdrop-filter:blur(20px); border-top:1px solid var(--line); }
  .tabs > div { display:flex; max-width:470px; margin:0 auto; }
  .tabs :is(a, button) { flex:1; height:52px; display:grid; place-items:center; }
  svg { width:26px; height:26px; fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
  .tabs [aria-current] svg { stroke-width:2.6; }
  .tabs i { width:28px; height:28px; font-size:13px; }
  .logo::after { content:'.'; color:var(--dot); }
  h1 { font-size:24px; line-height:1.2; font-weight:650; letter-spacing:-.01em; margin:0; }
  h2 { font-size:13px; font-weight:600; color:var(--soft); margin:28px 0 6px; }
  .cols > div > h2:first-child, .cols > div > section:first-child h2 { margin-top:0; }
  p { font-size:15px; line-height:1.5; color:var(--soft); margin:0 0 20px; }
  small { font-size:13px; font-weight:400; color:var(--soft); }
  .soft { color:var(--soft); font-weight:400; }
  .hint { font-size:14px; margin:8px 0; }

  /* controls */
  button, a { font-size:15px; color:inherit; cursor:pointer; text-decoration:none; }
  button { background:none; border:0; padding:0; }
  :is(button, a, input, textarea, select, summary, .movable):focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
  :is(button, a) { transition:opacity .15s, transform .15s; -webkit-tap-highlight-color:transparent; }
  :is(button, a):active { opacity:.55; }
  :is(.main, .add, .tabs button, .tabs a, .faces button):active { transform:scale(.96); }
  @media (prefers-reduced-motion:reduce) { *, .panel.sheet { animation:none; transition:none; } :is(button, a):active { transform:none !important; } }
  .main { display:block; width:100%; padding:13px 16px; border-radius:12px; background:var(--ink); color:var(--bg); font-weight:600; }
  .main:disabled { opacity:.35; cursor:default; }
  .add { display:block; width:100%; padding:12px 16px; border-radius:12px; background:var(--fill); font-weight:600; text-align:center; }
  .forget { padding:10px 0 10px 16px; font-size:13px; color:var(--soft); }
  .forget:hover { color:var(--ink); text-decoration:underline; }
  .gap { margin:8px 0 16px; }
  .chips { display:flex; flex-wrap:wrap; gap:8px; margin:8px 0; }
  .chip { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; padding:8px 14px; font-size:14px; font-weight:500; border-radius:99px; background:var(--fill); }
  .chip[aria-pressed=true] { background:var(--ink); color:var(--bg); }
  .pair { display:inline-flex; align-items:center; max-width:100%; }
  .pair .forget { padding:8px; font-size:16px; }
  input, textarea, select { width:100%; min-width:0; font-size:16px; line-height:1.5; padding:11px 14px; border-radius:12px; border:1px solid transparent; background:var(--fill); color:var(--ink); color-scheme:light dark; }
  textarea { display:block; resize:vertical; }
  form { display:flex; gap:8px; }
  form :is(.main, .add) { width:auto; }
  .ask { margin-top:12px; max-width:380px; }

  .switch { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:48px; padding:8px 14px; border-radius:12px; background:var(--fill); font-size:16px; cursor:pointer; }
  .switch input { appearance:none; flex:none; width:50px; height:30px; padding:2px; border:0; border-radius:99px; background:var(--soft); cursor:pointer; }
  .switch input::before { content:''; display:block; width:26px; height:26px; border-radius:50%; background:#fff; transition:transform .2s; }
  .switch input:checked { background:#248a3d; }
  .switch input:checked::before { transform:translateX(20px); }

  .week { display:grid; grid-template-columns:repeat(7,1fr); align-items:end; margin-top:16px; text-align:center; }
  .week b { display:block; width:60%; max-width:32px; margin:4px auto 6px; border-radius:5px; background:var(--soft); }
  .week div:last-child b { background:var(--dot); }

  /* lists */
  .links { display:block; border-radius:12px; overflow:hidden; background:var(--fill); }
  .links > * { display:flex; align-items:center; justify-content:space-between; gap:12px; width:100%; min-height:48px; padding:8px 14px; font-size:16px; text-align:left; }
  .links > * + * { border-top:1px solid var(--line); }
  .links > *::after { content:''; flex:none; width:8px; height:8px; margin-right:2px; border:solid var(--soft); border-width:2px 2px 0 0; transform:rotate(45deg); }
  .links:focus-within { overflow:visible; }
  .row { display:flex; align-items:center; border-bottom:1px solid var(--line); }
  .pick { flex:1; min-width:0; display:flex; align-items:center; gap:12px; padding:10px 0; text-align:left; }
  .pick span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pick span small { display:block; white-space:normal; }
  .pick .due { color:var(--bad); font-weight:500; }
  .pick img, .pick .blank { flex:none; width:48px; height:48px; border-radius:8px; object-fit:cover; }
  .pick .blank { background:var(--fill); color:var(--soft); font-size:13px; font-weight:400; }
  .who { flex:1; min-width:0; padding:10px 0; font-size:15px; overflow-wrap:anywhere; }
  .who small { display:block; }
  i { position:relative; overflow:hidden; flex:none; width:32px; height:32px; border-radius:50%; display:grid; place-items:center; font-style:normal; font-size:14px; font-weight:600; background:var(--fill); color:var(--ink); }
  i img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }

  /* accounts */
  .faces { display:flex; align-items:flex-start; gap:6px; margin:0 -16px 16px; padding:0 10px 4px; overflow-x:auto; scrollbar-width:none; }
  .faces > div { flex:none; display:grid; justify-items:center; width:92px; }
  .faces > div > :is(button, a):first-child { width:100%; display:grid; justify-items:center; gap:3px; }
  .faces i { width:64px; height:64px; margin:5px 0 6px; font-size:22px; }
  .faces [aria-current] i { box-shadow:0 0 0 3px var(--bg), 0 0 0 5px var(--dot); overflow:visible; }
  .faces i img { border-radius:50%; }
  .faces span { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
  .faces [aria-current] span { font-weight:600; }
  .faces .plus { background:none; border:1px dashed var(--soft); font-weight:300; }
  .faces .forget { padding:6px; }
  .card { margin-bottom:20px; font-size:15px; line-height:1.5; overflow-wrap:anywhere; }
  .top { display:flex; align-items:center; gap:20px; margin-bottom:10px; }
  .top i { width:80px; height:80px; font-size:28px; }
  .counts { flex:1; display:flex; justify-content:space-around; font-size:14px; text-align:center; }
  .counts b { display:block; font-size:18px; line-height:1.2; }
  .pairs { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:14px; }
  .pairs > * { padding:8px 12px; border-radius:10px; }
  .bio { margin-top:6px; font-size:14px; white-space:pre-line; }

  /* on top of Instagram */
  .dock, .bar { position:fixed; top:12px; z-index:2147483645; display:flex; align-items:center; background:var(--glass); backdrop-filter:blur(20px); color:var(--ink); border:1px solid var(--line); border-radius:24px; }
  .dock { right:12px; gap:6px; padding:6px; }
  .dock.low { top:auto; bottom:12px; } /* clear of the story's own close button */
  .dock button { border-radius:50%; opacity:.55; }
  .dock button:hover, .dock button[aria-current] { opacity:1; }
  .dock button[aria-current] i { box-shadow:0 0 0 2px var(--bg), 0 0 0 3px var(--ink); overflow:visible; }
  .dock i img { border-radius:50%; }
  .dock .plus { width:32px; font-size:20px; font-weight:300; }
  .bar { left:12px; gap:16px; padding:11px 14px; font-size:14px; }
  .bar :is(a, button) { font-size:14px; font-weight:600; white-space:nowrap; text-decoration:underline; text-underline-offset:3px; }
  @media (max-width:560px) { .bar { top:auto; bottom:12px; right:12px; } }
  .note { font-size:14px; line-height:1.45; color:var(--bad); margin:0 0 16px; }
  .dock + .note { position:fixed; top:68px; right:12px; max-width:280px; padding:10px 12px; background:var(--bg); border:1px solid var(--line); border-radius:8px; z-index:2147483645; }

  .ask-first { position:fixed; inset:0; z-index:2147483647; display:grid; place-items:center; padding:20px; background:rgb(0 0 0 / .6); color:var(--ink); }
  .ask-first > div { width:100%; max-width:340px; padding:28px 24px 24px; border-radius:20px; background:var(--bg); display:grid; justify-items:center; gap:8px; text-align:center; overflow-wrap:anywhere; }
  .ask-first i { width:64px; height:64px; margin-bottom:6px; font-size:24px; }
  .ask-first p { margin-bottom:10px; }

  /* composer */
  .owner { display:flex; align-items:center; gap:10px; font-weight:600; font-size:15px; }
  .drop { width:100%; aspect-ratio:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; border-radius:16px; background:var(--fill); }
  .drop strong { font-weight:600; }
  .drop span { font-size:14px; color:var(--soft); }
  .shot { display:block; width:100%; max-height:480px; object-fit:contain; border-radius:16px; }
  .mat { border-radius:16px; background:#fff; }
  video.shot { background:#000; }
  details { margin:14px 0; }
  summary { font-weight:600; cursor:pointer; margin-bottom:8px; }
  .slide { display:flex; align-items:center; gap:12px; font-size:14px; }
  .slide span { flex:none; width:64px; }
  .slide input { padding:0; background:none; accent-color:var(--ink); }
  .movable { cursor:grab; touch-action:none; }
  .thumbs { display:flex; flex-wrap:wrap; gap:6px; margin:8px 0 4px; }
  .thumbs button { width:52px; height:52px; border-radius:10px; overflow:hidden; opacity:.5; background:var(--fill); }
  .thumbs button[aria-current], .thumbs button:hover { opacity:1; }
  .thumbs img, .thumbs video { width:100%; height:100%; object-fit:cover; display:block; }
  .preview { margin:12px 0 0; font-size:14px; color:var(--ink); white-space:pre-line; overflow-wrap:anywhere; }
  .foot { display:grid; gap:8px; margin-top:28px; }

  /* grid preview, who follows you back */
  .grid { display:grid; grid-template-columns:repeat(3,1fr); gap:2px; margin:0 -16px 12px; }
  .grid > * { position:relative; aspect-ratio:3/4; background:var(--fill); }
  .grid img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
  .grid small { position:absolute; left:6px; bottom:6px; padding:2px 8px; border-radius:99px; background:rgb(0 0 0/.7); color:#fff; }
  .how { margin:0 0 16px; padding-left:20px; font-size:15px; line-height:1.5; }
  .how li { margin-bottom:6px; }
  .gap { margin-top:16px; }

  /* grow */
  .facts { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
  .fact { padding:12px 14px; border-radius:12px; background:var(--fill); font-size:16px; font-weight:600; overflow-wrap:anywhere; }

  .days { display:grid; grid-template-columns:repeat(7,1fr); gap:4px; margin-top:12px; }
  .day { box-sizing:border-box; display:block; min-width:0; min-height:64px; padding:6px 0; border:0; border-radius:10px; background:none; color:inherit; font:inherit; text-align:center; }
  .day small { display:block; font-size:11px; overflow:hidden; } .day b { display:block; font-size:16px; line-height:1.4; }
  .day[data-what] { background:var(--fill); } button.day { cursor:pointer; }
  .day[aria-current] { outline:1px solid currentColor; }

  /* trends */
  .topic { margin-top:32px; }
  .topic ol { list-style:none; margin:0; padding:0; }
  .topic li { padding:14px 0; border-bottom:1px solid var(--line); }
  .topic li p { margin:0 0 4px; max-width:66ch; color:var(--ink); }
  .topic > p { margin:4px 0; color:var(--ink); }
  .topic small { display:block; }
  .written { white-space:pre-line; color:var(--ink); }
  .topic .add { width:auto; margin-top:12px; }
  .end { margin:28px 0 0; }
`);
root.adoptedStyleSheets = [sheet];

const label = a => a.name ? '@' + a.name : 'Account ' + a.id.slice(-4);
const avatar = a => {
  const badge = el('i', { textContent: (a.name || '?')[0].toUpperCase() });
  if (a.photo) badge.append(el('img', { src: a.photo, alt: '', onerror: e => e.target.remove() })); // photo links expire, the letter stays
  return badge;
};
// The account picker, first thing on the start screen.
const chooser = () => el('section', { className: 'chooser', ariaLabel: 'Accounts' }, el('div', { className: 'faces' },
  ...state.accounts.map(x => {
    const now = x.id === state.active;
    const b = el('button', { onclick: () => pick(x), ariaLabel: now ? `${label(x)}, current account` : x.expired ? `Log in to ${label(x)} again` : `Use ${label(x)}` },
      avatar(x), el('span', { textContent: label(x) }), el('small', { textContent: now ? 'Using now' : x.expired ? 'Log in again' : state.lock === 'locked' ? 'Locked' : 'Switch' }));
    if (now) b.setAttribute('aria-current', 'true');
    return el('div', {}, b, !now && el('button', { className: 'forget', textContent: 'Forget', ariaLabel: `Forget ${label(x)}`, onclick: async () => {
      if (confirm(`Forget ${label(x)}? Its saved login is removed from this browser.`)) update(await ask({ do: 'forget', id: x.id }));
    } }));
  }),
  state.active && el('div', {}, el('button', { onclick: add }, el('i', { className: 'plus', textContent: '+' }), el('span', { textContent: 'Add account' })))));

async function change(message) {
  if (state.lock === 'locked') return ask({ do: 'openLock' });
  if (document.querySelector('[role=dialog]') && !blocked && !confirm('Switch account? Anything unfinished in this tab will be lost.')) return;
  update(await ask(message));
}
const pick = a => a.id !== state.active && change(a.expired ? { do: 'add' } : { do: 'switch', id: a.id });
const add = () => change({ do: 'add' });

function render() {
  if (!state) return;
  const a = account();
  const notice = note || (state.stuck && 'An account switch was interrupted. Unlock your saved logins to finish undoing it.') || (blocked && (wantsFavourites() || path()[0] === 'stories') && (isNight() ? 'Favourites are closed for the night. They’re back at 6 am.' : timeUp() && 'That’s enough Favourites for today. They’re back tomorrow.'));
  const message = notice && el('div', { className: 'note', role: 'status', textContent: notice });
  if (posting?.confirm) {
    const yes = el('button', { className: 'main', textContent: `Post as ${label(a)}`, onclick: posting.confirm.yes });
    root.replaceChildren(el('div', { className: 'ask-first', role: 'alertdialog', ariaModal: 'true', ariaLabel: 'Confirm post' }, el('div', {},
      avatar(a), el('h1', { textContent: `Post as ${label(a)}?` }), el('p', { textContent: 'This goes live on Instagram straight away.' }),
      yes, el('button', { className: 'add', textContent: 'Go back', onclick: posting.confirm.no }))));
    return yes.focus();
  }
  if (posting) return root.replaceChildren(el('div', { className: 'bar' },
    el('span', { textContent: posting.say }),
    ...posting.buttons.map(([textContent, onclick]) => el('button', { textContent, onclick }))));
  if (blocked && composer && a) {
    if (!composer.node.isConnected) root.replaceChildren(composer.node);
    return;
  }
  if (blocked && a?.name && !people && path()[0] === 'explore' && !trends) openTrends();
  const view = people || (path()[0] === 'explore' && trends);
  if (blocked && view && a?.name) {
    if (!view.node.isConnected) root.replaceChildren(view.node);
    return;
  }
  if (!blocked) {
    if (!state.accounts.length) return root.replaceChildren();
    const dock = el('div', { className: 'dock' + (path()[0] === 'stories' ? ' low' : '') }, ...state.accounts.map(x => {
      const title = x.id === state.active ? `${label(x)}, current account` : x.expired ? `Log in to ${label(x)} again` : `Switch to ${label(x)}`;
      const b = el('button', { title, ariaLabel: title, onclick: () => pick(x) }, avatar(x));
      if (x.id === state.active) b.setAttribute('aria-current', 'true');
      return b;
    }), state.active && el('button', { className: 'plus', title: 'Add account', ariaLabel: 'Add account', textContent: '+', onclick: add }));
    const bar = favourites && el('div', { className: 'bar' }, el('span', { textContent: barText() }), el('a', { href: '/', textContent: 'Done' }));
    const hint = empty && el('div', { className: 'note', role: 'status', textContent: 'No posts from your Favourites yet. Add people to Favourites in the Instagram app and they’ll show up here.' });
    return root.replaceChildren(...[dock, message || hint, bar].filter(Boolean));
  }

  let action;
  if (!a) action = el('button', { className: 'main', textContent: 'Log in to Instagram', onclick: () => { location.href = '/accounts/login/'; } });
  else if (!a.name) {
    const input = el('input', { placeholder: 'username', ariaLabel: 'Your Instagram username', autocapitalize: 'off', spellcheck: false });
    action = el('form', {
      onsubmit: async e => {
        e.preventDefault();
        const name = input.value.trim().replace(/^@/, '');
        note = /^[a-z0-9._]{1,30}$/i.test(name) ? '' : 'Usernames only have letters, numbers, dots and underscores.';
        note ? render() : update(await ask({ do: 'name', id: a.id, name }));
      },
    }, input, el('button', { className: 'main', textContent: 'Save' }));
  }

  const panel = el('div', { className: 'panel' }, el('div', { className: 'in' },
    el('header', {}, el('div', { className: 'logo', textContent: 'enough' })),
    state.accounts.length && chooser(),
    !a?.name && el('p', { textContent: 'The feed, Explore, Reels and other people’s posts are blocked.' }),
    message, a?.name ? profileCard(a) : action,
    ...(a?.name ? [draftList(),
      el('h2', { textContent: 'Go to' }), el('nav', { className: 'links', ariaLabel: 'Go to' },
        el('a', { href: '/?variant=favorites', textContent: 'Favourites' }),
        el('button', { textContent: 'Grow: ideas and best times', onclick: openGrow }),
        el('a', { href: `/stories/${a.name}/`, textContent: 'My story' }),
        el('button', { textContent: 'Grid preview', onclick: openGrid }),
        el('button', { textContent: 'Who follows you back', onclick: openFollows }),
        el('button', { textContent: 'People to hide or block', onclick: openPeople }),
        el('a', { href: '/your_activity/photos_and_videos/posts/', textContent: 'Manage posts' }),
        el('a', { href: '/ad_tools/', textContent: 'Dashboard' })),
      state.stories && storyTray(), limitPicker(), nightPicker(), storySwitch(), lockButton(), backupButtons()] : [])), a?.name && tabs('/'));
  if (a?.name) {
    panel.ondragover = e => e.preventDefault();
    panel.ondrop = e => { e.preventDefault(); if (e.dataTransfer.files.length) openComposer().addFiles([...e.dataTransfer.files]); };
  }
  root.replaceChildren(panel);
}

function limitPicker() {
  const select = el('select', { ariaLabel: 'Favourites time limit', onchange: async () => update(await ask({ do: 'limit', limit: Number(select.value) })) },
    ...[0, 5, 10, 20, 30, 60].map(n => el('option', { value: n, textContent: n ? `${n} minutes a day` : 'No limit', selected: n === state.limit })));
  return el('section', {}, el('h2', { textContent: 'Favourites time limit' }), select,
    state.spent >= 60 && el('p', { className: 'hint', textContent: `${Math.floor(state.spent / 60)} min in Favourites today` }),
    state.week.some(d => d.seconds >= 60) && weekChart());
}

function weekChart() {
  const minutes = state.week.map(d => Math.floor(d.seconds / 60)), most = Math.max(...minutes);
  return el('div', { className: 'week' }, ...state.week.map((d, i) => {
    const bar = el('b'), date = new Date(d.day);
    bar.style.height = `${Math.max(2, minutes[i] / most * 56)}px`;
    return el('div', {}, el('small', { textContent: minutes[i] || '' }), bar, el('small', { textContent: date.toLocaleDateString([], { weekday: 'short' }) }));
  }));
}

function nightPicker() {
  const select = el('select', { ariaLabel: 'Close Favourites at night', onchange: async () => update(await ask({ do: 'night', night: Number(select.value) })) },
    ...[0, 20, 21, 22, 23].map(n => el('option', { value: n, textContent: n ? `From ${n - 12} pm to 6 am` : 'Never', selected: n === state.night })));
  return el('section', {}, el('h2', { textContent: 'Close Favourites at night' }), select);
}

function storySwitch() {
  const box = el('input', { type: 'checkbox', checked: state.stories, onchange: async () => update(await ask({ do: 'stories', on: box.checked })) });
  box.setAttribute('role', 'switch');
  return el('section', {}, el('h2', { textContent: 'Stories' }), el('label', { className: 'switch' }, 'Stories from Favourites', box),
    el('p', { className: 'hint', textContent: 'Time in them counts towards your limit. People can see that you watched, unless you use Story Preview in Instagram Plus.' }));
}

const storyTray = () => el('section', {}, el('h2', { textContent: 'Stories from Favourites' }), friends().length
  ? el('div', { className: 'faces' }, ...friends().map(name => el('div', {}, el('a', { href: `/stories/${name}/`, ariaLabel: `Story from @${name}` }, avatar({ name }), el('span', { textContent: name })))))
  : el('p', { className: 'hint', textContent: 'Open Favourites for a few seconds, and the people in it show up here.' }));

function lockButton() {
  const text = { none: 'Protect them with a password', locked: 'Unlock to switch accounts', open: 'Password settings' }[state.lock];
  return el('section', {}, el('h2', { textContent: 'Saved logins' }), el('div', { className: 'links' }, el('button', { textContent: text, onclick: () => ask({ do: 'openLock' }) })));
}

function draftList() {
  const day = at => new Date(at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const sorted = drafts.filter(d => !d.account || d.account === state.active).sort((x, y) => (x.at || Infinity) - (y.at || Infinity) || y.updated - x.updated);
  return el('section', {}, el('h2', { textContent: 'Drafts' }),
    ...(sorted.length ? sorted.map(d => el('div', { className: 'row' },
      el('button', { className: 'pick', onclick: () => openDraft(d.id) },
        d.thumb ? el('img', { src: d.thumb, alt: '' }) : el('i', { className: 'blank', textContent: 'Aa' }),
        el('span', {}, d.caption.trim().split('\n')[0] || 'No caption yet', el('small', { className: d.at && d.at < Date.now() ? 'due' : '', textContent: d.at ? (d.at < Date.now() ? 'Ready to post, planned for ' : 'Reminder ') + day(d.at) : 'No date' }))),
      el('button', { className: 'forget', textContent: 'Duplicate', ariaLabel: 'Duplicate draft', onclick: async () => { if (!await ask({ do: 'duplicateDraft', id: d.id })) note = 'The draft couldn’t be duplicated.'; refreshDrafts(); } }),
      el('button', { className: 'forget', textContent: 'Delete', ariaLabel: 'Delete draft', onclick: async () => { if (confirm('Delete this draft?')) { await ask({ do: 'deleteDraft', id: d.id }); refreshDrafts(); } } })))
      : [el('p', { className: 'hint', textContent: 'Drafts and planned posts show up here. Tap + or drop a photo anywhere to start one.' })]));
}

html.toggleAttribute('data-outbox-blocked', true); // hide first, decide once we know who is logged in
html.append(host);
new MutationObserver(() => {
  if (!host.isConnected) html.append(host);
  mark();
}).observe(html, { childList: true, attributes: true });
ask({ do: 'state' }).then(update);
