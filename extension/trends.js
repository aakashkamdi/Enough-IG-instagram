// What's trending on Instagram, in words. Instagram's Explore page loads underneath, stays hidden, and only its text is shown.
const POSTS_MAX = 12;
const found = new Map(); // posts Instagram has sent this page, by code
let trends = null;

const number = n => Number.isFinite(n) && n > 0 ? n : 0;
const short = n => new Intl.NumberFormat('en', { notation: 'compact' }).format(n);
const tagsOf = text => (text.match(/#[\p{L}\p{M}\p{N}_]+/gu) || []).map(t => t.toLowerCase());

addEventListener('message', e => {
  if (e.source !== window || e.origin !== location.origin) return;
  const { outbox: type, data } = e.data || {};
  if (type === 'posts' && Array.isArray(data)) {
    for (const p of data) found.set(String(p.code), { text: String(p.text).slice(0, 2200), user: String(p.user || ''), likes: number(p.likes), plays: number(p.plays), kind: p.kind, audio: String(p.audio || '').slice(0, 120) });
    trends?.paint();
  }
  if (type === 'profile' && data) { seenProfiles.set(String(data.username), data); saveProfile(); }
});

const common = (values, least) => {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts].filter(([, n]) => n >= least).sort((a, b) => b[1] - a[1]);
};

function openTrends() {
  const topic = new URLSearchParams(location.search).get('q') || '';
  const list = el('div'), glance = el('div'), written = el('div', { role: 'status' });
  const goTopic = q => { location.href = q ? `/explore/search/keyword/?q=${encodeURIComponent(q)}` : '/explore/'; };
  const chip = (name, on, q) => { const b = el('button', { type: 'button', className: 'chip', textContent: name, onclick: () => goTopic(q) }); b.setAttribute('aria-pressed', on); return b; };
  const isTopic = t => t.toLowerCase() === topic.toLowerCase();
  const input = el('input', { placeholder: 'Any other topic', ariaLabel: 'Topic', value: state.topics.some(isTopic) ? '' : topic });
  const chips = el('div', { className: 'chips' });
  const keepTopics = async topics => { const done = await ask({ do: 'topics', topics }); if (done) { state = done; paintChips(); } };
  function paintChips() {
    const kept = state.topics.some(isTopic);
    chips.replaceChildren(chip('For you', !topic, ''), ...state.topics.map(t => chip(t, isTopic(t), t.toLowerCase())),
      ...(topic ? [el('button', { type: 'button', className: 'forget', textContent: kept ? `Remove ${topic} from topics` : `Keep ${topic} as a topic`,
        onclick: () => keepTopics(kept ? state.topics.filter(t => !isTopic(t)) : [...state.topics, topic]) })] : []));
  }
  let late = false;

  const posts = () => [...found.values()].filter(p => !mentions(`${p.user} ${p.text}`)).sort((a, b) => b.likes - a.likes);

  function paint() {
    const all = posts(), shown = all.slice(0, POSTS_MAX);
    if (!shown.length) return list.replaceChildren(el('p', { textContent: late ? 'Instagram didn’t send any posts for this. Try another topic, or come back later.' : 'Reading Instagram for you…' }));
    const reels = all.filter(p => p.kind === 2).length, tags = common(all.flatMap(p => [...new Set(tagsOf(p.text))]), 2).slice(0, 8), audio = common(all.map(p => p.audio).filter(Boolean), 1).slice(0, 3);
    glance.replaceChildren(el('section', { className: 'topic' }, el('h2', { textContent: 'At a glance' }),
      el('p', { textContent: `${reels} of the ${all.length} posts here are reels.` }),
      tags.length && el('p', { textContent: `Hashtags that keep coming up: ${tags.map(([t]) => t).join(' ')}` }),
      audio.length && el('p', { textContent: `Audio in use: ${audio.map(([a]) => a).join('; ')}.` }),
      written));
    list.replaceChildren(el('section', { className: 'topic' }, el('h2', { textContent: 'Most liked' }), el('ol', {}, ...shown.map(p => {
      const text = p.text.replace(/#[\p{L}\p{M}\p{N}_]+/gu, '').replace(/\s+/g, ' ').trim();
      return el('li', {}, el('p', { textContent: text.length > 220 ? text.slice(0, 220) + '…' : text || 'No caption, only hashtags.' }),
        el('small', { textContent: [p.kind === 2 ? 'Reel' : p.kind === 8 ? 'Carousel' : 'Photo', p.likes && short(p.likes) + ' likes', p.plays && short(p.plays) + ' plays', p.audio].filter(Boolean).join(' · ') }));
    }))), el('p', { className: 'end', textContent: 'That’s enough. You’re caught up.' }));
  }

  // Chrome's own summariser. It runs on this computer, so no caption leaves it.
  async function offerSummary() {
    if (typeof Summarizer === 'undefined') return;
    const languages = { expectedInputLanguages: ['en'], outputLanguage: 'en' };
    const ready = await Summarizer.availability(languages).catch(() => 'unavailable');
    if (ready === 'unavailable') return;
    const say = text => written.replaceChildren(el('p', { className: 'written', textContent: text }));
    written.replaceChildren(el('button', { type: 'button', className: 'add', textContent: 'Write me a summary', onclick: async () => {
      say('Writing…');
      try {
        const writer = await Summarizer.create({ ...languages, type: 'key-points', format: 'plain-text', length: 'medium',
          sharedContext: 'These are captions of posts trending on Instagram. Say what topics and formats are popular. Name no private people.',
          monitor: m => m.addEventListener('downloadprogress', e => say(`Chrome is downloading its summariser: ${Math.round(e.loaded * 100)}%`)) });
        say('Writing…');
        say(await writer.summarize(posts().slice(0, 20).map(p => '- ' + p.text.slice(0, 300)).join('\n')));
        writer.destroy();
      } catch (error) { console.warn(error); say('Chrome couldn’t write a summary this time. The list below still has everything.'); }
    } }), ready === 'available' ? '' : el('p', { className: 'hint', textContent: 'The first time, Chrome downloads its summariser. It’s large, so use Wi-Fi.' }));
  }

  const node = el('div', { className: 'panel' }, el('div', { className: 'in wide' },
    el('header', {}, el('h1', { textContent: 'Trending on Instagram' }), el('a', { className: 'forget', href: '/', textContent: 'Close' })),
    el('p', { textContent: 'Captions only, no pictures or names. Pick a topic.' }),
    chips,
    el('form', { className: 'ask', onsubmit: e => { e.preventDefault(); if (input.value.trim()) goTopic(input.value.trim()); } }, input, el('button', { className: 'add', textContent: 'Look' })),
    glance, list));
  for (const type of ['keydown', 'keyup', 'keypress']) node.addEventListener(type, e => e.stopPropagation());
  setTimeout(() => { late = true; paint(); }, 12000);
  trends = { node, paint };
  paintChips();
  paint();
  offerSummary();
}
