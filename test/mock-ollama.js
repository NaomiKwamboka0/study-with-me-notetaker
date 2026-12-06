// Fake Ollama for tests: answers version, tags and chat (streamed).
const http = require('http');
const notes = {
  title: 'Probability and neural networks basics', subject: 'Machine learning',
  summary: "The session linked probability to how neural networks make guesses. A network outputs a probability for each class — softmax turns raw scores into numbers that add up to 1. Digital twins came up at the end as a use case.",
  key_points: ['Softmax turns logits into probabilities that sum to 1.', 'A neural network is layers of weighted sums plus a non-linear activation.', 'Training lowers the loss by nudging weights with gradient descent.', 'A digital twin is a live model of a real system, fed by sensor data.'],
  concepts: [{ term: 'Logit', meaning: 'The raw score before softmax.' }, { term: 'Cross-entropy', meaning: 'The loss that punishes confident wrong answers the most.' }, { term: 'Digital twin', meaning: 'A virtual copy of a machine or system that updates from real data.' }],
  examples: ['The lecturer used a spam filter that says 0.9 spam, 0.1 not spam.', 'A wind turbine twin predicts when a part will fail.'],
  flashcards: [{ q: 'What does softmax do?', a: 'It turns raw scores into probabilities that add up to 1.' }, { q: 'What is a digital twin?', a: 'A virtual copy of a real system kept up to date with its data.' }, { q: 'Which loss is common for classification?', a: 'Cross-entropy.' }],
  to_do: ['Finish the Building with LLMs unit by 8 Dec 2026', 'Try the softmax notebook'],
  still_confused: ['Why cross-entropy and not squared error for classes'],
  tags: ['probability', 'neural networks', 'digital twins'],
};
http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.end();
  if (req.url === '/api/version') return res.end(JSON.stringify({ version: 'mock' }));
  if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'llama3.2:latest' }] }));
  if (req.url === '/api/chat') {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      const j = JSON.parse(body);
      require('fs').appendFileSync('/tmp/ollama-requests.log', JSON.stringify({ hasFormat: !!j.format, chars: j.messages[1].content.length }) + '\n');
      const text = j.format ? JSON.stringify(notes) : '- rough point one\n- rough point two';
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      for (let i = 0; i < text.length; i += 40) res.write(JSON.stringify({ message: { content: text.slice(i, i + 40) } }) + '\n');
      res.end(JSON.stringify({ done: true }) + '\n');
    });
    return;
  }
  res.statusCode = 404; res.end();
}).listen(11434, '127.0.0.1', () => console.log('mock ollama up'));
