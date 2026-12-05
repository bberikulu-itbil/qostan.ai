'use strict';
// Administrator «Баптаулар» page: where the model runs, how fast it is, and the 30-question test.
// shortcut: results live in this browser only (10 tests, 30 measurements); move them to the server when two admins need them.
const SPEED_PROMPT = 'Алгоритм дегеніміз не? Бес сөйлеммен түсіндір.';
const SCORES = [[1, 'Дұрыс'], [0.5, 'Жартылай'], [0, 'Қате']];
const quizKey = () => 'quiz:' + user.id;
const benchKey = () => 'bench:' + user.id;
let openRun = null; // id of the test shown in detail

function readList(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    $('test-error').textContent = 'Нәтиже сақталмады: браузер жады толы. CSV жүктеп ал да, ескі сынақтарды өшір.';
  }
}

function testError(e) {
  if (e instanceof AuthError) return showLogin('Сессия аяқталды. Қайта кір.');
  if (e.name !== 'AbortError') $('test-error').textContent = e.message;
}

function table(headings, rows) {
  const wrap = el('div', 'table');
  const grid = wrap.appendChild(el('table'));
  const head = grid.createTHead().insertRow();
  for (const h of headings) head.appendChild(el('th', '', h)).scope = 'col';
  const body = grid.createTBody();
  for (const cells of rows) {
    const row = body.insertRow();
    for (const c of cells) row.insertCell().append(c);
  }
  return wrap;
}

const when = (time) => new Date(time).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const percent = (share) => (share === null || share === undefined ? '—' : share + '%');

// ---------- GPU ----------
const loadedModels = async () => (await (await api('/ollama/api/ps')).json()).models || [];

// GPU share of one model; a test must not fail just because this cannot be read.
async function gpuOf(id) {
  try {
    return gpuShare((await loadedModels()).find((m) => m.model === id || m.name === id));
  } catch {
    return null;
  }
}

async function checkGpu() {
  $('test-error').textContent = '';
  $('gpu-result').textContent = 'Тексеріп жатыр…';
  try {
    const models = await loadedModels();
    if (!models.length) {
      $('gpu-result').textContent = 'Қазір жадта модель жоқ. Алдымен жылдамдықты өлше, содан кейін қайта тексер.';
      return;
    }
    $('gpu-result').replaceChildren(table(['Модель', 'Көлемі', 'GPU жадында', 'CPU жадында', 'Контекст'], models.map((m) => {
      const share = gpuShare(m);
      return [m.name || m.model, number(m.size / 1e9) + ' ГБ', percent(share), percent(share === null ? null : 100 - share), String(m.context_length || '—')];
    })));
  } catch (e) {
    $('gpu-result').textContent = '';
    testError(e);
  }
}

// ---------- running tests ----------
// One generation at a time, so timings are not skewed. Reuses the chat's busy, stop and sign-out handling.
async function exclusive(job) {
  $('test-error').textContent = '';
  if (!modelsReady) return;
  if (running) return testError(new Error(BUSY));
  const run = (running = { controller: new AbortController(), chat: 'test' });
  const setBusy = (busy) => {
    $('bench-run').disabled = $('quiz-run').disabled = busy;
    $('test-stop').hidden = !busy;
  };
  setBusy(true);
  updateSend();
  try {
    await job(run.controller.signal);
  } catch (e) {
    testError(e);
  } finally {
    running = null;
    setBusy(false);
    updateSend();
    if (user) renderRuns();
    $('quiz-progress').textContent = '';
  }
}

// Sends one test request and shows its stages live.
async function timed(request, signal) {
  const trace = newTrace(performance.now());
  const stages = traceView();
  stages.node.open = true;
  $('test-live').replaceChildren(stages.node);
  const show = () => stages.show(timings(trace, performance.now()), trace.thinking);
  const tick = setInterval(show, 500);
  show();
  try {
    await complete(request, signal, trace);
  } finally {
    clearInterval(tick);
    show();
  }
  if (!trace.reply) throw new Error('Модель бос жауап қайтарды.');
  return trace;
}

// ---------- speed ----------
async function measure(signal) {
  const key = benchKey();
  const model = $('model').value;
  const mode = $('bench-think').value;
  const trace = await timed({ model, params: thinkParams(mode), messages: [{ role: 'user', content: SPEED_PROMPT }] }, signal);
  const row = { at: Date.now(), model, mode, ...timings(trace), gpu: await gpuOf(model) };
  if (signal.aborted) return;
  writeList(key, [row, ...readList(key)].slice(0, 30));
  renderBench();
}

function renderBench() {
  const rows = readList(benchKey());
  if (!rows.length) return $('bench-results').replaceChildren(el('p', '', 'Әзірге өлшеу жоқ.'));
  $('bench-results').replaceChildren(table(
    ['Уақыты', 'Модель', 'Ойлану режимі', 'GPU', 'Жүктелу', 'Алғашқы токенге дейін', 'Ойлану', 'Барлығы', 'Токен/с'],
    rows.map((r) => [when(r.at), r.model, MODES[r.mode] || '—', percent(r.gpu), secs(r.loadMs), secs(r.waitMs), secs(r.thinkMs), secs(r.totalMs), number(r.tps)]),
  ));
}

// ---------- 30 questions ----------
async function quiz(signal) {
  const key = quizKey();
  const run = { id: Date.now(), model: $('model').value, mode: $('quiz-think').value, gpu: null };
  const params = { ...thinkParams(run.mode), temperature: 0, seed: 1 };
  let failures = 0;
  openRun = run.id;
  for (const [i, [topic, question, expected]] of QUESTIONS.entries()) {
    $('quiz-progress').textContent = 'Сұрақ ' + (i + 1) + ' / ' + QUESTIONS.length + ' · ' + topic;
    const item = { topic, question, expected };
    try {
      const trace = await timed({ model: run.model, params, messages: [{ role: 'system', content: BASE_PROMPT }, { role: 'user', content: question }] }, signal);
      Object.assign(item, timings(trace), { answer: trace.reply.slice(0, 8000) });
      failures = 0;
    } catch (e) {
      if (e instanceof AuthError || signal.aborted) throw e;
      item.error = e.message;
      failures++;
    }
    if (run.gpu === null) run.gpu = await gpuOf(run.model);
    if (signal.aborted) return;
    // Saved after every question, on top of what is stored, so scores given meanwhile survive.
    const list = readList(key);
    let saved = list.find((r) => r.id === run.id);
    if (!saved) list.unshift((saved = { ...run, items: [] }));
    saved.gpu = run.gpu;
    saved.items.push(item);
    writeList(key, list.slice(0, 10));
    renderRuns();
    if (failures === 3) throw new Error('Қатарынан 3 сұрақ орындалмады, сынақ тоқтатылды: ' + item.error);
  }
}

const scoreOf = (run) => run.items.reduce((sum, item) => sum + (item.score || 0), 0);
const scored = (run) => run.items.filter((item) => item.score !== undefined).length;

function renderRuns() {
  const runs = readList(quizKey());
  const shown = runs.find((r) => r.id === openRun);
  if (!runs.length) $('quiz-runs').replaceChildren(el('p', '', 'Әзірге сынақ жоқ.'));
  else {
    $('quiz-runs').replaceChildren(table(
      ['Уақыты', 'Модель', 'Ойлану режимі', 'GPU', 'Жауап', 'Балл (бағаланғаны)', 'Орташа уақыт (медиана)', 'Әрекет'],
      runs.map((run) => {
        const actions = el('div', 'row');
        const remove = button('soft', 'trash', 'Өшіру', () => {
          if (!confirm(when(run.id) + ' сынағы өшірілсін бе?')) return;
          writeList(quizKey(), readList(quizKey()).filter((r) => r.id !== run.id));
          renderRuns();
        });
        remove.disabled = Boolean(running);
        actions.append(
          button('soft', 'list', 'Ашу', () => { openRun = run.id; renderRuns(); $('quiz-detail').scrollIntoView({ block: 'nearest' }); }),
          button('soft', 'doc', 'CSV', () => exportRun(run.id)),
          remove,
        );
        const answered = run.items.filter((item) => item.answer).length;
        return [when(run.id), run.model, MODES[run.mode] || '—', percent(run.gpu), answered + ' / ' + QUESTIONS.length,
          number(scoreOf(run)) + ' (' + scored(run) + ')', secs(median(run.items.map((item) => item.totalMs))), actions];
      }),
    ));
  }
  renderDetail(shown);
}

// Appends only new questions, so opened ones stay open while a test is running.
function renderDetail(run) {
  const box = $('quiz-detail');
  if (!run) {
    box.dataset.run = '';
    return box.replaceChildren();
  }
  if (box.dataset.run !== String(run.id)) {
    box.dataset.run = run.id;
    box.replaceChildren(el('h3', '', when(run.id) + ' · ' + run.model + ' · ойлану: ' + (MODES[run.mode] || '—')));
  }
  for (let i = box.children.length - 1; i < run.items.length; i++) box.append(questionNode(run.id, run.items[i], i));
}

function questionNode(id, item, index) {
  const node = el('details', 'question');
  const head = node.appendChild(el('summary'));
  const title = (score) => {
    const mark = item.error ? 'орындалмады' : SCORES.find(([value]) => value === score)?.[1] || 'бағаланбаған';
    head.textContent = (index + 1) + '. ' + item.topic + ' · ' + secs(item.totalMs) + ' · ' + mark;
  };
  title(item.score);
  const inner = node.appendChild(el('div'));
  inner.append(renderMarkdown(item.question));
  inner.append(el('p', 'key', 'Кілт: ' + item.expected));
  if (item.error) {
    inner.append(el('p', 'error', item.error));
    return node;
  }
  inner.append(el('p', 'extra', 'Алғашқы токенге дейін ' + secs(item.waitMs) + ' · ойлану ' + secs(item.thinkMs) + ' · ' + number(item.tps) + ' токен/с'));
  inner.appendChild(el('div', 'body')).append(renderMarkdown(item.answer));
  const marks = inner.appendChild(el('div', 'row'));
  marks.setAttribute('role', 'group');
  marks.setAttribute('aria-label', 'Баға');
  for (const [value, name] of SCORES) {
    const b = el('button', 'chip', name);
    b.type = 'button';
    b.setAttribute('aria-pressed', item.score === value);
    b.addEventListener('click', () => {
      const list = readList(quizKey());
      const saved = list.find((r) => r.id === id)?.items[index];
      if (!saved) return;
      saved.score = value;
      writeList(quizKey(), list);
      for (const other of marks.children) other.setAttribute('aria-pressed', other === b);
      title(value);
      renderRuns();
    });
    marks.append(b);
  }
  return node;
}

function exportRun(id) {
  const run = readList(quizKey()).find((r) => r.id === id);
  if (!run) return;
  const seconds = (ms) => (Number.isFinite(ms) ? number(ms / 1000) : '');
  const rows = [['№', 'Модель', 'Ойлану режимі', 'GPU %', 'Тақырып', 'Сұрақ', 'Кілт', 'Жауап', 'Балл', 'Алғашқы токен, с', 'Ойлану, с', 'Барлығы, с', 'Токен/с', 'Қате']];
  run.items.forEach((item, i) => rows.push([i + 1, run.model, MODES[run.mode], run.gpu, item.topic, item.question, item.expected, item.answer,
    item.score === undefined ? '' : String(item.score).replace('.', ','), seconds(item.waitMs), seconds(item.thinkMs), seconds(item.totalMs),
    Number.isFinite(item.tps) ? number(item.tps) : '', item.error]));
  const link = el('a');
  link.href = URL.createObjectURL(new Blob(['﻿' + toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  link.download = 'qostan-test-' + new Date(run.id).toISOString().slice(0, 10) + '-' + run.id + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Called by go() whenever the page is opened.
function showSettings() {
  $('test-error').textContent = '';
  if (!running) {
    $('test-live').replaceChildren();
    $('gpu-result').textContent = '';
  }
  renderBench();
  renderRuns();
}

$('gpu-check').addEventListener('click', checkGpu);
$('bench-run').addEventListener('click', () => exclusive(measure));
$('quiz-run').addEventListener('click', () => exclusive(quiz));
$('test-stop').addEventListener('click', () => running?.controller.abort());
