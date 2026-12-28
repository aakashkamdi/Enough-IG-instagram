// Run: npm i playwright && node test.mjs
import assert from 'node:assert/strict';
import { check, ctx, dead, done, extraRequests, go, isBlocked, page, pass, picture, shot } from './setup.mjs';

await go('/'); await isBlocked(false); pass('logged out: login form is reachable');
await go('/accounts/onetap/?as=111');
await page.getByTitle('@maker.one, current account').waitFor(); pass('login is saved and username read');

for (const p of ['/', '/explore/', '/reels/', '/reels/abc/', '/someone/', '/p/THEIRS/', '/someone/p/X/', '/stories/someone/1/', '/maker.one/saved/']) await check(p, true);
pass('consuming pages are blocked');
for (const p of ['/maker.one/', '/maker.one/p/X/', '/stories/maker.one/1/', '/direct/inbox/', '/accounts/edit/']) await check(p, false);
pass('your own pages are open');

await check('/maker.one/', false); await page.click('#post'); await page.waitForTimeout(200); await isBlocked(false);
await page.evaluate(() => history.pushState({}, '', '/p/OTHER/')); await isBlocked(true);
await page.goBack(); await isBlocked(false); pass('in-page navigation: own post opens, others do not');

await go('/'); await page.getByRole('button', { name: 'New post' }).click();
await page.locator('.panel input[type=file]').setInputFiles([picture('a.png', 2000, 1000, 'teal'), picture('b.jpg', 600, 900, 'orange')]);
await page.locator('.thumbs img').nth(1).waitFor();
await page.getByRole('button', { name: 'Portrait' }).click();
await page.getByLabel('Caption', { exact: true }).fill('Sunday long run\n#pune');
await page.getByRole('button', { name: 'Save this text for next time' }).click(); await page.getByRole('button', { name: /^Delete saved text/ }).waitFor();
await page.getByRole('button', { name: 'Continue as @maker.one' }).click();
await page.waitForFunction(() => document.querySelector('#cap')?.textContent.includes('#pune'));
assert.deepEqual(await page.evaluate(() => got), [['image/jpeg', 800, 1000], ['image/jpeg', 600, 750]]); // cropped to 4:5
assert.equal(await page.locator('#who').isVisible(), false); assert.equal(await page.locator('#share').isVisible(), true);
await page.click('#share'); await page.getByRole('alertdialog').getByText('Post as @maker.one?').waitFor(); assert.equal(await page.evaluate(() => window.shared), undefined);
await page.getByRole('button', { name: 'Go back' }).click(); assert.equal(await page.locator('#share').isVisible(), true); assert.equal(await page.evaluate(() => window.shared), undefined);
await page.click('#share'); await shot('confirm'); await page.getByRole('button', { name: 'Post as @maker.one' }).click(); assert.equal(await page.evaluate(() => window.shared), 1);
await await page.getByText('Did it go out?').waitFor(); await isBlocked(true);
pass('composer crops, hands over photos and caption, and Share waits for you to confirm the account');
await page.getByRole('button', { name: /^Not yet/ }).click();
await page.getByLabel('Remind me to post at').fill('2031-01-05T08:30'); await page.getByRole('button', { name: 'Save draft' }).click();
await page.getByText(/^Reminder /).waitFor();
const [worker] = ctx.serviceWorkers(); assert.equal((await worker.evaluate(() => chrome.alarms.getAll())).length, 1);
await page.reload(); await page.getByRole('button', { name: /Sunday long run/ }).click();
await page.locator('.thumbs img').nth(1).waitFor(); assert.match(await page.getByLabel('Caption', { exact: true }).inputValue(), /#pune/);
assert.equal(await page.getByRole('button', { name: 'Portrait' }).getAttribute('aria-pressed'), 'true');
await shot('composer'); await page.getByRole('button', { name: 'Close' }).click(); pass('draft, reminder and saved text survive a reload');
await page.locator('.panel').first().waitFor();

await page.getByRole('button', { name: 'Add account' }).click();
await page.waitForURL('**/accounts/login/'); assert.equal((await ctx.cookies()).find(c => c.name === 'sessionid'), undefined);
await go('/accounts/onetap/?as=222'); await page.getByTitle('@maker_two, current account').waitFor(); pass('second account added');
await shot('dock');
await check('/maker_two/', false); await page.waitForTimeout(500); await go('/'); await page.getByText('Maker <b>Two</b>').waitFor(); await page.getByText('1,250').waitFor(); await page.getByRole('button', { name: '@maker_two, current account' }).waitFor(); await shot('panel');
await page.getByRole('link', { name: 'Favourites' }).click(); await page.locator('#fav').waitFor({ state: 'visible' }); await isBlocked(false);
for (const x of ['#stranger', '#ad', '#stories', '#who', 'nav']) assert.equal(await page.locator(x).isVisible(), false, x);
await page.click('#like', { timeout: 3000 });
await page.evaluate(() => { const a = document.createElement('article'); a.id = 'late'; a.innerText = 'late favourite'; document.querySelector('main').append(a); });
await page.locator('#late').waitFor({ state: 'visible' });
await page.evaluate(() => { const b = document.createElement('button'); b.innerText = 'Follow'; document.querySelector('#late').append(b); });
await page.locator('#late').waitFor({ state: 'hidden' });
await shot('favourites');
await page.evaluate(() => history.pushState({}, '', '/')); await isBlocked(true); assert.equal(await page.locator('#fav').isVisible(), false);
await check('/?variant=following', true);
await go('/?variant=favorites&empty=1'); await page.getByText('No posts from your Favourites yet').waitFor({ timeout: 12000 });
pass('favourites show, strangers, ads and stories stay hidden'); await go('/'); await page.locator('.card').waitFor();
const links = await page.locator(':is(.links, .tabs, .pairs) a').evaluateAll(as => as.map(a => a.getAttribute('href')).filter(h => !['/', '/explore/', '/?variant=favorites'].includes(h)));
assert.equal(links.length, 7); assert.ok(links.some(l => /^\/stories\/maker[._]\w+\/$/.test(l)));
for (const l of links) await check(l, false);
pass('profile is shown and every manage link opens'); await go('/'); await page.locator('.card').waitFor();
await page.setViewportSize({ width: 380, height: 700 }); await shot('narrow'); await page.setViewportSize({ width: 1280, height: 720 });

await check('/maker_two/', false);
await page.getByTitle('Switch to @maker.one').click();
await page.waitForFunction(() => document.querySelector('#who')?.textContent === '111');
const jar = Object.fromEntries((await ctx.cookies()).map(c => [c.name, c]));
assert.deepEqual([jar.ds_user_id.value, jar.csrftoken.value, jar.mid.value, jar.sessionid.httpOnly, jar.sessionid.domain], ['111', 'c111', 'device', true, '.instagram.com']);
pass('one click switches account'); await check('/maker_two/', true); pass('the other account counts as someone else');

await go('/'); await page.getByRole('button', { name: 'People to hide or block' }).click();
await page.getByLabel('Usernames to hide').fill('@Bad.Person\nother_one\nna/me!'); await page.getByRole('button', { name: 'Hide these people' }).click();
await page.getByText('@bad.person').waitFor(); await page.getByText('These don’t look like usernames: na/me!').waitFor();
await shot('people');
await page.getByRole('button', { name: 'Remove @other_one from this list' }).click(); await page.getByText('@other_one').waitFor({ state: 'detached' });
await page.getByRole('button', { name: 'Block @bad.person' }).click(); await page.locator('#confirm').waitFor();
assert.equal(await page.locator('#who').isVisible(), false); assert.equal(await page.evaluate(() => document.body.dataset.blocked), undefined); // never confirms by itself
await page.click('#confirm'); await page.getByRole('button', { name: 'Done' }).click(); await page.locator('.who').getByText('Blocked').waitFor();
await check('/maker.one/', false); await page.locator('#c1').waitFor({ state: 'hidden' }); assert.equal(await page.locator('#c2').isVisible(), true);
await page.click('#collab'); await page.waitForTimeout(200); await isBlocked(false); pass('people are hidden, and a block waits for you to confirm it');

await go('/'); await page.getByRole('link', { name: 'Trending on Instagram' }).click();
await page.getByText('Most liked').waitFor(); await isBlocked(true);
assert.equal(await page.locator('.topic li').count(), 12); const listed = await page.locator('.panel').innerText();
assert.match(await page.locator('.topic li').first().innerText(), /Big <img.*90K likes · 5K plays · Song by Singer/s);
assert.match(listed, /#run/); assert.doesNotMatch(listed, /someone hidden|bad\.person/); assert.equal(await page.locator('.panel .in img').count(), 0);
await shot('trends');
await page.getByRole('button', { name: 'Running' }).click(); await page.waitForURL('**/explore/search/keyword/?q=running'); await page.getByText('Most liked').waitFor();
await page.getByRole('link', { name: 'Home' }).click(); await page.getByText('Drafts', { exact: true }).waitFor(); pass('trends come from Instagram as text only, and end');
const [sw] = ctx.serviceWorkers();
await sw.evaluate(async () => { await chrome.storage.local.set({ unfinished: (await liveLogin()).cookies }); await swapCookies([]); }); // as if Chrome quit mid-switch
assert.equal((await ctx.cookies()).find(c => c.name === 'sessionid'), undefined);
await go('/'); await page.getByRole('button', { name: '@maker.one, current account' }).waitFor();
assert.match((await ctx.cookies()).find(c => c.name === 'sessionid').value, /^111/); assert.deepEqual(await sw.evaluate(() => chrome.storage.local.get('unfinished')), {}); pass('a half-finished switch is undone');
assert.ok(!JSON.stringify(await sw.evaluate(() => publicState())).includes('tok')); pass('logins never reach the page');

dead.add('222');
await page.getByRole('button', { name: 'Use @maker_two' }).click();
await page.getByRole('button', { name: 'Log in to @maker_two again' }).waitFor({ timeout: 6000 }); pass('a dead login is reported');
await check('/accounts/edit/', false);
await page.getByTitle('Switch to @maker.one').click();
await page.getByRole('button', { name: '@maker.one, current account' }).waitFor();
await page.getByRole('button', { name: /Sunday long run/ }).waitFor(); pass('and the working account comes back');
await page.getByRole('button', { name: 'Forget @maker_two' }).click();
await page.getByRole('button', { name: /maker_two/ }).first().waitFor({ state: 'detached' });
assert.deepEqual(await sw.evaluate(async () => Object.keys((await load()).accounts)), ['111']); pass('forget removes the saved login');
dead.clear(); await go('/accounts/onetap/?as=222'); await page.getByTitle('@maker_two, current account').waitFor();
await go('/'); await page.getByText('Drafts and planned posts show up here').waitFor(); // maker.one's draft isn't offered to maker_two
const draftId = await worker.evaluate(async () => Object.keys((await chrome.storage.local.get('drafts')).drafts)[0]);
await page.goto('about:blank'); await go('/#outbox=' + draftId); await page.getByText('This draft belongs to @maker.one').waitFor(); assert.equal(await page.getByLabel('Caption', { exact: true }).count(), 0);
await page.locator('.panel').getByRole('button', { name: 'New post' }).click(); await page.locator('.owner').getByText('@maker_two').waitFor();
assert.equal(await page.locator('.panel').getByText('@maker.one').count(), 0); await page.getByRole('button', { name: 'Close' }).click();
pass('a post and its draft stay with one account');
await page.getByRole('button', { name: 'Use @maker.one' }).click(); await page.getByRole('button', { name: '@maker.one, current account' }).waitFor();
await page.getByRole('button', { name: /Sunday long run/ }).waitFor(); await page.getByRole('button', { name: 'Delete draft' }).click();
await page.getByText('Drafts and planned posts show up here').waitFor(); assert.equal((await worker.evaluate(() => chrome.alarms.getAll())).length, 0); pass('deleting a draft cancels its reminder');
assert.deepEqual(extraRequests, []); pass('no requests of its own to Instagram');
await done();
