// Loads the extension in Chromium against a fake instagram.com. Shared by the test files. Needs openssl, and Python with Pillow.
import { chromium } from 'playwright';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-'));
execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${tmp}/k -out ${tmp}/c -days 1 -subj /CN=www.instagram.com 2>/dev/null`);
export const users = { 111: 'maker.one', 222: 'maker_two' }, dead = new Set(), extraRequests = [];
// Four evening carousels that do well, five morning photos, one post from today, and one by somebody else.
const feed = id => { const at = (days, hour) => { const d = new Date(); d.setDate(d.getDate() - days); d.setHours(hour, 5, 0, 0); return d.getTime() / 1000; };
  const own = (code, taken_at, media_type, like_count, text, username = users[id]) => ({ code, taken_at, media_type, like_count, comment_count: 10, caption: { text }, user: { username } });
  return [...[3, 8, 12, 17].map((d, i) => own('C' + i, at(d, 19), 8, 290 + i, `Glaze test ${i} #glaze`)), ...[4, 6, 9, 14, 20].map((d, i) => own('P' + i, at(d, 9), 1, 90 + i, `Studio ${i}`)), own('NEW', at(0, 0), 2, 1, 'Fresh'), own('THEIRS', at(5, 19), 8, 99999, 'Not mine', 'someone')]; };
const server = https.createServer({ key: fs.readFileSync(tmp + '/k'), cert: fs.readFileSync(tmp + '/c') }, (q, r) => {
  const url = new URL(q.url, 'https://x'), id = url.searchParams.get('as') ?? q.headers.cookie?.match(/sessionid=(\d+)/)?.[1];
  if (url.pathname === '/graphql/query') {
    if (url.searchParams.get('own')) return r.end(JSON.stringify({ data: { user: { username: users[id], full_name: 'Maker <b>Two</b>', biography: 'Runs, rides\nand builds things', media_count: 48, follower_count: 1250, following_count: 310 } }, feed: feed(id) }));
    const post = (code, like_count, text, user, extra) => ({ media: { code, like_count, media_type: 2, play_count: 5000, caption: { text }, user: { username: user }, ...extra } });
    const items = [post('A1', 10, 'Small post #run', 'aa'), post('A2', 90000, 'Big <img src=x onerror=alert(1)> post #run #pune', 'bb', { clips_metadata: { music_info: { music_asset_info: { title: 'Song', display_artist: 'Singer' } } } }),
      post('A3', 500, 'Written by someone hidden', 'bad.person'), post('A4', 400, 'With @bad.person today', 'cc'), ...Array.from({ length: 15 }, (_, n) => post('B' + n, 100 + n, 'Filler ' + n, 'dd'))];
    return r.end('for (;;);' + JSON.stringify({ sectional_items: [{ medias: items }] }) + '\n' + JSON.stringify({ label: 'done' }));
  }
  if (url.pathname === '/pic.svg') { r.setHeader('content-type', 'image/svg+xml'); return r.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="#357"/></svg>'); }
  if (url.pathname.startsWith('/api/')) { extraRequests.push(url.pathname); return r.end('{}'); }
  const login = url.searchParams.get('as');
  const base = '; Domain=.instagram.com; Path=/; Secure; Max-Age=9999';
  if (login) r.setHeader('set-cookie', [`sessionid=${login}%3Atok%3A1${base}; HttpOnly`, `ds_user_id=${login}${base}`, `csrftoken=c${login}${base}`, `mid=device${base}`]);
  if (dead.has(id)) r.setHeader('set-cookie', ['sessionid', 'ds_user_id'].map(n => `${n}=; Domain=.instagram.com; Path=/; Max-Age=0`));
  r.setHeader('content-type', 'text/html');
  r.setHeader('content-security-policy', "default-src 'self' 'unsafe-inline'; require-trusted-types-for 'script'");
  r.end(`<body><script>
    function openCreate() {
      const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.id = 'up';
      const i = document.createElement('input'); i.type = 'file'; i.multiple = true; d.append('upload', i); document.body.append(d);
      i.onchange = async () => {
        const f = [...i.files], b = await Promise.all(f.map(x => x.type.startsWith('image') ? createImageBitmap(x) : {}));
        window.gotFiles = f; window.got = f.map((x, n) => [x.type, b[n].width, b[n].height]);
        const box = document.createElement('div'); box.contentEditable = 'true'; box.id = 'cap';
        box.onpaste = e => { e.preventDefault(); box.textContent = e.clipboardData.getData('text/plain'); };
        const s = document.createElement('button'); s.id = 'share'; s.textContent = 'Share'; s.onclick = () => { window.shared = (window.shared || 0) + 1; d.remove(); }; const acc = document.createElement('div'); acc.setAttribute('role', 'button'); acc.append(Object.assign(document.createElement('span'), { textContent: 'Accessibility' }));
        window.alts = f.map(() => '');
        acc.onclick = () => { if (!window.noAlt) f.forEach((_, n) => { const a = document.createElement('input'); a.placeholder = 'Write alt text...'; a.oninput = () => { window.alts[n] = a.value; }; d.append(a); }); };
        d.append(box, s, acc);
      };
    }
    const load = q => { const x = new XMLHttpRequest(); x.open('POST', '/graphql/query' + q); x.send(); };
    if (location.pathname.startsWith('/explore')) load(''); else if (location.pathname === '/${users[id]}/') load('?own=1');
    function menu() {
      const d = document.createElement('div'); d.setAttribute('role', 'dialog');
      for (const t of ['Block', 'Restrict', 'Report']) { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { d.replaceChildren('Block them?', Object.assign(document.createElement('button'), { textContent: 'Confirm', id: 'confirm', onclick: () => { document.body.dataset.blocked = 1; d.remove(); } })); }; d.append(b); }
      document.body.append(d);
    }</script><nav>${id ? `<a href="/${users[id]}/"><img alt="${users[id]}'s profile picture" src="/pic.svg" width=20></a>` : ''}<a href="/explore/">Explore</a><a href="#" onclick="openCreate()"><svg aria-label="Post" width=20 height=20></svg></a></nav>
    <div id=stories>stories</div><main>${url.searchParams.has('empty') ? '' : `<article id=fav><a href="/good.friend/">good.friend</a><button id=like>Like</button> favourite post</article>
    <article id=stranger><a href="/pushy/">pushy</a><button>Follow</button> stranger</article><article id=ad><span>Sponsored</span> ad</article>`}${id && url.pathname === `/${users[id]}/` ? '<a href="/x/p/G1/"><img src="/pic.svg?1" width=9></a><a href="/x/reel/G2/"><img src="/pic.svg?2" width=9></a>' : ''}<b id=who>${id}</b><a role=button onclick="menu()"><svg aria-label="Options" width=20 height=20></svg></a><ul><li id=c1><a href="/bad.person/">bad.person</a> rude comment</li><li id=c2><a href="/nice/">nice</a> kind comment</li></ul><a id=collab href="/friend/reel/COLLAB/" onclick="event.preventDefault();history.pushState({},'','/friend/reel/COLLAB/')">collab</a><a id=post href="/p/MINE/" onclick="event.preventDefault();history.pushState({},'','/p/MINE/')">post</a></main></body>`);
});
await new Promise(r => server.listen(0, r));

const ext = path.resolve(import.meta.dirname, '../extension');
export const ctx = await chromium.launchPersistentContext(tmp + '/profile', {
  channel: 'chromium', headless: true, ignoreHTTPSErrors: true, colorScheme: process.env.DARK ? 'dark' : 'light',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-proxy-server', '--ignore-certificate-errors',
    `--host-resolver-rules=MAP www.instagram.com 127.0.0.1:${server.address().port}`],
});
export const page = await ctx.newPage(), site = 'https://www.instagram.com';
page.on('dialog', d => d.accept());
page.on('pageerror', e => { throw e; });
export const go = p => page.goto(site + p);
export const isBlocked = want => page.waitForFunction(w => document.documentElement.hasAttribute('data-outbox-blocked') === w, want, { timeout: 5000 });
export const check = async (p, want) => { await go(p); await page.locator(want ? '.panel' : '.dock').waitFor({ timeout: 5000 }); await isBlocked(want); assert.equal(await page.locator('#who').isVisible(), !want, p); };
export const shot = n => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
export const pass = m => console.log('ok  ' + m);

export const picture = (name, w, h, color) => { const f = `${tmp}/${name}`; execSync(`python3 -c "from PIL import Image; Image.new('RGB',(${w},${h}),'${color}').save('${f}')"`); return f; };
export const done = async () => { await ctx.close(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); };
