const HOME = 'https://www.instagram.com/';
// These identify the browser, not the login, so every account shares them.
const DEVICE = new Set(['mid', 'ig_did', 'datr', 'ig_nrcb', 'dpr', 'wd', 'ps_l', 'ps_n']);

// Saved logins stay readable by this file only, never by code running in the Instagram tab.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

// One cookie job at a time, so a save can never see a half-finished switch.
let queue = Promise.resolve();
const run = job => (queue = queue.then(() => job(), () => job()));

const TOPICS = ['Running', 'Fitness', 'Cycling', 'Travel', 'Food', 'Comedy', 'Fashion', 'Music', 'Tech', 'Movies'];
const load = async () => ({ accounts: {}, active: null, people: [], topics: TOPICS, limit: 0, spent: {}, ...(await chrome.storage.local.get(['accounts', 'active', 'people', 'topics', 'limit', 'spent'])) });

// Seconds of Favourites used since midnight, on this computer's clock.
const spentToday = spent => spent.day === new Date().toDateString() ? spent.seconds : 0;

async function liveLogin() {
  const cookies = (await chrome.cookies.getAll({ domain: 'instagram.com' })).filter(c => !DEVICE.has(c.name));
  const value = name => cookies.find(c => c.name === name)?.value;
  const id = value('ds_user_id'), session = value('sessionid');
  // The session starts with its owner's id. A mismatch means a login is still in progress.
  const ok = id && session && decodeURIComponent(session).startsWith(id + ':');
  return { cookies, id: ok ? id : null, loggedOut: !session };
}

async function capture() {
  await recover();
  const { accounts, active } = await load();
  const { cookies, id, loggedOut } = await liveLogin();
  if (id) {
    accounts[id] = { ...accounts[id], id, cookies, expired: false };
    await chrome.storage.local.set({ accounts, active: id });
  } else if (loggedOut && active) {
    if (accounts[active]) Object.assign(accounts[active], { expired: true, cookies: [] });
    await chrome.storage.local.set({ accounts, active: null });
  }
  return publicState();
}

async function publicState() {
  const { accounts, active, people, topics, limit, spent } = await load();
  return { active, people, topics, limit, left: limit ? Math.max(0, limit * 60 - spentToday(spent)) : null, accounts: Object.values(accounts).map(({ cookies, ...rest }) => rest) };
}

const address = c => `https://${c.domain.replace(/^\./, '')}${c.path}`;

// If Chrome quits halfway through a switch, `unfinished` still holds the login that was there before.
async function replaceCookies(next) {
  await chrome.storage.local.set({ unfinished: (await liveLogin()).cookies });
  await swapCookies(next);
  await chrome.storage.local.remove('unfinished');
}

async function recover() {
  const { unfinished } = await chrome.storage.local.get('unfinished');
  if (!unfinished) return;
  await swapCookies(unfinished);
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
    const { accounts, active } = await load();
    if (id === active) return publicState();
    const before = (await liveLogin()).cookies;
    try {
      await replaceCookies(accounts[id].cookies);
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
    await chrome.storage.local.set({ active: null });
    await replaceCookies([]);
    await goAll(HOME + 'accounts/login/');
  },

  async forget({ id }) {
    const { accounts, active } = await load();
    if (id !== active) delete accounts[id];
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
    if (accounts[id]) accounts[id].profile = profile;
    await chrome.storage.local.set({ accounts });
    return publicState();
  },
};

Object.assign(actions, {
  async library() {
    const { drafts = {}, templates = [] } = await chrome.storage.local.get(['drafts', 'templates']);
    return { drafts: Object.values(drafts), templates };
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
    return true;
  },

  async deleteDraft({ id }) {
    const { drafts = {} } = await chrome.storage.local.get('drafts');
    delete drafts[id];
    await chrome.storage.local.set({ drafts });
    await chrome.storage.local.remove('draft:' + id);
    await chrome.alarms.clear('draft:' + id);
    return true;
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

  async spend({ seconds }) {
    const { spent } = await load();
    await chrome.storage.local.set({ spent: { day: new Date().toDateString(), seconds: spentToday(spent) + seconds } });
    return publicState();
  },

  async templates({ templates }) {
    await chrome.storage.local.set({ templates });
    return { templates };
  },
});

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  const draft = (await chrome.storage.local.get('drafts')).drafts?.[name.slice(6)];
  if (!draft) return;
  const owner = (await load()).accounts[draft.account]?.name;
  chrome.notifications.create(name, {
    type: 'basic', iconUrl: 'icon128.png', title: owner ? `Time to post as @${owner}` : 'Time to post', requireInteraction: true,
    message: draft.caption.trim().split('\n')[0].slice(0, 120) || 'Your planned post is ready.',
  });
});

chrome.notifications.onClicked.addListener(name => {
  chrome.notifications.clear(name);
  chrome.tabs.create({ url: HOME + '#outbox=' + name.slice(6) });
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!Object.hasOwn(actions, message.do)) return;
  run(() => actions[message.do](message)).then(reply, error => { console.error(error); reply(null); });
  return true;
});

// Instagram refreshes its cookies as you use it. Keep the saved copy current, and notice logins and logouts.
let timer;
chrome.cookies.onChanged.addListener(({ cookie }) => {
  if (!cookie.domain.endsWith('instagram.com') || DEVICE.has(cookie.name)) return;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const state = await run(capture);
    for (const tab of await instagramTabs()) chrome.tabs.sendMessage(tab.id, state).catch(() => {});
  }, 500);
});

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: HOME }));
