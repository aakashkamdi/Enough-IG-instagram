# Enough.

Instagram without the scroll.

A Chrome extension for people who want to post on Instagram but not spend the evening on it.

## How it looks

![Enough’s composer in Chrome: a photo with crop choices and alt text on the left, and the caption, reminder and account on the right.](docs/look-chrome.webp)

![Three narrow windows: the start screen with accounts and profile, the composer, and the start screen in dark mode, with tabs along the bottom.](docs/look-phones.webp)

![The Mac app: Enough’s start screen in its own window, with a reminder in the corner saying it’s time to post.](docs/look-mac.webp)

Mockups using Enough's real screens, with made-up accounts.

## What it does

- **Blocks** the home feed, Explore, Reels, and other people's profiles, posts and stories.
- **Favourites** still get through: Instagram's own Favourites feed, without stories, ads or suggestions.
- **Post** from a proper composer: crop, rotate, split a wide photo into slides, change light and colour, add text slides, reorder, write alt text for each photo (Chrome's on-device AI can suggest it, where available), reuse saved text, keep and duplicate drafts, set reminders. The toolbar button, or the Dock icon in the Mac app, shows how many planned posts are due. Start a post from anywhere in Chrome with Alt+Shift+N, or ⌘N in the Mac app, where you can also drop photos on the Dock icon. Enough hands the files and caption to Instagram's upload window. You press Share, and confirm which account it goes out from.
- **Switch accounts** in one click. Each login is remembered on your computer. A post or draft stays with the account it was started on.
- **Password** for saved logins, if you want one. They're encrypted on your computer and lock when Chrome closes.
- **Daily limit** for Favourites, if you want one. When the minutes run out, they're gone until tomorrow. The start screen shows your minutes for the last seven days either way. You can also close Favourites every night, from the hour you pick until 6 am.
- **Trending** as text: captions, hashtags and audio from Explore, with no pictures. Where Chrome's on-device summariser is available, it can write a short summary. Keep your own list of topics.
- **People** you add are hidden from Favourites, trends, comments, notifications and chats. Block and Restrict open Instagram's own menu, and you confirm there.
- **Grow**: which formats, times and hashtags do best for you, your followers over time, and ideas for the next post. It learns on your computer from the likes and comments Instagram sends when you open your own profile, and makes no claim until there are enough posts. Where Chrome's on-device AI is available, it can write ideas from your own captions.
- **Your week**: a posting goal, how many weeks in a row you've met it, and two weeks of posted and planned days. Keep a list of ideas next to it. Put planned posts in your calendar with one file, so your phone reminds you too.
- **Captions**: where Chrome's on-device AI is available, it can suggest three from your photo, in the tone of your own posts. You pick and edit.
- **Grid preview**: your drafts on top of your profile's pictures, in the order you planned them.
- **Who follows you back**, read on your computer from the data export Instagram gives you. It never opens or scrolls your follower list. The names of your followers are kept on your computer, so next time it can show who left.
- **Back up** drafts, saved text, topics and hidden people to a file, and restore them on another computer. Logins are never in the file.

## Install

1. [Download Enough for Chrome](https://aakashkamdi.github.io/Enough-IG-instagram/) and unzip it. Or download this repository and use its `extension` folder.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click Load unpacked and choose the `enough` folder.
4. Reload any Instagram tabs.

Needs Chrome 116 or later, and Instagram set to English.

### Instagram Plus

Enough doesn't unlock Instagram's paid features. If you subscribe, whatever Instagram offers you on its website for your own story, profile and posts stays available. For Story Preview and Super Hearts, switch on Stories from Favourites on the start screen. It's off at first, opens stories only from people seen in your Favourites, and counts towards your daily limit.

### Mac app (preview)

With [Homebrew](https://brew.sh):

```bash
brew install --cask aakashkamdi/tap/enough
```

Or [download it](https://github.com/aakashkamdi/Enough-IG-instagram/releases/download/mac-preview/Enough-mac.zip), or build it with `mac/build.sh` (needs Xcode 16.3 or later). It is the same extension inside a small WebKit app, for Macs with Apple silicon on macOS 15.4 or later. It isn't signed by Apple, so the first time, open it, close the warning, and click Open Anyway in System Settings under Privacy & Security.

macOS shows the reminders, even when Enough is closed. Drafts and logins aren't shared with Chrome. Use a backup file to move drafts.

## Check a download

Both downloads are built by GitHub Actions from this code and signed with an attestation:

```bash
gh attestation verify enough-chrome.zip --repo aakashkamdi/Enough-IG-instagram
```

Use `Enough-mac.zip` for the Mac app. Security problems: see [SECURITY.md](SECURITY.md).

## Privacy

No server, no analytics, no accounts. Everything stays on your computer, in Chrome's storage or the Mac app's.

To switch accounts, Enough saves each account's Instagram login cookies there. Unless you set a password they are not encrypted, so anyone with access to your computer account could copy them. With one, they're sealed with AES-GCM and a key made from your password (PBKDF2), and need it again each time Chrome restarts. There is no way to recover a forgotten password: you log in to each account again.

The password covers Enough's saved copies. It can't cover the account you're logged in to right now, which Chrome keeps itself, and traces of copies saved before you set it may stay on disk for a while. Don't use Enough on a shared computer.

Enough makes no Instagram requests of its own. It reads what the pages you open have already loaded.

## Limits

- Instagram changes its site often, and parts of this will break when it does.
- Drafts keep photos and captions, not videos.
- Switching accounts very often may make Instagram ask you to verify.
- Use it at your own risk. Instagram's terms may not allow tools like this.

## Similar projects

- [Instagram Feed Blocker](https://github.com/shbernal/instagram-feed-blocker) (MIT): a switch for each part of Instagram, for Chrome and Firefox.
- [Social Account Switcher](https://github.com/M4h45amu7x/social-account-switcher) (MIT): switches accounts on several sites, with password-encrypted logins. Its recovery from half-finished switches prompted ours.
- [IGPlus](https://github.com/ptjaworski/igplus-extension): hides many parts of Instagram. Its licence doesn't allow modified copies, so please don't bring its code here.

## Contributing

Issues and pull requests are welcome. Good places to start:

- Languages other than English: look for `shortcut:` comments in the code
- Firefox support

If you bring in code from elsewhere, say where it came from and check that its licence allows it.

## Development

Plain JavaScript, no build step. The tests run the extension in Chromium against a fake Instagram (`test/setup.mjs`):

```
cd test && npm install playwright && npx playwright install chromium && node test.mjs && node features.mjs && node grow.mjs && node lock.mjs
```

They also need `openssl`, and Python with Pillow for the test images.

`mac/build/Enough.app/Contents/MacOS/Enough --check` tests the Mac app, in a profile of its own.

## Licence

MIT. Not affiliated with, or endorsed by, Instagram or Meta.
