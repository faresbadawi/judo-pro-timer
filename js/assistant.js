// Sprachassistent: Spracherkennung des Browsers + Übersetzung des Satzes in einen Ablauf.
// Einfache Sätze versteht die App selbst (offline). Schwierige Sätze gehen an Claude,
// wenn in den Optionen ein eigener API-Schlüssel eingetragen ist (wird nur auf diesem Gerät gespeichert).
import { parseSpoken } from './engine/voice-parse.js';
import * as store from './store.js';
import { lang } from './i18n.js';

// Das SDK liegt gebündelt in der App (kein fremder Server nötig); geladen wird es erst, wenn Claude gefragt wird.
const SDK_URL = './vendor/anthropic-sdk.js';
const MODEL = 'claude-opus-5-5';

/* ---------- Spracherkennung ---------- */

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
export const canListen = () => !!SR;
const SPEECH_LANG = { de: 'de-DE', en: 'en-US', ar: 'ar-SA' };

// Hört zu, bis eine Sprechpause kommt. onText(text, final) wird laufend aufgerufen.
export function listen({ onText, onEnd, onError }) {
  if (!SR) { onError?.('noSpeech'); return null; }
  const rec = new SR();
  rec.lang = SPEECH_LANG[lang()] || 'de-DE';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
    }
    onText?.((finalText + interim).trim(), !interim);
  };
  rec.onerror = (e) => onError?.(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'micDenied' : e.error === 'no-speech' ? 'noSpeechHeard' : e.error === 'network' ? 'offline' : 'speechFailed');
  rec.onend = () => onEnd?.(finalText.trim());
  try { rec.start(); } catch { onError?.('speechFailed'); return null; }
  return rec;
}

/* ---------- Claude ---------- */

export const hasKey = () => !!(store.settings().claudeKey || '').trim();

let sdk = null;
async function client() {
  if (!navigator.onLine) throw new Error('ai.offline');
  if (!sdk) sdk = await import(SDK_URL).catch(() => { throw new Error('ai.offline'); });
  const Anthropic = sdk.default;
  return { Anthropic, c: new Anthropic({ apiKey: store.settings().claudeKey.trim(), dangerouslyAllowBrowser: true, maxRetries: 1 }) };
}

// Fehler der API in kurze, verständliche Meldungen (Übersetzungsschlüssel) umwandeln
function explain(err, Anthropic) {
  if (!Anthropic) return err?.message?.startsWith('ai.') ? err.message : 'ai.failed';
  if (err instanceof Anthropic.AuthenticationError) return 'ai.badKey';
  if (err instanceof Anthropic.PermissionDeniedError) return 'ai.badKey';
  if (err instanceof Anthropic.RateLimitError) return 'ai.busy';
  if (err instanceof Anthropic.APIConnectionError) return 'ai.offline';
  if (err instanceof Anthropic.APIError && err.status === 402) return 'ai.noCredit';
  if (err instanceof Anthropic.BadRequestError && /credit|balance|billing/i.test(err.message)) return 'ai.noCredit';
  return err?.message?.startsWith('ai.') ? err.message : 'ai.failed';
}

// Schlüssel prüfen, ohne Kosten (Liste der Modelle abrufen)
export async function checkKey() {
  let A = null;
  try {
    const { Anthropic, c } = await client(); A = Anthropic;
    await c.models.retrieve(MODEL);
    return { ok: true };
  } catch (err) { return { ok: false, error: explain(err, A) }; }
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['understood', 'mode', 'name', 'blocks', 'repeat', 'repeatPause', 'start', 'cooldown'],
  properties: {
    understood: { type: 'boolean', description: 'false, wenn der Satz kein Trainingsablauf ist' },
    mode: { type: 'string', enum: ['judo', 'hiit'] },
    name: { type: 'string', description: 'kurzer Titel, z. B. "Randori 5 × 4 Min", sonst leer' },
    blocks: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['kind', 'name', 'dur'],
        properties: { kind: { type: 'string', enum: ['randori', 'exercise', 'pause'] }, name: { type: 'string' }, dur: { type: 'integer', description: 'Sekunden' } }
      }
    },
    repeat: { type: 'integer', description: 'wie oft der ganze Ablauf läuft (1–99)' },
    repeatPause: { type: 'integer', description: 'zusätzliche Pause zwischen den Wiederholungen in Sekunden, sonst 0' },
    start: { type: 'integer', description: 'Countdown am Anfang in Sekunden; 10, wenn nicht genannt' },
    cooldown: { type: 'integer', description: 'Cooldown am Ende in Sekunden, sonst 0' }
  }
};

const SYSTEM = `Du übersetzt gesprochene Anweisungen eines Judo-Trainers in einen Timer-Ablauf für die App "Judo Pro Timer".
Der Text kommt aus einer Spracherkennung (Deutsch, Englisch oder Arabisch) und kann Hörfehler enthalten; Judo-Begriffe werden oft falsch geschrieben (z. B. "Uchi Komi", "utschikomi" = Uchi-komi, "Ne Waza" = Ne-waza).

Der Ablauf ist eine Liste von Blöcken, die als Ganzes "repeat"-mal läuft:
- kind "randori": Kampfform (Randori, Ne-waza-Randori, Tachi-waza-Randori, Shiai, Kakari-geiko). name z. B. "Randori" oder "Randori Ne-waza".
- kind "exercise": Übung mit Namen (Uchi-komi, Nage-komi, Kumi-kata, Belastung, Liegestütze, Sprints …). Übliche Schreibweise der Judo-Begriffe verwenden.
- kind "pause": Pause, name leer.
- dur immer in Sekunden.
Regeln:
- "3 Runden 2 Minuten mit 30 Sekunden Pause" → blocks [randori 120, pause 30], repeat 3. Eine Pause am Ende fällt automatisch weg.
- "eine Runde 30 Minuten, eine Runde 1 Minute" → blocks [randori 1800, randori 60], repeat 1.
- Wenn Abschnitte unterschiedlich oft laufen, die Blöcke ausschreiben statt repeat zu nutzen.
- Ohne Namen ist ein Arbeitsblock im Judo-Modus "Randori" (kind randori).
- mode "hiit", wenn der Nutzer HIIT, Tabata, Intervalle oder Fitness-Übungen meint, sonst den vorgegebenen Modus beibehalten.
- "repeatPause" nur, wenn eine eigene Pause zwischen den Durchgängen genannt wird, die sich von den normalen Pausen unterscheidet.
- Nichts erfinden: Was nicht gesagt wurde, bleibt beim Standard (start 10, cooldown 0, repeatPause 0).
- Wenn der Text kein Trainingsablauf ist: understood false und blocks leer.`;

export async function askClaude(text, mode) {
  let A = null;
  try {
    const { Anthropic, c } = await client(); A = Anthropic;
    const res = await c.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content: `Aktueller Modus: ${mode === 'hiit' ? 'hiit' : 'judo'}\nSatz: ${text}` }]
    });
    if (res.stop_reason === 'refusal') throw new Error('ai.notUnderstood');
    const block = res.content.find((b) => b.type === 'text');
    const spec = JSON.parse(block?.text || '{}');
    if (!spec.understood || !Array.isArray(spec.blocks) || !spec.blocks.some((b) => b.kind !== 'pause' && b.dur > 0)) throw new Error('ai.notUnderstood');
    spec.blocks = spec.blocks.filter((b) => b.dur > 0);
    return spec;
  } catch (err) { throw new Error(explain(err, A)); }
}

// Satz → Ablauf. Zuerst offline; nur bei Unsicherheit (unbekannte Wörter) und vorhandenem Schlüssel fragt die App Claude.
export async function understand(text, mode) {
  const local = parseSpoken(text, { mode });
  const localOk = local.blocks.some((b) => b.kind !== 'pause');
  if (local.confident && localOk) return { spec: local, source: 'local' };
  if (hasKey()) {
    try { return { spec: await askClaude(text, local.mode), source: 'claude' }; } catch (err) {
      if (localOk) return { spec: local, source: 'local', warning: err.message };
      throw err;
    }
  }
  if (localOk) return { spec: local, source: 'local', warning: 'ai.noKeyHint' };
  throw new Error(hasKey() ? 'ai.notUnderstood' : 'ai.notUnderstoodNoKey');
}
