// Desktop wrapper around the shared notes code in src/notes-core.js (an ES module).
const core = import('./src/notes-core.js');

module.exports = {
  writeNotes: async (args) => (await core).writeNotes(args),
  listModels: async (url) => (await core).listModels(url),
  checkOllama: async (url) => (await core).checkOllama(url),
  cleanNotes: async (v) => (await core).cleanNotes(v),
  splitText: async (t, n) => (await core).splitText(t, n),
};
