// Screen-space aviation display: tapes, attitude indicator, compass, engine
// strip, warnings, and a fully drawn cockpit instrument panel for the
// cockpit camera. Everything is rendered with the 2D canvas so type stays
// crisp at any resolution.

import { clamp, DEG, RAD } from './math.js';

const COL = {
  amber: '#f2a93b',
  amberHot: '#ffca70',
  cyan: '#58d8e8',
  green: '#6ddf9a',
  red: '#ff5d5d',
  ink: '#eef4fb',
  dim: 'rgba(190, 212, 235, 0.55)',
  glass: 'rgba(8, 14, 23, 0.52)',
  line: 'rgba(150, 190, 230, 0.30)',
};
const FONT = '"Segoe UI", -apple-system, "Helvetica Neue", Arial, sans-serif';
const MONO = '"Consolas", "SFMono-Regular", ui-monospace, monospace';

function fmtTime(t) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const d = Math.floor((t * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

export class Hud {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 1280; this.h = 720; this.dpr = 1;
    this.detail = true;
    this.scale = 1;
  }

  resize(width, height, dpr) {
    this.cssW = width; this.cssH = height; this.dpr = dpr;
    this.w = width / (this.uiScale || 1);
    this.h = height / (this.uiScale || 1);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
  }

  clear() {
    const c = this.ctx;
    const sc = this.uiScale || 1;
    c.setTransform(this.dpr * sc, 0, 0, this.dpr * sc, 0, 0);
    c.clearRect(0, 0, this.cssW / sc, this.cssH / sc);
  }

  drawBanner(s) {
    const c = this.ctx;
    const u = this.h / 720;
    const b = s.banner;
    const dur = b.duration ?? 2.6;
    const alpha = b.t < 0.25 ? b.t / 0.25 : b.t > dur - 0.5 ? Math.max(0, (dur - b.t) / 0.5) : 1;
    const tone = b.tone === 'good' ? COL.green : b.tone === 'warn' ? COL.amber : b.tone === 'hint' ? COL.cyan : COL.ink;
    c.save();
    c.globalAlpha = alpha;
    c.font = `600 ${b.tone === 'hint' ? 10 * u : 11 * u}px ${FONT}`;
    c.letterSpacing = b.tone === 'hint' ? '2.4px' : '1.6px';
    c.textAlign = 'center';
    const text = b.text;
    const tw = c.measureText(text).width;
    const bw = tw + 34 * u;
    const y = this.h * (s.cockpit ? 0.5 : 0.635);
    c.fillStyle = 'rgba(6, 11, 19, 0.74)';
    c.fillRect(this.w / 2 - bw / 2, y - 15 * u, bw, 22 * u);
    c.strokeStyle = tone;
    c.globalAlpha = alpha * 0.55;
    c.strokeRect(this.w / 2 - bw / 2 + 0.5, y - 14.5 * u, bw - 1, 21 * u);
    c.globalAlpha = alpha;
    c.fillStyle = tone;
    c.fillText(text, this.w / 2, y);
    c.restore();
  }

  /* ------------------------------------------------------------- primitives */
  panel(x, y, w, h, opts = {}) {
    const c = this.ctx;
    c.save();
    const g = c.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, opts.top ?? 'rgba(9, 16, 26, 0.66)');
    g.addColorStop(1, opts.bottom ?? 'rgba(6, 11, 19, 0.78)');
    c.fillStyle = g;
    c.fillRect(x, y, w, h);
    c.strokeStyle = opts.border ?? 'rgba(140, 180, 220, 0.22)';
    c.lineWidth = 1;
    c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    if (opts.accent !== false) {
      c.fillStyle = COL.amber;
      c.fillRect(x, y, 2, h);
    }
    c.restore();
  }

  label(text, x, y, opts = {}) {
    const c = this.ctx;
    c.save();
    c.font = `${opts.weight ?? 600} ${opts.size ?? 9}px ${opts.mono ? MONO : FONT}`;
    c.fillStyle = opts.color ?? COL.dim;
    c.textAlign = opts.align ?? 'left';
    c.textBaseline = opts.baseline ?? 'alphabetic';
    if (opts.spacing) c.letterSpacing = opts.spacing;
    c.fillText(text, x, y);
    c.restore();
  }

  value(text, x, y, opts = {}) {
    const c = this.ctx;
    c.save();
    c.font = `${opts.weight ?? 400} ${opts.size ?? 26}px ${MONO}`;
    c.fillStyle = opts.color ?? COL.ink;
    c.textAlign = opts.align ?? 'left';
    c.textBaseline = 'alphabetic';
    c.fillText(text, x, y);
    c.restore();
  }

  /* ------------------------------------------------------------------- HUD */
  draw(s) {
    this.w = this.cssW / (this.uiScale || 1);
    this.h = this.cssH / (this.uiScale || 1);
    this.clear();
    if (s.cockpit) this.drawCockpitFrame(s);
    this.drawTapes(s);
    this.drawAttitude(s);
    this.drawHeading(s);
    this.drawMission(s);
    this.drawEngine(s);
    this.drawTarget(s);
    if (s.warnings?.length) this.drawWarnings(s);
    if (s.approach) this.drawApproach(s);
    if (s.banner) this.drawBanner(s);
    if (s.announce) this.drawAnnounce(s);
    if (s.cockpit) this.drawPanel(s);
  }

  drawTapes(s) {
    const c = this.ctx;
    const u = this.h / 720;
    const tapeH = 210 * u;
    const cy = this.h * 0.44;
    const speed = s.speed;
    const alt = s.altitude;

    // ---- airspeed (left)
    const x = 34 * u;
    this.panel(x, cy - tapeH / 2, 74 * u, tapeH);
    c.save();
    c.beginPath();
    c.rect(x, cy - tapeH / 2, 74 * u, tapeH);
    c.clip();
    const step = 20;
    const pxPer = tapeH / 120;
    const base = Math.round(speed / step) * step;
    for (let v = base - 70; v <= base + 70; v += step) {
      if (v < 0) continue;
      const y = cy + (speed - v) * pxPer;
      c.strokeStyle = 'rgba(190, 215, 240, 0.5)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x + 50 * u, y);
      c.lineTo(x + 74 * u, y);
      c.stroke();
      c.font = `400 ${10 * u}px ${MONO}`;
      c.fillStyle = 'rgba(222, 236, 250, 0.8)';
      c.textAlign = 'right';
      c.fillText(String(v), x + 46 * u, y + 3.5 * u);
    }
    c.restore();
    // current readout box
    c.fillStyle = 'rgba(6, 11, 19, 0.9)';
    c.fillRect(x + 6 * u, cy - 15 * u, 62 * u, 30 * u);
    c.strokeStyle = COL.amber;
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(x + 74 * u, cy - 7 * u); c.lineTo(x + 78 * u, cy);
    c.lineTo(x + 74 * u, cy + 7 * u);
    c.stroke();
    this.value(String(Math.round(speed)), x + 64 * u, cy + 8 * u, { size: 21 * u, align: 'right', color: s.overSpeed ? COL.red : COL.ink });
    this.label('KPH', x + 8 * u, cy - 20 * u, { size: 8 * u, spacing: '1.5px' });
    this.label('AIRSPEED', x + 37 * u, cy - tapeH / 2 - 8 * u, { size: 8 * u, align: 'center', spacing: '2.2px' });

    // ---- altitude (right)
    const ax = this.w - 108 * u;
    this.panel(ax, cy - tapeH / 2, 74 * u, tapeH, { accent: false });
    c.save();
    c.beginPath();
    c.rect(ax, cy - tapeH / 2, 74 * u, tapeH);
    c.clip();
    const aStep = 50;
    const aBase = Math.round(alt / aStep) * aStep;
    const aPx = tapeH / 400;
    for (let v = aBase - 220; v <= aBase + 220; v += aStep) {
      const y = cy + (alt - v) * aPx;
      c.strokeStyle = 'rgba(190, 215, 240, 0.5)';
      c.beginPath();
      c.moveTo(ax, y);
      c.lineTo(ax + 20 * u, y);
      c.stroke();
      c.font = `400 ${10 * u}px ${MONO}`;
      c.fillStyle = 'rgba(222, 236, 250, 0.8)';
      c.textAlign = 'left';
      c.fillText(String(v), ax + 24 * u, y + 3.5 * u);
    }
    c.restore();
    c.fillStyle = 'rgba(6, 11, 19, 0.9)';
    c.fillRect(ax + 6 * u, cy - 15 * u, 62 * u, 30 * u);
    c.strokeStyle = COL.cyan;
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(ax, cy - 7 * u); c.lineTo(ax - 4 * u, cy); c.lineTo(ax, cy + 7 * u);
    c.stroke();
    this.value(String(Math.round(alt)), ax + 8 * u, cy + 8 * u, { size: 21 * u, color: s.lowAlt ? COL.amber : COL.ink });
    this.label('M', ax + 62 * u, cy - 20 * u, { size: 8 * u, align: 'right' });
    this.label('ALTITUDE', ax + 37 * u, cy - tapeH / 2 - 8 * u, { size: 8 * u, align: 'center', spacing: '2.2px' });

    // ---- vertical speed bar
    const vy = cy;
    const bx = ax - 16 * u;
    c.strokeStyle = 'rgba(150,190,230,0.28)';
    c.beginPath(); c.moveTo(bx, vy - 60 * u); c.lineTo(bx, vy + 60 * u); c.stroke();
    for (const t of [-10, -5, 0, 5, 10]) {
      const yy = vy - t * 6 * u;
      c.beginPath();
      c.moveTo(bx - 3 * u, yy); c.lineTo(bx + 3 * u, yy); c.stroke();
    }
    const vs = clamp(s.vario, -12, 12);
    c.strokeStyle = Math.abs(vs) > 6 ? COL.amber : COL.cyan;
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(bx, vy);
    c.lineTo(bx, vy - vs * 6 * u);
    c.stroke();
    c.fillStyle = Math.abs(vs) > 6 ? COL.amber : COL.cyan;
    c.beginPath();
    c.arc(bx, vy - vs * 6 * u, 3 * u, 0, Math.PI * 2);
    c.fill();
    this.label(`${vs >= 0 ? '+' : ''}${(vs * 196.85).toFixed(0)}`, bx - 6 * u, vy + 72 * u, { size: 8 * u, align: 'right', mono: true });
    this.label('FPM', bx - 6 * u, vy + 80 * u, { size: 6.5 * u, align: 'right' });
  }

  drawAttitude(s) {
    const c = this.ctx;
    const u = this.h / 720;
    const cx = this.w * 0.5;
    const cy = this.h * 0.44;
    const w = 300 * u, h = 112 * u;

    // a light, transparent ladder so the world (and the next gate) stays visible
    c.save();
    c.beginPath();
    c.rect(cx - w / 2, cy - h / 2, w, h);
    c.clip();
    c.translate(cx, cy);
    c.rotate(-s.roll * DEG);
    const pitchPx = 2.4 * u;
    c.translate(0, clamp(s.pitch, -90, 90) * pitchPx);


    c.strokeStyle = 'rgba(240, 248, 255, 0.62)';
    c.lineWidth = 1.1;
    c.beginPath(); c.moveTo(-w * 0.30, 0); c.lineTo(w * 0.30, 0); c.stroke();

    c.font = `400 ${8 * u}px ${MONO}`;
    c.fillStyle = 'rgba(240,248,255,0.55)';
    c.textAlign = 'center';
    for (let p = -30; p <= 30; p += 10) {
      if (p === 0) continue;
      const y = -p * pitchPx;
      const half = p % 20 === 0 ? 34 * u : 16 * u;
      c.strokeStyle = 'rgba(240,248,255,0.42)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(-half, y); c.lineTo(-5 * u, y);
      c.moveTo(5 * u, y); c.lineTo(half, y);
      c.stroke();
    }
    c.restore();

    // frame corners: brackets instead of a box
    c.save();
    c.strokeStyle = 'rgba(150, 190, 230, 0.30)';
    c.lineWidth = 1;
    const bw = w / 2, bh = h / 2, k = 12 * u;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.beginPath();
      c.moveTo(cx + sx * bw, cy + sy * (bh - k));
      c.lineTo(cx + sx * bw, cy + sy * bh);
      c.lineTo(cx + sx * (bw - k), cy + sy * bh);
      c.stroke();
    }
    c.restore();

    // fixed aircraft symbol
    c.save();
    c.strokeStyle = COL.amber;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(cx - 46 * u, cy); c.lineTo(cx - 17 * u, cy);
    c.lineTo(cx - 11 * u, cy + 5 * u);
    c.moveTo(cx + 46 * u, cy); c.lineTo(cx + 17 * u, cy);
    c.lineTo(cx + 11 * u, cy + 5 * u);
    c.stroke();
    c.restore();

    // roll scale arc
    c.save();
    c.translate(cx, cy);
    c.strokeStyle = 'rgba(150, 190, 230, 0.4)';
    c.lineWidth = 1;
    c.beginPath();
    c.arc(0, 0, 92 * u, -Math.PI * 0.78, -Math.PI * 0.22);
    c.stroke();
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const ang = (-90 + a) * DEG;
      const r0 = 92 * u, r1 = (Math.abs(a) % 30 === 0 ? 82 : 86) * u;
      c.beginPath();
      c.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
      c.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
      c.stroke();
    }
    const rollAng = (-90 - s.roll) * DEG;
    c.fillStyle = Math.abs(s.roll) > 60 ? COL.amber : COL.ink;
    c.beginPath();
    c.moveTo(Math.cos(rollAng) * 78 * u, Math.sin(rollAng) * 78 * u);
    c.lineTo(Math.cos(rollAng - 0.035) * 88 * u, Math.sin(rollAng - 0.035) * 88 * u);
    c.lineTo(Math.cos(rollAng + 0.035) * 88 * u, Math.sin(rollAng + 0.035) * 88 * u);
    c.fill();
    c.restore();
  }

  drawHeading(s) {
    const c = this.ctx;
    const u = this.h / 720;
    const cx = this.w * 0.5;
    const y = this.h - 56 * u;
    const w = 300 * u;
    this.panel(cx - w / 2, y - 26 * u, w, 34 * u, { accent: false });
    c.save();
    c.beginPath();
    c.rect(cx - w / 2, y - 20 * u, w, 24 * u);
    c.clip();
    const pxPer = 1.55 * u;
    for (let deg = -60; deg <= 60; deg += 5) {
      let hdg = (s.heading + deg + 360) % 360;
      const x = cx + deg * pxPer;
      const isMajor = Math.abs((hdg + 5) % 10) < 0.01;
      c.strokeStyle = 'rgba(200, 222, 245, 0.55)';
      c.beginPath();
      c.moveTo(x, y - 4 * u);
      c.lineTo(x, y + (isMajor ? 6 : 2) * u);
      c.stroke();
      if (isMajor) {
        const lab = hdg < 1 ? 'N' : hdg > 359 ? 'N' : hdg < 91 && hdg > 89 ? 'E' : hdg < 181 && hdg > 179 ? 'S' : hdg < 271 && hdg > 269 ? 'W' : String(Math.round(hdg / 10)).padStart(2, '0');
        c.font = `400 ${8.5 * u}px ${MONO}`;
        c.fillStyle = 'rgba(225, 238, 252, 0.85)';
        c.textAlign = 'center';
        c.fillText(lab, x, y + 16 * u);
      }
    }
    c.restore();
    c.fillStyle = COL.amber;
    c.beginPath();
    c.moveTo(cx, y - 24 * u);
    c.lineTo(cx - 5 * u, y - 31 * u);
    c.lineTo(cx + 5 * u, y - 31 * u);
    c.fill();
    this.value(String(Math.round(s.heading)).padStart(3, '0'), cx, y + 30 * u, { size: 12 * u, align: 'center', color: COL.amberHot });
  }

  drawMission(s) {
    const c = this.ctx;
    const u = this.h / 720;
    const w = 268 * u, h = 60 * u;
    const x = 34 * u, y = 26 * u;
    this.panel(x, y, w, h);
    this.label(s.missionCode ?? 'SORTIE', x + 12 * u, y + 16 * u, { size: 7.5 * u, color: COL.amber, spacing: '2px' });
    this.label(s.missionName ?? '', x + 12 * u, y + 32 * u, { size: 12 * u, weight: 600, color: COL.ink, spacing: '0.4px' });
    this.label(s.objective ?? '', x + 12 * u, y + 48 * u, { size: 8.5 * u, color: COL.dim });

    // top-right: checkpoints, timer, score
    const rx = this.w - 34 * u;
    const rw = 214 * u;
    this.panel(rx - rw, y, rw, h, { accent: false });
    c.fillStyle = COL.cyan;
    c.fillRect(rx - 2 * u, y, 2 * u, h);
    this.label('CHECKPOINTS', rx - rw + 12 * u, y + 16 * u, { size: 7.5 * u, spacing: '1.8px' });
    this.value(`${s.cpPassed}/${s.cpTotal}`, rx - rw + 12 * u, y + 40 * u, { size: 22 * u, color: COL.cyan });
    this.label('TIME', rx - rw + 108 * u, y + 16 * u, { size: 7.5 * u, spacing: '1.8px' });
    this.value(fmtTime(s.time), rx - rw + 108 * u, y + 38 * u, { size: 16 * u });
    this.label('SCORE', rx - rw + 108 * u, y + 54 * u, { size: 7 * u, spacing: '1.6px' });
    this.value(String(Math.round(s.score)), rx - 2 * u, y + 54 * u, { size: 11 * u, align: 'right', color: COL.amberHot });
  }

  drawEngine(s) {
    const c = this.ctx;
    const u = this.h / 720;
    const x = 34 * u;
    const y = this.h - 132 * u;
    const w = 148 * u, h = 66 * u;
    this.panel(x, y, w, h);
    this.label('THROTTLE', x + 12 * u, y + 15 * u, { size: 7.5 * u, spacing: '1.8px' });
    this.value(`${Math.round(s.throttle * 100)}%`, x + w - 12 * u, y + 16 * u, { size: 11 * u, align: 'right', color: COL.amber });
    // throttle bar
    c.fillStyle = 'rgba(255,255,255,0.10)';
    c.fillRect(x + 12 * u, y + 22 * u, w - 24 * u, 5 * u);
    const g = c.createLinearGradient(x + 12 * u, 0, x + w - 12 * u, 0);
    g.addColorStop(0, 'rgba(242,169,59,0.55)');
    g.addColorStop(1, '#ffca70');
    c.fillStyle = g;
    c.fillRect(x + 12 * u, y + 22 * u, (w - 24 * u) * s.throttle, 5 * u);

    this.label('FUEL', x + 12 * u, y + 42 * u, { size: 7.5 * u, spacing: '1.8px' });
    this.value(`${Math.round(s.fuelPct * 100)}%`, x + w - 12 * u, y + 43 * u, {
      size: 10 * u, align: 'right', color: s.fuelPct < 0.15 ? COL.red : s.fuelPct < 0.3 ? COL.amber : COL.ink,
    });
    c.fillStyle = 'rgba(255,255,255,0.10)';
    c.fillRect(x + 12 * u, y + 48 * u, w - 24 * u, 4 * u);
    c.fillStyle = s.fuelPct < 0.15 ? COL.red : 'rgba(88, 216, 232, 0.9)';
    c.fillRect(x + 12 * u, y + 48 * u, (w - 24 * u) * clamp(s.fuelPct, 0, 1), 4 * u);
    this.label(`G ${s.gLoad.toFixed(1)}`, x + 12 * u, y + 62 * u, { size: 7.5 * u, mono: true, color: COL.dim });

    // gear + flaps indicator
    const gx = x + w + 10 * u;
    this.panel(gx, y, 46 * u, h, { accent: false });
    const lamps = [
      ['GEAR', s.gearDown, COL.green],
      ['STALL', s.stall > 0.15, COL.red],
      ['LK', s.approach?.locked, COL.cyan],
    ];
    lamps.forEach(([name, on, color], i) => {
      const ly = y + 16 * u + i * 17 * u;
      c.beginPath();
      c.arc(gx + 11 * u, ly - 3 * u, 3 * u, 0, Math.PI * 2);
      c.fillStyle = on ? color : 'rgba(255,255,255,0.12)';
      c.fill();
      if (on) { c.shadowColor = color; c.shadowBlur = 7 * u; c.fill(); c.shadowBlur = 0; }
      this.label(name, gx + 19 * u, ly, { size: 6.5 * u, color: on ? COL.ink : 'rgba(200,220,240,0.35)' });
    });
  }

  drawTarget(s) {
    if (!s.target) return;
    const c = this.ctx;
    const u = this.h / 720;
    const t = s.target;
    const cx = this.w * 0.5, cy = this.h * 0.44;
    const margin = 118 * u;
    const inside = Math.abs(t.screenX) < 0.82 && Math.abs(t.screenY) < 0.7 && t.inFront;
    let x = cx + t.screenX * (this.w * 0.5 - margin);
    let y = cy - t.screenY * (this.h * 0.5 - margin);
    if (!inside) {
      // clamp to a ring around the reticle
      const dx = t.screenX, dy = -t.screenY;
      const len = Math.hypot(dx, dy) || 1;
      x = cx + (dx / len) * (this.w * 0.30);
      y = cy + (dy / len) * (this.h * 0.30);
      c.save();
      c.translate(x, y);
      c.rotate(Math.atan2(dy, dx));
      c.fillStyle = COL.amber;
      c.beginPath();
      c.moveTo(10 * u, 0); c.lineTo(-6 * u, -7 * u); c.lineTo(-6 * u, 7 * u);
      c.fill();
      c.restore();
    } else {
      c.save();
      c.strokeStyle = COL.amber;
      c.lineWidth = 1.4;
      const r = 17 * u;
      c.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        c.moveTo(x + sx * r, y + sy * r * 0.45);
        c.lineTo(x + sx * r, y + sy * r);
        c.lineTo(x + sx * r * 0.45, y + sy * r);
      }
      c.stroke();
      c.restore();
    }
    this.label(`${Math.round(t.distance)} M`, x, y + 34 * u, { size: 8.5 * u, align: 'center', mono: true, color: COL.amber });
    if (inside) this.label('CP ' + (t.index + 1), x, y - 24 * u, { size: 7.5 * u, align: 'center', color: COL.amberHot, spacing: '1.6px' });
  }

  drawWarnings(s) {
    const c = this.ctx;
    const u = this.h / 720;
    const list = s.warnings.slice(0, 3);
    list.forEach((w, i) => {
      const y = this.h * 0.60 + i * 26 * u;
      const blink = Math.sin(s.time * 9) > -0.3;
      c.save();
      c.globalAlpha = w.urgent && !blink ? 0.35 : 1;
      c.font = `700 ${13 * u}px ${FONT}`;
      c.textAlign = 'center';
      c.letterSpacing = '3px';
      const text = w.text;
      const width = c.measureText(text).width + 26 * u;
      c.fillStyle = 'rgba(30, 6, 8, 0.72)';
      c.fillRect(this.w * 0.5 - width / 2, y - 14 * u, width, 20 * u);
      c.strokeStyle = w.color ?? COL.red;
      c.lineWidth = 1;
      c.strokeRect(this.w * 0.5 - width / 2, y - 14 * u, width, 20 * u);
      c.fillStyle = w.color ?? COL.red;
      c.fillText(text, this.w * 0.5, y);
      c.restore();
    });
  }

  drawApproach(s) {
    const c = this.ctx;
    const u = this.h / 720;
    const a = s.approach;
    const x = this.w - 210 * u, y = this.h * 0.60;
    this.panel(x, y, 178 * u, 88 * u, { accent: false });
    this.label('RUNWAY', x + 10 * u, y + 15 * u, { size: 7.5 * u, spacing: '2px', color: COL.cyan });
    this.value(`${(a.dist / 1000).toFixed(1)} KM`, x + 168 * u, y + 16 * u, { size: 10 * u, align: 'right' });
    // glideslope bars
    const gx = x + 26 * u, gy = y + 48 * u;
    const dev = clamp(a.glideDev, -1, 1);
    c.strokeStyle = 'rgba(255,255,255,0.22)';
    c.beginPath(); c.moveTo(gx, gy - 22 * u); c.lineTo(gx, gy + 22 * u); c.stroke();
    c.fillStyle = Math.abs(dev) < 0.28 ? COL.green : Math.abs(dev) < 0.6 ? COL.amber : COL.red;
    c.fillRect(gx - 5 * u, gy + dev * 20 * u - 2.5 * u, 10 * u, 5 * u);
    // localiser bars
    const lx = x + 74 * u, ly = y + 48 * u;
    const lat = clamp(a.localiser, -1, 1);
    c.strokeStyle = 'rgba(255,255,255,0.22)';
    c.beginPath(); c.moveTo(lx - 22 * u, ly); c.lineTo(lx + 22 * u, ly); c.stroke();
    c.fillStyle = Math.abs(lat) < 0.28 ? COL.green : Math.abs(lat) < 0.6 ? COL.amber : COL.red;
    c.fillRect(lx + lat * 20 * u - 2.5 * u, ly - 5 * u, 5 * u, 10 * u);
    this.label('GS', x + 10 * u, y + 52 * u, { size: 7 * u });
    this.label('LOC', x + 64 * u, y + 52 * u, { size: 7 * u });
    this.label(`${a.speed} KPH`, x + 9 * u, y + 74 * u, { size: 8 * u, mono: true, color: a.speed > 230 ? COL.amber : COL.ink });
    this.label(`${a.sink.toFixed(1)} M/S`, x + 168 * u, y + 74 * u, {
      size: 8 * u, mono: true, align: 'right', color: a.sink > 4 ? COL.red : COL.green,
    });
  }

  drawAnnounce(s) {
    const c = this.ctx;
    const u = this.h / 720;
    const a = s.announce;
    const alpha = clamp(a.t > 1 ? (a.duration - a.t) : a.t, 0, 1);
    c.save();
    c.globalAlpha = alpha;
    const cx = this.w * 0.5;
    c.font = `600 ${9 * u}px ${FONT}`;
    c.letterSpacing = '4px';
    c.fillStyle = COL.amber;
    c.textAlign = 'center';
    c.fillText(a.kicker, cx, this.h * 0.20);
    c.font = `300 ${30 * u}px ${FONT}`;
    c.letterSpacing = '1px';
    c.fillStyle = COL.ink;
    c.fillText(a.title, cx, this.h * 0.20 + 34 * u);
    c.font = `400 ${10 * u}px ${FONT}`;
    c.fillStyle = COL.dim;
    c.fillText(a.sub, cx, this.h * 0.20 + 52 * u);
    c.restore();
  }

  /* -------------------------------------------------------------- cockpit */
  drawCockpitFrame(s) {
    const c = this.ctx;
    const w = this.w, h = this.h, u = h / 720;
    // canopy bow and A-pillars framing the view
    c.save();
    const frame = c.createLinearGradient(0, 0, 0, h * 0.24);
    frame.addColorStop(0, 'rgba(7, 10, 15, 0.97)');
    frame.addColorStop(0.5, 'rgba(10, 14, 20, 0.92)');
    frame.addColorStop(1, 'rgba(10, 14, 20, 0)');
    c.fillStyle = frame;
    c.beginPath();
    c.moveTo(0, 0); c.lineTo(w, 0); c.lineTo(w, h * 0.125);
    c.quadraticCurveTo(w * 0.5, h * 0.195, 0, h * 0.125);
    c.closePath();
    c.fill();

    // side pillars
    for (const side of [0, 1]) {
      c.save();
      if (side) { c.translate(w, 0); c.scale(-1, 1); }
      c.fillStyle = 'rgba(9, 13, 19, 0.94)';
      c.beginPath();
      c.moveTo(0, h * 0.06);
      c.quadraticCurveTo(w * 0.055, h * 0.10, w * 0.062, h * 0.52);
      c.lineTo(w * 0.032, h * 0.52);
      c.quadraticCurveTo(w * 0.026, h * 0.12, 0, h * 0.085);
      c.closePath();
      c.fill();
      c.restore();
    }
    // subtle canopy reflection
    const gl = c.createLinearGradient(0, 0, w * 0.6, h * 0.5);
    gl.addColorStop(0, 'rgba(190, 220, 250, 0.05)');
    gl.addColorStop(0.5, 'rgba(190, 220, 250, 0.012)');
    gl.addColorStop(1, 'rgba(190, 220, 250, 0)');
    c.fillStyle = gl;
    c.fillRect(0, 0, w, h * 0.5);
    // canopy sill shadow along the bottom of the glass
    const sill = c.createLinearGradient(0, h * 0.30, 0, h * 0.42);
    sill.addColorStop(0, 'rgba(4, 7, 11, 0)');
    sill.addColorStop(1, 'rgba(4, 7, 11, 0.0)');
    c.fillStyle = sill;
    c.fillRect(0, h * 0.3, w, h * 0.12);
    c.restore();
  }

  drawPanel(s) {
    const c = this.ctx;
    const w = this.w, h = this.h, u = h / 720;
    const top = h * 0.665;

    // glare shield
    const shield = c.createLinearGradient(0, top - 30 * u, 0, top + 26 * u);
    shield.addColorStop(0, 'rgba(14, 18, 24, 0)');
    shield.addColorStop(0.45, 'rgba(12, 15, 20, 0.96)');
    shield.addColorStop(1, 'rgba(9, 12, 16, 1)');
    c.fillStyle = shield;
    c.beginPath();
    c.moveTo(0, top - 18 * u);
    c.quadraticCurveTo(w * 0.5, top - 52 * u, w, top - 18 * u);
    c.lineTo(w, top + 30 * u);
    c.lineTo(0, top + 30 * u);
    c.closePath();
    c.fill();

    // main panel body
    const panel = c.createLinearGradient(0, top + 10 * u, 0, h);
    panel.addColorStop(0, '#1b2027');
    panel.addColorStop(0.35, '#151a21');
    panel.addColorStop(1, '#0d1116');
    c.fillStyle = panel;
    c.beginPath();
    c.moveTo(0, top + 6 * u);
    c.quadraticCurveTo(w * 0.5, top - 26 * u, w, top + 6 * u);
    c.lineTo(w, h);
    c.lineTo(0, h);
    c.closePath();
    c.fill();

    // brushed metal highlight
    c.save();
    c.globalAlpha = 0.10;
    c.strokeStyle = '#cfe0f0';
    for (let i = 0; i < 26; i++) {
      const y = top + 14 * u + i * 5 * u;
      c.beginPath();
      c.moveTo(0, y);
      c.quadraticCurveTo(w * 0.5, y - 12 * u + i, w, y);
      c.stroke();
    }
    c.restore();

    // panel screw heads on the bezel
    for (const px of [0.06, 0.94]) {
      c.fillStyle = '#2b323a';
      c.beginPath(); c.arc(w * px, top + 44 * u, 4 * u, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#454e58';
      c.beginPath(); c.moveTo(w * px - 2 * u, top + 44 * u); c.lineTo(w * px + 2 * u, top + 44 * u); c.stroke();
    }

    const gaugeY = top + 104 * u;
    const r = 52 * u;

    // --- left cluster: airspeed + attitude
    this.gaugeSpeed(w * 0.145, gaugeY, r, s);
    this.gaugeAttitude(w * 0.285, gaugeY, r, s);
    this.gaugeAlt(w * 0.425, gaugeY, r, s);

    // --- centre: compass + engine strip + fuel
    this.gaugeCompass(w * 0.575, gaugeY, r * 0.92, s);
    this.engineStrip(w * 0.575, top + 188 * u, 214 * u, 46 * u, s);
    this.drawRoute(w * 0.235, top + 158 * u, 150 * u, 62 * u, s);

    // --- right cluster: rpm, vsi, fuel
    this.gaugeRpm(w * 0.735, gaugeY, r, s);
    this.gaugeVsi(w * 0.865, gaugeY, r, s);

    // annunciator row
    const ax = w * 0.575 - 105 * u, ay = top + 34 * u;
    const lamps = [
      ['GEAR', s.gearDown, COL.green],
      ['STALL', s.stall > 0.15, COL.red],
      ['FUEL', s.fuelPct < 0.2, COL.amber],
      ['TERR', s.lowAlt, COL.red],
      ['NAV', true, COL.cyan],
    ];
    lamps.forEach(([name, on, col], i) => {
      const lx = ax + i * 42 * u;
      c.fillStyle = on ? 'rgba(20,26,32,0.95)' : 'rgba(16,20,25,0.95)';
      c.fillRect(lx, ay, 38 * u, 15 * u);
      c.strokeStyle = on ? col : 'rgba(120,140,160,0.25)';
      c.lineWidth = 1;
      c.strokeRect(lx + 0.5, ay + 0.5, 37 * u, 14 * u);
      c.font = `600 ${6.5 * u}px ${FONT}`;
      c.letterSpacing = '1px';
      c.fillStyle = on ? col : 'rgba(150,170,190,0.35)';
      c.textAlign = 'center';
      c.fillText(name, lx + 19 * u, ay + 10.5 * u);
      if (on) { c.shadowColor = col; c.shadowBlur = 8 * u; c.fillText(name, lx + 19 * u, ay + 10.5 * u); c.shadowBlur = 0; }
    });

    // throttle quadrant, left of panel
    this.throttleQuadrant(w * 0.048, h * 0.72, s);
    // placard
    c.save();
    c.font = `600 ${7 * u}px ${FONT}`;
    c.letterSpacing = '2px';
    c.fillStyle = 'rgba(200, 215, 230, 0.35)';
    c.textAlign = 'left';
    c.fillText('KESTREL-9  ·  K-9 TURBOPROP', w * 0.075, h - 12 * u);
    c.textAlign = 'right';
    c.fillText('SOUTHERN CIRCUIT', w * 0.925, h - 12 * u);
    c.restore();
  }

  /* ---- gauges ---- */
  gaugeBase(cx, cy, r, labelText) {
    const c = this.ctx;
    const u = this.h / 720;
    // bezel
    const bez = c.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    bez.addColorStop(0, '#31383f');
    bez.addColorStop(0.5, '#1a1f25');
    bez.addColorStop(1, '#0d1116');
    c.fillStyle = bez;
    c.beginPath(); c.arc(cx, cy, r * 1.07, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(150, 175, 200, 0.35)';
    c.lineWidth = 1;
    c.beginPath(); c.arc(cx, cy, r * 1.07, 0, Math.PI * 2); c.stroke();
    // face with warm instrument lighting
    const face = c.createRadialGradient(cx - r * 0.2, cy - r * 0.25, r * 0.1, cx, cy, r);
    face.addColorStop(0, '#22262b');
    face.addColorStop(1, '#0b0e12');
    c.fillStyle = face;
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(242, 169, 59, 0.20)';
    c.beginPath(); c.arc(cx, cy, r * 0.985, 0, Math.PI * 2); c.stroke();
    if (labelText) this.label(labelText, cx, cy + r * 0.62, { size: 6.5 * u, align: 'center', color: 'rgba(242,169,59,0.55)', spacing: '1.2px' });
  }

  ticks(cx, cy, r, from, to, count, majorEvery, labelFn) {
    const c = this.ctx;
    const u = this.h / 720;
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const a = (from + (to - from) * t) * DEG - Math.PI / 2;
      const major = i % majorEvery === 0;
      const r0 = r * (major ? 0.80 : 0.87);
      c.strokeStyle = major ? 'rgba(235, 245, 255, 0.85)' : 'rgba(235, 245, 255, 0.42)';
      c.lineWidth = major ? 1.4 : 0.8;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      c.lineTo(cx + Math.cos(a) * r * 0.95, cy + Math.sin(a) * r * 0.95);
      c.stroke();
      if (major && labelFn) {
        c.font = `500 ${8 * u}px ${MONO}`;
        c.fillStyle = 'rgba(235, 245, 255, 0.86)';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(labelFn(i / count), cx + Math.cos(a) * r * 0.66, cy + Math.sin(a) * r * 0.66);
      }
    }
  }

  needle(cx, cy, r, angleDeg, width = 2.4, color = '#f6f8fb', len = 0.78) {
    const c = this.ctx;
    const u = this.h / 720;
    const a = angleDeg * DEG - Math.PI / 2;
    c.save();
    c.strokeStyle = color;
    c.lineWidth = width * u;
    c.lineCap = 'round';
    c.shadowColor = color;
    c.shadowBlur = 5 * u;
    c.beginPath();
    c.moveTo(cx - Math.cos(a) * r * 0.12, cy - Math.sin(a) * r * 0.12);
    c.lineTo(cx + Math.cos(a) * r * len, cy + Math.sin(a) * r * len);
    c.stroke();
    c.restore();
    c.fillStyle = '#20262c';
    c.beginPath(); c.arc(cx, cy, r * 0.075, 0, Math.PI * 2); c.fill();
  }

  gaugeSpeed(cx, cy, r, s) {
    const c = this.ctx;
    this.gaugeBase(cx, cy, r, 'AIRSPEED');
    this.ticks(cx, cy, r, -120, 120, 20, 2, (t) => String(Math.round(t * 500)));
    // green arc and red line
    c.save();
    c.strokeStyle = 'rgba(109, 223, 154, 0.75)';
    c.lineWidth = 2 * this.h / 720;
    c.beginPath();
    c.arc(cx, cy, r * 0.9, (-120 + 240 * (100 / 500)) * DEG - Math.PI / 2, (-120 + 240 * (380 / 500)) * DEG - Math.PI / 2);
    c.stroke();
    c.strokeStyle = 'rgba(255, 93, 93, 0.9)';
    c.beginPath();
    c.arc(cx, cy, r * 0.9, (-120 + 240 * (420 / 500)) * DEG - Math.PI / 2, (-120 + 240 * 1) * DEG - Math.PI / 2);
    c.stroke();
    c.restore();
    const ang = -120 + 240 * clamp(s.speed / 500, 0, 1);
    this.needle(cx, cy, r, ang);
    c.fillStyle = 'rgba(6, 9, 13, 0.85)';
    c.fillRect(cx - r * 0.32, cy + r * 0.30, r * 0.64, r * 0.24);
    this.value(String(Math.round(s.speed)), cx, cy + r * 0.50, { size: 13 * this.h / 720, align: 'center', color: COL.amberHot });
  }

  gaugeAlt(cx, cy, r, s) {
    const c = this.ctx;
    this.gaugeBase(cx, cy, r, 'ALTITUDE');
    this.ticks(cx, cy, r, 0, 360, 12, 1, (t) => String(Math.round(t * 3000)));
    const alt = clamp(s.altitude, 0, 9000);
    this.needle(cx, cy, r, alt % 3000 / 3000 * 360, 2.6);
    this.needle(cx, cy, r, alt % 1000 / 1000 * 360, 1.8, '#cfd6de', 0.55);
    c.fillStyle = 'rgba(6, 9, 13, 0.85)';
    c.fillRect(cx - r * 0.34, cy + r * 0.30, r * 0.68, r * 0.24);
    this.value(String(Math.round(alt)), cx, cy + r * 0.50, { size: 12 * this.h / 720, align: 'center', color: COL.amberHot });
  }

  gaugeAttitude(cx, cy, r, s) {
    const c = this.ctx;
    const u = this.h / 720;
    this.gaugeBase(cx, cy, r);
    c.save();
    c.beginPath(); c.arc(cx, cy, r * 0.94, 0, Math.PI * 2); c.clip();
    c.translate(cx, cy);
    c.rotate(-s.roll * DEG);
    c.translate(0, clamp(s.pitch, -45, 45) * (r / 42));
    c.fillStyle = '#2c6a9c';
    c.fillRect(-r * 2, -r * 3, r * 4, r * 3);
    c.fillStyle = '#6b4a26';
    c.fillRect(-r * 2, 0, r * 4, r * 3);
    c.strokeStyle = 'rgba(255,255,255,0.92)';
    c.lineWidth = 1.6 * u;
    c.beginPath(); c.moveTo(-r * 2, 0); c.lineTo(r * 2, 0); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.5)';
    c.lineWidth = 1;
    for (let p = -30; p <= 30; p += 10) {
      if (p === 0) continue;
      const y = -p * (r / 42);
      c.beginPath(); c.moveTo(-r * 0.22, y); c.lineTo(r * 0.22, y); c.stroke();
    }
    c.restore();
    // fixed wings symbol
    c.save();
    c.strokeStyle = COL.amber;
    c.lineWidth = 2 * u;
    c.beginPath();
    c.moveTo(cx - r * 0.5, cy); c.lineTo(cx - r * 0.16, cy);
    c.moveTo(cx + r * 0.5, cy); c.lineTo(cx + r * 0.16, cy);
    c.stroke();
    c.fillStyle = COL.amber;
    c.beginPath(); c.arc(cx, cy, 2 * u, 0, Math.PI * 2); c.fill();
    c.restore();
    this.label('ATT', cx, cy + r * 0.72, { size: 6.5 * u, align: 'center', color: 'rgba(242,169,59,0.55)' });
  }

  gaugeCompass(cx, cy, r, s) {
    const c = this.ctx;
    const u = this.h / 720;
    this.gaugeBase(cx, cy, r);
    c.save();
    c.beginPath(); c.arc(cx, cy, r * 0.95, 0, Math.PI * 2); c.clip();
    const hdg = s.heading;
    for (let d = -60; d <= 60; d += 10) {
      const h = ((hdg + d) % 360 + 360) % 360;
      const x = cx + d * (r / 62);
      c.strokeStyle = 'rgba(235,245,255,0.55)';
      c.beginPath(); c.moveTo(x, cy - r * 0.52); c.lineTo(x, cy - (d % 30 === 0 ? r * 0.34 : r * 0.42)); c.stroke();
      if (d % 30 === 0) {
        const label = h === 0 ? 'N' : h === 90 ? 'E' : h === 180 ? 'S' : h === 270 ? 'W' : String(Math.round(h / 10)).padStart(2, '0');
        c.font = `600 ${8 * u}px ${MONO}`;
        c.fillStyle = h === 0 ? COL.amberHot : 'rgba(235,245,255,0.9)';
        c.textAlign = 'center';
        c.fillText(label, x, cy - r * 0.18);
      }
    }
    c.restore();
    c.fillStyle = COL.amber;
    c.beginPath();
    c.moveTo(cx, cy - r * 0.68); c.lineTo(cx - 4 * u, cy - r * 0.60); c.lineTo(cx + 4 * u, cy - r * 0.60);
    c.fill();
    this.label('HDG', cx, cy + r * 0.28, { size: 6.5 * u, align: 'center', color: 'rgba(242,169,59,0.55)' });
    this.value(String(Math.round(hdg)).padStart(3, '0'), cx, cy + r * 0.62, { size: 11 * u, align: 'center', color: COL.amberHot });
  }

  gaugeRpm(cx, cy, r, s) {
    const c = this.ctx;
    this.gaugeBase(cx, cy, r, 'ENGINE');
    this.ticks(cx, cy, r, -130, 130, 10, 1, (t) => String(Math.round(t * 100)));
    c.save();
    c.strokeStyle = 'rgba(255, 93, 93, 0.85)';
    c.lineWidth = 2 * this.h / 720;
    c.beginPath();
    c.arc(cx, cy, r * 0.9, (-130 + 260 * 0.92) * DEG - Math.PI / 2, (-130 + 260) * DEG - Math.PI / 2);
    c.stroke();
    c.restore();
    this.needle(cx, cy, r, -130 + 260 * clamp(s.rpm, 0, 1));
    c.fillStyle = 'rgba(6, 9, 13, 0.85)';
    c.fillRect(cx - r * 0.3, cy + r * 0.30, r * 0.6, r * 0.22);
    this.value(`${Math.round(s.rpm * 100)}`, cx, cy + r * 0.49, { size: 11 * this.h / 720, align: 'center', color: COL.amberHot });
  }

  gaugeVsi(cx, cy, r, s) {
    const c = this.ctx;
    this.gaugeBase(cx, cy, r, 'FUEL / VSI');
    // fuel arc around the outside
    c.save();
    c.strokeStyle = 'rgba(255,255,255,0.12)';
    c.lineWidth = 4 * this.h / 720;
    c.beginPath(); c.arc(cx, cy, r * 0.78, Math.PI * 0.55, Math.PI * 0.95); c.stroke();
    c.strokeStyle = s.fuelPct < 0.2 ? COL.red : COL.cyan;
    c.beginPath(); c.arc(cx, cy, r * 0.78, Math.PI * 0.55, Math.PI * (0.55 + 0.4 * clamp(s.fuelPct, 0, 1))); c.stroke();
    c.restore();
    this.ticks(cx, cy, r, -120, 120, 8, 2, (t) => String(Math.round((t - 0.5) * 20)));
    this.needle(cx, cy, r, -120 + 240 * clamp((s.vario + 10) / 20, 0, 1), 2.2, '#7fe0ef');
    c.fillStyle = 'rgba(6, 9, 13, 0.85)';
    c.fillRect(cx - r * 0.36, cy + r * 0.30, r * 0.72, r * 0.22);
    this.value(`${s.vario >= 0 ? '+' : ''}${s.vario.toFixed(1)}`, cx, cy + r * 0.49, { size: 10 * this.h / 720, align: 'center', color: COL.amberHot });
  }

  engineStrip(x, y, w, h, s) {
    const c = this.ctx;
    const u = this.h / 720;
    c.fillStyle = 'rgba(5, 8, 12, 0.9)';
    c.fillRect(x - w / 2, y - h / 2, w, h);
    c.strokeStyle = 'rgba(242, 169, 59, 0.3)';
    c.strokeRect(x - w / 2 + 0.5, y - h / 2 + 0.5, w - 1, h - 1);
    this.label('THR', x - w / 2 + 8 * u, y - h / 2 + 14 * u, { size: 6.5 * u, spacing: '1.4px' });
    this.label('FUEL', x - w / 2 + 8 * u, y + h / 2 - 7 * u, { size: 6.5 * u, spacing: '1.4px' });
    // throttle tape
    for (let i = 0; i <= 10; i++) {
      const bx = x - w / 2 + 44 * u + i * 14 * u;
      c.fillStyle = i / 10 <= s.throttle ? COL.amber : 'rgba(255,255,255,0.13)';
      c.fillRect(bx, y - h / 2 + 9 * u, 9 * u, 14 * u);
    }
    // fuel tape
    for (let i = 0; i <= 10; i++) {
      const bx = x - w / 2 + 44 * u + i * 14 * u;
      const on = i / 10 <= s.fuelPct;
      c.fillStyle = on ? (s.fuelPct < 0.2 ? COL.red : COL.cyan) : 'rgba(255,255,255,0.13)';
      c.fillRect(bx, y + h / 2 - 12 * u, 9 * u, 6 * u);
    }
    this.value(`${Math.round(s.throttle * 100)}%`, x + w / 2 - 6 * u, y + 2 * u, { size: 10 * u, align: 'right', color: COL.amberHot });
  }

  throttleQuadrant(x, y, s) {
    const c = this.ctx;
    const u = this.h / 720;
    c.save();
    c.translate(x, y);
    c.fillStyle = '#14181e';
    c.beginPath();
    c.roundRect(-16 * u, -40 * u, 34 * u, 148 * u, 4 * u);
    c.fill();
    c.strokeStyle = 'rgba(150, 175, 200, 0.25)';
    c.stroke();
    // slot
    c.fillStyle = '#07090c';
    c.fillRect(-2 * u, -30 * u, 6 * u, 128 * u);
    // lever
    const ly = -30 * u + (1 - s.throttle) * 118 * u;
    c.fillStyle = '#2a3038';
    c.beginPath();
    c.roundRect(-9 * u, ly - 13 * u, 20 * u, 14 * u, 3 * u);
    c.fill();
    c.fillStyle = COL.amber;
    c.fillRect(-7 * u, ly - 7 * u, 16 * u, 3 * u);
    c.restore();
  }

  drawRoute(x, y, w, h, s) {
    const c = this.ctx;
    const u = this.h / 720;
    c.save();
    c.fillStyle = 'rgba(5, 9, 14, 0.92)';
    c.fillRect(x, y, w, h);
    c.strokeStyle = 'rgba(88, 216, 232, 0.30)';
    c.lineWidth = 1;
    c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    const t = s.target;
    this.label(t ? 'NEXT GATE' : 'RUNWAY', x + 8 * u, y + 13 * u, { size: 6.5 * u, spacing: '1.6px', color: COL.cyan });
    if (t) {
      this.value(`${(t.distance / 1000).toFixed(2)}`, x + 8 * u, y + 36 * u, { size: 16 * u, color: COL.cyan });
      this.label('KM', x + 52 * u, y + 35 * u, { size: 6.5 * u, color: 'rgba(120,200,215,0.7)' });
      // relative bearing triangle
      const rel = Math.atan2(t.screenX, Math.max(0.05, t.screenY));
      c.save();
      c.translate(x + w - 26 * u, y + 26 * u);
      c.rotate(clamp(rel, -1.4, 1.4));
      c.fillStyle = COL.amber;
      c.beginPath();
      c.moveTo(0, -9 * u); c.lineTo(6 * u, 6 * u); c.lineTo(0, 2 * u); c.lineTo(-6 * u, 6 * u);
      c.fill();
      c.restore();
    } else {
      this.value(`${(s.approach ? s.approach.dist / 1000 : 0).toFixed(1)}`, x + 8 * u, y + 36 * u, { size: 16 * u, color: COL.cyan });
      this.label('KM', x + 52 * u, y + 35 * u, { size: 6.5 * u, color: 'rgba(120,200,215,0.7)' });
    }
    this.label('SOUTHERN CIRCUIT', x + 8 * u, y + 54 * u, { size: 5.8 * u, color: 'rgba(150,170,190,0.45)', spacing: '1.2px' });
    c.restore();
  }

  drawStick(x, y, s) {
    const c = this.ctx;
    const u = this.h / 720;
    c.save();
    c.translate(x, y);
    // column shaft
    c.fillStyle = '#0c1015';
    c.beginPath();
    c.moveTo(-14 * u, 0);
    c.lineTo(-9 * u, -52 * u);
    c.lineTo(9 * u, -52 * u);
    c.lineTo(14 * u, 0);
    c.closePath();
    c.fill();
    // grip, deflecting with control input
    const tilt = clamp(s.rollInput ?? 0, -1, 1) * 0.09;
    c.rotate(tilt);
    const grip = c.createLinearGradient(-24 * u, -78 * u, 24 * u, -50 * u);
    grip.addColorStop(0, '#232a32');
    grip.addColorStop(1, '#10141a');
    c.fillStyle = grip;
    c.beginPath();
    c.roundRect(-25 * u, -80 * u, 50 * u, 32 * u, 10 * u);
    c.fill();
    c.strokeStyle = 'rgba(160, 185, 210, 0.3)';
    c.stroke();
    c.fillStyle = COL.red;
    c.beginPath(); c.roundRect(-12 * u, -74 * u, 24 * u, 5 * u, 2 * u); c.fill();
    c.restore();
  }
}

export { FONT, MONO };
