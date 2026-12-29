const HOME = 'https://www.instagram.com/';
// These identify the browser, not the login, so every account shares them.
const DEVICE = new Set(['mid', 'ig_did', 'datr', 'ig_nrcb', 'dpr', 'wd', 'ps_l', 'ps_n']);

// Saved logins stay readable by this file only, never by code running in the Instagram tab.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

// ---- password ----
// With a password set, saved cookies are AES-GCM sealed. The key lives in session storage, which Chrome empties when it closes.
const b64 = bytes => btoa(Array.from(new Uint8Array(bytes), b => String.fromCharCode(b)).join(''));
const bytes = text => Uint8Array.from(atob(text), ch => ch.charCodeAt(0));

async function derive(password, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: 600000 }, base, 256));
}
const aes = key => crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function encrypt(value, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: b64(iv), data: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(key), new TextEncoder().encode(JSON.stringify(value)))) };
}
const decrypt = async ({ iv, data }, key) =>
  JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, await aes(key), bytes(data))));

async function lockState() {
  const { lock } = await chrome.storage.local.get('lock');
  if (!lock) return 'none';
  return (await chrome.storage.session.get('key')).key ? 'open' : 'locked';
}
const isLocked = async () => await lockState() === 'locked';
const seal = async cookies => await lockState() === 'none' ? cookies : encrypt(cookies, (await chrome.storage.session.get('key')).key);
const unseal = async saved => Array.isArray(saved) ? saved : decrypt(saved, (await chrome.storage.session.get('key')).key);

// One cookie job at a time, so a save can never see a half-finished switch.
let queue = Promise.resolve();
const run = job => (queue = queue.then(() => job(), () => job()));

const TOPICS = ['Running', 'Fitness', 'Cycling', 'Travel', 'Food', 'Comedy', 'Fashion', 'Music', 'Tech', 'Movies'];
const load = async () => ({ accounts: {}, active: null, people: [], topics: TOPICS, limit: 0, spent: {}, stories: false, night: 0, ...(await chrome.storage.local.get(['accounts', 'active', 'people', 'topics', 'limit', 'spent', 'stories', 'night'])) });

// Seconds of Favourites used since midnight, on this computer's clock.
const spentToday = spent => spent.day === new Date().toDateString() ? spent.seconds : 0;
// The last seven days, today last.
const spentWeek = spent => Array.from({ length: 7 }, (_, i) => {
  const date = new Date(); date.setDate(date.getDate() - 6 + i);
  const day = date.toDateString();
  return { day, seconds: (day === spent.day ? spent.seconds : spent.past?.[day]) || 0 };
});

async function liveLogin() {
  const cookies = (await chrome.cookies.getAll({ domain: 'instagram.com' })).filter(c => !DEVICE.has(c.name));
  const value = name => cookies.find(c => c.name === name)?.value;
  const id = value('ds_user_id'), session = value('sessionid');
  // The session starts with its owner's id. A mismatch means a login is still in progress.
  const ok = id && session && decodeURIComponent(session).startsWith(id + ':');
  return { cookies, id: ok ? id : null, loggedOut: !session };
}

async function capture() {
  const locked = await isLocked();
  // An interrupted switch can't be undone without the password. Until then the browser's login isn't to be trusted.
  if (locked && (await chrome.storage.local.get('unfinished')).unfinished) return publicState();
  await recover();
  const { accounts, active } = await load();
  const { cookies, id, loggedOut } = await liveLogin();
  if (id) {
    // While locked nothing can be sealed, so the older copy stays and unlocking refreshes it.
    accounts[id] = { cookies: [], ...accounts[id], id, expired: false, ...(!locked && { cookies: await seal(cookies) }) };
    await chrome.storage.local.set({ accounts, active: id });
  } else if (loggedOut && active) {
    if (accounts[active]) Object.assign(accounts[active], { expired: true, cookies: [] });
    await chrome.storage.local.set({ accounts, active: null });
  }
  return publicState();
}

async function publicState() {
  const { accounts, active, people, topics, limit, spent, stories, night } = await load();
  const lock = await lockState(), stuck = lock === 'locked' && Boolean((await chrome.storage.local.get('unfinished')).unfinished);
  return { active, lock, stuck, people, topics, limit, stories, night, week: spentWeek(spent), spent: spentToday(spent), left: limit ? Math.max(0, limit * 60 - spentToday(spent)) : null, accounts: Object.values(accounts).map(({ cookies, ...rest }) => rest) };
}

const address = c => `https://${c.domain.replace(/^\./, '')}${c.path}`;

// If Chrome quits halfway through a switch, `unfinished` still holds the login that was there before.
async function replaceCookies(next) {
  await chrome.storage.local.set({ unfinished: await seal((await liveLogin()).cookies) });
  await swapCookies(next);
  await chrome.storage.local.remove('unfinished');
}

async function recover() {
  const { unfinished } = await chrome.storage.local.get('unfinished');
  if (!unfinished) return;
  await swapCookies(await unseal(unfinished));
  await chrome.storage.local.remove('unfinished');
  await goAll(HOME);
}

async function swapCookies(next) {
  for (const c of (await liveLogin()).cookies) await chrome.cookies.remove({ url: address(c), name: c.name });
  for (const { hostOnly, session, domain, ...c } of next) {
    await chrome.cookies.set({ ...c, url: address({ ...c, domain }), ...(hostOnly ? {} : { domain }) });
  }
}

const instagramTabs = async () =>
  (await chrome.tabs.query({ url: 'https://*.instagram.com/*' })).filter(t => !t.incognito);

async function goAll(url) {
  await Promise.all((await instagramTabs()).map(t => chrome.tabs.update(t.id, { url })));
}

const actions = {
  state: capture,

  async switch({ id }) {
    await capture();
    if (await isLocked()) return publicState();
    const { accounts, active } = await load();
    if (id === active) return publicState();
    const before = (await liveLogin()).cookies;
    try {
      await replaceCookies(await unseal(accounts[id].cookies));
      if ((await liveLogin()).id !== id) throw new Error('expired');
    } catch {
      await replaceCookies(before);
      accounts[id].expired = true;
      await chrome.storage.local.set({ accounts });
      return publicState();
    }
    await chrome.storage.local.set({ active: id });
    await goAll(HOME);
    return publicState();
  },

  // Clears the login from the browser without logging out, so the saved one keeps working.
  async add() {
    await capture();
    if (await isLocked()) return publicState();
    await chrome.storage.local.set({ active: null });
    await replaceCookies([]);
    await goAll(HOME + 'accounts/login/');
  },

  async forget({ id }) {
    const { accounts, active } = await load();
    if (id !== active) { delete accounts[id]; await chrome.storage.local.remove(['followers:' + id, 'posts:' + id]); }
    await chrome.storage.local.set({ accounts });
    return publicState();
  },

  async name({ id, name, photo }) {
    const { accounts } = await load();
    if (accounts[id] && /^[a-z0-9._]{1,30}$/i.test(name)) {
      Object.assign(accounts[id], { name: name.toLowerCase(), ...(photo && { photo }) });
      await chrome.storage.local.set({ accounts });
    }
    return publicState();
  },

  async profile({ id, profile }) {
    const { accounts } = await load();
    if (accounts[id]) {
      const seen = { ...accounts[id].seen, [new Date().toDateString()]: profile.counts[1][0] }; // followers by day
      Object.assign(accounts[id], { profile, seen: Object.fromEntries(Object.entries(seen).slice(-90)) });
    }
    await chrome.storage.local.set({ accounts });
    return publicState();
  },
};

Object.assign(actions, {
  async openLock() {
    await chrome.tabs.create({ url: 'lock.html' });
    return publicState();
  },

  async library() {
    const { drafts = {}, templates = [], ideas = [] } = await chrome.storage.local.get(['drafts', 'templates', 'ideas']);
    return { drafts: Object.values(drafts), templates, ideas };
  },

  async draft({ id }) {
    return (await chrome.storage.local.get('draft:' + id))['draft:' + id] ?? null;
  },

  // The list keeps a thumbnail and caption. The full photos sit under their own key and load only when opened.
  async saveDraft({ draft }) {
    const { drafts = {} } = await chrome.storage.local.get('drafts');
    const { id, account, caption, at, thumb } = draft;
    drafts[id] = { id, account, caption, at, thumb, updated: Date.now() };
    await chrome.storage.local.set({ ['draft:' + id]: draft, drafts });
    await chrome.alarms.clear('draft:' + id);
    if (at > Date.now()) await chrome.alarms.create('draft:' + id, { when: at });
    await badge();
    return true;
  },

  async deleteDraft({ id }) {
    const { drafts = {} } = await chrome.storage.local.get('drafts');
    delete drafts[id];
    await chrome.storage.local.set({ drafts });
    await chrome.storage.local.remove('draft:' + id);
    await chrome.alarms.clear('draft:' + id);
    await badge();
    return true;
  },

  async duplicateDraft({ id }) {
    const draft = await actions.draft({ id });
    return draft && actions.saveDraft({ draft: { ...draft, id: crypto.randomUUID(), at: null } });
  },

  async people({ people }) {
    await chrome.storage.local.set({ people });
    return publicState();
  },

  async topics({ topics }) {
    await chrome.storage.local.set({ topics });
    return publicState();
  },

  // Minutes of Favourites a day. 0 means no limit.
  async limit({ limit }) {
    await chrome.storage.local.set({ limit });
    return publicState();
  },

  async stories({ on }) {
    await chrome.storage.local.set({ stories: on });
    return publicState();
  },

  // The hour Favourites close until 6 in the morning. 0 means never.
  async night({ night }) {
    await chrome.storage.local.set({ night });
    return publicState();
  },

  // People seen in an account's Favourites, latest first.
  // shortcut: someone you drop from Favourites stays until 30 others push them out, read Instagram's own list if that matters
  async friends({ id, names }) {
    const { accounts } = await load();
    if (accounts[id]) {
      accounts[id].friends = [...new Set([...names, ...(accounts[id].friends || [])])].slice(0, 30);
      await chrome.storage.local.set({ accounts });
    }
    return publicState();
  },

  // Your own profile's pictures, for the grid preview.
  async grid({ id, grid }) {
    const { accounts } = await load();
    if (accounts[id]) { accounts[id].grid = grid; await chrome.storage.local.set({ accounts }); }
    return publicState();
  },

  // Your own posts, latest hundred, for what works and when.
  async learn({ id, posts }) {
    const key = 'posts:' + id, old = (await chrome.storage.local.get(key))[key] || [];
    const all = [...new Map([...old, ...posts].map(p => [p.code, p])).values()].sort((a, b) => b.at - a.at).slice(0, 100);
    await chrome.storage.local.set({ [key]: all });
    return all;
  },
  async posts({ id }) {
    return (await chrome.storage.local.get('posts:' + id))['posts:' + id] || [];
  },

  // Keeps the latest list of followers and gives back the one before.
  async followers({ id, names }) {
    const key = 'followers:' + id, before = (await chrome.storage.local.get(key))[key];
    await chrome.storage.local.set({ [key]: { at: Date.now(), names } });
    return before || {};
  },

  async spend({ seconds }) {
    const { spent } = await load();
    await chrome.storage.local.set({ spent: { day: new Date().toDateString(), seconds: spentToday(spent) + seconds, past: Object.fromEntries(spentWeek(spent).map(d => [d.day, d.seconds])) } });
    return publicState();
  },

  // The next photo dropped on the Mac app's Dock icon, if any.
  async dropped() {
    return await chrome.runtime.sendNativeMessage?.('enough', { take: true }) ?? null;
  },

  async templates({ templates }) {
    await chrome.storage.local.set({ templates });
    return { templates };
  },

  async ideas({ ideas }) {
    await chrome.storage.local.set({ ideas });
    return { ideas };
  },

  // Posts a week you aim for. 0 means no goal.
  async goal({ id, goal }) {
    const { accounts } = await load();
    if (accounts[id]) { accounts[id].goal = goal; await chrome.storage.local.set({ accounts }); }
    return publicState();
  },
});

// Only Enough's own password page may use these, never code in an Instagram tab.
const lockActions = {
  async setPassword({ password }) {
    if (typeof password !== 'string' || password.length < 8 || await lockState() !== 'none') return null;
    await capture();
    const { accounts } = await load();
    const salt = b64(crypto.getRandomValues(new Uint8Array(16))), key = await derive(password, salt);
    for (const a of Object.values(accounts)) a.cookies = await encrypt(a.cookies, key);
    await chrome.storage.session.set({ key });
    await chrome.storage.local.set({ accounts, lock: { salt, check: await encrypt('ok', key) } }); // together, so logins are never sealed without a lock to open them
    return publicState();
  },

  async unlock({ password }) {
    const { lock } = await chrome.storage.local.get('lock');
    if (!lock) return publicState();
    const key = await derive(String(password), lock.salt);
    try { await decrypt(lock.check, key); } catch { return { ...(await publicState()), wrong: true }; }
    await chrome.storage.session.set({ key });
    return capture();
  },

  async lock() {
    await capture();
    await chrome.storage.session.remove('key');
    return publicState();
  },

  async removePassword() {
    if (await lockState() !== 'open') return null;
    await capture();
    const { accounts } = await load();
    for (const a of Object.values(accounts)) a.cookies = await unseal(a.cookies);
    await chrome.storage.local.set({ accounts, lock: null });
    await chrome.storage.session.remove('key');
    return publicState();
  },

  // For a forgotten password. The sealed logins can't be read again, so each account logs in once more.
  async forgetLogins() {
    const { accounts } = await load();
    for (const a of Object.values(accounts)) Object.assign(a, { cookies: [], expired: true });
    await chrome.storage.local.set({ accounts, lock: null });
    await chrome.storage.local.remove('unfinished');
    await chrome.storage.session.remove('key');
    return capture();
  },
};

// The number on the toolbar button: planned posts whose time has come.
async function badge() {
  const { drafts = {} } = await chrome.storage.local.get('drafts');
  const due = Object.values(drafts).filter(d => d.at && d.at <= Date.now()).length;
  await chrome.action.setBadgeText({ text: due ? String(due) : '' });
  await tellMac(due);
}

const reminder = (draft, accounts) => {
  const owner = accounts[draft.account]?.name;
  return { title: owner ? `Time to post as @${owner}` : 'Time to post', message: draft.caption.trim().split('\n')[0].slice(0, 120) || 'Your planned post is ready.' };
};

// Only the Mac app has native messaging. macOS gets the whole list each time, so it can remind you while Enough is closed.
async function tellMac(due) {
  if (!chrome.runtime.sendNativeMessage) return;
  const { drafts = {} } = await chrome.storage.local.get('drafts'), { accounts } = await load();
  const reminders = Object.values(drafts).filter(d => d.at > Date.now()).map(d => ({ id: d.id, at: d.at, ...reminder(d, accounts) }));
  await chrome.runtime.sendNativeMessage('enough', { reminders, due }).catch(console.error);
}
chrome.action.setBadgeBackgroundColor({ color: '#e5341d' });
badge();

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  await badge();
  if (chrome.runtime.sendNativeMessage) return; // the Mac app has already told macOS
  const draft = (await chrome.storage.local.get('drafts')).drafts?.[name.slice(6)];
  if (!draft) return;
  chrome.notifications?.create(name, { type: 'basic', iconUrl: 'icon128.png', requireInteraction: true, ...reminder(draft, (await load()).accounts) });
});

// The Mac app's WebKit may lack notifications and cookie events. Logins are still saved on every page load.
chrome.notifications?.onClicked.addListener(name => {
  chrome.notifications.clear(name);
  chrome.tabs.create({ url: HOME + '#outbox=' + name.slice(6) });
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const own = sender.url?.startsWith(chrome.runtime.getURL('lock.html'));
  const action = Object.hasOwn(actions, message.do) ? actions[message.do] : own && Object.hasOwn(lockActions, message.do) ? lockActions[message.do] : null;
  if (!action) return;
  run(() => action(message)).then(state => { reply(state); if (own) tellTabs(state); }, error => { console.error(error); reply(null); });
  return true;
});

// Instagram refreshes its cookies as you use it. Keep the saved copy current, and notice logins and logouts.
let timer;
chrome.cookies.onChanged?.addListener(({ cookie }) => {
  if (!cookie.domain.endsWith('instagram.com') || DEVICE.has(cookie.name)) return;
  clearTimeout(timer);
  timer = setTimeout(async () => tellTabs(await run(capture)), 500);
});
async function tellTabs(state) {
  if (state) for (const tab of await instagramTabs()) chrome.tabs.sendMessage(tab.id, state).catch(() => {});
}

chrome.commands?.onCommand.addListener(name => { if (name === 'new-post') chrome.tabs.create({ url: HOME + '#outbox-new' }); });
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: HOME }));
