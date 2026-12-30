// Dock photos, Grow, the weekly plan and on-device AI. Run: npm i playwright && node grow.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ctx, done, extraRequests, go, isBlocked, page, pass, picture, shot } from './setup.mjs';

await go('/accounts/onetap/?as=111'); await page.getByTitle('@maker.one, current account').waitFor();
const [worker] = ctx.serviceWorkers();
const stored = key => worker.evaluate(async k => (await chrome.storage.local.get(k))[k], key);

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

await go('/someone/'); await go('/maker.one/'); for (let i = 0; i < 30 && !((await stored('posts:111')) && (await stored('accounts'))['111'].seen); i++) await page.waitForTimeout(200);
const kept = await stored('posts:111'); assert.equal(kept.length, 10); assert.ok(!kept.some(p => p.code === 'THEIRS'));
await worker.evaluate(() => run(async () => { const { accounts } = await chrome.storage.local.get('accounts'); accounts[111].seen = { 'Tue Dec 01 2026': 1200, ...accounts[111].seen }; await chrome.storage.local.set({ accounts }); }));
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
assert.deepEqual(await page.locator('.who').allTextContents(), ['Film the glaze going on', '<img src=x> Show the kiln shelf']);
assert.match(await run2('asked'), /Glaze test 3/); pass('AI ideas come from your own captions, as plain text');

await page.getByRole('button', { name: 'Keep: Film the glaze' }).click(); await page.getByRole('button', { name: 'Remove: Film the glaze' }).waitFor();
await page.getByLabel('Write down an idea').fill('3 glazes compared'); await page.getByRole('button', { name: 'Keep', exact: true }).click(); await page.getByRole('button', { name: 'Remove: 3 glazes' }).waitFor();
await page.getByRole('button', { name: 'Remove: Film the glaze' }).click(); await page.waitForTimeout(300); assert.deepEqual(await stored('ideas'), ['3 glazes compared']); assert.deepEqual(await run2(`linesOf('3 glazes compared\\n1. One\\n- "Two"')`), ['3 glazes compared', 'One', 'Two']); pass('ideas can be kept, written down and removed');
const weeks = await run2(`(() => { const now = new Date(2026, 10, 4, 12).getTime(), on = (...d) => d.map(x => ({ at: new Date(2026, x > 15 ? 9 : 10, x, 20).getTime() })); return [weekly(on(2, 3, 26, 27, 20, 21, 5), 2, now), weekly(on(2, 27, 28, 19, 25), 2, now), weekly(on(2), 0, now), weekly([], 1, now)]; })()`);
assert.deepEqual(weeks, [{ done: 3, streak: 3 }, { done: 1, streak: 2 }, { done: 1, streak: 0 }, { done: 0, streak: 0 }]);
const soon = Date.now() + 5 * 6e4; await worker.evaluate(at => actions.saveDraft({ draft: { id: 'plan-1', account: '111', caption: 'Planned one', at, media: [], thumb: '' } }), soon + 864e5);
await go('/'); await page.getByRole('button', { name: 'Grow: ideas' }).click(); await page.getByLabel('Posts a week').selectOption('3'); await page.getByText(/^\d of 3 this week/).waitFor(); assert.equal((await stored('accounts'))['111'].goal, 3);
assert.equal(await page.locator('.day').count(), 14); await page.waitForTimeout(500); await shot('week'); 
const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Add planned posts to my calendar' }).click()]); const ics = fs.readFileSync(await file.path(), 'utf8'); assert.ok(file.suggestedFilename().endsWith('.ics') && ics.replace(/\r\n /g, '').includes('SUMMARY:Post on Instagram: Planned one\r\n'));
const odd = await run2(`calendarOf([{ id: 'a', at: Date.UTC(2027, 0, 2, 3, 4), caption: 'Clay, fire; and \\\\ 🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥\\nEND:VEVENT' }])`);
assert.ok(odd.split('\r\n').every(l => Buffer.byteLength(l) <= 75)); const flat = odd.replace(/\r\n /g, ''); assert.ok(flat.includes('DTSTART:20270102T030400Z') && flat.includes('Clay\\, fire\\; and \\\\') && flat.match(/^END:VEVENT/gm).length === 1, flat); pass('planned posts go into a calendar file');
await page.getByRole('button', { name: /^Planned, / }).first().click(); await page.getByLabel('Caption', { exact: true }).waitFor(); assert.equal(await page.getByLabel('Caption', { exact: true }).inputValue(), 'Planned one'); pass('a weekly goal, a streak and a two-week plan');
await go('/'); await run2(`globalThis.LanguageModel = { availability: async () => 'available', create: async () => ({ prompt: async p => { globalThis.asked = p; return '1. Fresh from the kiln.\\n2. Blue took five tries.\\n3. Which one is yours?\\n4. Extra'; }, destroy() {} }) }; 1`); await page.getByRole('button', { name: 'New post' }).click();
await page.getByRole('button', { name: 'Suggest captions' }).click(); await page.getByText('pick a photo first').waitFor();
await page.locator('input[type=file][multiple]').setInputFiles(picture('cap.png', 640, 480, 'navy')); await page.locator('.shot').waitFor(); await page.getByRole('button', { name: 'Suggest captions' }).click();
await page.waitForTimeout(300); await shot('captions'); await page.getByRole('button', { name: 'Use: Blue took five' }).click(); assert.equal(await page.getByLabel('Caption', { exact: true }).inputValue(), 'Blue took five tries.'); assert.equal(await page.getByRole('button', { name: /^Use: / }).count(), 3);
assert.ok(await run2(`asked[0].content[0].value.includes('Glaze test 3') && asked[0].content[1].value instanceof Blob`)); pass('AI captions come from the photo and your own tone, and only you add them');

assert.deepEqual(extraRequests, []); pass('no requests of its own to Instagram');
await done();
