// Daily limit, topics, hashtag count, backup. Run: npm i playwright && node features.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { ctx, done, extraRequests, go, isBlocked, page, pass, picture, shot } from './setup.mjs';

await go('/accounts/onetap/?as=111'); await page.getByTitle('@maker.one, current account').waitFor();
const [worker] = ctx.serviceWorkers();
const stored = key => worker.evaluate(async k => (await chrome.storage.local.get(k))[k], key);

await go('/'); await page.getByLabel('Favourites time limit').selectOption('5');
await page.waitForTimeout(300); assert.equal(await stored('limit'), 5);
await go('/?variant=favorites'); await page.getByText('Only your Favourites · 5 min left today').waitFor(); await page.locator('#fav').waitFor({ state: 'visible' });
await worker.evaluate(() => chrome.storage.local.set({ spent: { day: new Date().toDateString(), seconds: 296 } }));
await page.getByText('That’s enough Favourites for today').waitFor({ timeout: 8000 }); await isBlocked(true); assert.equal(await page.locator('#fav').isVisible(), false);
await page.reload(); await page.getByText('That’s enough Favourites for today').waitFor(); await shot('limit');
await worker.evaluate(() => chrome.storage.local.set({ spent: { day: 'yesterday', seconds: 300 } }));
await page.reload(); await page.locator('#fav').waitFor({ state: 'visible' }); pass('Favourites close when the daily limit is used up, and return the next day');
await go('/'); await page.getByLabel('Favourites time limit').selectOption('0');
await page.waitForTimeout(300); await go('/?variant=favorites'); await page.getByText('Only your Favourites', { exact: true }).waitFor(); pass('no limit means no countdown');

await go('/explore/search/keyword/?q=Pottery'); await page.getByRole('button', { name: 'Keep Pottery as a topic' }).click();
await page.getByRole('button', { name: 'Pottery', exact: true }).waitFor(); await go('/explore/'); await page.getByRole('button', { name: 'Pottery', exact: true }).waitFor();
await go('/explore/search/keyword/?q=running'); await page.getByRole('button', { name: 'Remove running from topics' }).click();
await page.getByRole('button', { name: 'Running', exact: true }).waitFor({ state: 'detached' }); pass('topics can be kept and removed');

await go('/'); await page.getByRole('button', { name: 'New post' }).click();
await page.locator('.panel input[type=file]').setInputFiles(picture('a.png', 400, 300, 'teal')); await page.locator('.thumbs img').waitFor();
await page.getByLabel('Caption', { exact: true }).fill('Kiln day #clay #pots'); await page.getByText('20 of 2,200 · 2 hashtags').waitFor(); pass('hashtags are counted');
await page.getByRole('button', { name: 'Save this text for next time' }).click(); await page.getByRole('button', { name: /^Delete saved text/ }).waitFor();
await page.getByRole('button', { name: 'Save draft' }).click(); await page.locator('.pick', { hasText: 'Kiln day' }).waitFor();
await worker.evaluate(() => chrome.storage.local.set({ people: [{ name: 'bad.person', done: { 111: 'Blocked' } }] })); await page.reload();

const saving = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save a backup file' }).click();
const text = fs.readFileSync(await (await saving).path(), 'utf8'), backup = JSON.parse(text);
assert.deepEqual([backup.drafts.length, backup.drafts[0].media.length, backup.templates, backup.people[0].name], [1, 1, ['Kiln day #clay #pots'], 'bad.person']);
assert.doesNotMatch(text, /tok|sessionid|cookies/); await shot('backup'); pass('a backup has the drafts and no logins');

const restore = async content => { await page.getByLabel('Backup file').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(content) }); };
await restore('{"nope":1}'); await page.getByText('That file isn’t an Enough backup').waitFor();
const id = backup.drafts[0].id;
await page.reload(); await restore(JSON.stringify({ ...backup, drafts: [{ ...backup.drafts[0], caption: 'older copy' }] })); await page.getByText('Backup restored').waitFor();
assert.equal((await stored('drafts'))[id].caption, 'Kiln day #clay #pots'); pass('restoring never replaces a draft you already have');

await worker.evaluate(id => chrome.storage.local.remove(['drafts', 'draft:' + id, 'templates', 'topics', 'people']), id); await page.reload();
const nasty = { id: 'nasty', account: '111', caption: 'Nasty', ratio: 'constructor', thumb: 'https://evil.example/x.png', media: [{ src: 'https://evil.example/x.png', w: 1, h: 1 }, { src: 'data:image/jpeg;base64,%%', w: 1, h: 1 }] };
await restore(JSON.stringify({ ...backup, drafts: [...backup.drafts, nasty, { id: '../x' }, null], people: [...backup.people, { name: 'no/pe' }, null] })); await page.getByText('Backup restored').waitFor();
assert.deepEqual(Object.keys(await stored('drafts')).sort(), [id, 'nasty'].sort()); assert.ok(!JSON.stringify(await stored('draft:nasty')).includes('evil')); assert.equal((await stored('draft:nasty')).ratio, 'Original');
assert.deepEqual(await stored('people'), [{ name: 'bad.person', done: { 111: 'Blocked' } }]); assert.ok((await stored('topics')).includes('Pottery')); assert.deepEqual(await stored('templates'), backup.templates);
await page.locator('.pick', { hasText: 'Kiln day' }).click(); await page.locator('.thumbs img').waitFor(); pass('a backup restores fully, and bad entries are dropped');

await page.getByLabel('Alt text for photo 1').fill('Teal bowl on a shelf');
await page.locator('.panel input[type=file]').first().setInputFiles(picture('c.png', 300, 300, 'orange')); await page.getByText('Alt text for photo 2').waitFor(); await page.getByText('1 more photo has no alt text yet').waitFor();
await shot('alt'); await page.getByRole('button', { name: 'Save draft' }).click(); await page.locator('.pick', { hasText: 'Kiln day' }).click(); await page.locator('.thumbs img').nth(1).waitFor();
assert.equal(await page.getByLabel('Alt text for photo 1').inputValue(), 'Teal bowl on a shelf');
await page.getByRole('button', { name: 'Show photo 2' }).click(); await page.getByLabel('Alt text for photo 2').fill('Orange plate');
await page.getByRole('button', { name: 'Continue as @maker.one' }).click(); await page.waitForFunction(() => window.alts?.[1]);
assert.deepEqual(await page.evaluate(() => alts), ['Teal bowl on a shelf', 'Orange plate']); assert.match(await page.locator('#cap').textContent(), /Kiln day/);
await page.click('#share'); await page.getByRole('button', { name: 'Post as @maker.one' }).click(); await page.getByRole('button', { name: /^Not yet/ }).click();
await page.evaluate(() => { window.noAlt = true; }); await page.getByRole('button', { name: 'Continue as @maker.one' }).click(); await page.getByRole('button', { name: 'Copy alt text' }).waitFor({ timeout: 8000 });
pass('alt text is kept in drafts and handed to Instagram, or offered to copy');

await worker.evaluate(() => chrome.storage.local.set({ spent: { day: new Date().toDateString(), seconds: 750 } }));
await page.goto('about:blank'); await go('/'); await page.getByText('12 min in Favourites today').waitFor();
assert.deepEqual(await worker.evaluate(async () => (await chrome.commands.getAll()).filter(c => c.name === 'new-post').map(c => c.description)), ['New post']);
await page.goto('about:blank'); await go('/#outbox-new'); await page.locator('.owner').getByText('@maker.one').waitFor(); assert.equal(new URL(page.url()).hash, '');
await page.locator('.panel input[type=file]').first().setInputFiles(picture('d.png', 1000, 1000, 'teal')); await page.getByRole('button', { name: 'Tall' }).click();
await page.getByRole('button', { name: 'Continue as @maker.one' }).click(); await page.waitForFunction(() => window.got);
assert.deepEqual(await page.evaluate(() => got), [['image/jpeg', 750, 1000]]); pass('the New post shortcut opens the composer, 3:4 crops, and minutes today are shown');

await page.goto('about:blank'); await go('/#outbox-new'); await page.locator('.owner').waitFor();
const wide = `${process.env.TMPDIR || '/tmp'}/enough-wide-${process.pid}.png`;
execSync(`python3 -c "from PIL import Image; a=Image.new('RGB',(900,300),'red'); a.paste('lime',(300,0,600,300)); a.paste('blue',(600,0,900,300)); a.save('${wide}')"`);
await page.locator('.panel input[type=file]').first().setInputFiles(wide);
await page.getByRole('button', { name: 'Split into 3 slides' }).click(); await page.locator('.thumbs img').nth(2).waitFor(); fs.rmSync(wide); assert.equal(await page.getByRole('button', { name: /^Split into/ }).count(), 0);
const colour = () => page.locator('.shot').evaluate(async img => { await img.decode(); const x = new OffscreenCanvas(1, 1).getContext('2d'); x.drawImage(img, img.naturalWidth / 2, img.naturalHeight / 2, 1, 1, 0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v > 128 ? 1 : 0).join(''); });
const slides = []; for (const n of [1, 2, 3]) { await page.getByRole('button', { name: `Show photo ${n}` }).click(); slides.push(await colour()); }
assert.deepEqual(slides, ['100', '010', '001']);
await page.locator('.panel input[type=file]').first().setInputFiles(picture('e.png', 800, 600, 'teal')); await page.locator('.thumbs img').nth(3).waitFor();
await page.getByRole('button', { name: 'Rotate' }).click(); await page.waitForFunction(() => { const i = document.querySelector('outbox-ui').shadowRoot.querySelector('.shot'); return i.naturalWidth === 600 && i.naturalHeight === 800; });
pass('a wide photo splits into slides in order, and photos rotate');

const closed = async p => { await page.goto('about:blank'); await go(p); await page.locator('.tabs').waitFor(); await isBlocked(true); };
await go('/?variant=favorites'); await page.locator('#fav').waitFor({ state: 'visible' });
for (let i = 0; i < 30 && !JSON.stringify(await stored('accounts')).includes('good.friend'); i++) await page.waitForTimeout(300);
assert.deepEqual((await stored('accounts'))[111].friends, ['good.friend']);
await closed('/stories/good.friend/1/'); await go('/'); await page.getByRole('switch', { name: 'Stories from Favourites' }).click();
await page.getByRole('link', { name: 'Story from @good.friend' }).click(); await page.locator('.dock').waitFor(); await isBlocked(false); assert.equal(new URL(page.url()).pathname, '/stories/good.friend/');
await page.evaluate(() => history.pushState({}, '', '/stories/pushy/1/')); await isBlocked(true); await closed('/stories/pushy/'); await closed('/good.friend/');
await worker.evaluate(() => chrome.storage.local.set({ limit: 5, spent: { day: new Date().toDateString(), seconds: 300 } })); await closed('/stories/good.friend/'); await page.getByText('That’s enough Favourites for today').waitFor();
await go('/'); await page.locator('.tabs').waitFor(); await page.setViewportSize({ width: 390, height: 1500 }); await shot('stories');
pass('stories open only from Favourites, only when switched on, and within the daily limit');

await worker.evaluate(() => { const ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return d.toDateString(); }; return chrome.storage.local.set({ limit: 0, spent: { day: ago(1), seconds: 600, past: { [ago(3)]: 1500, [ago(9)]: 6000 } } }); });
await go('/?variant=favorites'); await page.locator('#fav').waitFor({ state: 'visible' });
for (let i = 0; i < 30 && (await stored('spent')).day !== new Date().toDateString(); i++) await page.waitForTimeout(300);
await go('/'); await page.locator('.week').waitFor(); assert.deepEqual(await page.locator('.week small:first-child').allTextContents(), ['', '', '', '25', '', '10', '']); await shot('week');
await page.getByLabel('Close Favourites at night').selectOption('22'); await page.waitForTimeout(300); assert.equal(await stored('night'), 22);
await worker.evaluate(() => chrome.storage.local.set({ night: Math.max(1, new Date().getHours()) }));
await go('/?variant=favorites'); await page.getByText('Favourites are closed for the night').waitFor(); await isBlocked(true); await closed('/stories/good.friend/');
await worker.evaluate(() => chrome.storage.local.set({ night: 0 })); pass('Favourites close at night, and the week adds up');
await page.goto('about:blank'); await go('/#outbox-new'); await page.locator('.owner').waitFor(); const at = page.getByLabel('Remind me to post at');
await page.getByRole('button', { name: 'Tomorrow, 9 am' }).click(); const next = new Date(); next.setDate(next.getDate() + 1);
assert.equal(await at.inputValue(), `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}T09:00`);
await page.getByRole('button', { name: 'No reminder' }).click(); assert.equal(await at.inputValue(), ''); pass('quick reminders fill in the date');

await go('/maker.one/'); for (let i = 0; i < 30 && !(await stored('accounts'))[111].grid; i++) await page.waitForTimeout(200);
await go('/'); await page.getByRole('button', { name: 'Grid preview' }).click(); await page.locator('.grid > div img').nth(1).waitFor();
assert.equal(await page.locator('.grid > div').count(), 2); assert.equal(await page.locator('.grid > button').count(), 1); await shot('grid');
await page.getByRole('button', { name: 'Draft: Kiln day' }).click(); await page.locator('.owner').waitFor(); await page.getByRole('button', { name: 'Close' }).click(); pass('drafts show on top of your own grid');
const dir = fs.mkdtempSync(`${process.env.TMPDIR || '/tmp'}/enough-export-`);
fs.writeFileSync(dir + '/make.py', `
import json, sys, zipfile
one = lambda n: {"title": "", "string_list_data": [{"href": "https://www.instagram.com/" + n, "value": n, "timestamp": 1}]}
new = lambda n: {"title": n, "string_list_data": [{"href": "https://www.instagram.com/_u/" + n, "timestamp": 1}]}
def make(f, followers):
    z = zipfile.ZipFile(f, "w", zipfile.ZIP_DEFLATED); base = "connections/followers_and_following/"
    z.writestr("media/big.bin", b"x" * 300000); z.writestr(base + "followers_1.json", json.dumps([one(n) for n in followers[:2]]))
    z.writestr(base + "followers_2.json", json.dumps([one(n) for n in followers[2:]]), zipfile.ZIP_STORED)
    z.writestr(base + "following.json", json.dumps({"relationships_following": [new("friend_a"), new("star"), new("<b>bad")]})); z.close()
d = sys.argv[1]
make(d + "/one.zip", ["friend_a", "fan", "leaver"]); make(d + "/two.zip", ["friend_a", "fan", "newcomer"])
zipfile.ZipFile(d + "/html.zip", "w").writestr("connections/followers_and_following/followers_1.html", "<p>")
`); execSync(`python3 ${dir}/make.py ${dir}`);
await page.getByRole('button', { name: 'Who follows you back' }).click(); const pickZip = f => page.getByLabel('Instagram export').setInputFiles(`${dir}/${f}`);
const groups = () => page.locator('[role=status] section').evaluateAll(all => all.map(s => [s.querySelector('h2').textContent.replace(/since .* \(/, '('), ...[...s.querySelectorAll('.who')].map(w => w.textContent)]));
await pickZip('html.zip'); await page.getByText('weren’t in there').waitFor();
await pickZip('one.zip'); await page.getByText('Don’t follow you back (1)').waitFor(); assert.deepEqual(await groups(), [['Don’t follow you back (1)', '@star'], ['You don’t follow back (2)', '@fan', '@leaver']]);
await pickZip('two.zip'); await page.getByText('@newcomer').waitFor(); assert.deepEqual((await groups())[0], ['Gone (1)', '@leaver']); await shot('follows');
fs.rmSync(dir, { recursive: true }); pass('who follows you back comes from the export alone, and shows who left');

const cdp = await ctx.newCDPSession(page), worlds = []; cdp.on('Runtime.executionContextCreated', e => worlds.push(e.context)); cdp.on('Runtime.executionContextsCleared', () => { worlds.length = 0; }); await cdp.send('Runtime.enable');
const inside = async expression => { const r = await cdp.send('Runtime.evaluate', { expression, contextId: worlds.findLast(w => w.name.startsWith('Enough')).id, awaitPromise: true, returnByValue: true }); assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails)); return r.result.value; };
const jpeg = fs.readFileSync(picture('dock.png', 640, 480, 'teal')).toString('base64');
await worker.evaluate(data => { globalThis.left = [{ name: 'a.png', type: 'image/png', data }, { name: 'b.png', type: 'image/png', data }]; actions.dropped = async () => left.shift() ?? {}; }, jpeg);
await page.goto('about:blank'); await go('/#outbox-new'); await page.locator('.thumbs img').nth(1).waitFor(); pass('photos dropped on the Mac Dock icon open in the composer');
await inside(`globalThis.LanguageModel = { availability: async () => 'available', create: async () => ({ prompt: async ([{ content }]) => { globalThis.asked = content; await new Promise(r => setTimeout(r, 400)); return ' "A teal square." '; }, destroy() {} }) }; 1`);
await page.getByRole('button', { name: 'Show photo 1' }).click(); await page.getByRole('button', { name: 'Suggest alt text' }).click();
await page.getByText('Check it before you post').waitFor(); const alt = n => page.getByLabel(`Alt text for photo ${n}`); assert.equal(await alt(1).inputValue(), 'A teal square.');
assert.equal(await inside('asked[1].type + (asked[1].value instanceof Blob)'), 'imagetrue');
await page.getByRole('button', { name: 'Show photo 2' }).click(); await page.getByRole('button', { name: 'Suggest alt text' }).click(); await alt(2).fill('My own words'); await page.waitForTimeout(700); assert.equal(await alt(2).inputValue(), 'My own words');
pass('AI alt text is only a suggestion, and never replaces your own words');

await go('/someone/'); await go('/maker.one/'); for (let i = 0; i < 30 && !(await stored('posts:111')); i++) await page.waitForTimeout(200);
const kept = await stored('posts:111'); assert.equal(kept.length, 10); assert.ok(!kept.some(p => p.code === 'THEIRS'));
await worker.evaluate(async () => { const { accounts } = await chrome.storage.local.get('accounts'); accounts[111].seen = { 'Tue Dec 01 2026': 1200, ...accounts[111].seen }; await chrome.storage.local.set({ accounts }); });
await go('/'); await page.getByRole('button', { name: 'Grow: ideas' }).click(); await page.getByText('Best format').waitFor();
const facts = await page.locator('.fact').allInnerTexts(); await page.waitForTimeout(500); await shot('grow');
assert.ok(facts.some(f => /\+50 since/.test(f)) && facts.some(f => /carousels, 3\.0 times/.test(f)) && facts.some(f => /6\sPM to 9\sPM/.test(f)) && facts.some(f => /#glaze/.test(f)), facts.join('|'));
await page.getByText('Make a part two of “Glaze test 3”').waitFor(); await page.getByText('on 9 of your posts').waitFor();
await page.getByRole('button', { name: /^Start: Make a part two/ }).click(); assert.match(await page.getByLabel('Caption', { exact: true }).getAttribute('placeholder'), /part two/);
await page.getByRole('button', { name: /^Your best time, 6/ }).click(); assert.match(await page.getByLabel('Remind me to post at').inputValue(), /T18:00$/); pass('Grow learns from your own posts only, and plans at your best time');
const cdp2 = await ctx.newCDPSession(page), worlds2 = []; cdp2.on('Runtime.executionContextCreated', e => worlds2.push(e.context)); cdp2.on('Runtime.executionContextsCleared', () => { worlds2.length = 0; }); await cdp2.send('Runtime.enable'); await go('/'); await page.locator('.tabs').waitFor();
const run2 = async expression => { const r = await cdp2.send('Runtime.evaluate', { expression, contextId: worlds2.findLast(w => w.name.startsWith('Enough')).id, awaitPromise: true, returnByValue: true }); assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails)); return r.result.value; };
const same = await run2(`(() => { const p = (n, score, kind) => ({ code: 'x' + n, at: Date.now() - (n + 3) * 864e5, score, kind, text: '' }); return [insights([1,2,3].map(n => p(n, 5, 1))), insights([...Array(12).keys()].map(n => p(n, 100, n % 2 ? 1 : 8))), insights([...Array(12).keys()].map(n => p(n, n ? 100 : 99999, n < 2 ? 2 : 1)))]; })()`);
assert.deepEqual(same[0], { count: 3 }); assert.ok(!same[1].format && !same[1].hour && !same[2].format, JSON.stringify(same)); pass('too few posts, no difference, or one lucky post make no claim');
await run2(`globalThis.LanguageModel = { availability: async () => 'available', create: async () => ({ prompt: async p => { globalThis.asked = p; return '1. Film the **glaze** going on\\n- <img src=x> Show the kiln shelf'; }, destroy() {} }) }; 1`);
await page.getByRole('button', { name: 'Grow: ideas' }).click(); await page.getByRole('button', { name: 'Ideas made for you' }).click(); await page.getByText('from your own captions').waitFor();
assert.deepEqual(await page.locator('.who').allTextContents(), ['Film the glaze going on', '<img src=x> Show the kiln shelf']); assert.match(await run2('asked'), /Glaze test 3/); pass('AI ideas come from your own captions, as plain text');
assert.deepEqual(extraRequests, []); pass('no requests of its own to Instagram');
await done();
