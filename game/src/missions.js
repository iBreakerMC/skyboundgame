// The three-sortie campaign: route data, checkpoint sequencing, landing
// grading, scoring and medals.

import { clamp, DEG, v3, v3dot, v3sub } from './math.js';
import { AIRPORTS, airportById, heightAt, runwayFrame } from './world.js';

const RING_RADIUS = 30;

function routeWithVectors(route, radius = RING_RADIUS) {
  return route.map((p, i) => {
    const prev = route[Math.max(0, i - 1)];
    const next = route[Math.min(route.length - 1, i + 1)];
    const f = v3(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]);
    const l = Math.hypot(f[0], f[1], f[2]) || 1;
    return {
      position: v3(p[0], p[1], p[2]),
      forward: [f[0] / l, f[1] / l, f[2] / l],
      radius: p[3] ?? radius,
    };
  });
}

const MISSION_DEFS = [
  {
    id: 'harbour-departure',
    code: 'SORTIE 01',
    name: 'Harbour Departure',
    difficulty: 'Easy',
    tag: 'Coastal',
    brief:
      'South Head is at its best in this light. Take the Kestrel off Harbour Point, climb out over the ' +
      'Kaikoura cliffs and follow the illuminated gates down the coast past the village and the light. ' +
      'Then bring her back for a landing on the same strip.',
    objectives: [
      'Take off from runway 07',
      'Climb through the eight coastal gates',
      'Keep 200 m of terrain clearance',
      'Land back at Harbour Point',
    ],
    wx: { wind: '6 kt NE', vis: '40 km', cloud: 'Scattered 1,800 m', light: 'Golden hour' },
    start: { airport: 'harbour-point', onRunway: true, fuel: 210, throttle: 0 },
    landAt: 'harbour-point',
    targetTime: 250,
    storm: 0,
    thresholds: { gold: 3400, silver: 2400, bronze: 1500 },
    route: [
      [-1620, 330, 2180],
      [-780, 400, 2470],
      [140, 340, 2800],
      [1050, 280, 3180],
      [1860, 340, 3430],
      [2520, 360, 3020],
      [2320, 470, 2280],
      [1520, 560, 1760],
      [300, 520, 1420],
      [-1300, 420, 1500],
    ],
    hints: [
      { t: 1.5, text: 'HOLD SHIFT TO ADD POWER · 90% FOR TAKEOFF', key: 'throttle' },
      { t: 9, text: 'W AND S SET PITCH · LET HER FLY AT 140 KPH', key: 'pitch' },
      { t: 18, text: 'A AND D BANK THE WINGS · BALL IN THE CENTRE TURNS TIGHTEST', key: 'roll' },
      { t: 30, text: 'GATES PAY MORE THE CLOSER YOU THREAD THE CENTRE', key: 'gates' },
    ],
  },
  {
    id: 'alpine-thread',
    code: 'SORTIE 02',
    name: 'Alpine Thread',
    difficulty: 'Medium',
    tag: 'Mountain',
    brief:
      'A north-westerly is stacking cloud against the divide. Thread the Kestrel through the Horo ' +
      'valley, over the glacier lake and out past the shelf, then drop into Glacier Shelf from the north. ' +
      'The ridges do not move — you do.',
    objectives: [
      'Fly the alpine corridor at 1,100 m or above',
      'Clear all eight mountain gates',
      'Stay 120 m clear of ridges',
      'Land at Glacier Shelf',
    ],
    wx: { wind: '18 kt NW', vis: '25 km', cloud: 'Broken 2,600 m', light: 'Mid afternoon' },
    start: { airport: null, position: [-1720, 1560, -980], heading: 12, speed: 108, fuel: 235, throttle: 0.72 },
    landAt: 'glacier-shelf',
    targetTime: 260,
    storm: 0.12,
    thresholds: { gold: 3600, silver: 2600, bronze: 1600 },
    route: [
      [-1500, 1180, -1420],
      [-760, 1320, -1960],
      [120, 1280, -2450],
      [1020, 1200, -2900],
      [1860, 1130, -3240],
      [2060, 1060, -3780],
      [1780, 980, -4230],
      [1500, 910, -4480],
    ],
    hints: [
      { t: 2, text: 'ALPINE START · THROTTLE 70% CRUISE', key: 'cruise' },
      { t: 12, text: 'RIDGES RISE FAST · TRADE SPEED FOR ALTITUDE EARLY', key: 'terrain' },
    ],
  },
  {
    id: 'storm-approach',
    code: 'SORTIE 03',
    name: 'Storm Approach',
    difficulty: 'Hard',
    tag: 'Weather',
    brief:
      'The front has arrived early and Harbour Point is down to four kilometres visibility. Run the ' +
      'storm gates out over the bay, hold your heading through the gusts, then fly the approach to ' +
      'runway 25 with the crosswind trying to push you off the centreline.',
    objectives: [
      'Fly the six storm gates over the bay',
      'Hold heading through the gusts',
      'Line up on runway 25',
      'Touch down under 3 m/s sink',
    ],
    wx: { wind: '34 kt WSW', vis: '4 km', cloud: 'Overcast 400 m', light: 'Failing' },
    start: { airport: null, position: [2200, 700, 1400], heading: 236, speed: 105, fuel: 200, throttle: 0.68 },
    landAt: 'harbour-point',
    targetTime: 220,
    storm: 0.92,
    thresholds: { gold: 3200, silver: 2200, bronze: 1300 },
    route: [
      [1420, 560, 2050],
      [700, 500, 2680],
      [-160, 480, 3020],
      [-980, 520, 2900],
      [-1700, 520, 2560],
      [-2050, 460, 2150],
    ],
    hints: [
      { t: 2, text: 'STORM APPROACH · WATCH THE HEADING BUG', key: 'storm' },
      { t: 14, text: 'GUSTS PUSH THE NOSE · USE RUDDER, NOT BANK', key: 'rudder' },
    ],
  },
];

function runwayStart(apId) {
  const ap = airportById(apId);
  const frame = runwayFrame(ap);
  const start = v3(
    ap.x - frame.dir[0] * (ap.length * 0.46),
    ap.elevation + 1.0,
    ap.z - frame.dir[2] * (ap.length * 0.46),
  );
  return { ap, frame, start, heading: (ap.heading * 180) / Math.PI };
}

/** Build the playable mission object with resolved geometry. */
export function getMission(id) {
  const def = MISSION_DEFS.find((m) => m.id === id) ?? MISSION_DEFS[0];
  const mission = { ...def, checkpoints: routeWithVectors(def.route) };
  mission.landing = runwayStart(def.landAt);
  if (def.start.onRunway) {
    const r = runwayStart(def.start.airport);
    mission.spawn = {
      position: [r.start[0], r.start[1], r.start[2]],
      heading: r.heading,
      speed: 0,
      throttle: 0,
      fuel: def.start.fuel,
      onGround: true,
      pitch: 0,
    };
  } else {
    mission.spawn = {
      position: def.start.position,
      heading: def.start.heading,
      speed: def.start.speed,
      throttle: def.start.throttle,
      fuel: def.start.fuel,
      onGround: false,
      pitch: 0,
    };
  }
  return mission;
}

export const MISSION_LIST = MISSION_DEFS.map((m) => ({
  id: m.id, code: m.code, name: m.name, difficulty: m.difficulty, tag: m.tag,
  thresholds: m.thresholds, objectives: m.objectives, wx: m.wx,
}));

/* ------------------------------------------------------------ landing grade */
export function evaluateLanding(flight, ap) {
  const frame = runwayFrame(ap);
  const dx = flight.position[0] - ap.x;
  const dz = flight.position[2] - ap.z;
  const along = dx * frame.dir[0] + dz * frame.dir[2];
  const lat = dx * frame.right[0] + dz * frame.right[2];
  const onStrip = Math.abs(lat) < ap.width * 0.62 && Math.abs(along) < ap.length * 0.50;

  const f = [0, 0, -1];
  // heading of the aircraft projected on the ground
  const q = flight.orient;
  const fx = -(2 * (q[0] * q[2] + q[3] * q[1]));
  const fz = -(1 - 2 * (q[0] * q[0] + q[1] * q[1]));
  const hdgDot = fx * frame.dir[0] + fz * frame.dir[2];
  const alignment = Math.acos(clamp(hdgDot, -1, 1)) / DEG;

  const sink = Math.abs(flight.touchdownImpact || 0);
  const speed = flight.airspeedKmh;
  const centred = Math.abs(lat) < ap.width * 0.5;

  let grade = 'perfect';
  if (!onStrip) grade = 'crash';
  else if (sink > 6.5 || speed > 340 || alignment > 32) grade = 'crash';
  else if (sink > 3.4 || alignment > 16 || !centred) grade = 'rough';
  else if (sink > 1.9 || alignment > 9) grade = 'good';

  return {
    grade,
    onStrip,
    sink,
    speed,
    alignment,
    lat: Math.abs(lat),
    along,
    points: grade === 'perfect' ? 520 : grade === 'good' ? 330 : grade === 'rough' ? 140 : 0,
    label: grade === 'perfect' ? 'PERFECT' : grade === 'good' ? 'GOOD' : grade === 'rough' ? 'ROUGH' : 'CRASH',
  };
}

/* ---------------------------------------------------------------- approach */
export function approachInfo(flight, ap) {
  const frame = runwayFrame(ap);
  const dx = flight.position[0] - ap.x;
  const dz = flight.position[2] - ap.z;
  const along = dx * frame.dir[0] + dz * frame.dir[2];
  const lat = dx * frame.right[0] + dz * frame.right[2];
  const dist = Math.hypot(dx, dz);
  const ideal = ap.elevation + Math.max(0, dist - 200) * Math.tan(3.1 * DEG);
  const glideDev = clamp((flight.position[1] - ideal) / 70, -1.4, 1.4);
  const q = flight.orient;
  const fx = -(2 * (q[0] * q[2] + q[3] * q[1]));
  const fz = -(1 - 2 * (q[0] * q[0] + q[1] * q[1]));
  const hdgDot = fx * frame.dir[0] + fz * frame.dir[2];
  const alignment = Math.acos(clamp(hdgDot, -1, 1)) / DEG;
  return {
    dist,
    along,
    lat,
    glideDev,
    localiser: clamp(lat / (ap.width * 1.4), -1.4, 1.4),
    aligned: alignment < 24,
    alignment,
    locked: Math.abs(lat) < ap.width && alignment < 14,
    speed: Math.round(flight.airspeedKmh),
    sink: Math.max(0, -flight.velocity[1]),
    runway: ap,
  };
}

/* ------------------------------------------------------------------ runner */
export class MissionRunner {
  constructor() {
    this.state = 'idle';
    this.mission = null;
    this.events = [];
    this.reset();
  }

  reset() {
    this.state = 'idle';
    this.time = 0;
    this.cpPassed = 0;
    this.cpTotal = 0;
    this.ringScores = [];
    this.next = 0;
    this.stallTime = 0;
    this.gSamples = [];
    this.minClearance = 9999;
    this.crashReason = null;
    this.landing = null;
    this.landedAt = 0;
    this.airborne = false;
    this.score = 0;
    this.objective = '';
    this.hintIndex = 0;
  }

  start(mission, flight) {
    this.mission = mission;
    this.reset();
    this.state = 'flying';
    this.cpTotal = mission.checkpoints.length;
    this.objective = mission.checkpoints.length ? 'CLIMB OUT AND HIT GATE 1' : 'LAND AT ' + mission.landing.ap.name.toUpperCase();
    this.time = 0;
    this.lastPos = v3(flight.position[0], flight.position[1], flight.position[2]);
    this.landingAp = mission.landing.ap;
  }

  get nextCheckpoint() {
    if (!this.mission || this.next >= this.mission.checkpoints.length) return null;
    return this.mission.checkpoints[this.next];
  }

  update(dt, flight) {
    if (this.state !== 'flying' && this.state !== 'landed') return this.events;
    this.time += dt;
    this.stallTime += flight.stall > 0.3 ? dt : 0;
    this.gSamples.push(flight.gLoad);
    if (this.gSamples.length > 240) this.gSamples.shift();

    const ground = heightAt(flight.position[0], flight.position[2]);
    const clearance = flight.position[1] - ground;
    if (clearance < this.minClearance) this.minClearance = clearance;
    // A landing only counts once the sortie has actually left the ground: otherwise the bounce of a
    // takeoff roll would be scored as a touchdown.
    if (clearance > 25) this.airborne = true;

    if (this.state === 'flying') {
      const cp = this.nextCheckpoint;
      if (cp) {
        const d = v3sub(v3(), flight.position, cp.position);
        const dist = Math.hypot(d[0], d[1], d[2]);
        if (dist < cp.radius * 1.18) {
          const accuracy = clamp(1 - dist / (cp.radius * 1.18), 0, 1);
          this.ringScores.push(accuracy);
          this.cpPassed++;
          this.next++;
          this.events.push({ type: 'checkpoint', accuracy, index: this.cpPassed });
          this.objective = this.next < this.cpTotal
            ? `GATE ${this.next + 1} OF ${this.cpTotal}`
            : `LAND AT ${this.landingAp.name.toUpperCase()}`;
        } else {
          this.objective = `GATE ${this.next + 1} OF ${this.cpTotal} · ${Math.round(dist)} M`;
        }
      } else {
        this.objective = `LAND AT ${this.landingAp.name.toUpperCase()}`;
      }

      if (flight.crashed) {
        this.state = 'failed';
        this.crashReason = 'TERRAIN IMPACT';
        this.events.push({ type: 'failed', reason: 'TERRAIN IMPACT' });
      } else if (flight.fuel <= 0 && flight.position[1] - ground < 8 && flight.airspeedKmh < 60) {
        this.state = 'failed';
        this.crashReason = 'OUT OF FUEL';
        this.events.push({ type: 'failed', reason: 'OUT OF FUEL' });
      } else if (flight.landed && this.airborne) {
        flight.landed = false;
        this.landing = evaluateLanding(flight, this.landingAp);
        // Touching down with gates still to fly means the route was abandoned short of the finish.
        const shortRoute = this.next < this.cpTotal;
        if (shortRoute) this.landing = { ...this.landing, grade: 'crash', label: 'CRASH' };
        if (this.landing.grade === 'crash') {
          this.state = 'failed';
          this.crashReason = shortRoute ? 'GATES REMAINING'
            : this.landing.onStrip ? 'HARD LANDING' : 'MISSED THE RUNWAY';
          this.events.push({ type: 'failed', reason: this.crashReason, landing: this.landing });
        } else {
          this.state = 'landed';
          this.landedAt = this.time;
          this.events.push({ type: 'landed', landing: this.landing });
        }
      }
    } else if (this.state === 'landed') {
      // let the aircraft roll out, then score the sortie
      const slow = flight.airspeedKmh < 14;
      if ((slow && this.time - this.landedAt > 0.8) || this.time - this.landedAt > 9) {
        this.state = 'complete';
        this.score = this.computeScore();
        this.events.push({ type: 'complete', score: this.score, medal: this.medal() });
      }
    }
    return this.events;
  }

  computeScore() {
    const m = this.mission;
    const cpPoints = this.cpPassed * 150;
    const precision = this.ringScores.reduce((a, b) => a + b * 90, 0);
    const timeBonus = Math.max(0, Math.round((m.targetTime - this.time) * 9));
    const avgG = this.gSamples.length
      ? this.gSamples.reduce((a, b) => a + b, 0) / this.gSamples.length : 1;
    const smooth = Math.max(0, Math.round(320 - Math.abs(avgG - 1) * 380 - this.stallTime * 40));
    const clearanceBonus = Math.round(clamp(this.minClearance / 4, 0, 180));
    const landing = this.landing?.points ?? 0;
    return Math.max(0, Math.round(cpPoints + precision + timeBonus + smooth + clearanceBonus + landing));
  }

  medal() {
    const t = this.mission.thresholds;
    if (this.score >= t.gold) return 'gold';
    if (this.score >= t.silver) return 'silver';
    if (this.score >= t.bronze) return 'bronze';
    return 'none';
  }

  drain() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

export { AIRPORTS, RING_RADIUS };
