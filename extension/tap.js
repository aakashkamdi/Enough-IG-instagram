// Runs inside Instagram's page and reads only what Instagram has already sent it. It never makes a request of its own.
{
  const send = (type, data) => postMessage({ outbox: type, data }, location.origin);
  const read = text => {
    const explore = location.pathname.startsWith('/explore'), posts = [];
    const own = !explore && text.includes('"follower_count"');
    if (!own && !(explore && text.includes('"caption"'))) return;
    const walk = x => {
      if (!x || typeof x !== 'object') return;
      if (explore && typeof x.code === 'string' && typeof x.caption?.text === 'string') {
        const m = x.clips_metadata?.music_info?.music_asset_info;
        posts.push({ code: x.code, text: x.caption.text, user: x.user?.username, likes: x.like_count, plays: x.play_count, kind: x.media_type, audio: m ? `${m.title} by ${m.display_artist}` : '' });
      }
      if (own && typeof x.username === 'string' && typeof x.follower_count === 'number' && typeof x.biography === 'string') {
        send('profile', { username: x.username, fullName: x.full_name, bio: x.biography, posts: x.media_count, followers: x.follower_count, following: x.following_count });
      }
      for (const key in x) walk(x[key]);
    };
    for (const line of text.replace(/^for ?\(;;\);/, '').split('\n')) try { walk(JSON.parse(line)); } catch {}
    if (posts.length) send('posts', posts);
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (...args) {
    this.addEventListener('load', () => { try { if (!this.responseType || this.responseType === 'text') read(this.responseText); } catch {} });
    return open.apply(this, args);
  };
}
