'use strict';
// Timing and report maths. No DOM here, so tests/metrics.test.js can run it in Node.
const MODES = { '': 'авто', on: 'қосулы', off: 'өшірулі' }; // thinking mode

const newTrace = (now) => ({ start: now, firstAt: 0, thinkAt: 0, answerAt: 0, end: 0, reply: '', thinking: '', usage: null });

// Adds one chunk of an OpenAI-style stream to the trace.
function addChunk(t, chunk, now) {
  const delta = chunk.choices?.[0]?.delta || {};
  const thought = delta.reasoning_content || delta.reasoning || '';
  if (thought) {
    t.thinkAt ||= now;
    t.thinking += thought;
  }
  if (delta.content) {
    t.answerAt ||= now;
    t.reply += delta.content;
  }
  if (thought || delta.content) t.firstAt ||= now;
  if (chunk.usage) t.usage = chunk.usage;
}

// Stage and durations so far. Token figures come from the server and exist only once the answer is complete.
function timings(t, now = t.end) {
  const end = t.end || now;
  const u = t.usage || {};
  return {
    stage: t.end ? 'done' : t.answerAt ? 'write' : t.thinkAt ? 'think' : 'wait',
    waitMs: (t.firstAt || end) - t.start,
    thinkMs: t.thinkAt ? (t.answerAt || end) - t.thinkAt : 0,
    writeMs: t.answerAt ? end - t.answerAt : 0,
    totalMs: end - t.start,
    tokens: u.eval_count ?? u.completion_tokens ?? null,
    tps: u.eval_duration > 0 ? u.eval_count / (u.eval_duration / 1e9) : null,
    loadMs: u.load_duration > 0 ? u.load_duration / 1e6 : null,
  };
}

const number = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits).replace('.', ',') : '—');
const secs = (ms) => (Number.isFinite(ms) ? number(ms / 1000, ms < 10000 ? 1 : 0) + ' с' : '—');

// Share of a loaded model that sits in video memory, from Ollama's /api/ps.
const gpuShare = (m) => (m && m.size > 0 ? Math.round((100 * (m.size_vram || 0)) / m.size) : null);

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Semicolons suit Excel with Kazakh or Russian regional settings.
// A leading = + - @ would run as a formula there, and model answers are not trusted.
function toCsv(rows) {
  const cell = (value) => {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return rows.map((row) => row.map(cell).join(';')).join('\r\n');
}

if (typeof module !== 'undefined') module.exports = { newTrace, addChunk, timings, number, secs, gpuShare, median, toCsv };
