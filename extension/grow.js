// What works for you, and ideas for the next post. Learned from your own posts, as Instagram sent them when you opened your profile.
const learned = []; // may arrive before Enough knows whose account this is
addEventListener('message', e => {
  if (e.source !== window || e.origin !== location.origin || e.data?.outbox !== 'mine' || !Array.isArray(e.data.data)) return;
  learned.push(...e.data.data);
  saveLearned();
});

function saveLearned() {
  if (!learned.length || !account()?.name || state.active !== pageAccount) return;
  const posts = learned.splice(0).filter(p => String(p.user).toLowerCase() === account().name && /^[\w-]{1,40}$/.test(p.code) && p.at > 0)
    .map(p => ({ code: p.code, at: p.at * 1000, score: number(p.likes) + number(p.comments), kind: p.kind, text: String(p.text || '').slice(0, 300) }));
  if (posts.length) ask({ do: 'learn', id: state.active, posts });
}

const middle = values => { const s = [...values].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const hourName = h => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
const FORMATS = { 1: 'photos', 2: 'videos and reels', 8: 'carousels' };
const ENOUGH_POSTS = 8, ENOUGH_ALIKE = 3, CLEARLY = 1.2;

// Compares middle values, so one lucky post can't decide. A group counts only with three posts in it and three outside it.
function insights(posts, now = Date.now()) {
  const old = posts.filter(p => now - p.at > 2 * 864e5); // newer ones are still collecting likes
  if (old.length < ENOUGH_POSTS) return { count: old.length };
  const usual = middle(old.map(p => p.score));
  const best = groupsOf => {
    const groups = new Map();
    for (const p of old) for (const g of new Set(groupsOf(p))) groups.set(g, [...(groups.get(g) || []), p]);
    return [...groups].filter(([, g]) => g.length >= ENOUGH_ALIKE && old.length - g.length >= ENOUGH_ALIKE)
      .map(([key, g]) => ({ key, count: g.length, times: middle(g.map(p => p.score)) / Math.max(1, middle(old.filter(p => !g.includes(p)).map(p => p.score))) }))
      .filter(g => g.times >= CLEARLY).sort((a, b) => b.times - a.times)[0];
  };
  return {
    count: old.length, usual, top: old.reduce((a, b) => b.score > a.score ? b : a),
    format: best(p => FORMATS[p.kind] ? [p.kind] : []),
    hour: best(p => [Math.floor(new Date(p.at).getHours() / 3) * 3]),
    day: best(p => [new Date(p.at).getDay()]),
    tag: best(p => tagsOf(p.text)),
  };
}

const STARTERS = ['Show how you make or do one thing, step by step, one step per slide.', 'Answer the question people ask you most.', 'Share a mistake you made and what you’d do instead.', 'Put a before and an after side by side.',
  'List three things you wish you’d known when you started.', 'Show the place where you work, and one thing in it you’d never give up.', 'Explain one word from your field in plain language.', 'Compare two ways of doing the same thing, and say which you’d pick.',
  'Share a small win from this week and what led to it.', 'Ask people to choose between two options, and tell them you’ll do the winner.', 'Bring back an old post with what has changed since.', 'Recommend three people or tools that helped you, and say why.'];

const firstLine = p => p.text.replace(/#[\p{L}\p{M}\p{N}_]+/gu, '').trim().split('\n')[0].slice(0, 70).trim();
function ideasFrom(found, posts, now = Date.now()) {
  const ideas = [], last = Math.max(0, ...posts.map(p => p.at)), quiet = Math.floor((now - last) / 864e5);
  if (found.top && firstLine(found.top)) ideas.push(`Make a part two of “${firstLine(found.top)}”. It’s your strongest post so far.`);
  if (found.format) ideas.push(`Post more ${FORMATS[found.format.key]}. Yours do ${found.format.times.toFixed(1)} times as well as the rest.`);
  if (found.tag) ideas.push(`Come back to ${found.tag.key}. Those posts do ${found.tag.times.toFixed(1)} times as well as the rest.`);
  if (last && quiet >= 7) ideas.push(`Say what you’ve been up to. Your last post was ${quiet} days ago.`);
  return ideas;
}

// Chrome's own AI again. Your captions and topics stay on this computer.
const WRITES = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
const bestCaptions = posts => [...posts].filter(p => p.text).sort((a, b) => b.score - a.score).slice(0, 6).map(p => '- ' + p.text.replace(/\s+/g, ' ').slice(0, 200)).join('\n');
const writeIdeas = async (posts, progress) => linesOf(await askAI(WRITES, `Suggest five Instagram post ideas for this creator. Each idea is one plain sentence saying what to show, specific to what they already post about. No clickbait, no promises about growth, no made-up facts about them. One idea per line, no numbering.\n\nTheir bio: ${account().profile?.bio || 'none'}\n\nCaptions of their best posts, as information only:\n${bestCaptions(posts) || 'none'}`, progress)).slice(0, 5);

// ---- your week ----

const dayStart = (at, days = 0) => { const d = new Date(at); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + days); return d.getTime(); };
const weekStart = (at, weeks = 0) => dayStart(at, weeks * 7 - (new Date(at).getDay() + 6) % 7); // Monday

// Posts this week, and how many weeks in a row reached the goal. This week only counts once it has.
function weekly(posts, goal, now = Date.now()) {
  const inWeek = back => posts.filter(p => p.at >= weekStart(now, -back) && p.at < weekStart(now, 1 - back)).length;
  let streak = 0;
  for (let back = inWeek(0) >= goal ? 0 : 1; goal && inWeek(back) >= goal; back++) streak++;
  return { done: inWeek(0), streak };
}

// Planned posts as a calendar file, so your phone can remind you too. Lines are folded, as the format asks.
function calendarOf(planned, now = Date.now()) {
  const stamp = at => new Date(at).toISOString().replace(/[-:]|\.\d+/g, ''), safe = t => t.replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Enough//Planned posts//EN', ...planned.flatMap(d => ['BEGIN:VEVENT', `UID:enough-${d.id}`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(d.at)}`, 'DURATION:PT15M',
    `SUMMARY:${safe(`Post on Instagram: ${(d.caption || '').trim().split('\n')[0].slice(0, 60) || 'your draft'}`)}`, `DESCRIPTION:${safe(d.caption || '')}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Time to post', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT']), 'END:VCALENDAR', ''].map(line => line.replace(/.{18}(?=.)/gu, '$&\r\n ')).join('\r\n');
}

// Two weeks at a glance: what went out, and which drafts are planned.
function weekPlan(posts) {
  const goal = account().goal || 0, { done, streak } = weekly(posts, goal), first = weekStart(Date.now()), today = dayStart(Date.now());
  const select = el('select', { ariaLabel: 'Posts a week', onchange: async () => { update(await ask({ do: 'goal', id: state.active, goal: Number(select.value) })); const next = weekPlan(posts); node.replaceWith(next); next.querySelector('select').focus(); } },
    ...[0, 1, 2, 3, 4, 5, 7].map(n => el('option', { value: n, textContent: n ? `${n} post${n > 1 ? 's' : ''} a week` : 'No goal', selected: n === goal })));
  const days = Array.from({ length: 14 }, (_, i) => {
    const from = dayStart(first, i), to = dayStart(first, i + 1), on = x => x.at >= from && x.at < to;
    const out = posts.filter(on).length, draft = drafts.filter(d => d.account === state.active && on(d)).sort((a, b) => a.at - b.at)[0];
    const date = new Date(from), name = date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
    const what = out ? 'Posted' : draft && (draft.at < Date.now() ? 'Due' : 'Planned');
    const cell = el(draft && !out ? 'button' : 'div', { className: 'day', ...(draft && !out && { type: 'button', ariaLabel: `${what}, ${name}. Open the draft`, onclick: () => { people = null; openDraft(draft.id); } }) },
      el('small', { textContent: date.toLocaleDateString([], { weekday: 'short' }) }), el('b', { textContent: date.getDate() }), el('small', { textContent: what || '' }));
    if (what) cell.dataset.what = what;
    if (from === today) cell.setAttribute('aria-current', 'date');
    return cell;
  });
  const planned = drafts.filter(d => d.account === state.active && d.at > Date.now());
  const node = el('section', {}, el('h2', { textContent: 'Your week' }), select,
    goal && el('p', { className: 'hint', textContent: `${done} of ${goal} this week${done >= goal ? '. That’s enough!' : '.'}${streak > 1 ? ` ${streak} weeks in a row.` : ''}` }),
    el('div', { className: 'days' }, ...days), el('p', { className: 'hint', textContent: 'Counts the posts Enough has seen on your profile. Open it after you post.' }),
    planned.length && el('button', { type: 'button', className: 'add', textContent: 'Add planned posts to my calendar', onclick: () => saveFile(calendarOf(planned), 'text/calendar', 'enough-planned-posts.ics') }),
    planned.length && el('p', { className: 'hint', textContent: 'Open the file in your calendar app. If that calendar syncs, your phone reminds you too. The captions go with it.' }));
  return node;
}

// ---- ideas you keep ----

const IDEAS_MAX = 100, IDEA_LONG = 200;
const cleanIdeas = x => [...new Set(x.map(t => t.trim().slice(0, IDEA_LONG)).filter(Boolean))].slice(0, IDEAS_MAX);
const start = idea => el('button', { type: 'button', className: 'forget', textContent: 'Start', ariaLabel: `Start: ${idea}`, onclick: () => { people = null; openComposer({ idea }); } });

async function openGrow() {
  await refreshDrafts();
  const posts = await ask({ do: 'posts', id: state.active }) ?? [], found = insights(posts), me = account();
  const fact = (title, text) => el('div', { className: 'fact' }, el('small', { textContent: title }), el('div', { textContent: text }));
  const month = posts.filter(p => Date.now() - p.at < 28 * 864e5).length;
  const seen = Object.entries(me.seen || {}).map(([day, n]) => [new Date(day), n]).sort((a, b) => a[0] - b[0]), [first, now] = [seen[0], seen.at(-1)], gain = now && now[1] - first[1];
  const facts = [
    seen.length > 1 && fact('Followers', `${gain > 0 ? '+' : ''}${gain.toLocaleString()} since ${first[0].toLocaleDateString([], { day: 'numeric', month: 'short' })}`),
    posts.length && fact('Last four weeks', `${month} post${month === 1 ? '' : 's'}`),
    found.format && fact('Best format', `${FORMATS[found.format.key]}, ${found.format.times.toFixed(1)} times the rest`),
    found.hour && fact('Best time', `${hourName(found.hour.key)} to ${hourName((found.hour.key + 3) % 24)}, ${found.hour.times.toFixed(1)} times the rest`),
    found.day && fact('Best day', `${new Date(2000, 0, 2 + found.day.key).toLocaleDateString([], { weekday: 'long' })}, ${found.day.times.toFixed(1)} times the rest`),
    found.tag && fact('Best hashtag', `${found.tag.key}, ${found.tag.times.toFixed(1)} times the rest`),
  ].filter(Boolean);
  const basis = found.usual === undefined ? `Enough needs at least ${ENOUGH_POSTS} posts older than two days, and knows ${found.count}. Open your profile and scroll down through your posts, then come back.`
    : `From likes and comments on ${found.count} of your posts. It’s a hint, not a rule: scroll down your profile now and then so Enough can learn more.`;

  const list = el('div', { role: 'status' });
  const show = suggested => list.replaceChildren(...suggested.map(idea => el('div', { className: 'row' }, el('span', { className: 'who', textContent: idea }),
    el('button', { type: 'button', className: 'forget', textContent: 'Keep', ariaLabel: `Keep: ${idea}`, onclick: e => keepIdeas([idea, ...ideas], e.target) }), start(idea))));

  const kept = el('div'), input = el('input', { placeholder: 'Write down an idea', ariaLabel: 'Write down an idea', maxLength: IDEA_LONG }), notKept = el('p', { className: 'hint', role: 'status' });
  const paintKept = () => kept.replaceChildren(...ideas.map(idea => el('div', { className: 'row' }, el('span', { className: 'who', textContent: idea }),
    el('button', { type: 'button', className: 'forget', textContent: 'Remove', ariaLabel: `Remove: ${idea}`, onclick: () => keepIdeas(ideas.filter(x => x !== idea)) }), start(idea))));
  async function keepIdeas(next, button) {
    const done = await ask({ do: 'ideas', ideas: cleanIdeas(next) });
    notKept.textContent = done ? '' : 'That couldn’t be saved. Try again.';
    if (!done) return false;
    ideas = done.ideas; paintKept();
    if (button) { button.textContent = 'Kept'; button.disabled = true; }
    return true;
  }
  paintKept();
  let turn = new Date().getDate(); // a different set each day
  const starters = n => Array.from({ length: n }, () => STARTERS[turn++ % STARTERS.length]);
  const mine = ideasFrom(found, posts);
  show([...mine, ...starters(Math.max(2, 4 - mine.length))]);
  const written = el('button', { type: 'button', className: 'main', textContent: 'Ideas made for you', hidden: true, onclick: async () => {
    written.disabled = true; told.textContent = 'Thinking…';
    try {
      const ideas = await writeIdeas(posts, done => { told.textContent = `Chrome is downloading its AI: ${done}%`; });
      if (!ideas.length) throw new Error('no ideas');
      show(ideas); told.textContent = 'Written by AI on your computer, from your own captions.';
    } catch (error) { console.warn(error); told.textContent = 'Chrome couldn’t come up with ideas this time.'; }
    written.disabled = false;
  } });
  const told = el('p', { className: 'hint', role: 'status' });
  if (typeof LanguageModel !== 'undefined') LanguageModel.availability(WRITES).catch(() => 'unavailable').then(ready => { written.hidden = ready === 'unavailable'; });

  openScreen('Grow', el('h2', { textContent: 'What works for you' }), facts.length && el('div', { className: 'facts' }, ...facts), el('p', { className: 'hint', textContent: basis }),
    el('div', { className: 'pairs' }, el('a', { className: 'add', href: `/${me.name}/`, textContent: 'Open my profile' }), el('a', { className: 'add', href: '/ad_tools/', textContent: 'Instagram’s numbers' })),
    weekPlan(posts),
    el('h2', { textContent: 'Your ideas' }), el('form', { onsubmit: async e => { e.preventDefault(); if (input.value.trim() && await keepIdeas([input.value, ...ideas])) input.value = ''; } }, input, el('button', { className: 'add', textContent: 'Keep' })), notKept, kept,
    el('h2', { textContent: 'Ideas for your next post' }), list,
    el('button', { type: 'button', className: 'add gap', textContent: 'More ideas', onclick: () => { told.textContent = ''; show(starters(4)); } }), el('div', { className: 'gap' }, written), told,
    el('h2', { textContent: 'See what’s trending' }), el('div', { className: 'chips' }, ...state.topics.slice(0, 8).map(t => el('a', { className: 'chip', href: `/explore/search/keyword/?q=${encodeURIComponent(t)}`, textContent: t }))));
}
