// Run: node tests/metrics.test.js
const assert = require('node:assert');
const m = require('../web/metrics.js');
const { QUESTIONS } = require('../web/questions.js');

const t = m.newTrace(1000);
assert.strictEqual(m.timings(t, 1500).stage, 'wait');
m.addChunk(t, { choices: [{ delta: { role: 'assistant' } }] }, 1600);
assert.strictEqual(t.firstAt, 0, 'an empty chunk is not the first token');
m.addChunk(t, { choices: [{ delta: { reasoning_content: 'ой ' } }] }, 3000);
assert.strictEqual(m.timings(t, 3500).stage, 'think');
m.addChunk(t, { choices: [{ delta: { content: 'жауап' } }] }, 7000);
m.addChunk(t, { choices: [{ delta: {} }], usage: { eval_count: 100, eval_duration: 5e9, load_duration: 2e9 } }, 8900);
assert.strictEqual(m.timings(t, 8000).stage, 'write');
t.end = 9000;
assert.deepStrictEqual(m.timings(t), { stage: 'done', waitMs: 2000, thinkMs: 4000, writeMs: 2000, totalMs: 8000, tokens: 100, tps: 20, loadMs: 2000 });

const plain = m.newTrace(100);
m.addChunk(plain, { choices: [{ delta: { content: 'a' } }] }, 300);
plain.end = 400;
assert.strictEqual(m.timings(plain).thinkMs, 0);
assert.strictEqual(m.timings(plain).tps, null);

assert.strictEqual(m.secs(2500), '2,5 с');
assert.strictEqual(m.secs(42000), '42 с');
assert.strictEqual(m.secs(undefined), '—');
assert.strictEqual(m.gpuShare({ size: 8, size_vram: 6 }), 75);
assert.strictEqual(m.gpuShare({ size: 8 }), 0);
assert.strictEqual(m.gpuShare(undefined), null);
assert.strictEqual(m.median([5, 1, 3]), 3);
assert.strictEqual(m.median([4, 2]), 3);
assert.strictEqual(m.median([]), null);
assert.strictEqual(m.toCsv([['=1+1', 'a"b', null]]), '"\'=1+1";"a""b";""');

assert.strictEqual(QUESTIONS.length, 30);
assert.strictEqual(new Set(QUESTIONS.map((q) => q[1])).size, 30);
assert.ok(QUESTIONS.every((q) => q.length === 3 && q.every(Boolean)));
console.log('metrics OK');
