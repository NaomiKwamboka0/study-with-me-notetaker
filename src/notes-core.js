// Shared by the desktop app (main process) and the web version (browser).
// Turns a transcript into study notes with a local Ollama model.
// The writing rules follow Naomi's personal-humanizer guide so the notes read
// like a person wrote them in class, not like a chatbot summary.

const STUDENT_VOICE = 'Write as a student taking her own notes in first person when it helps ("I need to remember...", "The lecturer said...").';
const CALL_VOICE = 'Write as the person who was on the call, in first person ("I said I would...", "They asked for...").';

const writingRules = (voice) => `
How to write (follow every rule):
- ${voice}
- Plain words, short direct sentences, mixed sentence lengths. Contractions are fine.
- Be specific. Use the actual numbers, names, formulas, examples and terms from the transcript.
- Never invent facts that are not in the transcript. If something was unclear, say it was unclear.
- Use "is" and "has", not "serves as" or "boasts".
- No em dashes. Use commas, full stops, brackets or colons.
- Do not use these words: delve, tapestry, intricate, pivotal, underscore, showcase, testament, valuable, enduring, garner, landscape, leverage, seamless, robust, cutting-edge, crucial, vital, realm, embark, unlock, harness, foster.
- No "not just X, but Y". No "it's not X, it's Y". No lists of three adjectives to sound complete.
- No hype, no praise of the topic, no claims about how important it is.
- No closing summary that repeats what you already said. Stop when the point is made.
- No emojis. No markdown symbols inside the JSON strings. Straight quotes only.
`;

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    subject: { type: 'string' },
    summary: { type: 'string' },
    key_points: { type: 'array', items: { type: 'string' } },
    concepts: {
      type: 'array',
      items: { type: 'object', properties: { term: { type: 'string' }, meaning: { type: 'string' } }, required: ['term', 'meaning'] },
    },
    examples: { type: 'array', items: { type: 'string' } },
    flashcards: {
      type: 'array',
      items: { type: 'object', properties: { q: { type: 'string' }, a: { type: 'string' } }, required: ['q', 'a'] },
    },
    to_do: { type: 'array', items: { type: 'string' } },
    still_confused: { type: 'array', items: { type: 'string' } },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'subject', 'summary', 'key_points', 'concepts', 'examples', 'flashcards', 'to_do', 'still_confused', 'tags'],
};

const NOTES_TASK = `
Turn this session into study notes. Return JSON with:
- title: a short plain title for the session (max 8 words)
- subject: the course or field in 1 to 3 words
- summary: 3 to 5 sentences on what the session covered, in my own voice
- key_points: 5 to 12 points I must remember, each one or two sentences
- concepts: terms that were taught, each with a simple meaning in my words
- examples: worked examples, analogies or demos the speaker used, described briefly
- flashcards: 5 to 10 question and answer pairs to test myself later
- to_do: tasks, deadlines or things the speaker asked us to do (empty if none)
- still_confused: parts that were unclear or I should look up (empty if none)
- tags: 3 to 6 lowercase topic tags
`;

const strings = { type: 'array', items: { type: 'string' } };
const CALL_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    subject: { type: 'string' },
    summary: { type: 'string' },
    key_points: strings,
    decisions: strings,
    to_do: strings,
    still_confused: strings,
    tags: strings,
  },
  required: ['title', 'subject', 'summary', 'key_points', 'decisions', 'to_do', 'still_confused', 'tags'],
};

const CALL_TASK = `
Summarise this phone or video call. Lines marked "Me" are what I said. Lines marked "Them" are everyone else on the call, who may be more than one person. Each line covers about 20 seconds, so lines with the same time overlapped. Return JSON with:
- title: a short plain title for the call (max 8 words)
- subject: what kind of call it was in 1 to 3 words
- summary: 3 to 5 sentences on what the call was about and how it ended
- key_points: 3 to 10 things that were said and matter, and who said them (me or them)
- decisions: what we agreed on (empty if nothing was agreed)
- to_do: what someone has to do next, starting with who (Me or Them, or their name if it was said), with the date if there was one (empty if none)
- still_confused: questions left open or parts I could not hear well (empty if none)
- tags: 2 to 5 lowercase topic tags
`;

const KINDS = {
  study: { voice: STUDENT_VOICE, schema: SCHEMA, task: NOTES_TASK, role: 'You help a student write her study notes from a lecture, class or meeting transcript.' },
  call: { voice: CALL_VOICE, schema: CALL_SCHEMA, task: CALL_TASK, role: 'You write a short, accurate summary of a call from its transcript.' },
};

async function chat({ url, model, messages, format, onToken }) {
  const res = await fetch(`${url}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, format, stream: true, options: { temperature: 0.3, num_ctx: 8192 } }),
  });
  if (!res.ok) throw new Error(`Ollama said ${res.status}: ${await res.text()}`);
  const decoder = new TextDecoder();
  let buf = '';
  let out = '';
  const reader = res.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.error) throw new Error(msg.error);
      if (msg.message?.content) { out += msg.message.content; onToken?.(out.length); }
    }
  }
  return out;
}

function splitText(text, size) {
  const parts = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const cut = text.lastIndexOf('\n', end);
      if (cut > start + size * 0.5) end = cut;
    }
    parts.push(text.slice(start, end));
    start = end;
  }
  return parts;
}

async function writeNotes({ url, model, transcript, title, focus, kind, onProgress }) {
  const { voice, schema, task, role } = KINDS[kind] || KINDS.study;
  const system = `${role}\n${writingRules(voice)}`;
  let material = transcript;

  // Long sessions: first pull rough points from each part, then write notes from those.
  const parts = splitText(transcript, 12000);
  if (parts.length > 1) {
    const rough = [];
    for (let i = 0; i < parts.length; i++) {
      onProgress?.(`Reading part ${i + 1} of ${parts.length}`);
      const text = await chat({
        url, model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: `Part ${i + 1} of ${parts.length} of a transcript. List every fact, term, number, example, task and deadline in it as short plain lines. Keep the speaker's specifics${kind === 'call' ? ', and say whether it was Me or Them' : ''}.\n\n${parts[i]}` },
        ],
      });
      rough.push(`Part ${i + 1}:\n${text}`);
    }
    material = rough.join('\n\n');
  }

  onProgress?.('Writing your notes');
  const user = `${focus ? `What I care about most: ${focus}\n` : ''}${title ? `Session name I gave it: ${title}\n` : ''}${task}\n\nTranscript${parts.length > 1 ? ' notes' : ''}:\n${material}`;
  const raw = await chat({
    url, model, format: schema,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    onToken: (n) => onProgress?.(`Writing your notes (${n} characters)`),
  });
  const notes = JSON.parse(raw);
  return cleanNotes(notes);
}

// Last safety net for the writing rules: swap em dashes and curly quotes.
function cleanNotes(value) {
  if (typeof value === 'string') {
    return value.replace(/\s*—\s*/g, ', ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim();
  }
  if (Array.isArray(value)) return value.map(cleanNotes);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cleanNotes(v)]));
  return value;
}

async function checkOllama(url) {
  try {
    const r = await fetch(`${url}/api/version`, { signal: AbortSignal.timeout(2000) });
    return r.ok ? { ok: true, ...(await r.json()) } : { ok: false };
  } catch {
    return { ok: false };
  }
}

async function listModels(url) {
  try {
    const r = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(3000) });
    const j = await r.json();
    return (j.models || []).map((m) => m.name);
  } catch {
    return [];
  }
}

export { writeNotes, listModels, checkOllama, cleanNotes, splitText };
