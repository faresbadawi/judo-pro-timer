// Einstieg: Daten laden, Darstellung anwenden, Seiten wechseln (Hash-Router), Service Worker.
import * as store from './store.js';
import { setLang, resolveLang, t } from './i18n.js';
import { fill, $ } from './ui.js';
import { homeView, programEditor, hiitEditor, runView, historyView, settingsView } from './views.js';
import { hasSession, syncWakeLock } from './session.js';

const ACCENT_COLOR = { red: '#d71f2f', gold: '#e8b923' };

function applyLook() {
  const S = store.settings();
  const root = document.documentElement;
  if (S.theme === 'auto') root.removeAttribute('data-theme'); else root.dataset.theme = S.theme;
  root.dataset.accent = S.accent;
  setLang(resolveLang(S.lang));
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = S.theme === 'light' ? '#f4f4f5' : '#0b0b0c';
}

let currentCleanup = null;
const homeTab = (kind, id) => (!kind ? 'judo' : kind === 'hiit' && !id ? 'hiit' : null);
const tabScroll = {};

// Judo <-> HIIT: nur den Inhalt austauschen, Leiste/Plus/Kopf bleiben stehen (kein Neuaufbau, kein Ruckeln)
function switchHomeTab(tab) {
  const app = $('app');
  const page = app.firstElementChild;
  const oldBody = page?.classList.contains('home') && page.querySelector(':scope > .home-body');
  if (!oldBody || oldBody.dataset.tab === tab) return false;
  tabScroll[oldBody.dataset.tab] = window.scrollY;
  const view = homeView(tab);
  const newBody = view.querySelector(':scope > .home-body');
  newBody.classList.add('swap-in');
  oldBody.replaceWith(newBody);
  page.querySelector(':scope > .fab')?.replaceWith(view.querySelector(':scope > .fab'));
  page.querySelectorAll('.tabbar .tab').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  window.scrollTo(0, tabScroll[tab] || 0);
  return true;
}

function route() {
  const [, kind, id] = (location.hash || '#/').split('/');
  const app = $('app');
  const tab = homeTab(kind, id);
  if (tab && !currentCleanup && switchHomeTab(tab)) return;
  currentCleanup?.(); currentCleanup = null;
  let view;
  if (kind === 'program') view = programEditor(id || 'new');
  else if (kind === 'hiit' && id) view = hiitEditor(id);
  else if (kind === 'hiit') view = homeView('hiit');
  else if (kind === 'run') view = hasSession() ? runView() : homeView('judo');
  else if (kind === 'history') view = historyView();
  else if (kind === 'settings') view = settingsView();
  else view = homeView('judo');
  if (kind === 'run' && !hasSession()) { location.replace('#/'); return; }
  document.body.classList.toggle('on-run', kind === 'run');
  fill(app, view);
  currentCleanup = view.__cleanup || null;
  window.scrollTo(0, tab ? (tabScroll[tab] || 0) : 0);
}

// Vollständig neu aufbauen (z. B. nach geänderten Daten), auch auf der Startseite
function rebuild() { const a = $('app'); a.replaceChildren(); route(); a.firstElementChild?.classList.add('no-anim'); }

async function init() {
  store.init();
  applyLook();
  store.onChange(() => {
    applyLook(); syncWakeLock();
    // Einstellungen/Daten haben sich geändert: aktuelle Seite neu aufbauen (nicht den laufenden Timer)
    if (!(location.hash || '').startsWith('#/run')) {
      const y = window.scrollY; rebuild(); window.scrollTo(0, y);
    }
  });
  window.addEventListener('hashchange', route);
  route();
  syncWakeLock();
  if ('serviceWorker' in navigator) {
    try {
      const had = !!navigator.serviceWorker.controller; let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!had || reloaded || hasSession()) return;
        reloaded = true; location.reload();
      });
      await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    } catch { /* ohne Service Worker (z. B. file://) läuft die App nur online */ }
  }
}
init();

// Kein Zoomen mit zwei Fingern (iOS Safari beachtet user-scalable=no nicht). Doppeltippen verhindert touch-action im CSS.
['gesturestart', 'gesturechange'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
