// Briefings: ready-made notes that ship with the app (or that Roxan drops into
// the briefings/ folder). On startup each one is copied into the sessions folder
// so it shows up on the dashboard like any other session.
// A briefing is only copied once. After that the session file is yours, so
// anything you tick off or type in "My notes" is never overwritten.
const fs = require('fs');
const path = require('path');

const safeId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '');

function importBriefings(srcDir, sessionsDir) {
  const added = [];
  if (!fs.existsSync(srcDir)) return added;
  fs.mkdirSync(sessionsDir, { recursive: true });
  for (const f of fs.readdirSync(srcDir)) {
    if (!f.endsWith('.json')) continue;
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(srcDir, f), 'utf8')); } catch { continue; }
    if (!s || !s.id || !s.notes) continue;
    const dest = path.join(sessionsDir, `${safeId(s.id)}.json`);
    if (fs.existsSync(dest)) continue;
    fs.writeFileSync(dest, JSON.stringify({ transcript: [], todoDone: {}, myNotes: '', duration: 0, status: 'done', source: 'briefing', ...s }, null, 2));
    added.push(s.id);
  }
  return added;
}

module.exports = { importBriefings };
