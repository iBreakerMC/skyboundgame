// Menus and screens as DOM: main menu, mission select, briefing, pause,
// settings, controls and the result card. State persists in localStorage.

import { DEFAULT_SETTINGS, KEY } from './config.js';
import { MISSION_LIST, getMission } from './missions.js';

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY.settings);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch { return { ...DEFAULT_SETTINGS }; }
}
export function saveSettings(s) {
  try { localStorage.setItem(KEY.settings, JSON.stringify(s)); } catch { /* storage may be blocked */ }
}
export function loadSave() {
  try {
    const raw = localStorage.getItem(KEY.save);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return { missions: {}, hours: 0 };
}
export function writeSave(data) {
  try { localStorage.setItem(KEY.save, JSON.stringify(data)); } catch { /* ignore */ }
}

const MEDAL_ORDER = ['none', 'bronze', 'silver', 'gold'];

export class UI {
  constructor({ onAction, settings, save }) {
    this.onAction = onAction;
    this.settings = settings;
    this.save = save;
    this.screens = new Map();
    for (const el of document.querySelectorAll('[data-screen]')) {
      this.screens.set(el.id.replace('screen-', ''), el);
    }
    this.current = null;
    this.history = [];
    this.el = {
      best: document.getElementById('menu-best'),
      medals: document.getElementById('menu-medals'),
      hours: document.getElementById('menu-hours'),
      route: document.getElementById('menu-route'),
      grid: document.getElementById('mission-grid'),
      fps: document.getElementById('menu-fps'),
      total: document.getElementById('missions-total'),
    };
    this.bind();
    this.buildMissions();
    this.syncSettings();
  }

  bind() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (btn) {
        const action = btn.dataset.action;
        this.onAction(action);
      }
    });
    document.addEventListener('mouseover', (e) => {
      const btn = e.target.closest('button');
      if (btn) this.onAction('hover');
    });

    for (const input of document.querySelectorAll('input[data-setting]')) {
      input.addEventListener('input', () => {
        const key = input.dataset.setting;
        const v = Number(input.value) / 100;
        this.settings[key] = v;
        const out = document.getElementById('out-' + key);
        if (out) out.textContent = Math.round(v * 100) + '%';
        if (key === 'hud') this.settings.hud = v;
        saveSettings(this.settings);
        this.onAction('setting-changed', key);
      });
    }
    for (const seg of document.querySelectorAll('.seg[data-setting]')) {
      for (const b of seg.querySelectorAll('button')) {
        b.addEventListener('click', () => {
          const key = seg.dataset.setting;
          const val = b.dataset.value;
          if (key === 'mouse' || key === 'invert' || key === 'assist') {
            this.settings[key] = val === 'on';
          } else {
            this.settings[key] = val;
          }
          saveSettings(this.settings);
          this.syncSettings();
          this.onAction('setting-changed', key);
        });
      }
    }
  }

  syncSettings() {
    const s = this.settings;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(Math.round(v * 100)); };
    set('set-volume', s.volume); set('set-engine', s.engine); set('set-hud', s.hud);
    const out = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
    out('out-volume', Math.round(s.volume * 100) + '%');
    out('out-engine', Math.round(s.engine * 100) + '%');
    out('out-hud', Math.round(s.hud * 100) + '%');
    out('out-mouse', s.mouse ? 'ON' : 'OFF');
    out('out-invert', s.invert ? 'ON' : 'OFF');
    out('out-quality', String(s.quality).toUpperCase());
    out('out-assist', s.assist ? 'ON' : 'OFF');
    for (const seg of document.querySelectorAll('.seg[data-setting]')) {
      const key = seg.dataset.setting;
      for (const b of seg.querySelectorAll('button')) {
        const val = b.dataset.value;
        const on = key === 'mouse' || key === 'invert' || key === 'assist'
          ? (this.settings[key] ? 'on' : 'off') === val
          : String(this.settings[key]) === val;
        b.classList.toggle('on', on);
      }
    }
  }

  buildMissions() {
    const grid = this.el.grid;
    if (!grid) return;
    grid.innerHTML = '';
    for (const m of MISSION_LIST) {
      const rec = this.save.missions[m.id];
      const card = document.createElement('div');
      card.className = 'mission-card';
      card.dataset.mission = m.id;
      const best = rec?.best ?? 0;
      const medals = [0, 1, 2].map(() => '').join('');
      card.innerHTML = `
        <div class="num">${m.code.replace('SORTIE ', '')}</div>
        <h3>${m.name}</h3>
        <p>${getMission(m.id).brief}</p>
        <div class="meta">
          <span class="chip ${m.difficulty.toLowerCase()}">${m.difficulty.toUpperCase()}</span>
          <span class="chip">${m.tag.toUpperCase()}</span>
          <span class="chip">${m.objectives.length} OBJ</span>
        </div>
        <div class="medals">
          <i style="background:${rec?.medal === 'bronze' ? '#b07a45' : 'transparent'}"></i>
          <i style="background:${rec?.medal === 'silver' ? '#aebdca' : 'transparent'}"></i>
          <i style="background:${rec?.medal === 'gold' ? '#f0c15a' : 'transparent'}"></i>
        </div>
        <div class="best"><span>BEST SCORE</span><b>${best ? best.toLocaleString() : '--'}</b></div>`;
      card.addEventListener('click', () => this.onAction('briefing', m.id));
      grid.appendChild(card);
    }
    const total = MISSION_LIST.reduce((a, m) => a + (this.save.missions[m.id]?.best ?? 0), 0);
    if (this.el.total) this.el.total.textContent = 'CIRCUIT TOTAL ' + total.toLocaleString();
  }

  refreshMenu() {
    let best = 0;
    let medals = 0;
    for (const m of MISSION_LIST) {
      const rec = this.save.missions[m.id];
      if (rec?.best) best = Math.max(best, rec.best);
      if (rec?.medal && rec.medal !== 'none') medals++;
    }
    if (this.el.best) this.el.best.textContent = best ? best.toLocaleString() : '--';
    if (this.el.medals) this.el.medals.textContent = `${medals} / ${MISSION_LIST.length * 3}`;
    if (this.el.hours) this.el.hours.textContent = (this.save.hours ?? 0).toFixed(1);
    if (this.el.route) {
      this.el.route.innerHTML = MISSION_LIST.map((m) => {
        const rec = this.save.missions[m.id];
        return `<li class="${rec ? 'done' : ''}"><i></i>${m.name}<b>${rec?.medal ? rec.medal.toUpperCase() : m.difficulty.toUpperCase()}</b></li>`;
      }).join('');
    }
    this.buildMissions();
  }

  show(name) {
    for (const [key, el] of this.screens) {
      el.classList.toggle('on', key === name);
      el.classList.toggle('fading', false);
    }
    this.current = name;
  }

  hide() {
    for (const el of this.screens.values()) el.classList.remove('on');
    this.current = null;
  }

  showBoot(on) {
    const el = this.screens.get('boot');
    if (el) el.classList.toggle('on', on);
  }

  showBriefing(id) {
    const m = getMission(id);
    const meta = MISSION_LIST.find((x) => x.id === id);
    document.getElementById('brief-code').textContent = meta.code;
    document.getElementById('brief-title').textContent = meta.name;
    document.getElementById('brief-text').textContent = m.brief;
    document.getElementById('brief-objectives').innerHTML = m.objectives.map((o) => `<li>${o}</li>`).join('');
    document.getElementById('brief-stats').innerHTML = `
      <div>GATES<b>${m.checkpoints.length}</b></div>
      <div>ROUTE<b>${Math.round(m.checkpoints.length * 1.1)} KM</b></div>
      <div>TARGET<b>${Math.floor(m.targetTime / 60)}:${String(m.targetTime % 60).padStart(2, '0')}</b></div>
      <div>LANDING<b>${m.landing.ap.name.toUpperCase()}</b></div>`;
    document.getElementById('brief-wx').innerHTML = Object.entries(m.wx)
      .map(([k, v]) => `<span>${k.toUpperCase()}<b>${v}</b></span>`).join('');
    document.getElementById('brief-launch').dataset.mission = id;
    this.show('briefing');
  }

  showPause(name) {
    document.getElementById('pause-title').textContent = name;
    this.show('pause');
  }

  showResult(r) {
    document.getElementById('result-code').textContent = r.failed ? 'SORTIE FAILED' : 'SORTIE COMPLETE';
    document.getElementById('result-title').textContent = r.title;
    document.getElementById('result-sub').textContent = r.subtitle;
    const medal = document.getElementById('result-medal');
    const label = medal.querySelector('.medal-label');
    const inner = medal.querySelector('.medal');
    inner.className = 'medal' + (r.medal === 'none' || r.failed ? ' fail' : r.medal === 'silver' ? ' silver' : r.medal === 'bronze' ? ' bronze' : '');
    label.textContent = r.failed ? 'NO MEDAL' : r.medal === 'none' ? 'NO MEDAL' : r.medal.toUpperCase();
    document.getElementById('result-grid').innerHTML = r.stats.map((s) => `
      <div><label>${s.label}</label><b class="${s.tone ?? ''}">${s.value}</b></div>`).join('');
    document.getElementById('result-score').textContent = Math.round(r.score).toLocaleString();
    document.getElementById('result-best').textContent = 'BEST ' + Math.round(r.best).toLocaleString();
    const next = document.getElementById('result-next');
    next.disabled = !r.hasNext;
    next.textContent = r.hasNext ? 'NEXT SORTIE' : 'CIRCUIT COMPLETE';
    this.show('result');
  }

  setFps(fps) { if (this.el.fps) this.el.fps.textContent = String(Math.round(fps)); }
}

export { MEDAL_ORDER };
