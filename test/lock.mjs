// Password for saved logins, due badge, duplicate drafts. Run: npm i playwright && node lock.mjs
import assert from 'node:assert/strict';
import { ctx, done, extraRequests, go, isBlocked, page, pass, shot } from './setup.mjs';

await go('/accounts/onetap/?as=111'); await page.getByTitle('@maker.one, current account').waitFor();
await go('/'); await page.getByRole('button', { name: 'Add account' }).click(); await page.waitForURL('**/accounts/login/');
await go('/accounts/onetap/?as=222'); await page.getByTitle('@maker_two, current account').waitFor(); await go('/');
const [worker] = ctx.serviceWorkers();
const saved = () => worker.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
const session = async () => (await ctx.cookies()).find(c => c.name === 'sessionid')?.value;
const open = async name => { const next = ctx.waitForEvent('page'); await page.getByRole('button', { name }).click(); const tab = await next; tab.on('dialog', d => d.accept()); return tab; };
assert.match(await saved(), /%3Atok/);

let tab = await open('Protect them with a password');
await tab.getByLabel('Password, at least 8').fill('correct horse'); await tab.getByLabel('Same password again').fill('different one'); await tab.getByRole('button', { name: 'Set password' }).click(); await tab.getByText('don’t match').waitFor();
await tab.getByLabel('Same password again').fill('correct horse'); await tab.getByRole('button', { name: 'Set password' }).click(); await tab.getByRole('button', { name: 'Lock now' }).waitFor();
assert.doesNotMatch(await saved(), /%3Atok|correct horse/); pass('a password seals every saved login');
await page.getByRole('button', { name: 'Use @maker.one' }).click(); await page.getByRole('button', { name: '@maker.one, current account' }).waitFor(); assert.match(await session(), /^111/);
assert.doesNotMatch(await saved(), /%3Atok/); pass('switching works while unlocked, and stays sealed');

await tab.getByRole('button', { name: 'Lock now' }).click(); await tab.getByLabel('Password', { exact: true }).waitFor(); await tab.close();
await page.getByText('Locked', { exact: true }).waitFor(); await shot('locked');
tab = await open('Use @maker_two'); assert.match(await session(), /^111/);
await tab.getByLabel('Password', { exact: true }).fill('wrong password'); await tab.getByRole('button', { name: 'Unlock' }).click(); await tab.getByText('That isn’t the password').waitFor();
assert.deepEqual(await worker.evaluate(() => Object.keys(lockActions).filter(name => Object.hasOwn(actions, name))), []); // Instagram tabs can't reach these
await worker.evaluate(() => run(capture)); assert.doesNotMatch(await saved(), /%3Atok/); pass('locked logins cannot be used, and a wrong password is refused');

// As if Chrome quit halfway through a switch and came back locked.
await tab.getByLabel('Password', { exact: true }).fill('correct horse'); await tab.getByRole('button', { name: 'Unlock' }).click(); await tab.getByRole('button', { name: 'Lock now' }).waitFor();
await worker.evaluate(() => run(async () => { await chrome.storage.local.set({ unfinished: await seal((await liveLogin()).cookies) }); await swapCookies([]); await chrome.storage.session.remove('key'); }));
await go('/'); await page.getByText('An account switch was interrupted').waitFor(); await isBlocked(true);
await tab.reload(); await tab.getByLabel('Password', { exact: true }).fill('correct horse'); await tab.getByRole('button', { name: 'Unlock' }).click(); await tab.getByRole('button', { name: 'Lock now' }).waitFor();
assert.match(await session(), /^111/); await page.getByRole('button', { name: '@maker.one, current account' }).waitFor(); pass('a half-finished switch waits for the password, then is undone');

await tab.getByRole('button', { name: 'Remove the password' }).click(); await tab.getByLabel('Password, at least 8').waitFor(); assert.match(await saved(), /222%3Atok/);
await tab.getByLabel('Password, at least 8').fill('correct horse'); await tab.getByLabel('Same password again').fill('correct horse'); await tab.getByRole('button', { name: 'Set password' }).click(); await tab.getByRole('button', { name: 'Lock now' }).click();
await tab.getByRole('button', { name: 'I forgot it' }).click(); await tab.getByLabel('Password, at least 8').waitFor();
await go('/'); await page.getByRole('button', { name: '@maker.one, current account' }).waitFor(); await page.getByRole('button', { name: 'Log in to @maker_two again' }).waitFor(); pass('the password can be removed, and a forgotten one costs only the other logins');
await tab.close();

const badge = () => worker.evaluate(() => chrome.action.getBadgeText({}));
assert.equal(await badge(), '');
await worker.evaluate(() => run(() => actions.saveDraft({ draft: { id: 'due', account: '111', caption: 'Due now', at: Date.now() - 1000, thumb: '', media: [] } }))); assert.equal(await badge(), '1');
await page.reload(); await page.getByRole('button', { name: 'Duplicate draft' }).click(); await page.locator('.pick', { hasText: 'Due now' }).nth(1).waitFor();
assert.equal(await page.getByText('No date', { exact: true }).count(), 1); assert.equal(await badge(), '1'); await shot('drafts'); pass('a draft can be duplicated, without its reminder');
await page.locator('.row', { has: page.locator('.due') }).getByRole('button', { name: 'Delete draft' }).click(); await page.locator('.due').waitFor({ state: 'detached' }); assert.equal(await badge(), ''); pass('the toolbar button counts posts that are due');
assert.deepEqual(await worker.evaluate(() => [reminder({ account: '111', caption: ' First line\nsecond' }, { 111: { name: 'maker.one' } }), reminder({ account: 'x', caption: '' }, {})]),
  [{ title: 'Time to post as @maker.one', message: 'First line' }, { title: 'Time to post', message: 'Your planned post is ready.' }]);
assert.equal(await worker.evaluate(() => typeof chrome.runtime.sendNativeMessage), 'undefined'); pass('reminders name the account, and Chrome gets no native messaging');
assert.deepEqual(extraRequests, []); pass('no requests of its own to Instagram');
await done();
