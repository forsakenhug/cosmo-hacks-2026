
const root = document.querySelector('#view');
const notice = document.querySelector('#notice');
const sample = 'Lia: Hoje vamos mostrar como a escola pode economizar água.\nRavi: Primeiro, medimos quanta água uma torneira perde pingando.\nLia: Descobrimos que pequenos vazamentos somam muitos litros por mês.\nRavi: Nossa proposta é mapear e consertar os vazamentos antes das férias.';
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
  type: 'button', class: primary ? 'primary' : '', onclick: onClick,
}, label);
const box = (...content) => el('section', { class: 'panel' }, ...content);
const help = value => el('p', { class: 'help' }, value);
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
    const error = new Error(data.error || 'Não foi possível continuar.');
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
  catch (error) { message(error.message === 'Failed to fetch' ? 'Sem conexão com a sala. Tente novamente.' : error.message); }
  finally { inFlight = false; control.disabled = false; }
}
function go(id, session) {
  sessionStorage.setItem('cue:' + id, session);
  location.hash = 'room=' + id;
}
function home(focus = true) {
  const name = el('input', { id: 'title', name: 'title', required: true, maxlength: 72, placeholder: 'Ex.: Feira de ciências' });
  const script = el('textarea', { id: 'script', name: 'script', required: true, maxlength: 12000, rows: 6, 'aria-describedby': 'syntax', placeholder: 'Lia: Vamos começar pela pergunta principal.\nRavi: Por que esse problema é importante?' });
  const submit = el('button', { type: 'submit', class: 'primary' }, 'Criar sala');
  const form = el('form', { onsubmit: event => {
    event.preventDefault();
    void run(submit, async () => {
      const room = await api('', { title: name.value, script: script.value });
      go(room.id, room.session);
    });
  } },
  el('label', { for: 'title' }, 'Nome do ensaio'), name,
  el('label', { for: 'script' }, 'Roteiro'), script,
  el('p', { class: 'help', id: 'syntax' }, 'Uma fala por linha, no formato Papel: fala. Use papéis fictícios, não nomes completos.'),
  actionBar(submit, btn('Usar roteiro de exemplo', () => { name.value = 'Feira de ciências'; script.value = sample; name.focus(); })),
  );
  show(el('div', { class: 'layout' },
    header('ENSAIO EM GRUPO', 'Treine a fala que vem depois.', 'Cole o roteiro, mande o convite e deixe cada pessoa praticar sua parte. A fala só aparece depois de tentar de memória.'),
    box(el('h2', {}, 'Monte a sala'), form)), focus);
}
function join(id, invite, data) {
  const field = el('fieldset', {}, el('legend', {}, 'Escolha seu papel'));
  for (const role of data.roles) {
    field.append(el('label', { class: 'option' },
      el('input', { type: 'radio', name: 'role', value: role.id, disabled: role.taken, required: true }),
      el('span', {}, role.name + ' · ' + role.total + (role.total === 1 ? ' fala' : ' falas') + (role.taken ? ' · ocupado' : '')),
    ));
  }
  const available = data.roles.some(role => !role.taken);
  const submit = el('button', { type: 'submit', class: 'primary', disabled: !available }, 'Entrar e ensaiar');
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
  } }, field, actionBar(submit), !available ? help('Todos os papéis já têm alguém.') : '');
  show(panel(header('CONVITE DE ENSAIO', data.title, 'Entra sem conta. Só o líder acompanha os números do grupo.'), box(form)));
}
function roleRows(target, state) {
  target.replaceChildren(...state.roles.map(role => el('li', {},
    el('strong', {}, role.name),
    el('span', { class: 'help' }, role.taken ? role.learned + '/' + role.total + ' falas dominadas' : 'Aguardando'),
    el('progress', { value: role.learned, max: role.total, 'aria-label': 'Progresso de ' + role.name }),
    ...(role.taken ? [el('span', { class: 'help' }, role.firstTry + ' de primeira · ' + role.attempts + ' tentativas')] : []),
  )));
}
function leader(id, state) {
  const invite = new URL(location.pathname + '#room=' + id + '&invite=' + state.invite, location.origin).href;
  const link = el('input', { id: 'invite', readonly: true });
  link.value = invite;
  const stats = el('ul', { class: 'role-list', id: 'progress-list' });
  roleRows(stats, state);
  const close = btn('Encerrar sala', event => {
    if (!window.confirm('Encerrar a sala e apagar o roteiro e o progresso?')) return;
    void run(event.currentTarget, async () => {
      await api('/' + id + '/close', {}, secret);
      sessionStorage.removeItem('cue:' + id);
      location.hash = '';
    });
  });
  show(panel(header('PAINEL DO LÍDER', state.title, 'Compartilhe o convite e acompanhe o progresso sem interromper o ensaio.'),
    box(el('h2', {}, 'Convite'), el('label', { for: 'invite' }, 'Link para o grupo'), link,
      actionBar(btn('Copiar convite', async () => {
        try { await navigator.clipboard.writeText(invite); message('Convite copiado.'); }
        catch { link.focus(); link.select(); message('Selecione e copie o link.'); }
      }, true)),
      help('A sala apaga em até 24 horas ou ao encerrar. Não use roteiros privados neste protótipo.')),
    box(el('h2', {}, 'Progresso do grupo'), stats, actionBar(close))));
  const current = revision;
  poll = setInterval(async () => {
    try {
      const refreshed = await api('/' + id + '/state', undefined, secret);
      if (current === revision) roleRows(stats, refreshed);
    } catch (e) {
      if (current !== revision) return;
      if (e.status === 404 || e.status === 403) {
        clearInterval(poll);
        show(panel(header('SALA INDISPONÍVEL', 'Essa sala não está mais aberta.', 'Peça um novo convite ao líder.')));
      } else message('Não foi possível atualizar o progresso. Tentando novamente…');
    }
  }, 2000);
}
function player(id, state, focus = 'title') {
  const card = state.card;
  const score = state.learned + ' de ' + state.total + ' falas dominadas';
  const action = (text, route, body, primary) => btn(text, event => {
    const current = revision;
    void run(event.currentTarget, async () => {
      const next = await api('/' + id + '/' + route, body, secret);
      if (current === revision) player(id, next, route === 'reveal' ? 'answer' : 'title');
    });
  }, primary);
  if (!card) {
    show(panel(header('ENSAIO CONCLUÍDO', 'Boa, ' + state.role + '!', score + '.'),
      box(el('h2', {}, 'Seu resultado'), help(state.firstTry + ' de primeira · ' + state.attempts + ' tentativas.'))));
    return;
  }
  const hint = card.cue ? el('div', { class: 'cue' },
    el('strong', {}, 'Deixa · ' + card.cue.name), el('p', {}, card.cue.text))
    : el('div', { class: 'cue' }, el('strong', {}, 'Você abre a apresentação.'), el('p', {}, 'Comece quando estiver pronto.'));
  const revealed = typeof card.answer === 'string';
  const answer = revealed ? el('div', { class: 'answer', id: 'answer', tabindex: '-1' },
    el('strong', {}, 'Sua fala'), el('p', {}, card.answer)) : help('Tente dizer a fala em voz alta antes de revelar.');
  const actions = revealed ?
    actionBar(action('Lembrei', 'mark', { id: card.id, result: 'remembered' }, true),
      action('Repetir depois', 'mark', { id: card.id, result: 'retry' }, false)) :
    actionBar(action('Revelar minha fala', 'reveal', { id: card.id }, true));
  show(panel(header('SEU PAPEL · ' + state.role, state.title, score),
    box(hint, answer, actions)), focus === 'title');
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
    if (!invite) throw new Error('Abra o link completo que o líder enviou.');
    const state = await api('/' + id + '/options', { invite });
    if (current === revision) join(id, invite, state);
  } catch (error) {
    if (current === revision) show(panel(header('SALA INDISPONÍVEL', 'Não deu pra entrar.', error.message),
      el('a', { href: '/' }, 'Voltar para o início')));
  }
}
window.addEventListener('hashchange', () => { void route(); });
void route(true);
