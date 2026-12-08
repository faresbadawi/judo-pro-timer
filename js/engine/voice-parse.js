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

/* ---------- Arabisch: Schreibweisen vereinheitlichen, Zahlwörter und Begriffe übersetzen ---------- */
const AR_NUM = {
  'واحد': 1, 'واحده': 1, 'اثنين': 2, 'اثنان': 2, 'اتنين': 2, 'ثلاث': 3, 'ثلاثه': 3, 'تلات': 3, 'تلاته': 3, 'اربع': 4, 'اربعه': 4,
  'خمس': 5, 'خمسه': 5, 'ست': 6, 'سته': 6, 'سبع': 7, 'سبعه': 7, 'ثمان': 8, 'ثماني': 8, 'ثمانيه': 8, 'تمن': 8, 'تمانيه': 8,
  'تسع': 9, 'تسعه': 9, 'عشر': 10, 'عشره': 10, 'عشرين': 20, 'عشرون': 20, 'ثلاثين': 30, 'ثلاثون': 30, 'تلاتين': 30,
  'اربعين': 40, 'اربعون': 40, 'خمسين': 50, 'خمسون': 50, 'ستين': 60, 'ستون': 60, 'تسعين': 90
};
const AR_DUAL = { 'دقيقتين': '2 minuten', 'دقيقتان': '2 minuten', 'ثانيتين': '2 sekunden', 'ثانيتان': '2 sekunden', 'ساعتين': '2 stunden', 'ساعتان': '2 stunden',
  'جولتين': '2 runden', 'جولتان': '2 runden', 'مرتين': '2 mal', 'مرتان': '2 mal' };
// Judo-Begriffe auf Arabisch → lateinische Schreibweise, die die App kennt
const AR_TERMS = [
  [/(?:ا|ي)?وتشي\s*كومي/g, 'uchikomi'], [/ناجي\s*كومي|ناغي\s*كومي|نَاجِي\s*كومي/g, 'nagekomi'], [/كومي\s*كاتا/g, 'kumikata'],
  [/ني\s*وازا|نيوازا|نى\s*وازا/g, 'newaza'], [/تاتشي\s*وازا|تاتشيوازا|تاشي\s*وازا/g, 'tachiwaza'], [/راندوري|راندوريه/g, 'randori'],
  [/كاكاري\s*غيكو|كاكاري\s*جيكو/g, 'kakarigeiko'], [/شياي/g, 'shiai'], [/تاباتا/g, 'tabata']
];
// Arabische Wörter auf die Wörter abbilden, die der Parser schon kennt
const AR_WORDS = {
  'دقيقه': 'minuten', 'دقايق': 'minuten', 'دقائق': 'minuten', 'د': 'min', 'ثانيه': 'sekunden', 'ثواني': 'sekunden', 'ثوان': 'sekunden', 'ث': 's',
  'ساعه': 'stunden', 'ساعات': 'stunden',
  'جوله': 'runden', 'جولات': 'runden', 'راوند': 'runden', 'راوندات': 'runden', 'مره': 'mal', 'مرات': 'mal', 'سيت': 'sets', 'سيتات': 'sets', 'دوره': 'runden', 'دورات': 'runden',
  'استراحه': 'pause', 'استراحات': 'pause', 'راحه': 'pause', 'بريك': 'pause', 'توقف': 'pause',
  'تمرين': 'übung', 'تمارين': 'übung', 'هيت': 'hiit', 'فتره': 'pause',
  'ثم': 'dann', 'بعدين': 'dann', 'بعدها': 'dann', 'بعد': 'dann', 'وبعدين': 'dann', 'وبعدها': 'dann', 'وبعد': 'dann',
  'مع': 'mit', 'و': 'und', 'لكل': 'je', 'كل': 'je', 'من': 'von', 'في': 'mit', 'على': 'mit', 'ذلك': 'mit', 'لمده': 'mit', 'مده': 'mit',
  'اعمل': 'bitte', 'اعملي': 'bitte', 'سوي': 'bitte', 'ابدا': 'bitte', 'شغل': 'bitte', 'برنامج': 'programm', 'تدريب': 'training', 'جودو': 'judo',
  'بدي': 'bitte', 'اريد': 'bitte', 'عايز': 'bitte', 'عاوز': 'bitte', 'لو': 'bitte', 'سمحت': 'bitte', 'فضلك': 'bitte', 'يا': 'bitte', 'لي': 'bitte', 'الي': 'bitte',
  'جولة': 'runde'
};
const arKnown = (w) => AR_NUM[w] !== undefined || AR_DUAL[w] !== undefined || AR_WORDS[w] !== undefined;
const arMap = (w) => (AR_NUM[w] !== undefined ? String(AR_NUM[w]) : AR_DUAL[w] ?? AR_WORDS[w]);

function arabic(s) {
  if (!/[؀-ۿ]/.test(s)) return s;
  s = s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6F0));
  s = s.replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  s = s.replace(/[،؛]/g, ',').replace(/؟/g, ' ');
  AR_TERMS.forEach(([re, to]) => { s = s.replace(re, ` ${to} `); });
  s = s.replace(/(\d)\s*(?=[؀-ۿ])/g, '$1 ').replace(/([؀-ۿ])(?=\d)/g, '$1 ');   // "30ثانيه", "و30"
  s = s.replace(/(^|\s)(و?)(?:نص|نصف)(?=\s|$)/g, (_, a, wa) => `${a}${wa ? 'und ' : ''}halfx`);   // "نص" / "ونص" = halb
  s = s.replace(/(^|\s)halfx\s+(دقيقه|ساعه)/g, (_, a, u) => `${a} ${u === 'ساعه' ? '30 minuten' : '30 sekunden'} `);
  s = s.replace(/(^|\s)ربع\s+ساعه/g, '$1 15 minuten ');
  s = s.replace(/[\u0600-\u06FF]+/g, (w) => {
    if (arKnown(w)) return arMap(w);
    if (w.length > 1 && w[0] === 'و' && arKnown(w.slice(1))) return `und ${arMap(w.slice(1))}`;   // "وثلاثين", "واستراحه"
    if (w.length > 1 && w[0] === 'ب' && arKnown(w.slice(1))) return arMap(w.slice(1));           // "بدقيقتين"
    return w;
  });
  // Ein Wort allein ("دقيقه") = 1; "خمسه واربعين" = 45; "دقيقه ونص" = 90 s
  const w = s.split(/\s+/).filter(Boolean); const out = [];
  w.forEach((x, i) => {
    if (/^(minuten|sekunden|stunden)$/.test(x) && !/^\d+([.,]\d+)?$/.test(out[out.length - 1] || '')) out.push('1');
    out.push(x);
  });
  s = ` ${out.join(' ')} `;
  s = s.replace(/ (\d) und ([2-9]0) /g, (_, a, b) => ` ${+a + +b} `);
  s = s.replace(/ (\d+) minuten und halfx /g, (_, m) => ` ${+m * 60 + 30} sekunden `);
  return s;
}

const fmt = (x) => String(x).replace(',', '.');

// Text vereinfachen: Zahlwörter → Ziffern, "halbe Minute" → 30 Sekunden, "2:30" → 150 Sekunden
function normalize(text) {
  let s = ` ${arabic(String(text || '').toLowerCase())} `;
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
      // "… und Pause 30 Sekunden": das Wort gehört zur nächsten Zeit, nicht zu dieser
      if (step > 0 && toks[k + 1]?.t === 'D' && (PAUSE_WORDS.test(x.w) || START_WORDS.test(x.w) || COOL_WORDS.test(x.w))) return null;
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
