// Sprachassistent: Sprache aufnehmen → Text → Ablauf.
// Einfache Sätze versteht die App selbst (offline). Mit KI (zentraler Worker oder eigener Groq-Schlüssel)
// hört Groq Whisper zu und ein Groq-Sprachmodell versteht auch freie Sätze. Ein eigener Schlüssel bleibt auf dem Gerät.
import { parseSpoken } from './engine/voice-parse.js';
import * as store from './store.js';
import { lang } from './i18n.js';
import { AI_PROXY } from './config.js';

const API = 'https://api.groq.com/openai/v1';
const STT_MODEL = 'whisper-large-v3-turbo';
// Erstes verfügbares Modell wird genommen (falls Groq eines abschaltet, springt das nächste ein)
const CHAT_MODELS = ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b'];

export const key = () => (store.settings().groqKey || '').trim();
export const hasKey = () => !!key();
// KI nutzbar: mit eigenem Schlüssel direkt bei Groq, sonst über den zentralen Worker (falls eingerichtet)
export const shared = () => !!AI_PROXY;
export const hasAI = () => hasKey() || shared();
const base = () => (hasKey() ? API : AI_PROXY.replace(/\/+$/, '') + '/openai/v1');

/* ---------- Fehler ---------- */

async function call(path, init) {
  if (!navigator.onLine) throw new Error('ai.offline');
  let res;
  const auth = hasKey() ? { Authorization: `Bearer ${key()}` } : {};
  try { res = await fetch(base() + path, { ...init, headers: { ...auth, ...(init.headers || {}) } }); } catch { throw new Error('ai.offline'); }
  if (res.ok) return res.json();
  let msg = '';
  try { msg = (await res.json())?.error?.message || ''; } catch { /* kein JSON */ }
  const err = new Error((res.status === 401 || res.status === 403) && hasKey() ? 'ai.badKey' : res.status === 429 ? 'ai.busy' : 'ai.failed');
  err.status = res.status; err.detail = msg;
  throw err;
}

// Schlüssel prüfen (Liste der Modelle abrufen, kostet nichts)
export async function checkKey() {
  try { await call('/models', { method: 'GET' }); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; }
}

/* ---------- Zuhören ---------- */

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
export const canListen = () => (hasAI() && canRecord()) || !!SR;
const SPEECH_LANG = { de: 'de-DE', en: 'en-US', ar: 'ar-SA' };

// Mit Groq-Schlüssel: Aufnahme → Groq Whisper (versteht Judo-Begriffe und Arabisch besser).
// Ohne Schlüssel: Spracherkennung des Browsers. onText(text) laufend, onEnd(text) am Schluss.
// Rückgabe { stop, via }: via 'ai' = Groq hört zu, 'browser' = Spracherkennung des Browsers. onLevel(0..1) = Lautstärke.
export function listen(handlers) {
  if (hasAI() && canRecord()) { const r = recordWithGroq(handlers); return r && { ...r, via: 'ai' }; }
  const r = listenWithBrowser(handlers);
  return r && { ...r, via: 'browser' };
}

function listenWithBrowser({ onText, onEnd, onError }) {
  if (!SR) { onError?.('noSpeech'); return null; }
  const rec = new SR();
  rec.lang = SPEECH_LANG[lang()] || 'de-DE';
  rec.interimResults = true;
  rec.continuous = false;
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
    }
    onText?.((finalText + interim).trim());
  };
  rec.onerror = (e) => onError?.(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'micDenied' : e.error === 'no-speech' ? 'noSpeechHeard' : e.error === 'network' ? 'offline' : 'speechFailed');
  rec.onend = () => onEnd?.(finalText.trim());
  try { rec.start(); } catch { onError?.('speechFailed'); return null; }
  return { stop: () => rec.stop() };
}

// Aufnahme stoppt von selbst nach 1,6 s Stille (oder nach 20 s, oder beim erneuten Tippen)
function recordWithGroq({ onEnd, onError, onState, onLevel }) {
  let stopped = false; let stream = null; let rec = null; let ctx = null; let timer = null;
  const chunks = [];
  const cleanup = () => { clearInterval(timer); stream?.getTracks().forEach((tr) => tr.stop()); ctx?.close().catch(() => {}); };
  const stop = () => { if (stopped) return; stopped = true; if (rec && rec.state !== 'inactive') rec.stop(); else cleanup(); };
  (async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { onError?.('micDenied'); return; }
    if (stopped) { cleanup(); onEnd?.(''); return; }
    rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      cleanup();
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      if (blob.size < 2000) { onEnd?.(''); return; }
      onState?.('transcribing');
      try { onEnd?.(await transcribe(blob)); } catch (err) { onError?.(err.message === 'ai.badKey' || err.message === 'ai.busy' || err.message === 'ai.offline' ? err.message : 'speechFailed'); }
    };
    rec.start();
    // Stille erkennen
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const an = ctx.createAnalyser(); an.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const t0 = performance.now(); let lastLoud = t0; let spoke = false;
      timer = setInterval(() => {
        an.getByteTimeDomainData(buf);
        let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        const now = performance.now();
        onLevel?.(Math.min(1, peak / 60));
        if (peak > 14) { lastLoud = now; spoke = true; }
        if ((spoke && now - lastLoud > 1600) || (!spoke && now - t0 > 7000) || now - t0 > 20000) stop();
      }, 100);
    } catch { timer = setTimeout(stop, 8000); }
  })();
  return { stop };
}

const STT_PROMPT = {
  de: 'Judo Training: 3 Runden, 2 Minuten Randori, 30 Sekunden Pause, Uchi-komi, Nage-komi, Ne-waza, Tachi-waza, Kumi-kata.',
  en: 'Judo training: 3 rounds, 2 minutes randori, 30 seconds rest, uchi-komi, nage-komi, ne-waza, tachi-waza, kumi-kata.',
  ar: 'تدريب جودو: 3 جولات، دقيقتين راندوري، 30 ثانية استراحة، أوتشي كومي، ناجي كومي، ني وازا، تاتشي وازا، كومي كاتا.'
};

async function transcribe(blob) {
  const ext = /mp4|aac|m4a/.test(blob.type) ? 'm4a' : /ogg/.test(blob.type) ? 'ogg' : 'webm';
  const form = new FormData();
  form.append('file', blob, `sprache.${ext}`);
  form.append('model', STT_MODEL);
  form.append('language', lang());
  form.append('response_format', 'json');
  // Hilft Whisper bei den Begriffen – in der Sprache der App, sonst schreibt Whisper z. B. Arabisch falsch oder übersetzt
  form.append('prompt', STT_PROMPT[lang()] || STT_PROMPT.de);
  const out = await call('/audio/transcriptions', { method: 'POST', body: form });
  return (out.text || '').trim();
}

/* ---------- Verstehen ---------- */

const SYSTEM = `Du übersetzt gesprochene Anweisungen eines Judo-Trainers in einen Timer-Ablauf für die App "Judo Pro Timer".
Der Text kommt aus einer Spracherkennung (Deutsch, Englisch oder Arabisch) und kann Hörfehler enthalten; Judo-Begriffe werden oft falsch geschrieben ("Uchi Komi", "utschikomi" = Uchi-komi, "Ne Waza" = Ne-waza).

Antworte NUR mit einem JSON-Objekt in genau dieser Form:
{"understood": true, "mode": "judo", "name": "", "blocks": [{"kind": "randori", "name": "Randori", "dur": 120}, {"kind": "pause", "name": "", "dur": 30}], "repeat": 3, "repeatPause": 0, "start": 10, "cooldown": 0}

Bedeutung:
- blocks: Liste der Abschnitte, die als Ganzes "repeat"-mal läuft (1–99). dur immer in Sekunden.
- kind "randori": Kampfform (Randori, Randori Ne-waza, Randori Tachi-waza, Shiai, Kakari-geiko).
- kind "exercise": Übung mit Namen (Uchi-komi, Nage-komi, Kumi-kata, Belastung, Liegestütze, Sprints …), übliche Schreibweise verwenden.
- kind "pause": Pause, name leer.
- mode "hiit", wenn HIIT, Tabata, Intervalle oder Fitness-Übungen gemeint sind; sonst den vorgegebenen Modus.
- name: kurzer Titel, wenn sinnvoll, sonst "".
Regeln:
- "3 Runden 2 Minuten mit 30 Sekunden Pause" → blocks [randori 120, pause 30], repeat 3. Eine Pause am Ende fällt automatisch weg.
- "eine Runde 30 Minuten, eine Runde 1 Minute" → blocks [randori 1800, randori 60], repeat 1.
- Arabisch: "3 جولات دقيقتين مع 30 ثانية استراحة" → blocks [randori 120, pause 30], repeat 3. "دقيقتين" = 2 Minuten, "دقيقة ونص" = 90 s, "نص دقيقة" = 30 s, "جولة/جولات/مرات" = Runden, "استراحة/راحة" = Pause, "أوتشي كومي" = Uchi-komi, "راندوري" = Randori. Arabisch-indische Ziffern (٣٠) wie normale Ziffern lesen. Namen in lateinischer Schreibweise ausgeben (Randori, Uchi-komi).
- Laufen Abschnitte unterschiedlich oft, die Blöcke ausschreiben statt repeat zu nutzen.
- Ohne Namen ist ein Arbeitsblock im Judo-Modus kind "randori", name "Randori".
- repeatPause nur, wenn ausdrücklich eine eigene Pause zwischen den Durchgängen genannt wird.
- Nichts erfinden: start 10, cooldown 0, repeatPause 0, wenn nicht genannt.
- Ist der Text kein Trainingsablauf: {"understood": false, "blocks": []} und die übrigen Felder mit Standardwerten.`;

const int = (v, def) => (Number.isFinite(+v) ? Math.round(+v) : def);

// Antwort des Modells prüfen und säubern
export function cleanSpec(raw, mode) {
  if (!raw || raw.understood === false || !Array.isArray(raw.blocks)) return null;
  const blocks = raw.blocks
    .map((b) => ({ kind: ['randori', 'exercise', 'pause'].includes(b?.kind) ? b.kind : 'exercise', name: String(b?.name || '').slice(0, 30), dur: int(b?.dur, 0) }))
    .filter((b) => b.dur > 0 && b.dur <= 5999);
  if (!blocks.some((b) => b.kind !== 'pause')) return null;
  return {
    mode: raw.mode === 'hiit' || raw.mode === 'judo' ? raw.mode : mode,
    name: String(raw.name || '').slice(0, 40),
    blocks,
    repeat: Math.min(99, Math.max(1, int(raw.repeat, 1))),
    repeatPause: Math.max(0, int(raw.repeatPause, 0)),
    start: Math.max(0, int(raw.start, 10)),
    cooldown: Math.max(0, int(raw.cooldown, 0))
  };
}

export async function askGroq(text, mode) {
  let lastErr = null;
  for (const model of CHAT_MODELS) {
    try {
      const out = await call('/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_completion_tokens: 2000,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: `Aktueller Modus: ${mode === 'hiit' ? 'hiit' : 'judo'}\nSatz: ${text}` }
          ]
        })
      });
      let raw = null;
      try { raw = JSON.parse(out.choices?.[0]?.message?.content || ''); } catch { /* kein JSON */ }
      const spec = cleanSpec(raw, mode);
      if (!spec) throw new Error('ai.notUnderstood');
      return spec;
    } catch (err) {
      lastErr = err;
      // Nur bei abgeschaltetem/unbekanntem Modell das nächste probieren
      if (!(err.status === 400 || err.status === 404) || !/model/i.test(err.detail || '')) throw err;
    }
  }
  throw lastErr || new Error('ai.failed');
}

// Satz → Ablauf. Zuerst offline; nur bei Unsicherheit (unbekannte Wörter) und vorhandenem Schlüssel fragt die App Groq.
export async function understand(text, mode) {
  const local = parseSpoken(text, { mode });
  const localOk = local.blocks.some((b) => b.kind !== 'pause');
  if (local.confident && localOk) return { spec: local, source: 'local' };
  if (hasAI()) {
    try { return { spec: await askGroq(text, local.mode), source: 'ai' }; } catch (err) {
      if (localOk) return { spec: local, source: 'local', warning: err.message };
      throw err;
    }
  }
  if (localOk) return { spec: local, source: 'local', warning: 'ai.noKeyHint' };
  throw new Error(hasAI() ? 'ai.notUnderstood' : 'ai.notUnderstoodNoKey');
}
