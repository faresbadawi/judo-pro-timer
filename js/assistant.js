// Sprachassistent: Sprache aufnehmen → Text → Ablauf.
// Einfache Sätze versteht die App selbst (offline). Mit KI (zentraler Worker oder eigener Groq-Schlüssel)
// hört Groq Whisper zu und ein Groq-Sprachmodell versteht auch freie Sätze. Ein eigener Schlüssel bleibt auf dem Gerät.
import { parseSpoken } from './engine/voice-parse.js';
import * as store from './store.js';
import { lang } from './i18n.js';
import { AI_PROXY } from './config.js';

const API = 'https://api.groq.com/openai/v1';
// Das große Modell (nicht turbo) erkennt Arabisch und gemischte Sprache deutlich genauer
const STT_MODEL = 'whisper-large-v3';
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
// 'auto' = Groq erkennt die Sprache selbst (Deutsch, Englisch, Arabisch …), sonst fest
export const voiceLang = () => store.settings().voiceLang || 'auto';
const fixedLang = () => (voiceLang() === 'auto' ? null : voiceLang());

// Mit Groq-Schlüssel: Aufnahme → Groq Whisper (versteht Judo-Begriffe und Arabisch besser).
// Ohne Schlüssel: Spracherkennung des Browsers. onText(text) laufend, onEnd(text) am Schluss.
// Rückgabe { stop, via }: via 'ai' = Groq hört zu, 'browser' = Spracherkennung des Browsers. onLevel(0..1) = Lautstärke.
export function listen(handlers) {
  if (hasAI() && canRecord()) { const r = recordWithGroq(handlers); return r && { ...r, via: 'ai' }; }
  const r = listenWithBrowser(handlers);
  return r && { ...r, via: 'browser' };
}

function listenWithBrowser({ onText, onEnd, onError, autoStop = true }) {
  if (!SR) { onError?.('noSpeech'); return null; }
  const rec = new SR();
  rec.lang = SPEECH_LANG[fixedLang() || lang()] || 'de-DE';
  rec.interimResults = true;
  rec.continuous = true;
  let finalText = '';
  // Länger reden: erst nach 3 s ohne neue Wörter beenden
  let quiet = null;
  const hush = (ms = 3000) => { clearTimeout(quiet); if (!autoStop) return; quiet = setTimeout(() => { try { rec.stop(); } catch { /* schon beendet */ } }, ms); };
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
    }
    onText?.((finalText + interim).trim());
    hush();
  };
  rec.onerror = (e) => onError?.(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'micDenied' : e.error === 'no-speech' ? 'noSpeechHeard' : e.error === 'network' ? 'offline' : 'speechFailed');
  let canceled = false;
  rec.onend = () => { clearTimeout(quiet); onEnd?.(canceled ? '' : finalText.trim(), { canceled }); };
  try { rec.start(); hush(8000); setTimeout(() => { try { rec.stop(); } catch { /* */ } }, MAX_TALK); } catch { onError?.('speechFailed'); return null; }
  return { stop: () => rec.stop(), cancel: () => { canceled = true; try { rec.abort(); } catch { /* schon beendet */ } } };
}

// Aufnahme stoppt von selbst nach Stille (oder nach 2 Minuten, oder beim Tippen auf den Kreis).
// Kurze Denkpausen beenden die Aufnahme nicht: Wer schon länger redet, bekommt mehr Zeit zum Nachdenken.
const MAX_TALK = 120000;
const silenceLimit = (talked) => (talked > 8000 ? 3500 : 2500);
function recordWithGroq({ onEnd, onError, onState, onLevel, onTick, autoStop = true }) {
  let canceled = false;
  let stopped = false; let stream = null; let rec = null; let ctx = null; let timer = null;
  const chunks = [];
  const cleanup = () => { clearInterval(timer); stream?.getTracks().forEach((tr) => tr.stop()); ctx?.close().catch(() => {}); };
  const stop = () => { if (stopped) return; stopped = true; if (rec && rec.state !== 'inactive') rec.stop(); else cleanup(); };
  (async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); } catch { onError?.('micDenied'); return; }
    if (stopped) { cleanup(); onEnd?.('', { canceled }); return; }
    // Niedrige Bitrate: auch 2 Minuten Sprache bleiben eine kleine Datei
    try { rec = new MediaRecorder(stream, { audioBitsPerSecond: 48000 }); } catch { rec = new MediaRecorder(stream); }
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      cleanup();
      if (canceled) { onEnd?.('', { canceled: true }); return; }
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
      const t0 = performance.now(); let lastLoud = t0; let spoke = false; let firstLoud = 0; let noise = 8;
      timer = setInterval(() => {
        an.getByteTimeDomainData(buf);
        let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        const now = performance.now();
        onLevel?.(Math.min(1, peak / 60));
        onTick?.(now - t0);
        // Grundrauschen mitlernen (Halle, Lüftung), damit Stille auch in lauter Umgebung erkannt wird
        if (now - t0 < 600) noise = Math.min(25, Math.max(noise, peak));
        const loud = peak > Math.max(14, noise * 1.6);
        if (loud) { lastLoud = now; if (!spoke) firstLoud = now; spoke = true; }
        if (now - t0 > MAX_TALK || (autoStop && ((spoke && now - lastLoud > silenceLimit(now - firstLoud)) || (!spoke && now - t0 > 8000)))) stop();
      }, 100);
    } catch { timer = setTimeout(stop, MAX_TALK); }
  })();
  return { stop, cancel: () => { canceled = true; stop(); } };
}

const STT_PROMPT = {
  de: 'Judo Training: 3 Runden, 2 Minuten Randori, 30 Sekunden Pause, Uchi-komi, Nage-komi, Ne-waza, Tachi-waza, Kumi-kata.',
  en: 'Judo training: 3 rounds, 2 minutes randori, 30 seconds rest, uchi-komi, nage-komi, ne-waza, tachi-waza, kumi-kata.',
  ar: 'تدريب جودو: 3 جولات، دقيقتين راندوري، 30 ثانية استراحة، أوتشي كومي، ناجي كومي، ني وازا، تاتشي وازا، كومي كاتا.',
  // Ohne feste Sprache nur die Judo-Begriffe: sie lenken Whisper nicht in eine bestimmte Sprache
  auto: 'Randori, Uchi-komi, Nage-komi, Ne-waza, Tachi-waza, Kumi-kata, Tabata.'
};

// Von Whisper erkannte Sprache der letzten Aufnahme (Hinweis für die KI)
let spokenLang = null;

async function transcribe(blob) {
  const ext = /mp4|aac|m4a/.test(blob.type) ? 'm4a' : /ogg/.test(blob.type) ? 'ogg' : 'webm';
  const form = new FormData();
  form.append('file', blob, `sprache.${ext}`);
  form.append('model', STT_MODEL);
  const fixed = fixedLang();
  if (fixed) form.append('language', fixed);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  // Hilft Whisper bei den Begriffen (bei fester Sprache in dieser Sprache)
  form.append('prompt', STT_PROMPT[fixed || 'auto']);
  const out = await call('/audio/transcriptions', { method: 'POST', body: form });
  spokenLang = out.language || fixed || null;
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
- Lange Beschreibungen mit mehreren Teilen (Aufwärmen, Hauptteil, Abschluss, Dehnen) vollständig als Blöcke in der richtigen Reihenfolge ausschreiben. Aufwärmen, Dehnen, Kraft usw. sind kind "exercise" mit Namen in der Sprache des Sprechers; Judo-Begriffe in lateinischer Schreibweise.
- Der Sprecher kann JEDE Sprache sprechen (Deutsch, Englisch, Arabisch, Französisch, Türkisch, Russisch …) oder gemischt; die Sprache ist egal. Zahlen können als Wörter in jeder Sprache kommen.
- Der Text stammt aus einer Spracherkennung: Rechne mit Hörfehlern, falschen Wortgrenzen und fehlenden Satzzeichen und überlege, was ein Judo-Trainer gemeint hat. Bei unklaren Zahlen den üblichsten Trainingswert nehmen (Randori 2–5 Minuten, Pausen 15 Sekunden bis 2 Minuten).
- Wird ein "Bisheriger Ablauf" mitgeschickt und der Satz ist eine Änderung oder Ergänzung (z. B. "Pause 1 Minute", "eine Runde mehr", "am Ende noch 5 Minuten Ne-waza", "ohne Uchi-komi"), gib den vollständigen geänderten Ablauf zurück und behalte alles andere bei (auch den Namen). Ist der Satz ein ganz neuer Ablauf, ignoriere den bisherigen.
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

// Bisheriger Ablauf knapp fürs Modell
const slim = (sp) => ({ mode: sp.mode, name: sp.name || '', blocks: sp.blocks.map((b) => ({ kind: b.kind, name: b.name || '', dur: b.dur })), repeat: sp.repeat, repeatPause: sp.repeatPause, start: sp.start, cooldown: sp.cooldown });

export async function askGroq(text, mode, prev = null) {
  let lastErr = null;
  for (const model of CHAT_MODELS) {
    try {
      const out = await call('/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_completion_tokens: 4000,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: `Aktueller Modus: ${mode === 'hiit' ? 'hiit' : 'judo'}\n${spokenLang ? `Gesprochene Sprache: ${spokenLang}\n` : ''}${prev ? `Bisheriger Ablauf: ${JSON.stringify(slim(prev))}\n` : ''}Satz: ${text}` }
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

// Satz → Ablauf. Zuerst offline; nur bei Unsicherheit (unbekannte Wörter) fragt die App die KI.
// prev = bisheriges Ergebnis: dann darf der Satz auch eine Änderung sein ("Pause auf 1 Minute").
export async function understand(text, mode, prev = null) {
  const local = parseSpoken(text, { mode });
  const localOk = local.blocks.some((b) => b.kind !== 'pause');
  // Mit KI: sie versteht den Sinn, korrigiert Hörfehler und kann jede Sprache. Ohne Netz: die App selbst.
  if (hasAI() && navigator.onLine !== false) {
    try { return { spec: await askGroq(text, local.mode, prev), source: 'ai', changed: !!prev }; } catch (err) {
      if (localOk && local.confident) return { spec: local, source: 'local' };
      if (localOk) return { spec: local, source: 'local', warning: err.message };
      throw err;
    }
  }
  if (localOk) return { spec: local, source: 'local', warning: local.confident ? undefined : 'ai.noKeyHint' };
  throw new Error(hasAI() ? 'ai.notUnderstood' : 'ai.notUnderstoodNoKey');
}
