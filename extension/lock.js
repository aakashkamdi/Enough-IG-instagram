// The password is typed here, on Enough's own page, so nothing running in an Instagram tab can see it.
const $ = id => document.getElementById(id);
const say = text => { $('status').textContent = text; };

async function act(message) {
  const buttons = document.querySelectorAll('button');
  buttons.forEach(b => { b.disabled = true; });
  const state = await chrome.runtime.sendMessage(message).catch(() => null);
  buttons.forEach(b => { b.disabled = false; });
  document.querySelectorAll('input').forEach(i => { i.value = ''; });
  if (!state) return say('Something went wrong. Reload this page and try again.');
  for (const name of ['none', 'locked', 'open']) $(name).hidden = state.lock !== name;
  say(state.wrong ? 'That isn’t the password. Try again.' : '');
  document.querySelector('form:not([hidden]) input')?.focus();
}

$('none').onsubmit = e => {
  e.preventDefault();
  if ($('new').value !== $('again').value) return say('The two passwords don’t match.');
  act({ do: 'setPassword', password: $('new').value });
};
$('locked').onsubmit = e => { e.preventDefault(); act({ do: 'unlock', password: $('password').value }); };
$('lock').onclick = () => act({ do: 'lock' });
$('remove').onclick = () => { if (confirm('Remove the password? Saved logins will be kept unencrypted.')) act({ do: 'removePassword' }); };
$('forgot').onclick = () => { if (confirm('Forget the saved logins and the password? You’ll log in to your other accounts again. Drafts stay.')) act({ do: 'forgetLogins' }); };
act({ do: 'state' });
