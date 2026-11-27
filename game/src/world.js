// Geography of the Southern Circuit: one continuous 14 km archipelago where a
// rocky southern coastline climbs north into a snow-capped alpine range.
// Everything here is an analytic height field so the terrain, the collider and
// the water shader all agree.

import { clamp, fbm2, lerp, noise2, ridge2, smoothstep, v3 } from './math.js';

export const WORLD = {
  size: 14336,
  half: 7168,
  seaLevel: 0,
  sunDir: v3(-0.42, 0.44, 0.79),      // low golden-hour sun from the south-west
  fogColor: v3(0.66, 0.76, 0.87),
};

export const AIRPORTS = [
  {
    id: 'harbour-point',
    name: 'Harbour Point',
    x: -2350, z: 2080, elevation: 62, heading: 68 * Math.PI / 180,
    length: 1500, width: 44,
  },
  {
    id: 'glacier-shelf',
    name: 'Glacier Shelf',
    x: 1420, z: -3760, elevation: 830, heading: 352 * Math.PI / 180,
    length: 1180, width: 34,
  },
];

export const LAKES = [
  { x: 640, z: -2980, r: 620, level: 700 },
  { x: -1150, z: -2650, r: 380, level: 905 },
];

export const POI = {
  harbour: { x: 690, z: 2960, name: 'Kaikoura Harbour' },
  lighthouse: { x: 1660, z: 3420, name: 'South Head Light' },
  village: { x: 420, z: 2860, name: 'Te Awa Village' },
  glacier: { x: 980, z: -2480, name: 'Horo Glacier' },
  peak: { x: -900, z: -4900, name: 'Mount Tūī' },
};

/* ------------------------------------------------------------------ coast */
function coastlineZ(x) {
  let z = 3050 + 760 * (fbm2(x * 0.00015, 4.7, 3, 11) * 2 - 1);
  // A deep harbour bay pushed inland, and a headland that shelters it.
  z -= Math.exp(-Math.pow((x - 660) / 560, 2)) * 620;
  z += Math.exp(-Math.pow((x + 900) / 430, 2)) * 250;
  z += Math.exp(-Math.pow((x - 2300) / 380, 2)) * 180;
  return z;
}

const ISLANDS = [
  { x: 2380, z: 4460, r: 760, h: 190 },
  { x: -2980, z: 5150, r: 470, h: 120 },
  { x: 4100, z: 3600, r: 320, h: 78 },
];

// Islands out past the flyable box, so the horizon has land on it instead of an empty sea. They are
// sampled only by the outer terrain rings, where 512 m cells are enough to read as silhouettes.
const FAR_ISLANDS = [
  { x: 11600, z: 9400, r: 3100, h: 430 },
  { x: 18400, z: 14600, r: 3600, h: 610 },
  { x: -13400, z: 8800, r: 2700, h: 310 },
  { x: -9200, z: 16400, r: 2200, h: 250 },
  { x: 27600, z: 22400, r: 5600, h: 780 },
  { x: -24800, z: 21000, r: 4800, h: 520 },
];

function islandField(x, z) {
  let h = 0;
  for (const is of FAR_ISLANDS) {
    const dx = x - is.x, dz = z - is.z;
    const d = Math.hypot(dx, dz) / is.r;
    if (d < 1.3) {
      const p = Math.pow(1 - clamp(d / 1.0, 0, 1), 1.7);
      const rock = 0.7 + 0.6 * fbm2(x * 0.0012, z * 0.0012, 3, 81);
      h += p * is.h * rock;
    }
  }
  for (const is of ISLANDS) {
    const dx = x - is.x, dz = z - is.z;
    const d = Math.hypot(dx, dz) / is.r;
    if (d < 1.35) {
      const p = Math.pow(1 - clamp(d / 1.05, 0, 1), 1.6);
      const rock = 0.75 + 0.45 * fbm2(x * 0.0035, z * 0.0035, 3, 71);
      h += p * is.h * rock;
    }
  }
  return h;
}

function airportMask(x, z, ap) {
  const dx = x - ap.x, dz = z - ap.z;
  // runway basis: forward is (sin h, -cos h), right is (cos h, sin h)
  const sh = Math.sin(ap.heading), ch = Math.cos(ap.heading);
  const along = dx * sh - dz * ch;
  const across = dx * ch + dz * sh;
  // The flat part has to cover the whole strip with margin, whatever the shoulder does: a landing
  // that drops onto the graded slope before the threshold is not a landing. The shoulder then
  // blends out over the rest of the mask.
  const la = ap.length * 0.5 / 0.55 + 260;
  const lb = ap.width * 0.5 / 0.55 + 220;
  const a = Math.abs(along) / la;
  const b = Math.abs(across) / lb;
  const d = Math.max(a, b);
  // The core stays flat (it has to hold the strip), but the shoulder's distance from it varies with
  // position, so the graded shelf has an irregular rim instead of a table top with a cliff around it.
  const wobble = 1 + 0.30 * (fbm2(x * 0.0022, z * 0.0022, 2, 97) - 0.5) * 2;
  const shoulder = d < 0.50 ? d : 0.50 + (d - 0.50) * wobble;
  return 1 - smoothstep(0.50, 1.0, shoulder);
}

/** Raw terrain height in metres for world position (x, z). Sea is negative. */
export function heightAt(x, z) {
  const coastZ = coastlineZ(x);
  const inland = coastZ - z; // metres north of the waterline
  let h;

  if (inland <= 0) {
    const off = -inland;
    h = -5 - 52 * smoothstep(0, 1700, off) - 5 * (fbm2(x * 0.0022, z * 0.0022, 2, 7) - 0.5);
    h += islandField(x, z);
    // a shallow reef shelf near the harbour for the turquoise shallows
    h += 9 * Math.exp(-Math.pow((x - 700) / 900, 2)) * Math.exp(-Math.pow((z - 3600) / 700, 2));
  } else {
    const beachy = Math.exp(-Math.pow((x - 660) / 760, 2));
    const cliffH = (78 + 62 * fbm2(x * 0.0016, 3.1, 3, 13)) * (1 - beachy * 0.82);
    const rise = smoothstep(0, 210 + 160 * beachy, inland);
    h = 2 + rise * cliffH;
    // coastal shelf and rolling farmland
    h += smoothstep(120, 900, inland) * (26 + 74 * fbm2(x * 0.0011, z * 0.0011, 4, 17));
    h += smoothstep(400, 2400, inland) * 90 * (fbm2(x * 0.0006, z * 0.0006, 3, 19) - 0.35);
  }

  // ---- alpine uplift to the north
  const mt = smoothstep(500, -4600, z);
  if (mt > 0) {
    const wx = (fbm2(x * 0.00052, z * 0.00052, 3, 23) - 0.5) * 2100;
    const wz = (fbm2(x * 0.00052 + 5.2, z * 0.00052 + 1.3, 3, 29) - 0.5) * 2100;
    const ridge = ridge2((x + wx) * 0.00040, (z + wz) * 0.00040, 5, 3);
    // A lower exponent than before widens the crests: knife-edge ridges read as cardboard when a
    // distant LOD cell samples them sparsely, so the range is built with shoulders instead.
    h += mt * (Math.pow(ridge, 1.5) * 2320 - 180);
    h += mt * 300 * (fbm2(x * 0.0018, z * 0.0018, 4, 41) - 0.5);
    // erosion: broad shoulders below the crest line, as if scree had settled off the peaks
    h -= mt * 90 * Math.pow(ridge, 4.0);
    // glacier-carved shelf terraces
    const terrace = Math.sin(h * 0.012) * 14 * mt;
    h += terrace;
  }

  // ---- far ranges: a second, much broader uplift north of the playable box, so the horizon shows
  // layered massifs at 20-60 km instead of one ridge wall endlessly repeated.
  const far = smoothstep(-9000, -26000, z);
  if (far > 0) {
    const warp = (fbm2(x * 0.00021, z * 0.00021, 2, 61) - 0.5) * 5200;
    const crest = ridge2((x + warp) * 0.00012, (z - warp * 0.3) * 0.00012, 4, 67);
    h += far * (Math.pow(crest, 2.0) * 2700 - 140);
    h += far * 260 * (fbm2(x * 0.0009, z * 0.0009, 3, 73) - 0.5);
  }

  // ---- basins for the glacier lakes
  for (const lake of LAKES) {
    const r = Math.hypot(x - lake.x, z - lake.z);
    if (r < lake.r * 1.9) {
      const k = 1 - smoothstep(lake.r * 0.85, lake.r * 1.7, r);
      const bed = lake.level - 5 - 26 * smoothstep(lake.r, 0, r);
      h = lerp(h, Math.min(h, bed), k);
    }
  }

  // ---- airport plateaus
  for (const ap of AIRPORTS) {
    const m = airportMask(x, z, ap);
    if (m > 0) {
      const target = ap.elevation - 0.4;
      h = lerp(h, target, m);
      // a little undulation through the graded shoulder, so the join with the hillside is not a
      // perfect rim of geometry
      // Buttresses and gullies through the graded shoulder: without them the blend is a smooth ramp
      // from a level shelf to the hillside, which reads as a table top with a skirt around it.
      h += (fbm2(x * 0.0055, z * 0.0055, 4, 91) - 0.5) * 62 * m * (1 - m);
      h += (fbm2(x * 0.017, z * 0.017, 3, 93) - 0.5) * 22 * m * (1 - m);
    }
  }

  return h;
}

/** Terrain normal at (x, z), finite differences. */
export function normalAt(x, z, out = v3()) {
  const e = 6;
  const hl = heightAt(x - e, z), hr = heightAt(x + e, z);
  const hd = heightAt(x, z - e), hu = heightAt(x, z + e);
  const nx = hl - hr, ny = 2 * e, nz = hd - hu;
  const l = Math.hypot(nx, ny, nz) || 1;
  out[0] = nx / l; out[1] = ny / l; out[2] = nz / l;
  return out;
}

export function isWater(x, z) { return heightAt(x, z) < -0.5; }

/** Surface classification driving the terrain shader and the scatter pass. */
export function vegetationAt(x, z, h, slope) {
  if (h < 3) return 0;
  if (h > 1650) return 0;
  const snowLine = 1180 + 220 * (noise2(x * 0.0007, z * 0.0007, 5) - 0.5);
  if (h > snowLine) return 0;
  if (slope > 0.62) return 0;
  const n = fbm2(x * 0.0014, z * 0.0014, 3, 53);
  return smoothstep(0.4, 0.62, n) * smoothstep(0.66, 0.4, slope);
}

/** Runway geometry helpers used by both the mesh builder and the landing logic. */
export function runwayFrame(ap) {
  const c = Math.cos(ap.heading), s = Math.sin(ap.heading);
  // runway direction in world space; +Z is south, heading measured clockwise from north (-Z)
  const dir = v3(s, 0, -c);
  const right = v3(c, 0, s);
  return {
    dir, right,
    start: v3(ap.x - dir[0] * ap.length * 0.5, ap.elevation, ap.z - dir[2] * ap.length * 0.5),
    end: v3(ap.x + dir[0] * ap.length * 0.5, ap.elevation, ap.z + dir[2] * ap.length * 0.5),
  };
}

export function airportById(id) { return AIRPORTS.find((a) => a.id === id) ?? AIRPORTS[0]; }
