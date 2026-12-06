// Run with: node test/briefings.test.js
// Checks that briefings are copied once, keep the user's edits, and that every
// shipped briefing has the fields the dashboard needs and follows the writing rules.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { importBriefings } = require('../briefings');

const src = path.join(__dirname, '..', 'briefings');
const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'sessions-'));

const added = importBriefings(src, dest);
const files = fs.readdirSync(src).filter((f) => f.endsWith('.json'));
assert.strictEqual(added.length, files.length, 'every briefing is imported the first time');

for (const f of files) {
  const raw = fs.readFileSync(path.join(src, f), 'utf8');
  const s = JSON.parse(raw);
  const n = s.notes;
  for (const k of ['title', 'subject', 'summary', 'key_points', 'concepts', 'flashcards', 'to_do', 'still_confused', 'tags']) {
    assert.ok(n[k] !== undefined, `${f}: notes.${k} is missing`);
  }
  assert.ok(!raw.includes('—'), `${f}: contains an em dash`);
  assert.ok(!/[‘’“”]/.test(raw), `${f}: contains curly quotes`);
  for (const l of n.links || []) assert.ok(/^https:\/\//.test(l.url), `${f}: link is not https: ${l.url}`);
}

// The user's edits survive a restart.
const id = added[0];
const file = path.join(dest, `${id}.json`);
const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
saved.myNotes = 'my own words';
saved.todoDone = { 0: true };
fs.writeFileSync(file, JSON.stringify(saved));
assert.deepStrictEqual(importBriefings(src, dest), [], 'second start imports nothing');
assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).myNotes, 'my own words', 'edits are kept');

console.log(`ok: ${files.length} briefing(s) imported, edits kept`);
