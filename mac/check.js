// Part of --check. Runs on Enough's own page in a separate test profile, with made-up logins and no network.
const results = [], note = (name, ok, detail = '') => results.push([name, Boolean(ok), String(detail)]);
const send = message => chrome.runtime.sendMessage(message);
const login = async () => (await chrome.cookies.getAll({ domain: 'instagram.com' })).find(c => c.name === 'sessionid')?.value ?? 'none';
const clear = async () => { for (const c of await chrome.cookies.getAll({ domain: 'instagram.com' })) await chrome.cookies.remove({ url: 'https://www.instagram.com/', name: c.name }); };
const put = async id => {
  for (const [name, value] of [['sessionid', id + ':tok:1'], ['ds_user_id', id]]) {
    await chrome.cookies.set({ url: 'https://www.instagram.com/', domain: '.instagram.com', path: '/', secure: true, httpOnly: name === 'sessionid', expirationDate: Date.now() / 1000 + 9999, name, value });
  }
};
let step = 'start';
try {
  note('kept', (await chrome.storage.local.get('probe')).probe === 1);
  await chrome.storage.local.clear(); await chrome.storage.session.clear(); await clear();
  step = 'first login'; await put('111'); let s = await send({ do: 'state' }); note('a login is saved', s?.active === '111', JSON.stringify(s));
  step = 'add'; await send({ do: 'add' }); note('adding an account clears the browser login', await login() === 'none', await login());
  step = 'second login'; await put('222'); s = await send({ do: 'state' }); note('a second login is saved', s?.accounts?.length === 2, JSON.stringify(s));
  step = 'switch'; s = await send({ do: 'switch', id: '111' }); note('accounts switch', s?.active === '111' && (await login()).startsWith('111'), `${JSON.stringify(s)} ${await login()}`);
  step = 'password'; s = await send({ do: 'setPassword', password: 'correct horse' });
  note('a password seals the logins', s?.lock === 'open' && !JSON.stringify(await chrome.storage.local.get('accounts')).includes('tok'), JSON.stringify(s));
  step = 'lock'; await send({ do: 'lock' }); s = await send({ do: 'switch', id: '222' }); note('locked logins stay put', s?.lock === 'locked' && s.active === '111', JSON.stringify(s));
  step = 'unlock'; const wrong = await send({ do: 'unlock', password: 'nope' }); s = await send({ do: 'unlock', password: 'correct horse' }); note('only the right password unlocks', wrong?.wrong && s?.lock === 'open', JSON.stringify([wrong, s]));
  s = await send({ do: 'switch', id: '222' }); note('and switching works again', s?.active === '222' && (await login()).startsWith('222'), JSON.stringify(s));
  step = 'drafts'; const src = 'data:image/jpeg;base64,' + 'A'.repeat(8e6);
  const ok = await send({ do: 'saveDraft', draft: { id: 'big', account: '222', caption: 'x', at: null, thumb: '', media: [{ src, w: 1, h: 1, x: 0, y: 0, alt: '' }] } });
  note('a draft with 8 MB of photos is kept', ok && (await send({ do: 'draft', id: 'big' }))?.media[0].src.length === src.length, ok);
  await send({ do: 'deleteDraft', id: 'big' });
  step = 'dropped photo'; const photo = await send({ do: 'dropped' });
  note('a photo dropped on the Dock icon arrives as a JPEG', photo?.type === 'image/jpeg' && (await createImageBitmap(new Blob([Uint8Array.from(atob(photo.data), x => x.charCodeAt(0))], { type: photo.type }))).width > 0, JSON.stringify(photo)?.slice(0, 200));
  note('and only once', !(await send({ do: 'dropped' }))?.data);
  step = 'reminders'; const plan = (id, ms) => send({ do: 'saveDraft', draft: { id, account: '222', caption: 'Check', at: Date.now() + ms, thumb: '', media: [] } });
  await plan('soon', 4000); await plan('gone', 3600e3); await plan('kept', 3600e3); await send({ do: 'deleteDraft', id: 'gone' });
  await new Promise(done => setTimeout(done, 7000)); note('reminders reach the Mac app', chrome.runtime.sendNativeMessage);
} catch (error) { note(`check stopped at ${step}`, false, error); }
await clear(); await chrome.storage.local.clear(); await chrome.storage.session.clear();
await chrome.storage.local.set({ probe: 1 });
return results;
