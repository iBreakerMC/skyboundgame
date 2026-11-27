// Skybound: Southern Circuit — game orchestration: state machine, simulation
// loop, effects, progress saving and screenshot staging.

import { Renderer } from './renderer.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { AudioEngine } from './audio.js';
import { FlightModel, headingOf, pitchOf, rollOf } from './flight.js';
import { MissionRunner, getMission, MISSION_LIST, approachInfo, evaluateLanding } from './missions.js';
import { Camera, CameraRig, CinematicCamera } from './camera.js';
import { EffectPool, SpriteSystem } from './particles.js';
import { UI, loadSettings, loadSave, writeSave, saveSettings } from './ui.js';
import { AIRPORTS, heightAt } from './world.js';
import { SpriteSystem as _SS } from './particles.js';
import { clamp, DEG, mat4, m4mul, qFromEuler, qRotate, v3 } from './math.js';

/** Simulation substep in seconds: 120 Hz keeps the flight model stable at any frame rate. */
const SIM_STEP = 1 / 120;

const glCanvas = document.getElementById('gl');
const hudCanvas = document.getElementById('hud');

class Game {
  constructor() {
    this.settings = loadSettings();
    this.save = loadSave();
    this.audio = new AudioEngine();
    this.flight = new FlightModel();
    this.runner = new MissionRunner();
    this.camera = new Camera();
    this.rig = new CameraRig(this.camera);
    this.cine = new CinematicCamera(this.camera);
    this.time = 0;
    this.mode = 'menu';
    this.cockpit = false;
    this.storm = 0;
    this.mission = null;
    this.missionId = MISSION_LIST[0].id;
    this.lastInput = 0;
    this.fps = 60;
    this.fpsAcc = 0;
    this.fpsFrames = 0;
    this.banner = null;
    this.announce = null;
    this.effects = null;
    this.rain = [];
    this.pendingResult = null;
    this.frozen = false;
    this.shotHold = null;
    this.touchTime = 0;
    this.hintTimer = 0;
    this.freeFlight = false;
  }

  init() {
    this.renderer = new Renderer(glCanvas);
    this.renderer.setQuality(this.settings.quality);
    this.hud = new Hud(hudCanvas);
    this.hud.uiScale = this.settings.hud;
    this.input = new Input(glCanvas, this.settings);
    this.ui = new UI({
      onAction: (a, p) => this.onAction(a, p),
      settings: this.settings,
      save: this.save,
    });

    this.effects = new EffectPool(this.renderer.gl, 600);
    this.lightSystems = this.buildLightSystems();
    this.rainSystem = new SpriteSystem(this.renderer.gl, 700, 1);
    this.lastInput = performance.now();

    this.input.onFirstInput = () => {
      this.audio.start();
      this.audio.resume();
      this.audio.setVolume(this.settings.volume);
      this.audio.setEngineVolume(this.settings.engine);
    };

    this.resize();
    window.addEventListener('resize', () => this.resize());

    this.ui.showBoot(true);
    const shot = new URLSearchParams(location.search).get('shot');
    setTimeout(() => {
      this.ui.showBoot(false);
      if (shot) this.setupShot(shot);
      else this.enterMenu();
    }, 900);

    window.__game = this;
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  buildLightSystems() {
    const gl = this.renderer.gl;
    const sets = this.renderer.scenery.sprites;
    const make = (arr, color, mode = 2) => {
      if (!arr.length) return null;
      const s = new SpriteSystem(gl, arr.length + 4, mode);
      s.begin();
      for (const [x, y, z, size] of arr) s.push(x, y, z, size);
      s.upload();
      s.color = color;
      return s;
    };
    return [
      make(sets.white, [1.0, 0.96, 0.86]),
      make(sets.amber, [1.0, 0.66, 0.28]),
      make(sets.red, [1.0, 0.28, 0.24]),
      make(sets.green, [0.35, 1.0, 0.55]),
    ].filter(Boolean);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.settings.quality === 'low' ? 1 : 1.5);
    this.viewW = w; this.viewH = h;
    this.renderer.resize(w, h, dpr);
    this.hud.resize(w, h, dpr);
    this.hud.uiScale = this.settings.hud;
  }

  /* ----------------------------------------------------------------- modes */
  enterMenu() {
    this.mode = 'menu';
    this.ui.hide();
    this.ui.refreshMenu();
    this.ui.show('menu');
    this.storm = 0;
    this.banner = null;
    this.announce = null;
    this.time = 0;
    this.freeFlight = false;
    this.runner.reset();
    this.runner.state = 'idle';
    this.renderer.checkpoints.setCheckpoints([]);

    const pois = AIRPORTS[0];
    this.flight.reset({
      position: [700, 330, 2680],
      heading: 268,
      speed: 92,
      throttle: 0.55,
      fuel: 200,
      onGround: false,
    });
    this.flight.position[1] = Math.max(heightAt(700, 2680) + 300, 330);
    this.rig.cockpitMode = false;
    this.aircraftAttract = true;
  }

  startMission(id) {
    const mission = getMission(id);
    this.mission = mission;
    this.missionId = id;
    this.freeFlight = false;
    this.storm = mission.storm;
    this.flight.reset(mission.spawn);
    this.runner.start(mission, this.flight);
    this.renderer.checkpoints.setCheckpoints(mission.checkpoints);
    this.renderer.checkpoints.update(0.016);
    this.cockpit = false;
    this.rig.reset();
    this.mode = 'flying';
    this.ui.hide();
    this.announce = {
      kicker: mission.code + ' · ' + mission.difficulty.toUpperCase(),
      title: mission.name,
      sub: mission.objectives[0],
      t: 0,
      duration: 4.2,
    };
    this.banner = null;
    this.pendingResult = null;
    this.effects.items = [];
    this.hintTimer = 0;
    this.audio.start();
    if (this.input) this.input.setEnabled(true);
  }

  startFreeFlight() {
    const mission = getMission('harbour-departure');
    mission.checkpoints = [];
    mission.name = 'Free Flight';
    mission.code = 'FREE FLIGHT';
    mission.brief = 'Explore the Southern Circuit.';
    mission.storm = 0;
    this.mission = mission;
    this.freeFlight = true;
    this.storm = 0;
    this.flight.reset({
      position: [-400, 900, 1600],
      heading: 300,
      speed: 100,
      throttle: 0.62,
      fuel: 240,
      onGround: false,
    });
    this.runner.start(mission, this.flight);
    this.renderer.checkpoints.setCheckpoints([]);
    this.cockpit = false;
    this.rig.reset();
    this.mode = 'flying';
    this.ui.hide();
    this.announce = { kicker: 'FREE FLIGHT', title: 'Southern Circuit', sub: 'No objectives. Fly the range.', t: 0, duration: 4.5 };
    this.banner = null;
    this.audio.start();
    this.input.setEnabled(true);
  }

  restartMission() {
    if (this.freeFlight) this.startFreeFlight(); else this.startMission(this.missionId);
  }

  pause() {
    if (this.mode !== 'flying') return;
    this.mode = 'paused';
    this.ui.showPause(this.mission?.name ?? 'Sortie');
    this.input.setEnabled(false);
  }

  resume() {
    if (this.mode !== 'paused') return;
    this.mode = 'flying';
    this.ui.hide();
    this.input.setEnabled(true);
    this.lastInput = performance.now();
  }

  /* --------------------------------------------------------------- actions */
  onAction(a, payload) {
    switch (a) {
      case 'hover': this.audio.hover(); break;
      case 'deploy': {
        const next = MISSION_LIST.find((m) => !this.save.missions[m.id] || this.save.missions[m.id].medal === 'none')
          ?? MISSION_LIST[0];
        this.audio.click();
        this.ui.showBriefing(next.id);
        break;
      }
      case 'missions': this.audio.click(); this.ui.refreshMenu(); this.ui.show('missions'); break;
      case 'briefing': this.audio.click(); this.ui.showBriefing(payload); break;
      case 'launch': {
        this.audio.click();
        const id = document.getElementById('brief-launch').dataset.mission;
        this.startMission(id || this.missionId);
        break;
      }
      case 'freeflight': this.audio.click(); this.startFreeFlight(); break;
      case 'controls': this.audio.click(); this.backTo = this.ui.current; this.ui.show('controls'); break;
      case 'settings': this.audio.click(); this.backTo = this.ui.current; this.ui.show('settings'); break;
      case 'back': {
        this.audio.click();
        if (this.backTo === 'pause') this.ui.showPause(this.mission?.name ?? 'Sortie');
        else if (this.backTo === 'menu' || !this.backTo) { this.ui.refreshMenu(); this.ui.show('menu'); }
        else this.ui.show(this.backTo);
        break;
      }
      case 'menu': this.audio.click(); this.enterMenu(); break;
      case 'resume': this.audio.click(); this.resume(); break;
      case 'restart': this.audio.click(); this.restartMission(); break;
      case 'abort': this.audio.click(); this.enterMenu(); break;
      case 'result-retry': this.audio.click(); this.startMission(this.missionId); break;
      case 'result-menu': this.audio.click(); this.enterMenu(); break;
      case 'result-next': {
        this.audio.click();
        const i = MISSION_LIST.findIndex((m) => m.id === this.missionId);
        const next = MISSION_LIST[i + 1];
        if (next) this.ui.showBriefing(next.id); else this.enterMenu();
        break;
      }
      case 'setting-changed':
        if (payload === 'quality') { this.renderer.setQuality(this.settings.quality); this.resize(); }
        if (payload === 'volume') this.audio.setVolume(this.settings.volume);
        if (payload === 'engine') this.audio.setEngineVolume(this.settings.engine);
        this.hud.uiScale = this.settings.hud;
        break;
      default: break;
    }
  }

  /* ------------------------------------------------------------- simulation */
  frame() {
    // A fixed simulation step, fed by the wall clock: the aircraft behaves the same at 30 fps and at
    // 500 fps, and a long stall cannot run the world in slow motion. Time the frame from
    // performance.now() rather than the animation-frame timestamp, which lags under an unthrottled
    // refresh.
    const now = performance.now();
    const dtFrame = Math.max(0.0005, (now - this.last) / 1000);
    this.last = now;
    this.fpsAcc += Math.min(dtFrame, 0.1);
    this.fpsFrames++;
    if (this.fpsAcc > 0.4) {
      this.fps = this.fpsFrames / this.fpsAcc;
      this.fpsAcc = 0; this.fpsFrames = 0;
      if (this.ui && this.mode === 'menu') this.ui.setFps(this.fps);
    }
    // Catch up to the wall clock across a stall rather than falling into slow motion: half a second
    // of backlog is 60 flight steps, which is cheap next to drawing the frame.
    this.acc = Math.min((this.acc ?? 0) + dtFrame, 0.50);
    try {
      let steps = 0;
      while (this.acc >= SIM_STEP && steps < 60) {
        this.update(SIM_STEP);
        this.acc -= SIM_STEP;
        steps++;
      }
      this.render();
    } catch (err) {
      if (!this.frameError) console.error('frame error', err && err.stack ? err.stack : err);
      this.frameError = err;
    }
    requestAnimationFrame(() => this.frame());
  }

  update(dt) {
    this.time += dt;
    if (this.shotHold) {
      // keep a staged screenshot pose locked while the world moves
      qFromEuler(this.flight.orient, this.shotHold.heading * DEG, this.shotHold.pitch * DEG, this.shotHold.roll * DEG);
      const f = qRotate(v3(), this.flight.orient, [0, 0, -1]);
      const v = this.shotHold.speed;
      this.flight.velocity[0] = f[0] * v;
      this.flight.velocity[1] = this.shotHold.climb;
      this.flight.velocity[2] = f[2] * v;
    }

    if (this.mode === 'flying') {
      const controls = this.input.update(dt);
      // A staged screenshot freezes the aeroplane where it was framed, so the capture latency of the
      // screenshot harness cannot fly it a kilometre past the gate it is meant to be showing.
      if (!this.shotFreeze) {
        this.flight.step(dt, controls, heightAt);
        this.updateHints(dt);
        if (!(this.shotLanding && this.runner.state === 'landed')) this.runner.update(dt, this.flight);
        this.handleEvents(this.runner.drain());
        this.updateEffects(dt);
        this.updateWarnings();
      }
      if (this.announce) {
        this.announce.t += dt;
        if (this.announce.t > this.announce.duration) this.announce = null;
      }
      if (this.banner) {
        this.banner.t += dt;
        if (this.banner.t > 2.8) this.banner = null;
      }
      this.aircraftState = {
        rpm: this.flight.rpm,
        onGround: this.flight.onGround,
        altitude: this.flight.position[1] - heightAt(this.flight.position[0], this.flight.position[2]),
        gearRetractAlt: this.flight.gearRetractAlt,
        rollInput: this.input.controls.roll,
        pitchInput: this.input.controls.pitch,
        yawInput: this.input.controls.yaw,
      };
    } else if (this.mode === 'menu') {
      this.aircraftState = {
        rpm: 0.26, onGround: false, altitude: 300, gearRetractAlt: 10,
        rollInput: Math.sin(this.time * 0.4) * 0.12,
        pitchInput: 0.05, yawInput: 0,
      };
      // a slow drift keeps the attract view alive
      const f = qRotate(v3(), this.flight.orient, [0, 0, -1]);
      this.flight.position[0] += f[0] * 8 * dt;
      this.flight.position[2] += f[2] * 8 * dt;
      this.flight.position[1] += Math.sin(this.time * 0.3) * 0.35 * dt;
    } else if (this.mode === 'paused' || this.mode === 'result') {
      this.aircraftState = this.aircraftState ?? { rpm: this.flight.rpm, onGround: this.flight.onGround, altitude: 100, gearRetractAlt: 40, rollInput: 0, pitchInput: 0, yawInput: 0 };
    }

    this.renderer.aircraft.update(dt, this.aircraftState);
    this.renderer.scenery.update(dt);
    this.renderer.checkpoints.update(dt);
    this.audio.update({
      rpm: this.flight.rpm,
      speedKmh: this.flight.airspeedKmh,
      playing: this.mode === 'flying' || this.mode === 'menu',
      storm: this.storm,
    });

    // camera — left untouched by a frozen staged shot, so the capture keeps the framing the live
    // chase camera had settled into
    if (this.shotFreeze) {
      this.handleKeys();
      return;
    }
    const aspect = this.viewW / this.viewH;
    if (this.mode === 'menu') {
      this.cine.update(dt, this.flight.position, 24, 6.5);
      this.camera.fov = 52;
      this.camera.setProjection(aspect);
    } else {
      this.rig.mode = this.cockpit ? 'cockpit' : 'chase';
      this.rig.update(dt, this.flight, {
        groundAt: heightAt,
        speedKmh: this.flight.airspeedKmh,
        stall: this.flight.stall,
        turbulence: this.flight.turbulence,
        gLoad: this.flight.gLoad,
        cockpit: this.cockpit,
        aspect,
      });
    }

    this.handleKeys();
  }

  handleKeys() {
    for (const a of this.input.consumeActions()) {
      if (a === 'camera' && this.mode === 'flying') {
        this.cockpit = !this.cockpit;
        this.audio.click();
      } else if (a === 'pause') {
        if (this.mode === 'flying') this.pause();
        else if (this.mode === 'paused') this.resume();
      } else if (a === 'restart' && (this.mode === 'flying' || this.mode === 'paused')) {
        this.restartMission();
      } else if (a === 'mute') {
        const m = this.audio.toggleMute();
        this.settings.muted = m;
        this.banner = { text: m ? 'AUDIO MUTED' : 'AUDIO ON', t: 0, tone: 'neutral' };
      } else if (a === 'hud') {
        this.hud.detail = !this.hud.detail;
      }
    }
  }

  updateHints(dt) {
    const hints = this.mission?.hints;
    if (!hints || this.freeFlight) return;
    this.hintTimer += dt;
    const h = hints[this.hintIndex];
    if (h && this.runner.time >= h.t) {
      this.banner = { text: h.text, t: 0, tone: 'hint', duration: 5.2 };
      this.hintIndex++;
    }
  }

  updateEffects(dt) {
    const ac = this.flight;
    const groundH = heightAt(ac.position[0], ac.position[2]);
    const agl = ac.position[1] - groundH;

    // wake turbulence dust at low level over land
    if (agl < 22 && !ac.onGround && ac.airspeedKmh > 120 && Math.random() < 0.5) {
      const f = qRotate(v3(), ac.orient, [0, 0, -1]);
      this.effects.spawn(
        ac.position[0] - f[0] * 8 + (Math.random() - 0.5) * 6,
        groundH + 0.6,
        ac.position[2] - f[2] * 8 + (Math.random() - 0.5) * 6,
        { life: 1.2, size: 3.2, grow: 2.4, vy: 1.2, drag: 1.8, gravity: -0.1 },
      );
    }
    // rain in weather
    if (this.storm > 0.2) {
      const rate = this.storm * 260;
      let n = rate * dt;
      while (n > 0) {
        if (Math.random() < n) {
          const cam = this.camera.position;
          this.rain.push({
            x: cam[0] + (Math.random() - 0.5) * 260,
            y: cam[1] + 60 + Math.random() * 50,
            z: cam[2] + (Math.random() - 0.5) * 260,
            life: 0,
            vy: -95 - Math.random() * 30,
          });
        }
        n -= 1;
      }
    }
    for (const r of this.rain) {
      r.life += dt;
      r.y += r.vy * dt;
      r.x += this.flight.wind[0] * dt * 0.6;
      r.z += this.flight.wind[2] * dt * 0.6;
    }
    this.rain = this.rain.filter((r) => r.life < 2.6 && r.y > this.camera.position[1] - 140);

    this.effects.update(dt, heightAt);
  }

  updateWarnings() {
    const ac = this.flight;
    const w = [];
    const groundH = heightAt(ac.position[0], ac.position[2]);
    const agl = ac.position[1] - groundH;
    if (ac.stall > 0.15) w.push({ text: 'STALL', urgent: true });
    if (agl < 95 && ac.velocity[1] < -12 && !ac.onGround) w.push({ text: 'TERRAIN · PULL UP', urgent: true });
    if (ac.airspeedKmh > 470) w.push({ text: 'OVERSPEED', color: 'rgba(242,169,59,0.95)' });
    if (ac.fuel <= 0) w.push({ text: 'FLAME OUT · NO FUEL', urgent: true });
    else if (ac.fuel / 240 < 0.14) w.push({ text: 'LOW FUEL', color: 'rgba(242,169,59,0.95)' });
    this.warnings = w;
    if (w.length && ac.stall > 0.15 && this.time - (this.lastStallBeep ?? 0) > 1.0) {
      this.audio.stallHorn();
      this.lastStallBeep = this.time;
    }
  }

  handleEvents(events) {
    for (const e of events) {
      if (e.type === 'checkpoint') {
        this.audio.checkpoint();
        const cp = this.mission.checkpoints[e.index - 1];
        if (cp) {
          for (let i = 0; i < 16; i++) {
            this.effects.spawn(cp.position[0], cp.position[1], cp.position[2], {
              life: 0.9, size: 2.2, grow: 2.4,
              vx: (Math.random() - 0.5) * 26, vy: (Math.random() - 0.5) * 26, vz: (Math.random() - 0.5) * 26,
              drag: 1.2, gravity: 0,
            });
          }
        }
        if (this.runner.next < this.runner.cpTotal) {
          const n = this.mission.checkpoints[this.runner.next];
          this.banner = { text: `GATE ${e.index} CLEARED · ${Math.round(e.accuracy * 100)}%`, t: 0, tone: 'good', duration: 2.2 };
        } else {
          this.banner = { text: 'ALL GATES CLEARED · LAND NOW', t: 0, tone: 'good', duration: 2.6 };
        }
      } else if (e.type === 'landed') {
        this.audio.touchdown(e.landing.grade);
        this.lastLanding = e.landing;
        const ac = this.flight;
        const back = this.flight.forward ?? [0, 0, 1];
        for (let i = 0; i < 16; i++) {
          const s = Math.random() * 2 - 1;
          this.effects.spawn(
            ac.position[0] - back[0] * 6 + s * 3.2,
            ac.position[1] - 0.5,
            ac.position[2] - back[2] * 6 + s * 3.2,
            {
              life: 1.1, size: 1.1, grow: 1.5,
              vx: s * 9, vy: 0.8 + Math.random() * 1.4, vz: s * 9, drag: 1.9, gravity: 0.15,
            });
        }
        this.banner = {
          text: `${e.landing.label} LANDING · +${e.landing.points}`,
          t: 0, tone: e.landing.grade === 'rough' ? 'warn' : 'good', duration: 3.4,
        };
        this.rig.shake = Math.max(this.rig.shake, clamp(e.landing.sink / 8, 0.05, 0.5));
        if (this.shotLanding) {
          this.shotHold = null;
          this.flight.velocity[0] = 0;
          this.flight.velocity[1] = 0;
          this.flight.velocity[2] = 0;
          this.flight.throttle = 0;
        }
      } else if (e.type === 'failed') {
        this.audio.fail();
        this.rig.shake = 0.9;
        this.flash = 0.4;
        this.pendingResult = { failed: true, reason: e.reason, landing: e.landing };
        this.mode = 'result';
        setTimeout(() => this.showResult(true), 900);
      } else if (e.type === 'complete') {
        this.audio.success();
        this.audio.medal();
        this.pendingResult = { failed: false, score: e.score, medal: e.medal };
        this.mode = 'result';
        setTimeout(() => this.showResult(false), 1100);
      }
    }
  }

  showResult(failed) {
    const pr = this.pendingResult ?? {};
    const mission = this.mission ?? getMission(this.missionId);
    const score = failed ? 0 : (pr.score ?? 0);
    const prev = this.save.missions[this.missionId] ?? { best: 0, medal: 'none' };
    const best = Math.max(prev.best ?? 0, score);
    if (!failed) {
      const order = ['none', 'bronze', 'silver', 'gold'];
      const medal = order.indexOf(pr.medal) > order.indexOf(prev.medal) ? pr.medal : prev.medal;
      this.save.missions[this.missionId] = { best, medal, time: this.runner.time };
      this.save.hours = (this.save.hours ?? 0) + this.runner.time / 3600;
      writeSave(this.save);
    }
    const l = pr.landing ?? this.lastLanding;
    const stats = failed
      ? [
        { label: 'REASON', value: pr.reason ?? 'SORTIE LOST', tone: 'bad' },
        { label: 'GATES', value: `${this.runner.cpPassed}/${this.runner.cpTotal}` },
        { label: 'TIME', value: this.fmt(this.runner.time) },
        { label: 'FUEL', value: `${Math.round((this.flight.fuel / 240) * 100)}%` },
      ]
      : [
        { label: 'TIME', value: this.fmt(this.runner.time) },
        { label: 'GATES', value: `${this.runner.cpPassed}/${this.runner.cpTotal}` },
        {
          label: 'LANDING', value: l ? l.label : '--',
          tone: l?.grade === 'perfect' ? 'good' : l?.grade === 'rough' ? 'warn' : '',
        },
        { label: 'TOUCHDOWN', value: l ? `${l.sink.toFixed(1)} M/S` : '--', tone: l && l.sink > 3 ? 'warn' : 'good' },
      ];
    const i = MISSION_LIST.findIndex((m) => m.id === this.missionId);
    this.ui.showResult({
      failed,
      title: mission.name,
      subtitle: failed
        ? `${pr.reason ?? 'Sortie lost'}. The circuit is still open — try again.`
        : this.subtitleFor(pr.medal),
      medal: failed ? 'none' : (pr.medal ?? 'none'),
      stats,
      score,
      best,
      hasNext: i >= 0 && i < MISSION_LIST.length - 1,
    });
    this.ui.refreshMenu();
    this.audio.resume();
  }

  subtitleFor(medal) {
    if (medal === 'gold') return 'Textbook handling. The judges would call that a clean sheet.';
    if (medal === 'silver') return 'A solid sortie — tidy gates and a controlled arrival.';
    if (medal === 'bronze') return 'Through the circuit. There is time left on the table.';
    return 'Landed, but the line was ragged. Fly it again for a medal.';
  }

  fmt(t) {
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  /* ------------------------------------------------------------------ HUD */
  hudState() {
    const ac = this.flight;
    const groundH = heightAt(ac.position[0], ac.position[2]);
    const agl = ac.position[1] - groundH;
    const mission = this.mission;
    let target = null;
    const cp = this.runner.nextCheckpoint;
    if (cp) {
      const d = Math.hypot(cp.position[0] - ac.position[0], cp.position[1] - ac.position[1], cp.position[2] - ac.position[2]);
      const clip = this.project(cp.position);
      target = { index: this.runner.next, distance: d, screenX: clip.x, screenY: clip.y, inFront: clip.front };
    }
    let approach = null;
    if (mission && this.runner.state !== 'idle') {
      const info = approachInfo(ac, mission.landing.ap);
      if (info.dist < 7000) approach = info;
    }
    return {
      cockpit: this.cockpit,
      speed: ac.airspeedKmh,
      altitude: ac.position[1],
      heading: headingOf(ac.orient),
      pitch: pitchOf(ac.orient),
      roll: rollOf(ac.orient),
      vario: ac.velocity[1],
      throttle: ac.throttle,
      rpm: ac.rpm,
      fuelPct: ac.fuel / 240,
      gLoad: ac.gLoad,
      stall: ac.stall,
      gearDown: this.renderer.aircraft.gear > 0.5,
      missionCode: mission?.code ?? '',
      missionName: mission?.name ?? 'Free Flight',
      objective: this.runner.objective,
      cpPassed: this.runner.cpPassed,
      cpTotal: this.runner.cpTotal,
      time: this.runner.time,
      score: this.runner.score || this.estimateScore(),
      target,
      warnings: this.warnings,
      approach,
      announce: this.announce,
      banner: this.banner,
      rollInput: this.input.controls.roll,
      lowAlt: agl < 90 && ac.velocity[1] < -8,
      overSpeed: ac.airspeedKmh > 470,
      landing: this.lastLanding,
    };
  }

  estimateScore() {
    if (!this.runner.mission) return 0;
    return this.runner.cpPassed * 150 + this.runner.ringScores.reduce((a, b) => a + b * 90, 0);
  }

  project(world) {
    const m = this.camera.viewProj;
    const x = world[0], y = world[1], z = world[2];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    if (cw <= 0.001) return { x: 0, y: 0, front: false };
    return { x: cx / cw, y: cy / cw, front: true };
  }

  /* --------------------------------------------------------------- render */
  render() {
    const sprites = (env) => this.drawSprites(env);
    this.renderer.render({
      camera: this.camera,
      aircraft: this.flight,
      time: this.time,
      storm: this.mode === 'flying' || this.mode === 'paused' || this.mode === 'result' ? this.storm : 0,
      sprites,
      flash: this.flash ?? 0,
      cockpit: this.cockpit && this.mode !== 'menu',
    });
    if (this.flash) this.flash = Math.max(0, this.flash - 0.02);

    if (this.mode === 'flying' || this.mode === 'paused' || this.mode === 'result') {
      this.hud.draw(this.hudState());
    } else {
      this.hud.clear();
    }
  }

  drawSprites(env) {
    for (const s of this.lightSystems) {
      s.draw(env, s.color, 2, 'add');
    }
    if (this.storm > 0.2 && this.rain.length) {
      this.rainSystem.begin();
      for (const r of this.rain) {
        this.rainSystem.push(r.x, r.y, r.z, 1.6, r.life);
      }
      this.rainSystem.upload();
      this.rainSystem.draw(env, [0.72, 0.80, 0.92], 1, 'alpha');
    }
    if (this.effects.items.length) {
      this.effects.build();
      this.effects.draw(env, [0.86, 0.84, 0.80]);
    }
  }

  /* --------------------------------------------------------------- screenshots */
  setupShot(name) {
    this.mode = 'flying';
    this.ui.hide();
    this.cockpit = false;
    this.storm = 0;
    const place = (missionId, index, opts = {}) => {
      const mission = getMission(missionId);
      this.mission = mission;
      this.missionId = missionId;
      const cp = mission.checkpoints[index];
      const prev = mission.checkpoints[Math.max(0, index - 1)];
      const heading = Math.atan2(cp.position[0] - prev.position[0], -(cp.position[2] - prev.position[2])) / DEG;
      this.flight.reset({
        position: [
          cp.position[0] - Math.sin(heading * DEG) * (opts.back ?? 260),
          cp.position[1] + (opts.dy ?? 0),
          cp.position[2] + Math.cos(heading * DEG) * (opts.back ?? 260),
        ],
        heading,
        speed: opts.speed ?? 108,
        throttle: opts.throttle ?? 0.78,
        fuel: 210,
        onGround: false,
      });
      mission.checkpoints.forEach((c, i) => {
        c.state = i < index ? 'passed' : i === index ? 'next' : 'pending';
      });
      this.runner.start(mission, this.flight);
      this.runner.next = index;
      this.runner.cpPassed = index;
      this.runner.time = opts.time ?? 74;
      this.runner.ringScores = new Array(index).fill(0.72);
      this.renderer.checkpoints.setCheckpoints(mission.checkpoints);
      this.renderer.checkpoints.rings.forEach((r, i) => {
        r.state = i < index ? 'passed' : i === index ? 'next' : 'pending';
      });
      this.shotHold = {
        heading, pitch: opts.pitch ?? 1.5, roll: opts.roll ?? 0,
        speed: opts.speed ?? 108, climb: opts.climb ?? 0,
      };
      this.announce = null;
      this.banner = opts.banner ?? null;
      this.rig.reset();
      this.rig.override = opts.cam ?? null;
      this.cockpit = !!opts.cockpit;
      this.renderer.aircraft.gear = 1;
    };

    if (name === 'hero') {
      const q = new URLSearchParams(location.search);
      place('harbour-departure', Number(q.get('cp') ?? 8), {
        back: Number(q.get('back') ?? 620), roll: Number(q.get('roll') ?? -24),
        pitch: Number(q.get('pitch') ?? 1.5), speed: 118, time: 96, dy: Number(q.get('dy') ?? 26),
        cam: { dist: Number(q.get('cd') ?? 8.4), height: 2.2, fov: 50 },
      });
    } else if (name === 'alpine') {
      const q = new URLSearchParams(location.search);
      place('alpine-thread', Number(q.get('cp') ?? 4), {
        back: Number(q.get('back') ?? 320), roll: Number(q.get('roll') ?? 34),
        pitch: Number(q.get('pitch') ?? -1), speed: 112, time: 118, dy: Number(q.get('dy') ?? 10),
      });
    } else if (name === 'cockpit') {
      const mission = getMission('harbour-departure');
      this.mission = mission;
      this.missionId = mission.id;
      const ap = mission.landing.ap;
      const f = mission.landing.frame;
      const dist = 1500;
      const px = ap.x - f.dir[0] * dist + f.right[0] * 10;
      const pz = ap.z - f.dir[2] * dist + f.right[2] * 10;
      const pos = [
        px,
        Math.max(ap.elevation + dist * Math.tan(3.2 * DEG), heightAt(px, pz) + 55),
        pz,
      ];
      this.flight.reset({
        position: pos, heading: (ap.heading * 180 / Math.PI), speed: 98, throttle: 0.32,
        fuel: 190, onGround: false,
      });
      this.runner.start(mission, this.flight);
      this.runner.next = mission.checkpoints.length;
      this.runner.cpPassed = mission.checkpoints.length - 1;
      this.runner.time = 212;
      this.renderer.checkpoints.setCheckpoints(mission.checkpoints);
      this.cockpit = true;
      this.shotHold = {
        heading: (ap.heading * 180 / Math.PI), pitch: -3, roll: 0, speed: 98, climb: -5.6,
      };
      this.banner = null;
      this.renderer.aircraft.gear = 1;
      this.rig.reset();
    } else if (name === 'landing') {
      const mission = getMission('harbour-departure');
      this.mission = mission;
      this.missionId = mission.id;
      const ap = mission.landing.ap;
      const f = mission.landing.frame;
      const approachDist = ap.length * 0.5 + 80;
      this.flight.reset({
        position: [
          ap.x - f.dir[0] * approachDist + f.right[0] * 2.5,
          ap.elevation + 7.0,
          ap.z - f.dir[2] * approachDist + f.right[2] * 2.5,
        ],
        heading: (ap.heading * 180 / Math.PI),
        speed: 58, throttle: 0.05, fuel: 168, onGround: false,
      });
      this.runner.start(mission, this.flight);
      this.runner.next = mission.checkpoints.length;
      this.runner.cpPassed = mission.checkpoints.length - 1;
      this.runner.time = 238;
      this.renderer.checkpoints.setCheckpoints(mission.checkpoints);
      this.renderer.aircraft.gear = 1;
      this.rig.reset();
      this.shotHold = { heading: (ap.heading * 180 / Math.PI), pitch: 1.2, roll: 0, speed: 58, climb: -3.2 };
      this.runner.airborne = true;
      this.shotLanding = true;
      this.effects.disabled = true;
    }
    this.input.setEnabled(false);
    const ready = () => {
      this.shotFreeze = true;
      window.__shotReady = true;
    };
    if (name === 'landing') {
      let waited = 0;
      const wait = setInterval(() => {
        waited += 60;
        if (this.runner.state === 'landed' || this.runner.state === 'complete' || waited > 18000) {
          clearInterval(wait);
          ready();
        }
      }, 60);
    } else {
      setTimeout(ready, 1400);
    }
  }
}

const game = new Game();
try {
  game.init();
} catch (err) {
  console.error(err);
  const fatal = document.getElementById('fatal');
  const msg = document.getElementById('fatal-msg');
  if (fatal) fatal.hidden = false;
  if (msg) msg.textContent = String(err && err.message ? err.message : err);
}
