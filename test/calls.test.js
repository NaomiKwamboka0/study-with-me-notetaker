// node test/calls.test.js: call links, and the call summary prompt.
const assert = require('assert');
(async () => {
  const { callTarget } = await import('../src/calls.js');
  assert.equal(callTarget('whatsapp', ''), 'whatsapp://');
  assert.equal(callTarget('whatsapp', '', true), 'https://web.whatsapp.com/');
  assert.equal(callTarget('whatsapp', 'call.whatsapp.com/video/abc'), 'https://call.whatsapp.com/video/abc');
  assert.equal(callTarget('instagram', 'https://www.instagram.com/x'), 'https://www.instagram.com/x');
  for (const bad of ['https://evilwhatsapp.com/a', 'https://whatsapp.com.evil.io/', 'http://call.whatsapp.com/a', 'javascript:alert(1)', 'not a link']) {
    assert.equal(callTarget('whatsapp', bad), null, bad);
  }

  const { writeNotes } = await import('../src/notes-core.js');
  let sent;
  const reply = JSON.stringify({ title: 'Call', decisions: ['Meet Friday — at noon'] });
  globalThis.fetch = async (_url, opts) => { sent = JSON.parse(opts.body); return new Response(JSON.stringify({ message: { content: reply } }) + '\n'); };
  const args = { url: 'http://x', model: 'm', transcript: '[0:00] Me: hello' };
  const notes = await writeNotes({ ...args, kind: 'call' });
  assert.deepEqual(notes.decisions, ['Meet Friday, at noon']);
  assert.ok(sent.format.properties.decisions && !sent.format.properties.flashcards);
  assert.ok(!/student|lecturer/i.test(sent.messages[0].content));
  await writeNotes(args); // sessions saved before calls existed have no kind
  assert.ok(sent.format.properties.flashcards);
  assert.match(sent.messages[0].content, /student/);
  console.log('calls ok');
})().catch((e) => { console.error(e); process.exit(1); });
