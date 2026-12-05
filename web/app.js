'use strict';
const $ = (id) => document.getElementById(id);
const MAX_CHATS = 50;
let token = sessionStorage.getItem('token');
let user = JSON.parse(sessionStorage.getItem('user') || 'null');
let chats = [];
let current = null; // open chat, null on the home screen
let view = 'home';
let agent = 'chat';
const skills = new Set();
let running = null; // { controller, chat, node } of the answer being generated
let modelsReady = false;

// A model is local only if Open WebUI says it is a plain Ollama model; anything unsure counts as cloud.
// shortcut: a renamed copy of a cloud model behind a Workspace agent can look local; keep ":cloud" in names.
function isCloud(m) {
  const o = m.ollama || {};
  return m.owned_by !== 'ollama' || m.connection_type === 'external' || Boolean(o.remote_host || o.remote_model)
    || [m.id, o.model, m.info?.base_model_id].some((name) => /[:-]cloud$/.test(name || ''));
}
const cloudSelected = () => $('model').selectedOptions[0]?.dataset.cloud === '1';
const isAdmin = () => user?.role === 'admin';
// Thinking on/off is an Ollama setting; Open WebUI forwards it only from `params`.
const thinkParams = (mode) => (mode && $('model').selectedOptions[0]?.dataset.ollama ? { think: mode === 'on' } : {});

class AuthError extends Error {}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...options, headers });
  if (res.ok) return res;
  if (res.status === 401 && token) throw new AuthError();
  const body = await res.json().catch(() => ({}));
  if (!token && (res.status === 400 || res.status === 401)) throw new Error('Email немесе құпиясөз қате.');
  if (res.status === 429) throw new Error('Талпыныс тым көп. Бір минуттан кейін қайтала.');
  if (res.status >= 502) throw new Error('Сервер жауап бермейді. Open WebUI қосулы ма?');
  throw new Error(typeof body.detail === 'string' ? body.detail : 'Қате: ' + res.status);
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.appendChild(document.createElementNS(ns, 'path')).setAttribute('d', ICONS[name]);
  return svg;
}

function button(className, iconName, label, onClick) {
  const b = el('button', className);
  b.type = 'button';
  b.append(icon(iconName));
  if (className.includes('square')) {
    b.setAttribute('aria-label', label);
    b.title = label;
  } else b.append(label);
  b.addEventListener('click', onClick);
  return b;
}

function mascot(key, size) {
  const img = el('img', 'mascot');
  img.src = AGENTS[key].mascot;
  img.alt = '';
  img.width = img.height = size;
  return img;
}

// ---------- history ----------
// Saved in this browser only. Kept after closing it only if the user ticked the box at sign-in.
const store = () => (sessionStorage.getItem('keep') ? localStorage : sessionStorage);
const storeKey = () => 'chats:' + user.id;

function loadChats() {
  try {
    const saved = JSON.parse(store().getItem(storeKey()) || '[]');
    chats = saved.filter((c) => typeof c.title === 'string' && Array.isArray(c.messages) && Array.isArray(c.skills) && AGENTS[c.agent]);
  } catch {
    chats = [];
  }
}

// shortcut: keeps the newest 50 chats, and two open tabs overwrite each other; move history to the server when that matters.
function save() {
  try {
    chats = chats.slice(0, MAX_CHATS);
    store().setItem(storeKey(), JSON.stringify(chats));
  } catch {
    showError('Тарих сақталмады: браузер жады толы. Ескі чаттарды өшір.');
  }
}

// ---------- screens ----------
const showError = (message) => { $('chat-error').textContent = message; };

function showLogin(message = '') {
  running?.controller.abort();
  token = user = current = null;
  chats = [];
  sessionStorage.clear();
  $('messages').textContent = '';
  $('chats').textContent = '';
  for (const id of ['bench-results', 'quiz-runs', 'quiz-detail', 'test-live', 'gpu-result']) $(id).textContent = '';
  $('quiz-detail').dataset.run = '';
  $('prompt').value = '';
  $('app').hidden = true;
  $('login').hidden = false;
  $('login-error').textContent = message;
}

async function showApp() {
  $('login').hidden = true;
  $('app').hidden = false;
  $('user-name').textContent = user.name;
  $('user-role').textContent = user.role === 'admin' ? 'әкімші' : 'қолданушы';
  $('avatar').textContent = user.name.trim().charAt(0).toUpperCase();
  $('search').value = '';
  $('nav-settings').hidden = $('think').hidden = !isAdmin(); // Open WebUI also refuses /ollama/api/ps to others
  loadChats();
  newChat();
  $('model').textContent = '';
  showWhere();
  modelsReady = false;
  updateSend();
  try {
    const { data } = await (await api('/api/models')).json();
    // Cloud services require adults (Ollama: 18+), so only the admin account is offered them here.
    const models = data.filter((m) => m.id !== 'arena-model' && (user.role === 'admin' || !isCloud(m)));
    models.sort((a, b) => isCloud(a) - isCloud(b)); // local first, so it is the default
    for (const m of models) {
      const option = new Option((m.name || m.id) + (isCloud(m) ? ' · бұлт' : ''), m.id);
      if (isCloud(m)) option.dataset.cloud = '1';
      if (m.owned_by === 'ollama') option.dataset.ollama = '1';
      $('model').add(option);
    }
    if (!$('model').length) throw new Error('Саған ашылған модель жоқ. Әкімшіге хабарлас.');
    modelsReady = true;
    updateSend();
    showWhere();
  } catch (e) {
    if (e instanceof AuthError) return showLogin('Сессия аяқталды. Қайта кір.');
    showError(e.message);
  }
}

function go(next) {
  view = next;
  $('home').hidden = $('ideas').hidden = view !== 'home';
  $('agents-view').hidden = view !== 'agents';
  $('settings-view').hidden = view !== 'settings';
  $('messages').hidden = view !== 'chat';
  $('dock').hidden = view === 'agents' || view === 'settings';
  $('scroll').dataset.view = view;
  $('title').textContent = view === 'chat' ? current.title : { home: 'Басты бет', agents: 'Агенттер', settings: 'Баптаулар' }[view];
  for (const b of document.querySelectorAll('[data-view-link]')) {
    b.toggleAttribute('data-active', b.dataset.viewLink === view);
  }
  $('prompt').rows = view === 'home' ? 3 : 2;
  if (view === 'settings') showSettings();
  closeMenu();
  renderChatList();
  updateSend();
}

function selectAgent(key) {
  agent = key;
  $('agent').value = key;
  $('prompt').placeholder = AGENTS[key].idea[2] ? 'Мысалы: ' + AGENTS[key].idea[2] + '…' : 'Сұрағыңды жаз…';
}

function newChat(key = 'chat') {
  current = null;
  skills.clear();
  selectAgent(key);
  renderSkills();
  $('messages').textContent = '';
  $('prompt').value = '';
  showError('');
  go('home');
}

function openChat(chat) {
  current = chat;
  skills.clear();
  for (const k of chat.skills) if (SKILLS[k]) skills.add(k);
  selectAgent(chat.agent);
  renderSkills();
  showError('');
  go('chat');
  renderMessages();
}

function removeChat(chat) {
  if (!confirm('«' + chat.title + '» чаты өшірілсін бе?')) return;
  if (running?.chat === chat) running.controller.abort();
  chats = chats.filter((c) => c !== chat);
  save();
  if (current === chat) newChat();
  else renderChatList();
}

function renderChatList() {
  const query = $('search').value.trim().toLowerCase();
  const found = chats.filter((c) => c.title.toLowerCase().includes(query) || c.messages.some((m) => m.content.toLowerCase().includes(query)));
  $('chats').replaceChildren(...found.map((chat) => {
    const li = el('li');
    const open = el('button', 'chat-link', chat.title);
    open.type = 'button';
    open.toggleAttribute('data-active', chat === current && view === 'chat');
    open.toggleAttribute('data-running', running?.chat === chat);
    open.addEventListener('click', () => openChat(chat));
    li.append(open, button('square plain delete', 'trash', 'Өшіру: ' + chat.title, () => removeChat(chat)));
    return li;
  }));
  if (!found.length) $('chats').append(el('li', 'empty', query ? 'Табылмады' : 'Әзірге чат жоқ'));
}

// ---------- composer ----------
function renderSkills() {
  $('skills').replaceChildren(...Object.entries(SKILLS).map(([key, skill]) => {
    const b = button('chip', skill.icon, skill.name, () => {
      if (!skills.delete(key)) skills.add(key);
      renderSkills();
      $('skills').children[Object.keys(SKILLS).indexOf(key)].focus();
    });
    b.setAttribute('aria-pressed', skills.has(key));
    return b;
  }));
  $('skill-count').textContent = skills.size;
}

const BUSY = 'Басқа чатта жауап не сынақ жүріп жатыр. Сәл күт немесе сол жерден тоқтат.';

function updateSend() {
  const here = Boolean(running) && running.chat === current;
  $('send').disabled = !modelsReady || Boolean(running);
  $('send').title = running && !here ? BUSY : 'Жіберу';
  $('send').hidden = here;
  $('stop').hidden = !here;
}

// Tells the user where the selected model runs.
function showWhere() {
  const cloud = cloudSelected();
  $('where-title').textContent = cloud ? 'Бұлт моделі' : 'Жергілікті модель';
  $('where-text').textContent = cloud ? 'Хабарламалар мектептен тыс серверде өңделеді' : 'Модель мектеп компьютерінде жұмыс істейді';
  $('note').textContent = cloud ? 'Бұлт моделі: жазғаның мектептен тыс серверге жіберіледі. Жеке деректі жазба.' : 'ЖИ қателесуі мүмкін. Маңызды жауапты тексер.';
  $('app').classList.toggle('cloud', cloud);
}

// Asks once per chat before earlier messages leave the school.
function allowCloud(chat) {
  if (!cloudSelected() || chat.cloud) return true;
  if (chat.messages.length && !confirm('Бұл чаттың бүкіл тарихы мектептен тыс бұлт серверіне жіберіледі. Жалғастырамыз ба?')) return false;
  chat.cloud = true;
  return true;
}

// ---------- messages ----------
const nearBottom = () => $('scroll').scrollHeight - $('scroll').scrollTop - $('scroll').clientHeight < 120;
const toBottom = () => { $('scroll').scrollTop = $('scroll').scrollHeight; };

function messageNode(chat, message, index) {
  const last = index === chat.messages.length - 1;
  if (message.role === 'user') {
    const question = el('div', 'msg user-msg', message.content);
    if (!last || running?.chat === chat) return question;
    // No answer came back (error, stop or reload): keep the question and offer to send it again.
    const wrap = el('div', 'unanswered');
    wrap.append(question, button('soft', 'retry', 'Қайта жіберу', () => retry(chat)));
    return wrap;
  }
  const node = el('div', 'msg assistant');
  node.append(mascot(chat.agent, 32));
  const column = node.appendChild(el('div', 'column'));
  if (message.trace && isAdmin()) {
    const trace = traceView();
    trace.show({ ...message.trace, stage: 'done' }, message.trace.thinking);
    column.append(trace.node);
  }
  const body = column.appendChild(el('div', 'body'));
  body.append(renderMarkdown(message.content));
  const actions = column.appendChild(el('div', 'actions'));
  actions.append(button('square plain', 'copy', 'Көшіру', (e) => copy(message.content, e.currentTarget)));
  if (last) actions.append(button('square plain', 'retry', 'Қайта жасау', () => retry(chat)));
  return node;
}

function renderMessages() {
  const nodes = current.messages.map((m, i) => messageNode(current, m, i));
  if (running?.chat === current) nodes.push(running.node);
  $('messages').replaceChildren(...nodes);
  toBottom();
}

async function copy(text, control) {
  try {
    if (window.isSecureContext && navigator.clipboard) await navigator.clipboard.writeText(text);
    else {
      // Plain HTTP on the school network has no clipboard API.
      const area = document.body.appendChild(el('textarea', 'offscreen', text));
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      control.focus();
      if (!ok) throw new Error();
    }
    control.classList.add('done');
    $('status').textContent = 'Көшірілді';
    setTimeout(() => control.classList.remove('done'), 1500);
  } catch {
    showError('Көшіру мүмкін болмады. Мәтінді белгілеп көшір.');
  }
}

// Reads an OpenAI-style event stream and calls onChunk for every event.
async function readStream(res, onChunk) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    buffer += done ? '\n' : value;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      const json = JSON.parse(data);
      if (json.error) throw new Error(json.error.message || json.error.detail || String(json.error));
      onChunk(json);
    }
    if (done) return;
  }
}

// Streams one answer into `trace` (text, reasoning, timestamps). The trace keeps what arrived if this throws.
async function complete(request, signal, trace, onChunk) {
  try {
    const res = await api('/api/chat/completions', { method: 'POST', signal, body: JSON.stringify({ ...request, stream: true }) });
    await readStream(res, (chunk) => {
      addChunk(trace, chunk, performance.now());
      onChunk?.();
    });
  } finally {
    trace.end = performance.now();
  }
}

// ---------- answer stages (administrator) ----------
const STAGES = [['wait', 'Дайындық (модель жүктеу, сұрақты оқу)'], ['think', 'Ойлану'], ['write', 'Жауап жазу']];
const LIVE = { wait: 'Модель дайындалып жатыр', think: 'Ойланып жатыр', write: 'Жауап жазып жатыр' };

// How an answer was produced: current stage, time spent in each one and the model's reasoning.
function traceView() {
  const node = el('details', 'trace');
  const head = node.appendChild(el('summary'));
  const list = node.appendChild(el('ol'));
  const rows = STAGES.map(([, name]) => {
    const row = list.appendChild(el('li'));
    row.append(el('span', '', name), el('b'));
    return row;
  });
  const extra = node.appendChild(el('p', 'extra'));
  const thought = node.appendChild(el('div', 'thought'));
  thought.tabIndex = 0; // it scrolls, so the keyboard must reach it
  thought.setAttribute('aria-label', 'Модельдің ойлану мәтіні');
  function show(t, thinking) {
    const done = t.stage === 'done';
    head.textContent = done
      ? (t.thinkMs ? 'Ойлану ' + secs(t.thinkMs) : 'Ойланусыз') + ' · барлығы ' + secs(t.totalMs) + (t.tps ? ' · ' + number(t.tps) + ' токен/с' : '')
      : LIVE[t.stage] + ' · ' + secs(t.totalMs);
    const reached = done ? STAGES.length : STAGES.findIndex(([key]) => key === t.stage);
    STAGES.forEach(([key], i) => {
      const now = key === t.stage;
      if (now) rows[i].setAttribute('aria-current', 'step');
      else rows[i].removeAttribute('aria-current');
      const skipped = key === 'think' && !t.thinkMs && (done || t.stage === 'write');
      rows[i].lastChild.textContent = skipped ? 'болмады' : now || i < reached ? secs(t[key + 'Ms']) : '—';
    });
    extra.textContent = [t.loadMs && 'Модель жүктелуі ' + secs(t.loadMs), t.tokens && t.tokens + ' токен', t.mode !== undefined && 'ойлану режимі: ' + MODES[t.mode]].filter(Boolean).join(' · ');
    thought.hidden = !thinking;
    if (thinking && thought.textContent !== thinking) {
      const follow = thought.scrollHeight - thought.scrollTop - thought.clientHeight < 40;
      thought.textContent = thinking;
      if (follow) thought.scrollTop = thought.scrollHeight;
    }
  }
  return { node, show };
}

function systemPrompt(chat) {
  return [BASE_PROMPT, AGENTS[chat.agent].rule, ...chat.skills.map((k) => SKILLS[k]?.rule)].filter(Boolean).join('\n');
}

// Answers the last message of the chat. Returns false if nothing came back.
async function generate(chat) {
  const admin = isAdmin();
  const mode = admin ? $('think').value : '';
  const node = el('div', 'msg assistant');
  node.append(mascot(chat.agent, 32));
  const column = node.appendChild(el('div', 'column'));
  const stages = admin ? traceView() : null;
  if (stages) {
    stages.node.open = true;
    column.append(stages.node);
  }
  const body = column.appendChild(el('div', 'body waiting', admin ? '' : 'Ойланып жатыр… (бұл компьютерде біраз уақыт алуы мүмкін)'));
  const run = (running = { controller: new AbortController(), chat, node });
  const trace = newTrace(performance.now());
  let frame = 0;
  let shown = 0;
  const paint = () => {
    frame = 0;
    const follow = nearBottom();
    stages?.show(timings(trace, performance.now()), trace.thinking);
    if (trace.reply.length !== shown) {
      shown = trace.reply.length;
      body.className = 'body';
      body.replaceChildren(renderMarkdown(trace.reply));
    }
    if (follow && current === chat) toBottom();
  };
  const tick = admin ? setInterval(paint, 500) : 0; // the timer must move while nothing arrives
  showError('');
  $('status').textContent = '';
  updateSend();
  renderChatList();
  renderMessages();
  if (admin) paint();
  try {
    // Only role and content go back to the model; saved timings stay here.
    const messages = [{ role: 'system', content: systemPrompt(chat) }, ...chat.messages.map(({ role, content }) => ({ role, content }))];
    await complete({ model: $('model').value, messages, params: thinkParams(mode) }, run.controller.signal, trace, () => { frame ||= requestAnimationFrame(paint); });
    if (!trace.reply) throw new Error('Модель бос жауап қайтарды.');
  } catch (e) {
    if (e instanceof AuthError) showLogin('Сессия аяқталды. Қайта кір.');
    else if (e.name !== 'AbortError' && current === chat) showError(e.message);
  } finally {
    clearInterval(tick);
    cancelAnimationFrame(frame);
    running = null;
    updateSend();
  }
  if (!chats.includes(chat)) return true; // deleted or signed out meanwhile
  const reply = trace.reply;
  if (reply) {
    const message = { role: 'assistant', content: reply };
    // shortcut: keeps the first 20 000 characters of reasoning; browser storage is small.
    if (admin) message.trace = { ...timings(trace), mode, thinking: trace.thinking.slice(0, 20000) };
    chat.messages.push(message);
  }
  $('status').textContent = reply ? 'Жауап дайын' : '';
  return Boolean(reply);
}

function settle(chat) {
  save();
  renderChatList();
  updateSend();
  if (current === chat && view === 'chat') renderMessages();
}

async function send(text) {
  const chat = current || { id: Date.now() + '-' + Math.random().toString(36).slice(2), title: text.replace(/\s+/g, ' ').slice(0, 60), messages: [] };
  if (!allowCloud(chat)) return; // the text stays in the input
  chat.agent = agent;
  chat.skills = [...skills];
  chat.messages.push({ role: 'user', content: text });
  chats = [chat, ...chats.filter((c) => c !== chat)];
  current = chat;
  save();
  $('prompt').value = '';
  go('chat');
  await generate(chat);
  if (chats.includes(chat)) settle(chat);
}

async function retry(chat) {
  if (!modelsReady) return;
  if (running) return showError(BUSY);
  if (!allowCloud(chat)) return;
  const old = chat.messages.at(-1).role === 'assistant' ? chat.messages.pop() : null;
  if (!(await generate(chat)) && old) chat.messages.push(old); // keep the previous answer
  if (chats.includes(chat)) settle(chat);
}

// ---------- menu and theme ----------
function closeMenu() {
  $('app').classList.remove('menu-open');
  $('menu').setAttribute('aria-expanded', 'false');
}

function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('theme').setAttribute('aria-pressed', dark);
  try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch { /* theme is only a convenience */ }
}

// ---------- start ----------
for (const slot of document.querySelectorAll('[data-icon]')) slot.replaceWith(icon(slot.dataset.icon));
for (const id of ['think', 'bench-think', 'quiz-think']) {
  for (const [value, name] of Object.entries(MODES)) $(id).add(new Option('Ойлану: ' + name, value));
}
for (const [key, a] of Object.entries(AGENTS)) {
  $('agent').add(new Option(a.name, key));
  const [title, about, prompt] = a.idea;
  const idea = el('button', 'idea');
  idea.type = 'button';
  idea.append(mascot(key, 44), el('span'));
  idea.lastChild.append(el('strong', '', title), el('small', '', about));
  idea.addEventListener('click', () => {
    selectAgent(key);
    $('prompt').value = prompt;
    $('prompt').focus();
  });
  if (key !== 'chat') $('ideas').append(idea);

  if (key === 'chat') continue;
  const card = $('agent-grid').appendChild(el('article', 'agent-card'));
  const list = el('ul');
  for (const k of a.skills) {
    const li = list.appendChild(el('li'));
    li.append(icon(SKILLS[k].icon), SKILLS[k].name);
  }
  card.append(mascot(key, 96), el('h3', '', a.name), el('p', '', a.about), list, button('primary', 'chat', 'Бастау', () => {
    newChat(key);
    for (const k of a.skills) skills.add(k);
    renderSkills();
    $('prompt').focus();
  }));
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  $('login-error').textContent = '';
  try {
    const res = await api('/api/v1/auths/signin', {
      method: 'POST',
      body: JSON.stringify({ email: $('email').value.trim(), password: $('password').value }),
    });
    const data = await res.json();
    if (data.role === 'pending') throw new Error('Аккаунтың әлі расталмаған. Әкімшіге хабарлас.');
    token = data.token;
    user = { id: data.id, name: data.name || data.email, role: data.role };
    sessionStorage.setItem('token', token);
    sessionStorage.setItem('user', JSON.stringify(user));
    if ($('keep').checked) sessionStorage.setItem('keep', '1');
    else {
      sessionStorage.removeItem('keep');
      localStorage.removeItem(storeKey()); // unticked: drop history kept earlier for this account
    }
    $('password').value = '';
    await showApp();
  } catch (e) {
    $('login-error').textContent = e.message;
  } finally {
    submit.disabled = false;
  }
});

$('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  const text = $('prompt').value.trim();
  if (!text || !modelsReady) return;
  if (running) return showError(BUSY);
  send(text);
});
$('prompt').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('composer').requestSubmit();
  }
});
$('messages').addEventListener('click', (e) => {
  const control = e.target.closest('.copy-code');
  if (control) copy(control.closest('.code').querySelector('pre').textContent, control);
});
$('model').addEventListener('change', showWhere);
$('agent').addEventListener('change', () => selectAgent($('agent').value));
$('skill-toggle').addEventListener('click', () => {
  $('skills').hidden = !$('skills').hidden;
  $('skill-toggle').setAttribute('aria-expanded', !$('skills').hidden);
});
$('stop').addEventListener('click', () => running?.controller.abort());
$('new-chat').addEventListener('click', () => { newChat(); $('prompt').focus(); });
$('search').addEventListener('input', renderChatList);
for (const b of document.querySelectorAll('[data-view-link]')) {
  b.addEventListener('click', () => {
    if (b.dataset.viewLink === 'home') return newChat();
    current = null;
    go(b.dataset.viewLink);
  });
}
$('menu').addEventListener('click', () => {
  $('app').classList.add('menu-open');
  $('menu').setAttribute('aria-expanded', 'true');
  $('new-chat').focus();
});
$('backdrop').addEventListener('click', closeMenu);
$('close-menu').addEventListener('click', () => { closeMenu(); $('menu').focus(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('app').classList.contains('menu-open')) { closeMenu(); $('menu').focus(); }
});
$('theme').addEventListener('click', () => setTheme(document.documentElement.dataset.theme !== 'dark'));
$('logout').addEventListener('click', () => showLogin());

$('think').addEventListener('change', () => {
  try { localStorage.setItem('think', $('think').value); } catch { /* only a convenience */ }
});
try { $('think').value = localStorage.getItem('think') || ''; } catch { /* storage blocked */ }
if (!MODES[$('think').value]) $('think').value = '';

let savedTheme = null;
try { savedTheme = localStorage.getItem('theme'); } catch { /* storage blocked */ }
setTheme(savedTheme === 'dark');
if (token && user) showApp(); else showLogin();
