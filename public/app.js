
const root = document.querySelector('#view');
const notice = document.querySelector('#notice');
const sample = 'Maya: Today we’re showing how our school can save water.\nRavi: First, we measured how much water a dripping tap wastes.\nMaya: We found that small leaks can waste liters every month.\nRavi: We propose finding and fixing those leaks before the break.';
let poll, roomId, secret, inFlight = false, revision = 0;

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== false && value !== undefined) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children);
  return node;
}
const btn = (label, onClick, primary = false) => el('button', {
  type: 'button', class: primary ? 'primary' : label === 'Try an example' ? 'quiet' : '', onclick: onClick,
}, label);
const box = (...content) => el('section', { class: 'panel' }, ...content);
const help = value => el('p', { class: 'help' }, value);
const count = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's');
const panel = (...children) => el('div', { class: 'session' }, ...children);
const actionBar = (...children) => el('div', { class: 'actions' }, ...children);
const header = (kicker, title, subtitle) => el('div', {},
  el('p', { class: 'kicker' }, kicker), el('h1', { tabindex: '-1' }, title), el('p', { class: 'lead' }, subtitle));
function message(text = '') {
  notice.textContent = text;
  notice.hidden = !text;
}
function show(content, focus = true) {
  root.replaceChildren(content);
  root.setAttribute('aria-busy', 'false');
  if (focus) root.querySelector('h1')?.focus();
}
async function api(path, body, session) {
  const headers = {};
  if (session) headers.Authorization = 'Bearer ' + session;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/rooms' + path, {
    method: body === undefined ? 'GET' : 'POST', headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || 'Could not continue.');
    error.status = response.status;
    throw error;
  }
  return data;
}
async function run(control, fn) {
  if (inFlight) return;
  inFlight = true;
  control.disabled = true;
  message();
  try { await fn(); }
  catch (error) { message(error.message === 'Failed to fetch' ? 'Couldn’t connect to the room. Try again.' : error.message); }
  finally { inFlight = false; control.disabled = false; }
}
function go(id, session) {
  sessionStorage.setItem('cue:' + id, session);
  location.hash = 'room=' + id;
}
function home(focus = true) {
  const name = el('input', { id: 'title', name: 'title', required: true, maxlength: 72, placeholder: 'e.g. Science fair' });
  const script = el('textarea', { id: 'script', name: 'script', required: true, maxlength: 12000, rows: 6, 'aria-describedby': 'syntax', placeholder: 'Maya: Let’s start with the main question.\nRavi: Why does this matter?' });
  const submit = el('button', { type: 'submit', class: 'primary' }, 'Create room');
  const form = el('form', { onsubmit: event => {
    event.preventDefault();
    void run(submit, async () => {
      const room = await api('', { title: name.value, script: script.value });
      go(room.id, room.session);
    });
  } },
  el('label', { for: 'title' }, 'Rehearsal title'), name,
  el('label', { for: 'script' }, 'Script'), script,
  el('p', { class: 'help', id: 'syntax' }, 'One speaking turn per line: Speaker: line. Use role names, not full names.'),
  actionBar(submit, btn('Try an example', () => { name.value = 'Science fair'; script.value = sample; name.focus(); })),
  );
  const exchange = el('div', { class: 'relay', 'aria-label': 'Sample turn handoff' },
    el('p', { class: 'relay-caption' }, 'A CUE IN TWO PARTS'),
    el('div', { class: 'relay-card glass' }, el('span', { class: 'relay-orb', 'aria-hidden': 'true' }, 'M'),
      el('div', {}, el('span', { class: 'relay-label' }, 'Maya · The cue'), el('strong', {}, '“What can we change at school?”'))),
    el('div', { class: 'relay-card glass' }, el('span', { class: 'relay-orb', 'aria-hidden': 'true' }, 'R'),
      el('div', {}, el('span', { class: 'relay-label' }, 'Ravi · Your turn'), el('strong', {}, 'Say your line from memory.'))),
  );
  show(el('div', { class: 'layout' },
    el('section', { class: 'hero' }, header('THE REHEARSAL ROOM', 'The next line is yours.', 'Drop in a script and share a link. Everyone practices from their cue, then checks the line they need to remember.'), exchange),
    box(el('p', { class: 'kicker' }, 'REHEARSAL SETUP'), el('h2', {}, 'Set up a rehearsal'), form)), focus);
}
function join(id, invite, data) {
  const field = el('fieldset', {}, el('legend', {}, 'Choose your role'));
  for (const role of data.roles) {
    field.append(el('label', { class: 'option' },
      el('input', { type: 'radio', name: 'role', value: role.id, disabled: role.taken, required: true }),
      el('span', {}, role.name + ' · ' + count(role.total, 'line') + (role.taken ? ' · taken' : '')),
    ));
  }
  const available = data.roles.some(role => !role.taken);
  const submit = el('button', { type: 'submit', class: 'primary', disabled: !available }, 'Join rehearsal');
  const form = el('form', { onsubmit: event => {
    event.preventDefault();
    void run(submit, async () => {
      try {
        const data = await api('/' + id + '/join', { invite, role: new FormData(form).get('role') });
        go(id, data.session);
      } catch (e) {
        if (e.status === 409) {
          join(id, invite, await api('/' + id + '/options', { invite }));
        }
        throw e;
      }
    });
  } }, field, actionBar(submit), !available ? help('Every role has been claimed.') : '');
  show(panel(header('REHEARSAL INVITE', data.title, 'No account needed. Only the host can see the group’s progress.'), box(form)));
}
function roleRows(target, state) {
  target.replaceChildren(...state.roles.map(role => el('li', {},
    el('strong', {}, role.name),
    el('span', { class: 'help' }, role.taken ? role.learned + '/' + count(role.total, 'line') + ' mastered' : 'Waiting to join'),
    el('progress', { value: role.learned, max: role.total, 'aria-label': 'Progress for ' + role.name }),
    ...(role.taken ? [el('span', { class: 'help' }, role.firstTry + ' on the first try · ' + count(role.attempts, 'attempt'))] : []),
  )));
}
function leader(id, state) {
  const invite = new URL(location.pathname + '#room=' + id + '&invite=' + state.invite, location.origin).href;
  const link = el('input', { id: 'invite', readonly: true });
  link.value = invite;
  const stats = el('ul', { class: 'role-list', id: 'progress-list' });
  roleRows(stats, state);
  let closing = false;
  const feedback = el('p', { class: 'help', role: 'status' });
  const close = btn('Close room', () => {
    feedback.textContent = '';
    dialog.showModal();
    keep.focus();
  });
  const keep = btn('Keep room open', () => dialog.close());
  const confirmClose = btn('Delete room', async () => {
    if (closing) return;
    closing = true;
    keep.disabled = confirmClose.disabled = true;
    feedback.textContent = 'Closing the room…';
    try {
      await api('/' + id + '/close', {}, secret);
      sessionStorage.removeItem('cue:' + id);
      dialog.close();
      location.hash = '';
    } catch (error) {
      feedback.textContent = error.status ? error.message : 'Couldn’t close the room. Try again.';
      closing = false;
      keep.disabled = confirmClose.disabled = false;
      keep.focus();
    }
  });
  confirmClose.classList.add('danger');
  const dialog = el('dialog', {
    class: 'panel close-dialog', 'aria-labelledby': 'close-title', 'aria-describedby': 'close-details',
    oncancel: event => { if (closing) event.preventDefault(); },
    onclose: () => { if (!closing) close.focus(); },
  },
  el('h2', { id: 'close-title' }, 'Close this rehearsal?'),
  el('p', { class: 'help', id: 'close-details' }, 'The script and all progress will be deleted. The invite link will stop working.'),
  actionBar(keep, confirmClose), feedback);
  show(panel(header('HOST VIEW', state.title, 'Share the invite and follow each role’s progress without interrupting rehearsal.'),
    box(el('h2', {}, 'Invite'), el('label', { for: 'invite' }, 'Invite link'), link,
      actionBar(btn('Copy invite', async () => {
        try { await navigator.clipboard.writeText(invite); message('Invite copied.'); }
        catch { link.focus(); link.select(); message('Select and copy the link.'); }
      }, true)),
      help('This room expires after 24 hours or when you close it. Use an example script in this prototype.')),
    box(el('h2', {}, 'Group progress'), stats, actionBar(close)), dialog));
  const current = revision;
  poll = setInterval(async () => {
    try {
      const refreshed = await api('/' + id + '/state', undefined, secret);
      if (current === revision) roleRows(stats, refreshed);
    } catch (e) {
      if (current !== revision) return;
      if (e.status === 404 || e.status === 403) {
        clearInterval(poll);
        show(panel(header('ROOM UNAVAILABLE', 'This room is no longer open.', 'Ask the host for a new invite.')));
      } else message('Couldn’t refresh progress. Trying again…');
    }
  }, 2000);
}
function player(id, state, focus = 'title') {
  const card = state.card;
  const score = state.learned + ' of ' + count(state.total, 'line') + ' mastered';
  const action = (text, route, body, primary) => btn(text, event => {
    const current = revision;
    void run(event.currentTarget, async () => {
      const next = await api('/' + id + '/' + route, body, secret);
      if (current === revision) player(id, next, route === 'reveal' ? 'answer' : 'title');
    });
  }, primary);
  if (!card) {
    show(panel(header('REHEARSAL COMPLETE', 'Nice work, ' + state.role + '!', score + '.'),
      box(el('h2', {}, 'Your results'), help(state.firstTry + ' on the first try · ' + count(state.attempts, 'attempt') + '.'))));
    return;
  }
  const hint = card.cue ? el('div', { class: 'cue' },
    el('strong', {}, 'Cue · ' + card.cue.name), el('p', {}, card.cue.text))
    : el('div', { class: 'cue' }, el('strong', {}, 'You open the presentation.'), el('p', {}, 'Start when you’re ready.'));
  const revealed = typeof card.answer === 'string';
  const answer = revealed ? el('div', { class: 'answer', id: 'answer', tabindex: '-1' },
    el('strong', {}, 'Your line'), el('p', {}, card.answer)) : help('Say your line out loud before revealing it.');
  const actions = revealed ?
    actionBar(action('I remembered', 'mark', { id: card.id, result: 'remembered' }, true),
      action('Try again later', 'mark', { id: card.id, result: 'retry' }, false)) :
    actionBar(action('Reveal my line', 'reveal', { id: card.id }, true));
  show(panel(header('YOUR ROLE · ' + state.role, state.title, score),
    box(el('progress', { class: 'rehearsal-progress', value: state.learned, max: state.total, 'aria-label': 'Lines mastered' }), hint, answer, actions)), focus === 'title');
  if (focus === 'answer') document.querySelector('#answer')?.focus();
}
async function route(initial = false) {
  clearInterval(poll);
  const current = ++revision;
  message();
  const params = new URLSearchParams(location.hash.slice(1));
  roomId = params.get('room');
  if (!roomId) { home(!initial); return; }
  secret = sessionStorage.getItem('cue:' + roomId);
  const invite = params.get('invite'), id = roomId, key = secret;
  root.setAttribute('aria-busy', 'true');
  try {
    if (key) {
      try {
        const state = await api('/' + id + '/state', undefined, key);
        if (current === revision) state.type === 'leader' ? leader(id, state) : player(id, state);
        return;
      } catch (error) {
        if (error.status !== 403 || !invite) throw error;
        sessionStorage.removeItem('cue:' + id);
      }
    }
    if (!invite) throw new Error('Open the full invitation link from your host.');
    const state = await api('/' + id + '/options', { invite });
    if (current === revision) join(id, invite, state);
  } catch (error) {
    if (current === revision) show(panel(header('ROOM UNAVAILABLE', 'Couldn’t join.', error.message),
      el('a', { href: '/' }, 'Back to home')));
  }
}
window.addEventListener('hashchange', () => { void route(); });
void route(true);
