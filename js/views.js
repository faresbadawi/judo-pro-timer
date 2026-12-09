// Oberflächen: Start, Editoren für Programme und HIIT, Lauf-Bildschirm, Verlauf, Optionen.
import {
  h, fill, icon, iconBtn, num, durationField, counter, toggle, row, seg, openSheet, confirmDialog, toast, fmtDur, humanDur, $
} from './ui.js';
import * as store from './store.js';
import * as sess from './session.js';
import * as audio from './audio.js';
import { t, tm, LANGS } from './i18n.js';
import { kindOf, tidyName, suggest } from './judo-terms.js';
import { programTotals, mergeProgram, validateProgram, newBlockId } from './engine/program.js';
import { buildPhases, totalSeconds, workSeconds, mergeIntervalConfig, validateIntervalConfig } from './engine/interval.js';
import { formatClock, formatElapsed } from './engine/clock.js';
import { specToProgram, specToHiit } from './engine/voice-parse.js';
import * as assistant from './assistant.js';

export const go = (hash) => {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
};

// Entwurf aus der Spracheingabe, den der nächste "Neu"-Editor übernimmt
let pendingDraft = null;
const takeDraft = (kind) => { const d = pendingDraft?.kind === kind ? pendingDraft : null; pendingDraft = null; return d; };

// Name aus dem Inhalt, wenn keiner eingegeben wurde (z. B. "Randori 2:00 · Pause 0:30 × 3")
function autoName(c) {
  let text;
  if (c.kind === 'hiit') {
    const e = c.exercises; const same = e.every((x) => x.work === e[0].work && x.rest === e[0].rest);
    text = same ? `${e.length} × ${fmtDur(e[0].work)} / ${fmtDur(e[0].rest)}` : `${e.length} × ${t('blk.exercise')}`;
    if (c.sets > 1) text += ` · ${t('n.sets', { n: c.sets })}`;
  } else {
    text = c.blocks.map((b) => `${b.kind === 'pause' ? t('blk.pause') : (b.name || t('blk.exercise'))} ${fmtDur(b.dur)}`).join(' · ');
    if (c.repeat > 1) text += ` × ${c.repeat}`;
  }
  return text.length > 40 ? text.slice(0, 39) + '…' : text;
}

// Schnelle Dauern zum Antippen
const QUICK_DURS = { randori: [60, 120, 180, 210, 240, 300], pause: [15, 30, 45, 60, 90, 120], work: [15, 20, 30, 40, 45, 60, 90], rest: [5, 10, 15, 20, 30, 45, 60] };

/* =============== Start =============== */

function summary(item) {
  if (item.kind === 'program') {
    const tot = programTotals(item);
    return `${t('n.blocks', { n: mergeProgram(item).blocks.filter((b) => b.kind !== 'pause').length })}${item.repeat > 1 ? ` × ${item.repeat}` : ''} · ${humanDur(tot.seconds)}`;
  }
  const ph = buildPhases(item);
  return `${t('n.exercises', { n: mergeIntervalConfig(item).exercises.length })}${item.sets > 1 ? ` · ${t('n.sets', { n: item.sets })}` : ''} · ${humanDur(totalSeconds(ph))}`;
}

// Schmale Leiste auf der Karte: ein Durchgang maßstäblich (rot = Randori, gold = Übung, grau = Pause)
function miniBar(item) {
  const segs = item.kind === 'program'
    ? mergeProgram(item).blocks.map((b) => [b.kind, b.dur])
    : mergeIntervalConfig(item).exercises.flatMap((e, i, a) => (i < a.length - 1 && e.rest > 0 ? [['randori', e.work], ['pause', e.rest]] : [['randori', e.work]]));
  return h('span', { class: 'mini', 'aria-hidden': 'true' }, segs.slice(0, 60).map(([k, dur]) => h('i', { class: 'k-' + k, style: `flex-grow:${Math.max(1, dur)}` })));
}

// Menü einer Karte: Bearbeiten, Duplizieren, Löschen (statt vieler Knöpfe auf der Karte)
function itemMenu(item) {
  const act = (ic, label, fn, cls = '') => h('button', { type: 'button', class: 'menu-row ' + cls, onclick: () => { sheet.close(); fn(); } }, icon(ic), h('span', {}, label));
  const sheet = openSheet({
    title: store.itemName(item),
    body: h('div', { class: 'menu' },
      act('edit', t('common.edit'), () => go(`#/${item.kind}/${item.id}`)),
      act('copy', t('common.duplicate'), () => { store.duplicateItem(item.id); toast(t('common.duplicated')); }),
      act('trash', t('common.delete'), async () => { if (await confirmDialog(t('common.deleteConfirm', { name: store.itemName(item) }))) store.removeItem(item.id); }, 'danger'))
  });
}

function itemCard(item, onDrag) {
  const grip = h('button', { type: 'button', class: 'grip', 'aria-label': t('aria.drag'), title: t('aria.drag') }, icon('grip'));
  const card = h('div', { class: 'card item blk' },
    grip,
    h('button', { type: 'button', class: 'item-main', title: t('common.edit'), onclick: () => go(`#/${item.kind}/${item.id}`) },
      h('b', {}, store.itemName(item)), h('small', {}, summary(item)), miniBar(item)),
    iconBtn('more', t('common.more'), () => itemMenu(item), 'sm flat'),
    h('button', { type: 'button', class: 'play-btn', 'aria-label': `${t('common.start')}: ${store.itemName(item)}`, title: t('common.start'), onclick: () => launch(item) }, icon('play')));
  grip.addEventListener('pointerdown', (e) => onDrag(e, card));
  return card;
}

export async function launch(item) {
  const ok = await sess.start(item);
  if (ok) go('#/run'); else toast(t('err.empty'));
}

// Hügel in der Tab-Leiste: weiche Wölbung mit derselben Linie wie die Leiste
function svgHill() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'hill'); svg.setAttribute('viewBox', '0 0 180 36'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
  const curve = 'M0 35.5 C 48 35.5, 52 1, 90 1 S 132 35.5, 180 35.5';
  const fillP = document.createElementNS(NS, 'path'); fillP.setAttribute('d', `${curve} L180 37 L0 37 Z`); fillP.setAttribute('class', 'hill-fill');
  const line = document.createElementNS(NS, 'path'); line.setAttribute('d', curve); line.setAttribute('class', 'hill-line');
  svg.append(fillP, line);
  return svg;
}

// Start mit zwei Tabs unten: Judo-Programme | HIIT-Timer
export function homeView(tab = 'judo') {
  const live = sess.isLive();
  const isHiit = tab === 'hiit';
  const list = store.items(isHiit ? 'hiit' : 'program');
  // Reihenfolge per Ziehen am Griff ändern
  const listBox = h('div', { class: 'blocks' });
  const order = [...list];
  fill(listBox, order.map((it, i) => itemCard(it, (e, card) => startDrag(e, card, order.indexOf(it), listBox, order, () => store.setOrder(isHiit ? 'hiit' : 'program', order.map((x) => x.id))))));
  const tabBtn = (key, ic, label, hash) => h('button', { type: 'button', 'data-tab': key, class: 'tab' + (tab === key ? ' active' : ''), 'aria-current': tab === key ? 'page' : null, onclick: () => go(hash) }, icon(ic), h('span', {}, label));
  return h('div', { class: 'page home has-tabs' },
    h('header', { class: 'brand-bar' },
      h('div', { class: 'brand' }, h('span', { class: 'mark' }, icon('belt')), h('div', {}, h('b', {}, 'JUDO PRO TIMER'), h('small', {}, t('home.tagline')))),
      h('div', { class: 'bar-actions' }, iconBtn('history', t('hist.title'), () => go('#/history')), iconBtn('gear', t('set.title'), () => go('#/settings')))),
    live ? h('button', { type: 'button', class: 'live-banner', onclick: () => go('#/run') }, icon('timer'), h('span', {}, `${t('home.running')}: ${store.itemName(sess.session.item)}`), icon('next', 'flip')) : null,
    // Nur dieser Teil wechselt beim Umschalten Judo/HIIT; Kopf, Plus und Leiste bleiben stehen
    h('div', { class: 'home-body', 'data-tab': tab },
      h('div', { class: 'sec-head' }, h('h2', {}, t(isHiit ? 'home.hiit' : 'home.programs')), h('p', { class: 'muted small' }, t(isHiit ? 'home.hiitSub' : 'home.programsSub'))),
      list.length ? listBox : h('div', { class: 'empty' }, icon(isHiit ? 'bolt' : 'belt'), h('p', {}, t('home.empty')))),
    h('button', { type: 'button', class: 'fab', 'aria-label': t(isHiit ? 'home.newHiit' : 'home.newProgram'), title: t(isHiit ? 'home.newHiit' : 'home.newProgram'), onclick: () => go(isHiit ? '#/hiit/new' : '#/program/new') }, icon('plus')),
    h('nav', { class: 'tabbar', 'aria-label': t('app.title') },
      tabBtn('judo', 'belt', t('tab.judo'), '#/'),
      // Mikrofon in der Mitte: sitzt auf einem kleinen Hügel der Leiste, immer erreichbar
      h('div', { class: 'tab-hill' },
        svgHill(),
        (() => { const b = h('button', { type: 'button', class: 'tab-mic', 'aria-label': t('voice.holdToTalk'), title: t('voice.holdToTalk') }, h('span', { class: 'vo-ic mic' }, icon('mic')), h('span', { class: 'vo-ic send' }, icon('send'))); bindTabMic(b, () => ((location.hash || '').startsWith('#/hiit') ? 'hiit' : 'judo')); return b; })()),
      tabBtn('hiit', 'bolt', t('tab.hiit'), '#/hiit')));
}

/* =============== Spracheingabe =============== */

// Mikrofon wie bei WhatsApp: gedrückt halten = aufnehmen, loslassen = senden,
// nach oben wischen = feststellen (freihändig), zur Seite wischen = abbrechen.
// h: onStart, onDrag(cancel 0..1, lock 0..1), onLock, onRelease(ms), onCancel, onTap
function holdMic(el, h) {
  let pid = null; let x0 = 0; let y0 = 0; let timer = null; let active = false; let t0 = 0;
  const LOCK = 70; const CANCEL = 100;
  el.style.touchAction = 'none';
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || pid !== null) return;
    pid = e.pointerId; x0 = e.clientX; y0 = e.clientY;
    try { el.setPointerCapture(pid); } catch { /* egal */ }
    timer = setTimeout(() => { active = true; t0 = Date.now(); buzz(15); h.onStart?.(); }, 150);
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid || !active) return;
    const rtl = document.documentElement.dir === 'rtl';
    const back = Math.max(0, (x0 - e.clientX) * (rtl ? -1 : 1));   // zur Seite (zum Abbrechen)
    const up = Math.max(0, y0 - e.clientY);                         // nach oben (zum Feststellen)
    h.onDrag?.(Math.min(1, back / CANCEL), Math.min(1, up / LOCK));
    if (up > LOCK) { active = false; pid = null; buzz(25); h.onLock?.(); }
    else if (back > CANCEL) { active = false; pid = null; buzz([10, 40, 10]); h.onCancel?.(); }
  });
  const end = (e, broken) => {
    if (e.pointerId !== pid) return;
    clearTimeout(timer); pid = null;
    if (active) { active = false; if (broken) h.onCancel?.(); else h.onRelease?.(Date.now() - t0); }
    else if (!broken) h.onTap?.();
  };
  el.addEventListener('pointerup', (e) => end(e, false));
  el.addEventListener('pointercancel', (e) => end(e, true));
  // Tastatur: Enter/Leertaste wie Tippen
  el.addEventListener('click', (e) => { if (e.detail === 0) h.onTap?.(); });
}
const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* kein Vibrieren */ } };
const mmss = (ms) => { const sec = Math.floor(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };

// Aufnahme starten; die Ereignisse gehen an "sink", das später ein anderes Fenster übernehmen kann
function startCapture() {
  if (!assistant.canListen()) return null;
  const sink = {};
  const rec = assistant.listen({
    autoStop: false,
    onText: (x) => sink.onText?.(x), onLevel: (v) => sink.onLevel?.(v), onTick: (ms) => sink.onTick?.(ms),
    onEnd: (x, info) => sink.onEnd?.(x, info), onState: (st) => sink.onState?.(st), onError: (c) => sink.onError?.(c)
  });
  return rec ? { rec, sink } : null;
}
const voiceErr = (code) => t(code.startsWith('ai.') ? code : 'voice.' + code);

// Mikrofon in der Tab-Leiste: halten und sprechen, ohne erst ein Fenster zu öffnen
function bindTabMic(btn, getMode) {
  let cap = null; let panel = null; let lockPill = null; let locked = false;
  const close = () => { panel?.remove(); lockPill?.remove(); panel = lockPill = null; btn.classList.remove('rec', 'locked'); locked = false; };
  const send = () => {
    if (!cap) return;
    const c = cap; cap = null; close();
    voiceSheet(getMode(), { capture: c });
    c.rec.stop();
  };
  const cancel = () => { if (!cap) return; cap.rec.cancel(); cap = null; close(); };
  holdMic(btn, {
    onStart: () => {
      cap = startCapture();
      if (!cap) { voiceSheet(getMode()); return; }
      const time = h('b', { class: 'rp-time' }, '0:00');
      const eq = h('span', { class: 'rp-eq', 'aria-hidden': 'true' }, [0.5, 0.9, 1, 0.7, 0.45, 0.8].map((f) => h('i', { style: `--f:${f}` })));
      panel = h('div', { class: 'rec-panel', role: 'status' },
        h('div', { class: 'rp-side rp-cancel' },
          h('button', { type: 'button', class: 'rp-trash', 'aria-label': t('common.cancel'), onclick: cancel }, icon('trash')),
          h('span', { class: 'rp-slide' }, icon('back', 'flip'), t('voice.slideCancel'))),
        h('div', { class: 'rp-gap' }),
        // Festgestellt: das Mikrofon in der Mitte wird zum Senden-Knopf
        h('div', { class: 'rp-side rp-info' }, h('span', { class: 'rp-dot' }), time, eq));
      lockPill = h('div', { class: 'lock-pill', 'aria-hidden': 'true' }, icon('lock'), icon('up'));
      document.body.append(lockPill);
      (btn.closest('.tabbar') || document.body).append(panel);
      btn.classList.add('rec');
      cap.sink.onLevel = (v) => panel?.style.setProperty('--lvl', v.toFixed(2));
      cap.sink.onTick = (ms) => { time.textContent = mmss(ms); };
      // Aufnahme endet von selbst (2 Minuten erreicht): wie Senden
      cap.sink.onState = () => send();
      cap.sink.onEnd = (x, info) => { if (!cap || info?.canceled) return; const c = cap; cap = null; close(); if (x) voiceSheet(getMode(), { capture: c, text: x }); };
      cap.sink.onError = (code) => { cap = null; close(); toast(voiceErr(code)); };
    },
    onDrag: (back, up) => { panel?.style.setProperty('--back', back.toFixed(2)); lockPill?.style.setProperty('--up', up.toFixed(2)); },
    onLock: () => { if (!panel) return; locked = true; panel.classList.add('locked'); btn.classList.add('locked'); lockPill?.remove(); lockPill = null; },
    onRelease: (ms) => { if (!cap) return; if (ms < 600) { cancel(); toast(t('voice.holdLonger')); } else send(); },
    onCancel: () => cancel(),
    onTap: () => { if (locked) send(); else voiceSheet(getMode()); }
  });
}

// Fenster: Sprech-Kreis (halten und sprechen) → gehörter Satz → Vorschau → Starten, Bearbeiten oder Speichern.
// capture: Aufnahme aus der Tab-Leiste, die hier weiterläuft (Mitschreiben, Verstehen)
export function voiceSheet(startMode = 'judo', { capture = null, text: given = '' } = {}) {
  let mode = startMode;
  let cap = null; let result = null; let busy = false; let heardVia = null; let text = ''; let typing = false; let locked = false;
  let prev = null;   // letztes Ergebnis: ein neuer Satz darf es ändern ("Pause 1 Minute")

  const orb = h('button', { type: 'button', class: 'vo-orb', 'aria-label': t('voice.holdToTalk') },
    h('span', { class: 'vo-wave' }), h('span', { class: 'vo-wave w2' }), h('span', { class: 'vo-ring' }),
    h('span', { class: 'vo-ic mic' }, icon('mic')), h('span', { class: 'vo-ic send' }, icon('send')));
  const lockPill = h('div', { class: 'vo-lock', 'aria-hidden': 'true' }, icon('lock'), icon('up'));
  const eq = h('div', { class: 'vo-eq', 'aria-hidden': 'true' }, [0.55, 0.85, 1, 0.8, 0.5].map((f) => h('i', { style: `--f:${f}` })));
  const status = h('p', { class: 'vo-status', role: 'status' });
  const clock = h('p', { class: 'vo-clock', 'aria-hidden': 'true' });
  const hint = h('p', { class: 'vo-hint' });
  const cancelBtn = h('button', { type: 'button', class: 'linkish vo-cancel', onclick: () => cancelRec() }, icon('trash'), t('common.cancel'));
  const heard = h('div', { class: 'vo-heard' });
  const resultBox = h('div', { class: 'vo-result' });
  const typeBtn = h('button', { type: 'button', class: 'linkish vo-type', onclick: () => startTyping() }, icon('edit'), t('voice.typeInstead'));
  const setStatus = (msg) => { status.textContent = msg || ''; };
  const setHint = (msg) => { hint.textContent = msg || ''; };
  const setState = (st) => { body.dataset.state = st; };
  const body = h('div', { class: 'vo' }, h('div', { class: 'vo-stage' }, h('div', { class: 'vo-orbwrap' }, lockPill, orb), eq, status, clock, cancelBtn, heard, hint), resultBox, typeBtn);

  const footBtns = {
    edit: h('button', { type: 'button', class: 'vf btn', onclick: () => openIn('edit') }, icon('edit'), t('common.edit')),
    save: h('button', { type: 'button', class: 'vf btn', onclick: () => openIn('save') }, icon('check'), t('common.save')),
    start: h('button', { type: 'button', class: 'vf btn primary', onclick: () => openIn('start') }, icon('play'), t('common.start'))
  };

  const itemOf = () => {
    if (!result) return null;
    const sp = { ...result.spec, mode };
    const base = mode === 'hiit' ? specToHiit(sp) : specToProgram(sp);
    const c = mode === 'hiit' ? mergeIntervalConfig(base) : mergeProgram(base);
    const it = { ...c, id: store.newId(), kind: mode === 'hiit' ? 'hiit' : 'program', nameKey: null };
    it.name = (sp.name || '').trim() || autoName(it);
    return it;
  };

  // Gehörter Satz: groß in Anführungszeichen; Tippen darauf = korrigieren
  const drawHeard = () => {
    if (typing) {
      // Feld wächst mit dem Text mit; lange Beschreibungen sind erlaubt (die KI versteht auch ganze Trainingspläne)
      const grow = () => { inp.style.height = 'auto'; inp.style.height = `${Math.min(inp.scrollHeight + 2, window.innerHeight * 0.4)}px`; };
      const inp = h('textarea', { class: 'vo-input', dir: 'auto', rows: 3, maxlength: 1500, 'aria-label': t('voice.title'), placeholder: t('voice.typeHint'),
        oninput: grow,
        onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !/Android|iPhone|iPad/.test(navigator.userAgent)) { e.preventDefault(); submit(); } } });
      inp.value = text;
      setTimeout(grow, 0);
      const submit = () => { text = inp.value.trim(); typing = false; drawHeard(); if (text) run(); };
      fill(heard, h('div', { class: 'vo-edit' }, inp, h('button', { type: 'button', class: 'vo-ok', 'aria-label': t('voice.understand'), onclick: submit }, icon('check'))));
      setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 30);
      return;
    }
    if (!text) { fill(heard); return; }
    fill(heard, h('button', { type: 'button', class: 'vo-quote' + (text.length > 90 ? ' long' : ''), dir: 'auto', title: t('voice.fix'), onclick: () => { if (!cap && !busy) startTyping(); } }, `„${text}“`, cap || busy ? null : icon('edit')));
  };

  const sourceLine = () => {
    const ai = result.source === 'ai';
    const key = result.changed ? 'voice.srcChanged' : heardVia === 'ai' ? (ai ? 'voice.srcAiBoth' : 'voice.srcAiHeard') : (ai ? 'voice.srcAiUnderstood' : 'voice.srcApp');
    return h('p', { class: 'vo-src' + (heardVia === 'ai' || ai ? ' on' : '') }, icon(heardVia === 'ai' || ai ? 'spark' : 'check'), t(key));
  };

  const drawResult = () => {
    const show = !!result && !busy;
    Object.values(footBtns).forEach((b) => { b.disabled = !show; });
    sheet?.dlg.classList.toggle('has-result', show);
    if (!show) { fill(resultBox); return; }
    const it = itemOf();
    const secs = it.kind === 'hiit' ? totalSeconds(buildPhases(it)) : programTotals(it).seconds;
    const rows = it.kind === 'hiit'
      ? it.exercises.slice(0, 12).map((e, i) => h('li', {}, h('b', {}, e.name || t('he.exercise', { n: i + 1 })), h('span', {}, `${fmtDur(e.work)}${e.rest ? ` · ${t('blk.pause')} ${fmtDur(e.rest)}` : ''}`)))
      : it.blocks.map((b) => h('li', { class: 'k-' + b.kind }, h('b', {}, b.kind === 'pause' ? t('blk.pause') : (b.name || t('blk.exercise'))), h('span', {}, fmtDur(b.dur))));
    const modeBtn = (k, ic) => h('button', { type: 'button', class: mode === k ? 'on' : '', 'aria-pressed': String(mode === k), title: t(k === 'hiit' ? 'tab.hiit' : 'tab.judo'), onclick: () => { mode = k; drawResult(); } }, icon(ic));
    fill(resultBox, h('div', { class: 'card vo-card' },
      h('div', { class: 'vo-head' },
        h('div', {}, h('b', {}, it.name), h('small', { class: 'muted' }, humanDur(secs) + (it.kind === 'program' && it.repeat > 1 ? ` · ${t('voice.repeat', { n: it.repeat })}` : ''))),
        h('div', { class: 'vo-mode', role: 'group' }, modeBtn('judo', 'belt'), modeBtn('hiit', 'bolt'))),
      miniBar(it),
      h('ul', { class: 'voice-list' }, rows),
      it.kind === 'hiit' && it.exercises.length > 12 ? h('p', { class: 'muted small' }, `+ ${it.exercises.length - 12}`) : null,
      sourceLine()),
    result.warning ? h('p', { class: 'muted small voice-warn' }, tm(result.warning)) : null);
  };

  async function run() {
    if (!text || busy) return;
    busy = true; result = null; drawResult(); drawHeard();
    setState('thinking'); setStatus(t('voice.thinking')); setHint('');
    try {
      result = await assistant.understand(text, mode, prev ? { ...prev, mode } : null);
      if (result.spec.mode) mode = result.spec.mode;
      prev = result.spec;
      setState('done'); setStatus(''); setHint(t('voice.changeHint'));
    } catch (err) { setState('idle'); setStatus(tm(err.message) || t('ai.failed')); setHint(t('voice.holdToTalk')); }
    busy = false; drawResult(); drawHeard();
  }

  // Ereignisse einer Aufnahme an dieses Fenster binden
  function adopt(c) {
    cap = c; heardVia = c.rec.via;
    c.sink.onText = (x) => { text = x; drawHeard(); };
    c.sink.onLevel = (v) => body.style.setProperty('--lvl', v.toFixed(2));
    c.sink.onTick = (ms) => { clock.textContent = mmss(ms); };
    c.sink.onState = (st) => { if (st === 'transcribing') { unlock(); setState('thinking'); setStatus(t('voice.transcribing')); setHint(''); } };
    c.sink.onEnd = (x, info) => {
      cap = null; unlock(); body.style.setProperty('--lvl', 0);
      if (x) { text = x; run(); return; }
      setState(result ? 'done' : 'idle'); setStatus(info?.canceled ? '' : t('voice.noSpeechHeard')); setHint(result ? t('voice.changeHint') : t('voice.holdToTalk'));
    };
    c.sink.onError = (code) => { cap = null; unlock(); setState('idle'); setStatus(voiceErr(code)); setHint(t('voice.holdToTalk')); };
  }
  function unlock() { locked = false; body.classList.remove('locked', 'holding'); body.style.setProperty('--up', 0); body.style.setProperty('--back', 0); }
  function begin() {
    if (busy || cap) return;
    const c = startCapture();
    if (!c) { startTyping(); setStatus(t('voice.noSpeech')); return; }
    typing = false; text = ''; clock.textContent = '0:00';
    if (!prev) { result = null; drawResult(); }
    adopt(c); drawHeard();
    body.classList.add('holding');
    setState('listening'); setStatus(t(prev ? 'voice.listeningChange' : 'voice.listening')); setHint(t('voice.holdGuide'));
  }
  function sendRec() { if (cap) { body.classList.remove('holding'); cap.rec.stop(); } }
  function cancelRec() { if (!cap) return; const c = cap; c.rec.cancel(); }
  function startTyping() { cancelRec(); typing = true; heardVia = null; result = null; drawResult(); setState('idle'); setStatus(''); setHint(''); drawHeard(); }

  holdMic(orb, {
    onStart: begin,
    onDrag: (back, up) => { body.style.setProperty('--up', up.toFixed(2)); body.style.setProperty('--back', back.toFixed(2)); },
    onLock: () => { if (!cap) return; locked = true; body.classList.remove('holding'); body.classList.add('locked'); setHint(t('voice.lockedHint')); },
    onRelease: (ms) => { if (!cap) return; if (ms < 600) { cancelRec(); setHint(t('voice.holdLonger')); } else sendRec(); },
    onCancel: () => cancelRec(),
    onTap: () => {
      if (locked && cap) { sendRec(); return; }
      if (busy) return;
      orb.classList.remove('nudge'); void orb.offsetWidth; orb.classList.add('nudge');
      setHint(t('voice.holdToTalk'));
    }
  });

  function openIn(how) {
    const it = itemOf(); if (!it) return;
    cancelRec(); sheet.close();
    if (how === 'start') launch(it);
    else if (how === 'save') { store.saveItem(it); toast(t('common.saved')); go(it.kind === 'hiit' ? '#/hiit' : '#/'); }
    else { pendingDraft = it; go(it.kind === 'hiit' ? '#/hiit/new' : '#/program/new'); }
  }

  let sheet = null;
  sheet = openSheet({ title: '', tall: true, body, foot: [footBtns.edit, footBtns.save, footBtns.start], onClose: () => cancelRec() });
  sheet.dlg.classList.add('voice-sheet');
  drawResult();
  if (capture) {
    // Aus der Tab-Leiste: Aufnahme ist fertig, jetzt mitschreiben und verstehen
    adopt(capture);
    if (given) { cap = null; text = given; run(); } else { setState('thinking'); setStatus(t('voice.transcribing')); }
  } else if (!assistant.canListen()) { startTyping(); setStatus(t('voice.noSpeech')); }
  else { setState('idle'); setStatus(''); setHint(t('voice.holdToTalk')); }
}

/* =============== Editor: Judo-Programm =============== */

function topBar(title, backHash = '#/', action = null) {
  return h('header', { class: 'top-bar' }, h('button', { type: 'button', class: 'icon-btn flat', 'aria-label': t('common.back'), onclick: () => go(backHash) }, icon('back', 'flip')), h('h1', {}, title), action);
}

// Zahnrad oben in der Ecke des Editors: öffnet die selten gebrauchten Einstellungen in einem Fenster
function settingsBtn(build) {
  return iconBtn('gear', t('pe.moreOpts'), () => {
    const sheet = openSheet({ title: t('pe.moreOpts'), body: build(), foot: [h('button', { class: 'btn primary', type: 'button', onclick: () => sheet.close() }, icon('check'), t('common.ok'))] });
  });
}

function stickyBar(sumEl, actions) {
  return h('div', { class: 'sticky-bar' }, sumEl, h('div', { class: 'btn-row' }, actions));
}

// Karte per Zeiger ziehen: der Griff ist links, beim Ziehen rücken die anderen Blöcke zur Seite
function startDrag(e, card, from, list, arr, after) {
  e.preventDefault();
  const handle = e.currentTarget;
  try { handle.setPointerCapture(e.pointerId); } catch { /* synthetischer Zeiger */ }
  const cards = [...list.children];
  const rects = cards.map((c) => c.getBoundingClientRect());
  const gap = cards.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 0;
  const size = rects[from].height + gap;
  const startY = e.clientY; const startScroll = window.scrollY;
  let to = from; let y = startY;
  card.classList.add('dragging');
  const place = () => {
    const dy = y - startY + (window.scrollY - startScroll);
    card.style.transform = `translateY(${dy}px)`;
    const center = rects[from].top + rects[from].height / 2 + dy;
    to = from;
    cards.forEach((_, i) => { if (i < from && center < rects[i].top + rects[i].height / 2) to = Math.min(to, i); if (i > from && center > rects[i].top + rects[i].height / 2) to = Math.max(to, i); });
    cards.forEach((c, i) => {
      if (i === from) return;
      c.style.transform = (from < to && i > from && i <= to) ? `translateY(${-size}px)` : (to < from && i >= to && i < from) ? `translateY(${size}px)` : '';
    });
  };
  const edge = setInterval(() => {
    const step = y < 90 ? -12 : y > window.innerHeight - 150 ? 12 : 0;
    if (step) { window.scrollBy(0, step); place(); }
  }, 16);
  const move = (ev) => { y = ev.clientY; place(); };
  const end = (ev) => {
    clearInterval(edge);
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    if (ev.type !== 'pointercancel' && to !== from) { const [b] = arr.splice(from, 1); arr.splice(to, 0, b); }
    after();
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}


// Karte mit Standardzeiten: je Zeile ein Zeitfeld und darunter Schnellwerte zum Antippen
function quickCard(rows) {
  const box = h('div', { class: 'card' });
  const draw = () => fill(box, rows.map((r) => {
    const chips = h('div', { class: 'chips' }, r.quick.map((sec) =>
      h('button', { type: 'button', class: 'chip' + (r.get() === sec ? ' on' : ''), 'data-sec': sec, onclick: () => { r.set(sec); draw(); } }, fmtDur(sec))));
    return h('div', { class: 'def-row' },
      row(r.label, durationField({ value: r.get(), min: 1, quick: r.quick, label: r.label,
        onChange: (v) => { r.set(v); chips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', +c.dataset.sec === v)); } }), r.hint),
      chips);
  }));
  draw();
  return box;
}

export function programEditor(id) {
  const existing = id !== 'new' ? store.getItem(id) : null;
  const draft = existing ? null : takeDraft('program');
  const d = existing ? mergeProgram(existing) : mergeProgram(draft || store.newProgram());
  d.id = existing ? existing.id : store.newProgram().id;
  d.nameKey = existing ? existing.nameKey : null;
  d.name = existing ? store.itemName(existing) : (draft?.name || '');
  const shown = d.name;
  const list = h('div', { class: 'blocks' });
  const sumEl = h('div', { class: 'sumline' });

  const updateSummary = () => {
    const tot = programTotals(d);
    fill(sumEl, h('div', {}, h('small', {}, t('pe.total')), h('b', {}, humanDur(tot.seconds))),
      h('div', {}, h('small', {}, t('pe.work')), h('b', {}, humanDur(tot.workSeconds))));
  };

  const move = (i, delta) => { const j = i + delta; if (j < 0 || j >= d.blocks.length) return; [d.blocks[i], d.blocks[j]] = [d.blocks[j], d.blocks[i]]; drawBlocks(); list.children[j]?.querySelector('.grip')?.focus(); };

  const drawBlocks = () => {
    fill(list, d.blocks.map((b, i) => {
      const pause = b.kind === 'pause';
      const grip = h('button', { type: 'button', class: 'grip', 'aria-label': t('aria.drag'), title: t('aria.drag'),
        onkeydown: (e) => { if (e.key === 'ArrowUp') { e.preventDefault(); move(i, -1); } else if (e.key === 'ArrowDown') { e.preventDefault(); move(i, 1); } } }, icon('grip'));
      const card = h('div', { class: `card blk blk-${b.kind}` });
      grip.addEventListener('pointerdown', (e) => startDrag(e, card, i, list, d.blocks, () => { drawBlocks(); updateSummary(); }));
      // Bekannte Judo-Begriffe werden beim Tippen vorgeschlagen und färben den Block (Randori rot, Übung gold)
      const sugg = h('div', { class: 'chips sugg', hidden: true });
      const setKind = () => { const k = kindOf(b.name); if (k && k !== b.kind) { b.kind = k; card.className = `card blk blk-${k}`; } };
      const pick = (n) => { b.name = n; nameEl.value = n; setKind(); sugg.hidden = true; nameEl.blur(); };
      const showSugg = () => {
        const names = suggest(b.name);
        sugg.hidden = !names.length;
        fill(sugg, names.map((n) => h('button', { type: 'button', class: 'chip', onpointerdown: (e) => e.preventDefault(), onclick: () => pick(n) }, n)));
      };
      const nameEl = pause
        ? h('span', { class: 'blk-title' }, t('blk.pause'))
        : h('input', { type: 'text', class: 'name-input', value: b.name, maxlength: 30, placeholder: t('blk.exercisePh'), 'aria-label': t('blk.name'), autocomplete: 'off', autocapitalize: 'words', enterkeyhint: 'done',
          oninput: (e) => { b.name = e.target.value; setKind(); showSugg(); },
          onfocus: showSugg,
          onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
          onblur: () => { setTimeout(() => { sugg.hidden = true; }, 160); const tidy = tidyName(b.name); if (tidy !== b.name) { b.name = tidy; nameEl.value = tidy; } } });
      const tools = [
        iconBtn('dup', t('common.duplicate'), () => { d.blocks.splice(i + 1, 0, { ...b, id: newBlockId() }); drawBlocks(); updateSummary(); }, 'sm'),
        iconBtn('trash', t('common.remove'), () => { d.blocks.splice(i, 1); drawBlocks(); updateSummary(); }, 'sm danger')];
      const timeEl = durationField({ value: b.dur || 60, min: 1, quick: QUICK_DURS[pause ? 'pause' : 'randori'], label: t('pe.duration'), onChange: (v) => { b.dur = v; updateSummary(); } });
      card.append(h('div', { class: 'blk-head' }, grip, nameEl), pause ? '' : sugg, h('div', { class: 'blk-row' }, timeEl, h('div', { class: 'tools' }, tools)));
      return card;
    }));
  };

  const add = (kind) => {
    d.blocks.push({ id: newBlockId(), kind, name: kind === 'randori' ? 'Randori' : '', dur: d.defaults[kind] });
    drawBlocks(); updateSummary();
    list.lastElementChild?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (kind === 'exercise') list.lastElementChild?.querySelector('.name-input')?.focus({ preventScroll: true });
  };

  // Standarddauer für Randori und Pause: gilt für neue Blöcke und setzt alle vorhandenen Blöcke dieser Art um
  const applyDefault = (kind, v) => { d.defaults[kind] = v; d.blocks.forEach((b) => { if (b.kind === kind) b.dur = v; }); drawBlocks(); updateSummary(); };
  const moreSettings = () => [
    h('div', { class: 'card' },
      row(t('pe.start'), durationField({ value: d.start, min: 0, fixedStep: 1, quick: [3, 5, 10, 15, 20, 30], label: t('pe.start'), onChange: (v) => { d.start = v; updateSummary(); } }), t('pe.startHint')),
      row(t('pe.cooldown'), durationField({ value: d.cooldown, min: 0, quick: [30, 60, 120, 180, 300], label: t('pe.cooldown'), onChange: (v) => { d.cooldown = v; updateSummary(); } }))),
    h('h3', { class: 'sec-title' }, t('pe.defaults')),
    h('p', { class: 'muted hint' }, t('pe.defaultsHint')),
    quickCard([
      { label: t('pe.def.randori'), hint: t('pe.def.randoriHint'), get: () => d.defaults.randori, quick: QUICK_DURS.randori, set: (v) => applyDefault('randori', v) },
      { label: t('pe.def.pause'), hint: t('pe.def.pauseHint'), get: () => d.defaults.pause, quick: QUICK_DURS.pause, set: (v) => applyDefault('pause', v) }])];

  // Wiederholen steht direkt unter dem Ablauf; die Pause dazwischen erscheint erst ab zwei Durchgängen
  const repeatBox = h('div', { class: 'card' });
  const drawRepeat = () => fill(repeatBox,
    row(t('pe.repeat'), counter({ value: d.repeat, min: 1, max: 99, unit: '×', quick: [1, 2, 3, 4, 5, 6, 8, 10], label: t('pe.repeat'),
      onChange: (v) => { const was = d.repeat > 1; d.repeat = v; updateSummary(); if ((v > 1) !== was) drawRepeat(); } }), t('pe.repeatHint')),
    d.repeat > 1 ? row(t('pe.repeatPause'), durationField({ value: d.repeatPause, min: 0, quick: [0, 15, 30, 60, 90, 120], label: t('pe.repeatPause'), onChange: (v) => { d.repeatPause = v; updateSummary(); } })) : null);

  // Ohne Namen bekommt das Programm einen Namen aus seinem Inhalt
  const build = () => {
    d.blocks.forEach((b) => { if (b.kind !== 'pause') b.name = tidyName(b.name) || (b.kind === 'randori' ? 'Randori' : ''); });
    const c = mergeProgram(d);
    if (validateProgram(c).length) { toast(t('err.invalid')); return null; }
    const out = { ...c, id: d.id, kind: 'program' };
    const typed = d.name.trim();
    out.nameKey = d.nameKey && typed === shown ? d.nameKey : null;
    out.name = out.nameKey ? '' : (typed || autoName(out));
    return out;
  };
  const save = () => { const out = build(); if (out) store.saveItem(out); return out; };
  // Neues Programm: Start läuft ohne Speichern. Gespeicherte Programme werden wie bisher mit gespeichert.
  const startNow = () => { const it = existing ? save() : build(); if (it) launch(it); };

  drawBlocks(); drawRepeat(); updateSummary();
  return h('div', { class: 'page editor' },
    topBar(existing ? t('pe.edit') : t('pe.new'), '#/', h('div', { class: 'bar-actions' }, existing ? null : iconBtn('mic', t('voice.title'), () => voiceSheet('judo')), settingsBtn(moreSettings))),
    existing ? null : h('p', { class: 'muted hint quick-hint' }, t('pe.quickHint')),
    h('label', { class: 'field' }, h('span', {}, t('pe.nameOpt')), h('input', { type: 'text', value: d.name, maxlength: 40, placeholder: t('pe.namePh'), oninput: (e) => { d.name = e.target.value; } })),
    h('h3', { class: 'sec-title' }, t('pe.sequence')),
    list,
    h('div', { class: 'add-row' },
      h('button', { type: 'button', class: 'btn add k-randori', onclick: () => add('randori') }, icon('plus'), t('blk.randori')),
      h('button', { type: 'button', class: 'btn add k-exercise', onclick: () => add('exercise') }, icon('plus'), t('blk.exercise')),
      h('button', { type: 'button', class: 'btn add', onclick: () => add('pause') }, icon('plus'), t('blk.pause'))),
    repeatBox,
    existing ? h('button', { type: 'button', class: 'btn danger ghost', onclick: async () => { if (await confirmDialog(t('common.deleteConfirm', { name: store.itemName(existing) }))) { store.removeItem(existing.id); go('#/'); } } }, icon('trash'), t('common.delete')) : null,
    h('div', { class: 'spacer' }),
    stickyBar(sumEl, [
      h('button', { type: 'button', class: 'btn', onclick: () => { if (save()) { toast(t('common.saved')); go('#/'); } } }, icon('check'), t('common.save')),
      h('button', { type: 'button', class: 'btn primary', onclick: startNow }, icon('play'), t('common.start'))]));
}

/* =============== Editor: HIIT =============== */

export function hiitEditor(id) {
  const existing = id !== 'new' ? store.getItem(id) : null;
  const draft = existing ? null : takeDraft('hiit');
  const d = mergeIntervalConfig(existing || draft || store.newHiit());
  d.id = existing ? existing.id : store.newHiit().id;
  d.nameKey = existing ? existing.nameKey : null;
  d.name = existing ? store.itemName(existing) : (draft?.name || '');
  const shown = d.name;
  const exBox = h('div', { class: 'steps' });
  const countBox = h('div', {});
  const sumEl = h('div', { class: 'sumline' });

  const updateSummary = () => {
    const ph = buildPhases(mergeIntervalConfig(d));
    fill(sumEl, h('div', {}, h('small', {}, t('pe.total')), h('b', {}, humanDur(totalSeconds(ph)))),
      h('div', {}, h('small', {}, t('pe.work')), h('b', {}, humanDur(workSeconds(ph)))));
  };
  const newEx = () => ({ name: '', work: d.defaults.work, rest: d.defaults.rest });
  const drawCount = () => fill(countBox, row(t('he.count'), counter({ value: d.exercises.length, min: 1, max: 99, unit: '×', label: t('he.count'), quick: [4, 6, 8, 10, 12, 15, 20], onChange: (n) => {
    while (d.exercises.length < n) d.exercises.push(newEx());
    while (d.exercises.length > n) d.exercises.pop();
    drawEx(); updateSummary();
  } })));
  const swap = (i, j) => { if (j < 0 || j >= d.exercises.length) return; [d.exercises[i], d.exercises[j]] = [d.exercises[j], d.exercises[i]]; drawEx(); exBox.children[j]?.querySelector('.grip')?.focus(); };
  const drawEx = () => {
    fill(exBox, d.exercises.map((e, i) => {
      const last = i === d.exercises.length - 1;
      const grip = h('button', { type: 'button', class: 'grip', 'aria-label': t('aria.drag'), title: t('aria.drag'),
        onkeydown: (ev) => { if (ev.key === 'ArrowUp') { ev.preventDefault(); swap(i, i - 1); } else if (ev.key === 'ArrowDown') { ev.preventDefault(); swap(i, i + 1); } } }, icon('grip'));
      const card = h('div', { class: 'card step blk blk-exercise' });
      grip.addEventListener('pointerdown', (ev) => startDrag(ev, card, i, exBox, d.exercises, () => { drawEx(); updateSummary(); }));
      card.append(
        h('div', { class: 'blk-head' }, grip,
          h('span', { class: 'step-n' }, i + 1),
          h('input', { type: 'text', class: 'name-input', value: e.name, maxlength: 30, placeholder: t('he.exercise', { n: i + 1 }), 'aria-label': t('he.exName'), oninput: (ev) => { e.name = ev.target.value; } })),
        h('div', { class: 'step-grid' },
          h('div', { class: 'fld' }, h('label', {}, t('he.work')), durationField({ value: e.work, min: 1, quick: QUICK_DURS.work, label: t('he.work'), onChange: (v) => { e.work = v; updateSummary(); } })),
          last ? h('div', { class: 'fld muted small' }, t('he.lastRest')) : h('div', { class: 'fld' }, h('label', {}, t('he.rest')), durationField({ value: e.rest, min: 0, quick: QUICK_DURS.rest, label: t('he.rest'), onChange: (v) => { e.rest = v; updateSummary(); } }))),
        h('div', { class: 'tools ex-tools' },
          iconBtn('dup', t('common.duplicate'), () => { d.exercises.splice(i + 1, 0, { ...e }); drawEx(); drawCount(); updateSummary(); }, 'sm'),
          iconBtn('trash', t('common.remove'), () => { if (d.exercises.length > 1) { d.exercises.splice(i, 1); drawEx(); drawCount(); updateSummary(); } else toast(t('he.minEx')); }, 'sm danger')));
      return card;
    }));
  };
  // Zeiten für alle Übungen auf einmal: gilt für neue Übungen und setzt alle vorhandenen um
  const applyDefault = (key, v) => { d.defaults[key] = v; d.exercises.forEach((e) => { e[key] = v; }); drawEx(); updateSummary(); };
  // Set-Pause erscheint erst ab zwei Sets
  const setsBox = h('div', {});
  const drawSets = () => fill(setsBox,
    row(t('he.sets'), counter({ value: d.sets, min: 1, max: 99, unit: '×', quick: [1, 2, 3, 4, 5, 6], label: t('he.sets'),
      onChange: (v) => { const was = d.sets > 1; d.sets = v; updateSummary(); if ((v > 1) !== was) drawSets(); } }), t('he.setsHint')),
    d.sets > 1 ? row(t('he.setRest'), durationField({ value: d.setRest, min: 0, quick: [30, 45, 60, 90, 120, 180], label: t('he.setRest'), onChange: (v) => { d.setRest = v; updateSummary(); } }), t('he.setRestHint')) : null);
  // Die Einzelliste ist zugeklappt, solange alle Übungen gleich sind und keinen Namen haben
  const custom = d.exercises.some((e, i) => e.name || e.work !== d.defaults.work || (i < d.exercises.length - 1 && e.rest !== d.defaults.rest));

  const moreSettings = () => h('div', { class: 'card' },
    row(t('pe.start'), durationField({ value: d.start, min: 0, fixedStep: 1, quick: [3, 5, 10, 15, 20, 30], label: t('pe.start'), onChange: (v) => { d.start = v; updateSummary(); } }), t('pe.startHint')),
    row(t('pe.cooldown'), durationField({ value: d.cooldown, min: 0, quick: [30, 60, 120, 180, 300], label: t('pe.cooldown'), onChange: (v) => { d.cooldown = v; updateSummary(); } })));

  const build = () => {
    const c = mergeIntervalConfig(d);
    if (validateIntervalConfig(c).length) { toast(t('err.invalid')); return null; }
    const out = { ...c, id: d.id, kind: 'hiit' };
    const typed = d.name.trim();
    out.nameKey = d.nameKey && typed === shown ? d.nameKey : null;
    out.name = out.nameKey ? '' : (typed || autoName(out));
    return out;
  };
  const save = () => { const out = build(); if (out) store.saveItem(out); return out; };
  const startNow = () => { const it = existing ? save() : build(); if (it) launch(it); };
  drawEx(); drawCount(); drawSets(); updateSummary();
  return h('div', { class: 'page editor' },
    topBar(existing ? t('he.edit') : t('he.new'), '#/hiit', h('div', { class: 'bar-actions' }, existing ? null : iconBtn('mic', t('voice.title'), () => voiceSheet('hiit')), settingsBtn(moreSettings))),
    existing ? null : h('p', { class: 'muted hint quick-hint' }, t('pe.quickHint')),
    h('label', { class: 'field' }, h('span', {}, t('pe.nameOpt')), h('input', { type: 'text', value: d.name, maxlength: 40, placeholder: t('he.namePh'), oninput: (e) => { d.name = e.target.value; } })),
    h('h3', { class: 'sec-title' }, t('he.structure')),
    h('div', { class: 'card' },
      countBox,
      row(t('he.def.work'), durationField({ value: d.defaults.work, min: 1, quick: QUICK_DURS.work, label: t('he.def.work'), onChange: (v) => applyDefault('work', v) }), t('he.def.workHint')),
      row(t('he.restBetween'), durationField({ value: d.defaults.rest, min: 0, quick: QUICK_DURS.rest, label: t('he.restBetween'), onChange: (v) => applyDefault('rest', v) })),
      setsBox),
    h('details', { class: 'more', ...(custom ? { open: true } : {}) }, h('summary', {}, icon('edit'), h('span', {}, t('he.single')), icon('down', 'chev')),
      h('p', { class: 'muted hint' }, t('he.listHint')),
      exBox),
    existing ? h('button', { type: 'button', class: 'btn danger ghost', onclick: async () => { if (await confirmDialog(t('common.deleteConfirm', { name: store.itemName(existing) }))) { store.removeItem(existing.id); go('#/hiit'); } } }, icon('trash'), t('common.delete')) : null,
    h('div', { class: 'spacer' }),
    stickyBar(sumEl, [
      h('button', { type: 'button', class: 'btn', onclick: () => { if (save()) { toast(t('common.saved')); go('#/hiit'); } } }, icon('check'), t('common.save')),
      h('button', { type: 'button', class: 'btn primary', onclick: startNow }, icon('play'), t('common.start'))]));
}

/* =============== Lauf-Bildschirm =============== */

const backHash = () => (sess.session.item?.kind === 'hiit' ? '#/hiit' : '#/');
const RING_LEN = 2 * Math.PI * 46;
const PHASE_CLASS = { start: 'warm', warmup: 'warm', work: 'work', rest: 'rest', extra: 'rest', setrest: 'rest', cooldown: 'warm' };

export function runView() {
  const r = sess.session.runner;
  if (!r) { go('#/'); return h('div'); }
  const el = {
    root: h('div', { class: 'run' }),
    phase: h('div', { class: 'run-phase' }), label: h('div', { class: 'run-label' }), clock: h('div', { class: 'run-clock', role: 'timer' }),
    meta: h('div', { class: 'run-meta' }), bar: h('i'), next: h('div', { class: 'run-next' }),
    dots: h('div', { class: 'run-dots', 'aria-hidden': 'true' }),
    ring: (() => {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('class', 'ring-svg'); svg.setAttribute('aria-hidden', 'true');
      const mk = (cls) => { const c = document.createElementNS(ns, 'circle'); c.setAttribute('cx', 50); c.setAttribute('cy', 50); c.setAttribute('r', 46); c.setAttribute('class', cls); svg.append(c); return c; };
      mk('ring-track'); const prog = mk('ring-prog'); prog.setAttribute('stroke-dasharray', RING_LEN); prog.setAttribute('stroke-dashoffset', RING_LEN);
      return { svg, prog };
    })(),
    tTotal: h('b', {}), tPlanned: h('b', {}),
    pauseBtn: h('button', { type: 'button', class: 'rbtn main' }), skipBtn: h('button', { type: 'button', class: 'rbtn' }), prevBtn: h('button', { type: 'button', class: 'rbtn' })
  };
  el.prevBtn.append(icon('prev', 'flip')); el.prevBtn.setAttribute('aria-label', t('run.prev')); el.prevBtn.onclick = () => sess.previous();
  el.skipBtn.append(icon('next', 'flip')); el.skipBtn.setAttribute('aria-label', t('run.next')); el.skipBtn.onclick = () => sess.skip();
  el.pauseBtn.onclick = () => sess.toggle();

  const describeNext = () => {
    const nx = r.phases[r.i + 1];
    if (!nx) return t('run.last');
    const name = nx.type === 'work' ? (nx.label || t('phase.work')) : t('phase.' + nx.type) + (nx.label ? ` → ${nx.label}` : '');
    return `${t('run.upNext')}: ${name} · ${fmtDur(nx.dur)}`;
  };

  // Leuchtende Punkte: ein großer Punkt je Übung/Randori, ein kleiner je Pause.
  // Erledigt = gefüllt, aktuell = leuchtet, kommend = Umriss
  let dotKey = '';
  const isDotPhase = (p) => p.type === 'work' || p.type === 'rest' || p.type === 'extra' || p.type === 'setrest';
  const drawDots = (rr, s) => {
    const idx = rr.phases.map((p, i) => (isDotPhase(p) ? i : -1)).filter((i) => i >= 0);
    const workCount = idx.filter((i) => rr.phases[i].type === 'work').length;
    const key = idx.map((i) => i + rr.phases[i].type[0]).join(',');
    if (key !== dotKey) {
      dotKey = key;
      fill(el.dots, idx.map((i) => h('i', { 'data-i': i, 'data-k': rr.phases[i].type === 'work' ? 'w' : 'p' })));
      el.dots.classList.toggle('many', idx.length > 24);
      el.dots.hidden = workCount < 2;
    }
    const nextIdx = idx.find((i) => i > rr.i);   // der nächste Punkt nach dem aktuellen
    el.dots.querySelectorAll('i').forEach((d) => {
      const i = +d.dataset.i; const isCur = i === rr.i && s.state !== 'finished';
      const kind = d.dataset.k === 'p' ? ' pause' : '';
      d.className = (s.state === 'finished' || i < rr.i ? 'done' : isCur ? 'cur' : i === nextIdx ? 'next' : '') + kind;
    });
  };

  const update = () => {
    const rr = sess.session.runner;
    if (!rr) return;
    const s = rr.snapshot();
    const ph = s.phase;
    el.root.className = `run ph-${PHASE_CLASS[ph.type] || 'work'} st-${s.state}`;
    el.phase.textContent = s.state === 'finished' ? t('run.finished') : s.state === 'ready' ? t('run.ready') : s.state === 'paused' ? `${t('run.paused')} · ${t('phase.' + ph.type)}` : t('phase.' + ph.type);
    const lbl = ph.type === 'work' ? ph.label : (ph.label ? `${t('run.upNext')}: ${ph.label}` : '');
    el.label.textContent = s.state === 'finished' ? store.itemName(sess.session.item) : lbl;
    el.clock.textContent = s.state === 'finished' ? '00:00' : formatClock(s.phaseRemainingMs);
    el.clock.classList.toggle('long', el.clock.textContent.length > 5);
    const frac = s.state === 'finished' ? 1 : Math.min(1, s.phaseElapsedMs / Math.max(1, s.phaseMs));
    el.ring.prog.setAttribute('stroke-dashoffset', String(RING_LEN * (1 - frac)));
    drawDots(rr, s);
    const metas = [];
    if (ph.type === 'work' && ph.finalWork && s.state !== 'finished') metas.push(t('run.lastOne'));
    if (ph.steps > 0 && ph.step >= 0) metas.push(t('run.step', { a: ph.step + 1, b: ph.steps }));
    if (ph.sets > 1) metas.push(t('run.set', { a: ph.set, b: ph.sets }));
    if (ph.exCount > 1 && ph.exIdx >= 0) metas.push(t('run.exercise', { a: ph.exIdx + 1, b: ph.exCount }));
    if (ph.rounds > 1 && ph.round > 0) metas.push(t(ph.sets ? 'run.round' : 'run.repeat', { a: ph.round, b: ph.rounds }));
    if (ph.reps > 1 && ph.rep > 0) metas.push(t('run.rep', { a: ph.rep, b: ph.reps }));
    el.meta.textContent = metas.join('  ·  ');
    el.bar.style.width = `${Math.round(s.progress * 100)}%`;
    el.next.textContent = s.state === 'finished' ? t('run.cheer') : describeNext();
    el.tTotal.textContent = formatClock(s.totalRemainingMs);
    el.tPlanned.textContent = formatClock(s.plannedMs);
    const playing = s.state === 'running';
    fill(el.pauseBtn, icon(s.state === 'finished' ? 'repeat' : playing ? 'pause' : 'play'));
    el.pauseBtn.setAttribute('aria-label', s.state === 'finished' ? t('run.again') : playing ? t('run.pause') : t('run.resume'));
    el.pauseBtn.onclick = () => (s.state === 'finished' ? sess.restart() : sess.toggle());
    el.skipBtn.disabled = s.state === 'finished'; el.prevBtn.disabled = s.state === 'finished';
  };

  const askStop = async () => {
    const live = sess.isLive();
    if (live) { const wasRunning = r.state === 'running'; if (wasRunning) sess.pause(); const ok = await confirmDialog(t('run.stopText'), { ok: t('run.stop'), title: t('run.stopTitle') }); if (!ok) { if (wasRunning) sess.resume(); return; } }
    const back = backHash();
    sess.stopSession(true); go(back);
  };
  const fs = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); };

  fill(el.root,
    h('header', { class: 'run-top' },
      iconBtn('close', t('run.stop'), askStop, 'flat'),
      h('div', { class: 'run-title' }, store.itemName(sess.session.item)),
      h('div', { class: 'run-top-r' }, iconBtn('replay', t('run.restartPhase'), () => sess.restartPhase(), 'flat'), iconBtn('expand', t('run.fullscreen'), fs, 'flat'), iconBtn('down', t('run.minimize'), () => go(backHash()), 'flat'))),
    h('div', { class: 'run-bar' }, el.bar),
    h('div', { class: 'run-main', onclick: () => sess.toggle() }, el.phase, el.label, h('div', { class: 'ring' }, el.ring.svg, el.clock), el.meta, el.dots, el.next),
    h('div', { class: 'run-side' },
      h('div', { class: 'stats' },
        h('div', {}, h('small', {}, t('run.remaining')), el.tTotal),
        h('div', {}, h('small', {}, t('run.duration')), el.tPlanned)),
      h('div', { class: 'run-controls' }, el.prevBtn, el.pauseBtn, el.skipBtn)));
  update();
  const off = sess.onSession((type) => { if (type === 'stop') return; update(); });
  el.root.__cleanup = off;
  return el.root;
}

/* =============== Verlauf =============== */

export function historyView() {
  const list = store.history().slice().reverse();
  return h('div', { class: 'page' },
    topBar(t('hist.title')),
    list.length ? list.map((e) => {
      const d = new Date(e.t);
      return h('div', { class: 'card hist' },
        h('div', { class: 'hist-top' }, h('b', {}, e.name), h('small', {}, d.toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' }))),
        h('div', { class: 'hist-grid' },
          h('div', {}, h('small', {}, t('run.planned')), h('b', {}, fmtDur(e.plannedSec))),
          h('div', {}, h('small', {}, t('run.active')), h('b', {}, fmtDur(e.activeSec))),
          h('div', {}, h('small', {}, t('run.paused')), h('b', {}, fmtDur(e.pausedSec || 0))),
          h('div', {}, h('small', {}, t('hist.status')), h('b', {}, e.completed ? t('hist.done') : t('hist.stopped')))));
    }) : h('div', { class: 'empty' }, icon('history'), h('p', {}, t('hist.empty'))),
    list.length ? h('button', { type: 'button', class: 'btn danger ghost', onclick: async () => { if (await confirmDialog(t('hist.clearConfirm'))) store.clearHistory(); } }, icon('trash'), t('hist.clear')) : null);
}

/* =============== Optionen =============== */

function download(name, text) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function settingsView() {
  const S = store.settings();
  const set = (p) => store.updateSettings(p);
  const importer = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const n = store.importData(await f.text()); toast(t('data.imported', { n })); } catch (err) { toast(tm(err.message) || t('data.invalid')); }
    e.target.value = '';
  } });
  const sel = (value, options, onPick, label) => h('select', { 'aria-label': label, onchange: (e) => onPick(e.target.value) },
    options.map(([k, l]) => h('option', { value: k, ...(k === value ? { selected: true } : {}) }, l)));
  // Auswahl eines Tons mit sofortiger Vorschau
  const soundRow = (label, key, ids, hint) => row(label, sel(S[key], ids.map((id) => [id, t('snd.' + id)]), (v) => { set({ [key]: v }); audio.previewSound(v, 1.4); }, label), hint);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;

  return h('div', { class: 'page' },
    topBar(t('set.title')),
    h('h3', { class: 'sec-title' }, t('set.sound')),
    h('div', { class: 'card' },
      row(t('set.soundOn'), toggle(S.sound, (v) => set({ sound: v }), t('set.soundOn'))),
      row(t('set.volume'), h('input', { type: 'range', class: 'vol', min: 0.2, max: 1, step: 0.05, value: S.volume, 'aria-label': t('set.volume'),
        oninput: (e) => { store.settings().volume = +e.target.value; }, onchange: (e) => { set({ volume: +e.target.value }); audio.unlock(); audio.previewSound('beep2'); } })),
      row(t('set.countdown'), toggle(S.countdown, (v) => set({ countdown: v }), t('set.countdown')), t('set.countdownHint')),
      S.countdown ? h('div', { class: 'chips' }, [10, 5, 3, 2, 1].map((n) =>
        h('button', { type: 'button', class: 'chip' + (S.countdownList.includes(n) ? ' on' : ''), onclick: () => set({ countdownList: S.countdownList.includes(n) ? S.countdownList.filter((x) => x !== n) : [...S.countdownList, n].sort((a, b) => b - a) }) }, `${n} s`))) : null,
      row(t('set.applause'), toggle(S.applause, (v) => { set({ applause: v }); if (v) audio.previewSound('applause'); }, t('set.applause')), t('set.applauseHint')),
      row(t('set.vibrate'), toggle(S.vibrate, (v) => set({ vibrate: v }), t('set.vibrate')), t('set.vibrateHint'))),

    h('h3', { class: 'sec-title' }, t('set.judoSounds')),
    h('p', { class: 'muted hint' }, t('set.judoSoundsHint')),
    h('div', { class: 'card' },
      row(t('set.voice'), sel(S.voiceStyle, [['jp', t('set.voiceJp')], ['app', t('set.voiceApp')], ['off', t('set.voiceOff')]], (v) => { set({ voiceStyle: v }); audio.previewVoice(); }, t('set.voice')), t('set.voiceHint')),
      row(t('set.sayNames'), toggle(S.sayNames, (v) => set({ sayNames: v }), t('set.sayNames')), t('set.sayNamesHint')),
      soundRow(t('set.judoStart'), 'judoStart', audio.SOUND_IDS, t('set.judoStartHint')),
      soundRow(t('set.judoEnd'), 'bell', audio.SOUND_IDS, t('set.judoEndHint')),
      row(t('set.endOrder'), sel(S.endOrder, [['voice-bell', t('set.orderVoiceBell')], ['bell-voice', t('set.orderBellVoice')], ['bell', t('set.orderBell')], ['voice', t('set.orderVoice')]], (v) => set({ endOrder: v }), t('set.endOrder')), t('set.endOrderHint')),
      soundRow(t('set.countSound'), 'judoCount', audio.COUNT_IDS),
      soundRow(t('set.endCountSound'), 'judoEndCount', audio.END_COUNT_IDS, t('set.endCountHint')),
      h('div', { class: 'test-row' },
        h('button', { type: 'button', class: 'btn', onclick: () => audio.previewVoice('start') }, icon('volume'), t('set.testVoice')),
        h('button', { type: 'button', class: 'btn', onclick: () => audio.previewVoice('stop') }, icon('volume'), t('set.testMate')),
        h('button', { type: 'button', class: 'btn', onclick: () => audio.previewVoice('finish') }, icon('volume'), t('set.testFinish')))),

    h('h3', { class: 'sec-title' }, t('set.hiitSounds')),
    h('p', { class: 'muted hint' }, t('set.hiitSoundsHint')),
    h('div', { class: 'card' },
      soundRow(t('set.hiitStart'), 'hiitStart', audio.SOUND_IDS, t('set.hiitStartHint')),
      soundRow(t('set.hiitEnd'), 'hiitEnd', audio.SOUND_IDS, t('set.hiitEndHint')),
      soundRow(t('set.hiitFinish'), 'hiitFinish', audio.SOUND_IDS),
      soundRow(t('set.countSound'), 'hiitCount', audio.COUNT_IDS),
      soundRow(t('set.endCountSound'), 'hiitEndCount', audio.END_COUNT_IDS, t('set.endCountHint'))),
    h('h3', { class: 'sec-title' }, t('set.ai')),
    h('p', { class: 'muted hint' }, t(assistant.shared() ? 'set.aiShared' : 'set.aiHint')),
    h('div', { class: 'card' },
      row(t('set.voiceLang'), sel(S.voiceLang || 'auto', [['auto', t('set.voiceAuto')], ['de', 'Deutsch'], ['en', 'English'], ['ar', 'العربية']], (v) => set({ voiceLang: v }), t('set.voiceLang')), t('set.voiceLangHint'))),
    h('div', { class: 'card' }, (() => {
      const keyStatus = h('p', { class: 'muted small', role: 'status', style: 'margin:8px 0 0' }, S.groqKey ? t('set.keySaved') : '');
      const keyInput = h('input', { type: 'password', class: 'key-input', value: S.groqKey || '', placeholder: 'gsk_…', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('set.key') });
      const saveKey = async () => {
        const v = keyInput.value.trim();
        store.settings().groqKey = v;
        if (!v) { set({ groqKey: '' }); return; }
        keyStatus.textContent = t('set.keyChecking');
        const r = await assistant.checkKey();
        set({ groqKey: v });
        toast(r.ok ? t('set.keyOk') : tm(r.error));
      };
      return [
        h('label', { class: 'field', style: 'margin-bottom:8px' }, h('span', {}, t('set.key')), keyInput),
        h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn primary', onclick: saveKey }, icon('check'), t('set.keySave')),
          S.groqKey ? h('button', { type: 'button', class: 'btn danger ghost', onclick: () => set({ groqKey: '' }) }, icon('trash'), t('set.keyRemove')) : null),
        keyStatus,
        h('p', { class: 'muted small', style: 'margin:10px 0 0' }, t('set.keyHelp'))];
    })()),
    h('h3', { class: 'sec-title' }, t('set.screen')),
    h('div', { class: 'card' },
      row(t('set.keepAwake'), toggle(S.keepAwake, (v) => set({ keepAwake: v }), t('set.keepAwake')), t('set.keepAwakeHint')),
      row(t('set.keepAwakeAlways'), toggle(S.keepAwakeAlways, (v) => set({ keepAwakeAlways: v }), t('set.keepAwakeAlways')), t('wakeLock' in navigator ? 'set.keepAwakeAlwaysHint' : 'set.keepAwakeNo'))),
    h('h3', { class: 'sec-title' }, t('set.look')),
    h('div', { class: 'card' },
      row(t('set.lang'), sel(S.lang, [['auto', t('set.langAuto')], ...LANGS], (v) => set({ lang: v }), t('set.lang'))),
      row(t('set.theme'), seg([['dark', t('set.dark')], ['light', t('set.light')], ['auto', t('set.auto')]], S.theme, (k) => set({ theme: k }))),
      row(t('set.accent'), seg([['red', t('set.red')], ['gold', t('set.gold')]], S.accent, (k) => set({ accent: k })))),
    h('h3', { class: 'sec-title' }, t('set.data')),
    h('div', { class: 'card' },
      importer,
      h('p', { class: 'muted small', style: 'margin-top:0' }, t('set.dataInfo')),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn', onclick: () => download(`judo-timer-${new Date().toISOString().slice(0, 10)}.json`, store.exportData()) }, icon('download'), t('set.export')),
        h('button', { type: 'button', class: 'btn', onclick: () => importer.click() }, icon('upload'), t('set.import'))),
      h('button', { type: 'button', class: 'btn danger ghost', style: 'margin-top:10px', onclick: async () => { if (await confirmDialog(t('set.resetConfirm'), { ok: t('set.reset') })) { store.resetAll(); toast(t('set.resetDone')); } } }, icon('trash'), t('set.reset'))),
    !standalone ? h('div', { class: 'card' }, h('h2', {}, t('set.install')), h('p', { class: 'muted small', style: 'margin:0' }, t('set.installText'))) : null,
    h('p', { class: 'muted small center' }, `JUDO PRO TIMER · ${t('set.offline')}`),
    h('p', { class: 'muted small center' }, t('set.credits')));
}
