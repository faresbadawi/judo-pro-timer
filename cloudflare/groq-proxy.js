// Cloudflare Worker: zentrale KI für den Judo Pro Timer.
// Hält den Groq-Schlüssel geheim (Secret GROQ_API_KEY) und lässt nur das durch, was die App braucht:
//   POST /openai/v1/audio/transcriptions  (Sprache → Text, Groq Whisper)
//   POST /openai/v1/chat/completions      (Satz → Ablauf, kleine JSON-Antwort)
// Einrichtung: siehe cloudflare/README.md

const GROQ = 'https://api.groq.com/openai/v1';
// Nur von diesen Seiten aus (die App auf GitHub Pages und zum Testen am Rechner)
const DEFAULT_ORIGINS = ['https://faresbadawi.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const CHAT_MODELS = ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b'];
const STT_MODEL = 'whisper-large-v3';
const MAX_AUDIO = 8 * 1024 * 1024;   // 8 MB reichen für 2 Minuten Sprache
const MAX_CHAT = 20000;              // Zeichen im Anfrage-Text
const PER_MINUTE = 20;               // Anfragen je Gerät (IP) und Minute

const hits = new Map(); // einfache Bremse je IP (gilt je Worker-Instanz)
function tooMany(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > PER_MINUTE;
}

export default {
  async fetch(request, env) {
    const origins = env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()) : DEFAULT_ORIGINS;
    const origin = request.headers.get('Origin') || '';
    const allowed = origins.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : origins[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin'
    };
    const reply = (status, message) => new Response(JSON.stringify({ error: { message } }), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: allowed ? 204 : 403, headers: cors });
    if (!allowed) return reply(403, 'origin not allowed');
    if (request.method !== 'POST') return reply(405, 'method not allowed');
    if (!env.GROQ_API_KEY) return reply(500, 'GROQ_API_KEY fehlt');
    if (tooMany(request.headers.get('CF-Connecting-IP') || 'x')) return reply(429, 'too many requests');

    const path = new URL(request.url).pathname;
    let body; let headers = { Authorization: `Bearer ${env.GROQ_API_KEY}` };

    if (path === '/openai/v1/audio/transcriptions') {
      if (Number(request.headers.get('Content-Length') || 0) > MAX_AUDIO) return reply(413, 'audio too large');
      const form = await request.formData();
      const file = form.get('file');
      if (!file || typeof file === 'string' || file.size > MAX_AUDIO) return reply(400, 'file missing or too large');
      const out = new FormData();
      out.append('file', file, file.name || 'sprache.webm');
      out.append('model', STT_MODEL);
      for (const k of ['language', 'prompt']) { const v = form.get(k); if (typeof v === 'string' && v.length < 400) out.append(k, v); }
      out.append('response_format', 'verbose_json');
      out.append('temperature', '0');
      body = out;
    } else if (path === '/openai/v1/chat/completions') {
      const text = await request.text();
      if (text.length > MAX_CHAT) return reply(413, 'request too large');
      let req;
      try { req = JSON.parse(text); } catch { return reply(400, 'invalid json'); }
      if (!CHAT_MODELS.includes(req.model)) return reply(400, 'model not allowed');
      if (!Array.isArray(req.messages) || req.messages.length > 3) return reply(400, 'invalid messages');
      // Nur kleine JSON-Antworten (Trainingsabläufe), keine langen Texte
      body = JSON.stringify({
        model: req.model,
        messages: req.messages.map((m) => ({ role: m.role === 'system' ? 'system' : 'user', content: String(m.content || '') })),
        temperature: 0,
        max_completion_tokens: Math.min(4000, Number(req.max_completion_tokens) || 4000),
        response_format: { type: 'json_object' }
      });
      headers['Content-Type'] = 'application/json';
    } else {
      return reply(404, 'not found');
    }

    const res = await fetch(GROQ + path.replace('/openai/v1', ''), { method: 'POST', headers, body });
    return new Response(res.body, { status: res.status, headers: { ...cors, 'Content-Type': res.headers.get('Content-Type') || 'application/json' } });
  }
};
