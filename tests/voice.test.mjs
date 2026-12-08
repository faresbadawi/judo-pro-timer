import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSpoken, specToProgram, specToHiit } from '../js/engine/voice-parse.js';
import { programTotals } from '../js/engine/program.js';
import { buildPhases, totalSeconds } from '../js/engine/interval.js';

const short = (spec) => spec.blocks.map((b) => `${b.kind === 'pause' ? 'P' : b.name}:${b.dur}`).join(' ');

test('Runden, Zeit und Pause', () => {
  for (const s of ['3 Runden, 2 Minuten, 30 Sekunden Pause', 'Drei Runden 2 Minuten mit 30 Sekunden Pause', '3 rounds of 2 minutes with 30 seconds rest', '3x 2 min 30 s pause']) {
    const r = parseSpoken(s);
    assert.equal(short(r), 'Randori:120 P:30', s);
    assert.equal(r.repeat, 3, s);
    assert.equal(r.confident, true, s);
  }
});

test('einzelne Runden hintereinander', () => {
  const r = parseSpoken('eine Runde 30 Minuten, eine Runde 1 Minute');
  assert.equal(short(r), 'Randori:1800 Randori:60');
  assert.equal(r.repeat, 1);
});

test('Judo-Begriffe und eine Rundenzahl für den ganzen Ablauf', () => {
  let r = parseSpoken('2 Minuten Randori, 1 Minute Uchikomi, 30 Sekunden Pause, 3 Runden');
  assert.equal(short(r), 'Randori:120 Uchi-komi:60 P:30');
  assert.equal(r.repeat, 3);
  assert.equal(r.blocks[1].kind, 'exercise');
  r = parseSpoken('4 mal Randori 3 Minuten und 1 Minute Uchi komi mit einer halben Minute Pause');
  assert.equal(short(r), 'Randori:180 Uchi-komi:60 P:30');
  assert.equal(r.repeat, 4);
  r = parseSpoken('Randori Newaza 3 Minuten, Randori Tachiwaza 4 Minuten, 30 Sekunden Pause, dreimal');
  assert.equal(short(r), 'Randori Ne-waza:180 Randori Tachi-waza:240 P:30');
  assert.equal(r.repeat, 3);
});

test('Zeitformate', () => {
  assert.equal(short(parseSpoken('2:30 Randori, 45 Sekunden Pause, 6 Runden')), 'Randori:150 P:45');
  assert.equal(short(parseSpoken('2 Minuten und 30 Sekunden Randori')), 'Randori:150');
  assert.equal(short(parseSpoken('10 Runden 2 Minuten 30 Pause')), 'Randori:120 P:30');
  assert.equal(short(parseSpoken('eine halbe Stunde Randori')), 'Randori:1800');
});

test('unbekannte Wörter machen das Ergebnis unsicher (dann fragt die App Claude)', () => {
  const r = parseSpoken('Liegestütze 30 Sekunden, 15 Sekunden Pause, 4 Runden');
  assert.equal(r.confident, false);
  assert.equal(r.repeat, 4);
  assert.equal(parseSpoken('Hallo wie geht es').blocks.length, 0);
});

test('HIIT erkennen und umwandeln', () => {
  const r = parseSpoken('Tabata 8 Runden 20 Sekunden 10 Sekunden Pause');
  assert.equal(r.mode, 'hiit');
  const h = specToHiit(r);
  assert.equal(h.exercises.length, 8);
  assert.deepEqual(h.exercises[0], { name: '', work: 20, rest: 10 });
  // 8 × 20 s Arbeit, 7 × 10 s Pause, 10 s Countdown
  assert.equal(totalSeconds(buildPhases(h)), 8 * 20 + 7 * 10 + 10);
});

test('Spec → Judo-Programm mit richtiger Gesamtzeit', () => {
  const p = specToProgram(parseSpoken('3 Runden 2 Minuten mit 30 Sekunden Pause'));
  assert.equal(p.repeat, 3);
  // 3 × 2:00 Randori, 2 × 0:30 Pause (die letzte entfällt), 10 s Countdown
  assert.equal(programTotals(p).seconds, 3 * 120 + 2 * 30 + 10);
});

test('KI-Antwort wird geprüft und gesäubert', async () => {
  const { cleanSpec } = await import('../js/assistant.js');
  assert.equal(cleanSpec({ understood: false, blocks: [] }, 'judo'), null);
  assert.equal(cleanSpec({ understood: true, blocks: [{ kind: 'pause', name: '', dur: 30 }] }, 'judo'), null);
  const s = cleanSpec({ understood: true, mode: 'x', blocks: [{ kind: 'exercise', name: 'Liegestütze', dur: '30' }, { kind: 'pause', dur: 15 }, { kind: 'randori', dur: -5 }], repeat: 400 }, 'hiit');
  assert.equal(s.mode, 'hiit');
  assert.deepEqual(s.blocks, [{ kind: 'exercise', name: 'Liegestütze', dur: 30 }, { kind: 'pause', name: '', dur: 15 }]);
  assert.equal(s.repeat, 99);
  assert.equal(s.start, 10);
});

test('Arabisch: Ziffern, Zahlwörter, Dual-Formen und Judo-Begriffe', () => {
  const cases = [
    ['3 جولات، دقيقتين مع 30 ثانية استراحة', 'Randori:120 P:30', 3],
    ['٣ جولات دقيقتين مع ٣٠ ثانية استراحة', 'Randori:120 P:30', 3],
    ['ثلاث جولات دقيقتين و30 ثانية راحة', 'Randori:120 P:30', 3],
    ['جولة 30 دقيقة، جولة دقيقة', 'Randori:1800 Randori:60', 1],
    ['أربع مرات راندوري 3 دقائق ودقيقة أوتشي كومي، 30 ثانية استراحة', 'Randori:180 Uchi-komi:60 P:30', 4],
    ['عشر جولات دقيقة ونص واستراحة نص دقيقة', 'Randori:90 P:30', 10],
    ['اعمل لي برنامج 3 جولات راندوري نيوازا 4 دقائق مع دقيقة استراحة', 'Randori Ne-waza:240 P:60', 3]
  ];
  for (const [s, want, rep] of cases) {
    const r = parseSpoken(s);
    assert.equal(short(r), want, s);
    assert.equal(r.repeat, rep, s);
    assert.equal(r.confident, true, s);
  }
  assert.equal(parseSpoken('تاباتا 8 جولات 20 ثانية و10 ثواني استراحة').mode, 'hiit');
});

test('Pause-Wort vor der eigenen Zeit gehört nicht zur vorigen Zeit', () => {
  assert.equal(short(parseSpoken('10 Runden 90 Sekunden und Pause 30 Sekunden')), 'Randori:90 P:30');
});
