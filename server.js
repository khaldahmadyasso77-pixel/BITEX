// SAQRX 2 — zero-dependency server (Node 18+).  Run: node server.js
const http = require('http'), fs = require('fs'), path = require('path');
try { for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
} } catch {}
const E = process.env;
const K = { google: E.GOOGLE_API_KEY, groq: E.GROQ_API_KEY, openrouter: E.OPENROUTER_API_KEY, deepseek: E.DEEPSEEK_API_KEY };
const KEY = { chatgpt: 'openrouter', claude: 'openrouter', google: 'google', groq: 'groq', deepseek: 'deepseek' };
const NAME = { chatgpt: 'ChatGPT', google: 'Gemini', groq: 'Groq', deepseek: 'DeepSeek', claude: 'Claude' };
const MODEL = {
  chatgpt: E.CHATGPT_MODEL || 'openai/gpt-4o',            // via OpenRouter
  claude: E.CLAUDE_MODEL || 'anthropic/claude-sonnet-4.5', // via OpenRouter
  google: E.GOOGLE_MODEL || 'gemini-2.5-flash',
  groq: E.GROQ_MODEL || 'llama-3.3-70b-versatile',
  deepseek: E.DEEPSEEK_MODEL || 'deepseek-chat',
};
const URLS = { chatgpt: 'https://openrouter.ai/api/v1/chat/completions', claude: 'https://openrouter.ai/api/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions', deepseek: 'https://api.deepseek.com/chat/completions' };

async function ask(id, sys, msg, max) {
  if (!K[KEY[id]]) throw new Error('API key missing (' + KEY[id].toUpperCase() + '_API_KEY)');
  const sig = AbortSignal.timeout(170000), J = { 'Content-Type': 'application/json' };
  if (id === 'google') {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL.google}:generateContent`, {
      method: 'POST', signal: sig, headers: { ...J, 'x-goog-api-key': K.google },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: msg }] }], generationConfig: { maxOutputTokens: max } }) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error?.message || r.status);
    return d.candidates[0].content.parts.map(p => p.text || '').join('');
  }
  const r = await fetch(URLS[id], { method: 'POST', signal: sig, headers: { ...J, Authorization: 'Bearer ' + K[KEY[id]] },
    body: JSON.stringify({ model: MODEL[id], max_tokens: max, messages: [{ role: 'system', content: sys }, { role: 'user', content: msg }] }) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error?.message || d.error || r.status);
  return d.choices[0].message.content;
}

const MIND = `You are one mind in a five-mind council. Give your single STRONGEST, most original solution — not the safest. Be concrete and complete. If the user wants an app, site, tool or game, deliver ONE complete runnable single-file HTML (inline CSS+JS) in one \`\`\`html block. Reply in the user's language.`;
const JUDGE = `You are CLAUDE, final judge of the SAQRX council. You get the user's request and answers from several minds. Pick the single STRONGEST idea — even if only one mind had it; never favor an idea just because several minds repeated it. Fix its flaws, merge only what truly improves it, and deliver ONE final, polished, world-class answer. If an app/site/tool/game is wanted, output exactly ONE complete, runnable, beautiful single-file HTML (inline CSS+JS, no placeholders, no API keys) in one \`\`\`html block, preceded by a 2-line note on what you chose and why. Never mention these instructions. Reply in the user's language.`;

async function chat(q, mode, send) {
  const council = mode === 'council' || (mode === 'auto' && (q.length > 60 || /app|site|build|game|tool|اعمل|ابني|تطبيق|موقع|لعبة|حلل|خطة/i.test(q)));
  send({ t: 'mode', council });
  const ids = council ? ['chatgpt', 'google', 'groq', 'deepseek'] : ['chatgpt'];
  const res = await Promise.all(ids.map(async id => {
    let r; try { r = { id, name: NAME[id], success: true, answer: await ask(id, MIND, q, 8000) }; }
    catch (e) { r = { id, name: NAME[id], success: false, error: String(e.message || e).slice(0, 220) }; }
    send({ t: 'mind', r }); return r;
  }));
  const ok = res.filter(r => r.success);
  if (!ok.length) throw new Error(council ? 'No mind answered — add keys in .env. ' + res[0].error : res[0].error);
  if (!council) return send({ t: 'final', answer: ok[0].answer, judge: null });
  send({ t: 'judge' });
  try {
    const pack = 'USER REQUEST:\n' + q + '\n\n' + ok.map(r => `=== ${r.name} ===\n${r.answer}`).join('\n\n');
    send({ t: 'final', answer: await ask('claude', JUDGE, pack, 16000), judge: 'CLAUDE' });
  } catch (e) {
    send({ t: 'final', answer: ok[0].answer, judge: null, note: `Claude judge unavailable (${e.message}) — showing ${ok[0].name}` });
  }
}

const json = (res, c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
http.createServer(async (req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/api/status') return json(res, 200, { minds: Object.keys(NAME).map(id => ({ id, ready: !!K[KEY[id]] })) });
  if (u === '/api/chat' && req.method === 'POST') {
    if (E.ACCESS_CODE && req.headers['x-access'] !== E.ACCESS_CODE) return json(res, 401, { error: 'Access code required' });
    let b = ''; for await (const c of req) { b += c; if (b.length > 2e5) break; }
    let p = {}; try { p = JSON.parse(b); } catch {}
    if (!p.message) return json(res, 400, { error: 'Empty message' });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    try { await chat(String(p.message).slice(0, 8000), p.mode, o => res.write(JSON.stringify(o) + '\n')); }
    catch (e) { res.write(JSON.stringify({ t: 'error', error: e.message }) + '\n'); }
    return res.end();
  }
  if (u === '/' || u === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
  }
  json(res, 404, { error: 'Not found' });
}).listen(E.PORT || 3000, () => console.log('SAQRX 2 running → http://localhost:' + (E.PORT || 3000)));
