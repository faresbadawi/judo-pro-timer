// Gesprochene oder getippte Sätze in einen Ablauf übersetzen – ohne Internet.
// Beispiele: "3 Runden 2 Minuten mit 30 Sekunden Pause", "eine Runde 30 Minuten, eine Runde 1 Minute",
// "4 mal Randori 3 Minuten, 1 Minute Uchikomi, 30 Sekunden Pause".
// Ergebnis (Spec): { mode, blocks: [{ kind, name, dur }], repeat, repeatPause, start, cooldown, confident }
// confident = false, wenn Wörter übrig bleiben, die der Parser nicht kennt (dann hilft die KI).
import { tidyName, kindOf } from '../judo-terms.js';

const NUM_WORDS = {
  ein: 1, eine: 1, einer: 1, einen: 1, eins: 1, einem: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, fuenf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10,
  elf: 11, zwölf: 12, zwoelf: 12, fünfzehn: 15, fuenfzehn: 15, zwanzig: 20, fünfundzwanzig: 25, dreißig: 30, dreissig: 30, vierzig: 40,
  fünfundvierzig: 45, fuenfundvierzig: 45, fünfzig: 50, fuenfzig: 50, sechzig: 60, neunzig: 90,
  zweieinhalb: 2.5, dreieinhalb: 3.5, viereinhalb: 4.5, anderthalb: 1.5, eineinhalb: 1.5,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90
};
const UNIT = [
  [/^(stunden?|std|h|hours?|hrs?)$/, 3600],
  [/^(minuten?|min|mins|m|minutes?)$/, 60],
  [/^(sekunden?|sek|sec|secs|s|seconds?)$/, 1]
];
const ROUND_WORDS = /^(x|mal|runden?|durchgänge|durchgang|durchläufe|durchlauf|wiederholungen|wiederholung|rounds?|times|sets?|sätze)$/;
const PAUSE_WORDS = /^(pause|pausen|erholung|rest|break|ruhe|erholungspause)$/;
const START_WORDS = /^(countdown|vorlauf|vorbereitung|bereitmachen)$/;
const COOL_WORDS = /^(cooldown|abwärmen|abwaermen|auslaufen|ausdehnen|dehnen)$/;
const HIIT_WORDS = /^(hiit|tabata|intervall|intervalle|intervalltraining|kondition|zirkel)$/;
const EXERCISE_WORDS = /^(übung|übungen|uebung|exercise|exercises|belastung)$/;
const SEP_WORDS = /^(dann|danach|anschließend|anschliessend|then|after|afterwards|zum|schluss|abschluss)$/;
// Füllwörter, die nichts am Ablauf ändern
const FILLER = new Set(('mit und je jeweils à a á pro von zu für fuer the and with of each per for zwischen dazwischen den der die das dem des ' +
  'bitte mach mache machen starte start starten stell stelle einstellen timer training programm programme ich will möchte moechte hätte gern gerne ' +
  'brauche lass uns wir eine einer einen ein noch also okay ok hey so dann danach jede jeder jedes jedem nach lang lange länge dauer à jedes ' +
  'please make set up give me i want let us a an to in at on runde round judo hiit insgesamt total immer mal pause').split(/\s+/));

const fmt = (x) => String(x).replace(',', '.');

// Text vereinfachen: Zahlwörter → Ziffern, "halbe Minute" → 30 Sekunden, "2:30" → 150 Sekunden
function normalize(text) {
  let s = ` ${String(text || '').toLowerCase()} `;
  s = s.replace(/[!?"„“”()]/g, ' ');
  s = s.replace(/(\d)\s*[x×]\s*(?=\d|[a-zäöü])/g, '$1 x ');        // "3x2 min" → "3 x 2 min"
  s = s.replace(/\b(\d{1,2}):(\d{2})\b/g, (_, m, sec) => ` ${+m * 60 + +sec} sekunden `);
  s = s.replace(/\b(eine[rnm]?\s+)?halben?\s+minute\b/g, ' 30 sekunden ');
  s = s.replace(/\b(eine[rnm]?\s+)?viertel\s*stunde\b/g, ' 15 minuten ');
  s = s.replace(/\b(eine[rnm]?\s+)?halben?\s+stunde\b/g, ' 30 minuten ');
  s = s.replace(/\b([a-zäöü]+)mal\b/g, (m, w) => (NUM_WORDS[w] !== undefined ? `${w} mal` : m));   // "dreimal" → "drei mal"
  s = s.replace(/\b(\d+)\s*(?:min|minuten?|minutes?)\s+(?:und\s+)?(\d+)\s*(?=$|[\s,.;])(?!\s*(?:sek|sec|s\b|sekunden?|seconds?|min|minuten?|runden?|mal|x\b|pause|pausen|rest|break|erholung))/g,
    (_, m, sec) => ` ${+m * 60 + +sec} sekunden `);                // "2 minuten 30" → 150 s
  s = s.replace(/[a-zäöüß]+/g, (w) => (NUM_WORDS[w] !== undefined ? String(NUM_WORDS[w]) : w));
  s = s.replace(/(\d)([a-zäöü])/g, '$1 $2');                       // "30s" → "30 s"
  s = s.replace(/([,.;])(?!\d)/g, ' $1 ');
  return s.replace(/\s+/g, ' ').trim();
}

// Wortliste mit Zeit- (D) und Anzahl-Marken (R)
function tokenize(text) {
  const raw = normalize(text).split(' ').filter(Boolean);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i];
    if (/^\d+([.,]\d+)?$/.test(w)) {
      const n = parseFloat(fmt(w));
      const next = raw[i + 1] || '';
      const unit = UNIT.find(([re]) => re.test(next));
      if (unit) {
        // "2 minuten 30 sekunden" → eine Zeit, wenn keine Pause dazwischen gemeint ist
        let sec = Math.round(n * unit[1]);
        const j = raw[i + 2] === 'und' || raw[i + 2] === 'and' ? i + 3 : i + 2;
        const n2 = raw[j]; const u2 = UNIT.find(([re]) => re.test(raw[j + 1] || ''));
        if (unit[1] === 60 && n2 && /^\d+$/.test(n2) && u2 && u2[1] === 1 && !PAUSE_WORDS.test(raw[j + 2] || '')) { sec += +n2; i = j; }
        out.push({ t: 'D', sec }); i += 1; continue;
      }
      if (ROUND_WORDS.test(next)) { out.push({ t: 'R', n: Math.round(n) }); i += 1; continue; }
      if (next === 'runden' || next === 'runde') { out.push({ t: 'R', n: Math.round(n) }); i += 1; continue; }
      if (PAUSE_WORDS.test(next)) { out.push({ t: 'D', sec: Math.round(n) }); continue; }   // "30 Pause" = 30 Sekunden
      out.push({ t: 'N', n });   // Zahl ohne Einheit
      continue;
    }
    if (w === ',' || w === ';' || w === '.' || SEP_WORDS.test(w)) { out.push({ t: 'S' }); continue; }
    out.push({ t: 'W', w });
  }
  return out;
}

// Rolle einer Zeitangabe aus den Nachbarwörtern: Pause, Countdown, Cooldown oder Arbeit
function roleOf(toks, i) {
  const look = (from, step) => {
    for (let k = from, n = 0; k >= 0 && k < toks.length && n < 3; k += step, n++) {
      const x = toks[k];
      if (x.t !== 'W') return null;
      if (PAUSE_WORDS.test(x.w)) return 'pause';
      if (START_WORDS.test(x.w)) return 'start';
      if (COOL_WORDS.test(x.w)) return 'cooldown';
    }
    return null;
  };
  return look(i + 1, 1) || look(i - 1, -1) || 'work';
}

// Judo-Begriffe im Text finden (auch zweiteilig: "uchi komi", "randori newaza")
function readNames(toks) {
  for (let i = 0; i < toks.length; i++) {
    const x = toks[i];
    if (x.t !== 'W') continue;
    const two = toks[i + 1]?.t === 'W' ? `${x.w}${toks[i + 1].w}` : null;
    const isTerm = (s) => s && tidyName(s) !== s;
    if (two && isTerm(two)) { x.name = tidyName(two); toks[i + 1].used = true; i += 1; }
    else if (isTerm(x.w)) x.name = tidyName(x.w);
    else if (EXERCISE_WORDS.test(x.w)) x.name = x.w === 'belastung' ? 'Belastung' : '';
  }
}

export function parseSpoken(text, { mode: defaultMode = 'judo' } = {}) {
  const toks = tokenize(text);
  readNames(toks);
  let mode = defaultMode;
  const segs = [];
  let cur = null; let pendingName = null; let pendingPause = null;
  let start = null; let cooldown = null; let roundTokens = 0; let lastNameTok = -9;
  const leftover = [];
  const newSeg = (n = null) => {
    cur = { n, work: null, pause: null, name: pendingName ?? '', hasName: pendingName !== null };
    pendingName = null; segs.push(cur); return cur;
  };

  toks.forEach((x, i) => {
    if (x.used) return;
    if (x.t === 'D') {
      const role = roleOf(toks, i);
      if (role === 'start') start = x.sec;
      else if (role === 'cooldown') cooldown = x.sec;
      else if (role === 'pause') { if (cur && cur.pause === null) cur.pause = x.sec; else pendingPause = x.sec; }
      else { if (!cur || cur.work !== null || pendingName !== null) newSeg(); cur.work = x.sec; }
      return;
    }
    if (x.t === 'R') {
      roundTokens += 1;
      if (cur && cur.n === null && pendingName === null) cur.n = x.n; else newSeg(x.n);
      return;
    }
    if (x.t === 'N') { leftover.push(String(x.n)); return; }
    if (x.t !== 'W') return;
    if (HIIT_WORDS.test(x.w)) { mode = 'hiit'; return; }
    if (x.name !== undefined) {
      // Name gehört zum laufenden Abschnitt, solange der noch keinen hat; sonst zum nächsten
      const glued = i - lastNameTok === 1;
      lastNameTok = i;
      if (glued && pendingName !== null) pendingName = `${pendingName} ${x.name}`.trim();
      else if (glued && cur?.hasName) cur.name = `${cur.name} ${x.name}`.trim();
      else if (!cur) { newSeg(); cur.name = x.name; cur.hasName = true; }
      else if (!cur.hasName && pendingName === null) { cur.name = x.name; cur.hasName = true; }
      else pendingName = x.name;
      return;
    }
    if (PAUSE_WORDS.test(x.w) || START_WORDS.test(x.w) || COOL_WORDS.test(x.w) || ROUND_WORDS.test(x.w)) return;
    if (UNIT.some(([re]) => re.test(x.w)) || FILLER.has(x.w) || x.w.length <= 1) return;
    leftover.push(x.w);
  });
  if (pendingName !== null) newSeg();

  // Abschnitt ohne eigene Zeit: übernimmt die Zeit des Nachbarn (z. B. "Randori und Uchikomi je 2 Minuten")
  segs.forEach((s, k) => {
    if (s.work === null && s.hasName) s.work = segs.slice(k + 1).find((p) => p.work !== null)?.work ?? segs.slice(0, k).reverse().find((p) => p.work !== null)?.work ?? null;
  });
  const usable = segs.filter((s) => s.work !== null);
  if (!usable.length) return { mode, blocks: [], repeat: 1, repeatPause: 0, start: start ?? 10, cooldown: cooldown ?? 0, confident: false };
  if (pendingPause !== null) usable.forEach((s) => { if (s.pause === null) s.pause = pendingPause; });

  const blockOf = (s) => {
    const name = s.name || '';
    const kind = kindOf(name) || (name ? 'exercise' : 'randori');
    return { kind, name: name || (kind === 'randori' ? 'Randori' : ''), dur: s.work };
  };
  const unit = (s) => [blockOf(s), ...(s.pause ? [{ kind: 'pause', name: '', dur: s.pause }] : [])];
  let blocks = []; let repeat = 1;
  const counts = usable.map((s) => s.n ?? 1);
  if (usable.length === 1) {
    blocks = unit(usable[0]); repeat = counts[0];
  } else if (roundTokens === 1 && usable.filter((s) => s.n !== null).length === 1) {
    // Eine einzige Rundenzahl für mehrere Abschnitte: gilt für den ganzen Ablauf
    blocks = usable.flatMap(unit); repeat = usable.find((s) => s.n !== null).n;
  } else {
    blocks = usable.flatMap((s, k) => Array.from({ length: Math.max(1, counts[k]) }, () => unit(s)).flat());
  }
  // Doppelte Pausen hintereinander zusammenfassen
  blocks = blocks.filter((b, k) => !(b.kind === 'pause' && blocks[k - 1]?.kind === 'pause'));
  repeat = Math.min(99, Math.max(1, repeat));
  return { mode, blocks, repeat, repeatPause: 0, start: start ?? 10, cooldown: cooldown ?? 0, confident: leftover.length === 0 };
}

/* ---------- Spec → Judo-Programm oder HIIT-Timer ---------- */

const rid = () => Math.random().toString(36).slice(2, 9);

export function specToProgram(spec) {
  return {
    kind: 'program', nameKey: null, name: spec.name || '',
    blocks: spec.blocks.map((b) => ({ id: rid(), kind: b.kind, name: b.kind === 'pause' ? '' : (b.name || (b.kind === 'randori' ? 'Randori' : '')), dur: Math.max(1, Math.round(b.dur)) })),
    repeat: Math.min(99, Math.max(1, spec.repeat || 1)), repeatPause: Math.max(0, spec.repeatPause || 0),
    start: Math.max(0, spec.start ?? 10), cooldown: Math.max(0, spec.cooldown || 0)
  };
}

export function specToHiit(spec) {
  // Übungen: jede Arbeit, danach die folgende Pause
  const one = [];
  spec.blocks.forEach((b, k) => {
    if (b.kind === 'pause') return;
    const next = spec.blocks[k + 1];
    one.push({ name: b.name === 'Randori' ? '' : (b.name || ''), work: Math.max(1, Math.round(b.dur)), rest: next?.kind === 'pause' ? Math.round(next.dur) : 0 });
  });
  const reps = Math.min(99, Math.max(1, spec.repeat || 1));
  const useSets = reps > 1 && spec.repeatPause > 0;
  const exercises = useSets ? one : Array.from({ length: reps }, () => one.map((e) => ({ ...e }))).flat();
  const first = exercises[0] || { work: 30, rest: 15 };
  return {
    kind: 'hiit', nameKey: null, name: spec.name || '',
    start: Math.max(0, spec.start ?? 10), cooldown: Math.max(0, spec.cooldown || 0),
    sets: useSets ? reps : 1, setRest: useSets ? spec.repeatPause : 60,
    defaults: { work: first.work, rest: first.rest || 15 },
    exercises: exercises.length ? exercises : [{ name: '', work: 30, rest: 15 }]
  };
}
