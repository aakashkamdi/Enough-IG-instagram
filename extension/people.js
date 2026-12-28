// People you don't want to see. Names you add are hidden wherever Enough can hide them, and Block or Restrict is a click away.
const NAME = /^[a-z0-9._]{1,30}$/i;
let people = null; // the open screen: this one, or one from plus.js

const hiddenNames = () => (state?.people || []).map(p => p.name.toLowerCase());
const mentions = text => {
  const words = new Set(text.toLowerCase().match(/[a-z0-9._]+/g)?.map(w => w.replace(/^\.+|\.+$/g, '')));
  return hiddenNames().some(n => words.has(n));
};

// On your own pages: their comments, likes, notifications and chats.
function hidePeople() {
  const names = new Set(hiddenNames());
  if (!names.size || blocked || posting || path()[0] === 'accounts') return;
  for (const node of document.querySelectorAll('body a[href^="/"], body span:not(:has(*))')) {
    const name = node.tagName === 'A' ? node.getAttribute('href').match(/^\/([^/]+)\/?$/)?.[1] : node.textContent.trim();
    if (name && names.has(name.toLowerCase())) (node.closest('li, [role=listitem], [role=button]') || node).setAttribute('data-outbox-hide', '');
  }
}
new MutationObserver(hidePeople).observe(document, { childList: true, subtree: true });

function openPeople() {
  const save = async next => { const done = await ask({ do: 'people', people: next }); if (done) { state = done; paint(); } };
  const input = el('textarea', { rows: 3, placeholder: 'Usernames, one per line', ariaLabel: 'Usernames to hide' });
  const list = el('div'), status = el('div', { role: 'status' });

  function addNames() {
    const typed = input.value.split(/[\s,]+/).map(n => n.replace(/^@/, '').toLowerCase()).filter(Boolean);
    const bad = typed.filter(n => !NAME.test(n)), have = new Set(hiddenNames());
    const fresh = [...new Set(typed)].filter(n => NAME.test(n) && !have.has(n));
    status.replaceChildren(...(bad.length ? [el('div', { className: 'note', textContent: `These don’t look like usernames: ${bad.slice(0, 5).join(', ')}` })] : []));
    input.value = bad.join('\n');
    if (fresh.length) save([...state.people, ...fresh.map(name => ({ name, done: {} }))]);
  }

  function paint() {
    list.replaceChildren(...(state.people.length ? state.people.map(p => el('div', { className: 'row' },
      el('span', { className: 'who' }, '@' + p.name, el('small', { textContent: p.done[state.active] || 'Hidden in Enough' })),
      ...['Block', 'Restrict'].map(act => el('button', { className: 'forget', textContent: act, ariaLabel: `${act} @${p.name}`, onclick: () => {
        sessionStorage.outboxAct = JSON.stringify({ name: p.name, act });
        location.href = `/${p.name}/`;
      } })),
      el('button', { className: 'forget', textContent: 'Remove', ariaLabel: `Remove @${p.name} from this list`, onclick: () => save(state.people.filter(x => x.name !== p.name)) })))
      : [el('p', { className: 'hint', textContent: 'Nobody yet. Paste a whole list if you have one.' })]));
  }

  const node = el('div', { className: 'panel sheet' }, el('div', { className: 'in wide' },
    el('header', {}, el('h1', { textContent: 'People' }), el('button', { type: 'button', className: 'forget', textContent: 'Close', onclick: () => { people = null; render(); } })),
    el('p', { textContent: 'Anyone here disappears from your Favourites, trends, comments, notifications and chats. They aren’t told.' }),
    el('div', { className: 'cols' },
      el('div', {}, status, input, el('button', { type: 'button', className: 'main gap', textContent: 'Hide these people', onclick: addNames }), list),
      el('div', {}, el('h2', { textContent: 'Instagram’s own controls' }), el('nav', { className: 'links', ariaLabel: 'Instagram’s own controls' }, ...[
        ['blocked_accounts/', 'Blocked'], ['restricted_accounts/', 'Restricted'], ['muted_accounts/', 'Muted'], ['close_friends/', 'Close Friends'],
        ['hide_story_and_live/', 'Hide my story'], ['settings/v2/hidden_words/', 'Hidden words'], ['comments/', 'Who can comment'], ['messages_and_story_replies/', 'Who can message'],
        ['settings/v2/tags_and_mentions/', 'Tags and mentions'], ['settings/v2/account_privacy/', 'Private account'],
      ].map(([to, textContent]) => el('a', { href: '/accounts/' + to, textContent })))))));
  for (const type of ['keydown', 'keyup', 'keypress']) node.addEventListener(type, e => e.stopPropagation());
  people = { node };
  paint();
  render();
}

// Opens Instagram's own menu on a profile that stays hidden. Instagram asks you to confirm a block; Enough never confirms it for you.
// shortcut: reads English menu labels, add other languages if the Instagram UI isn't in English
async function actOn({ name, act }) {
  const back = () => { location.href = '/#outbox-people'; };
  posting = { say: `${act === 'Block' ? 'Blocking' : 'Restricting'} @${name}. Finish in Instagram’s window, then press Done.`, buttons: [
    ['Done', async () => {
      await ask({ do: 'people', people: state.people.map(p => p.name === name ? { ...p, done: { ...p.done, [state.active]: act + 'ed' } } : p) });
      back();
    }],
    ['Cancel', back]] };
  gate();
  const until = async look => { for (let i = 0; i < 40; i++) { const hit = look(); if (hit) return hit; await wait(250); } };
  const options = await until(() => document.querySelector('main svg[aria-label="Options"]')?.closest('[role=button], button, a'));
  options?.click();
  const button = options && await until(() => [...document.querySelectorAll('[role=dialog] button, [role=dialog] [role=button]')].find(b => b.textContent.trim() === act));
  if (button) return button.click();
  posting.say = `Enough couldn’t find ${act} for @${name}. The account may be gone, or already ${act.toLowerCase()}ed.`;
  render();
}

const wantedAct = JSON.parse(sessionStorage.outboxAct || 'null');
delete sessionStorage.outboxAct;
if (wantedAct && path()[0] === wantedAct.name) actOn(wantedAct);
if (location.hash === '#outbox-people') {
  history.replaceState(history.state, '', '/');
  ask({ do: 'state' }).then(s => { if (s?.active) { state = s; openPeople(); } });
}
