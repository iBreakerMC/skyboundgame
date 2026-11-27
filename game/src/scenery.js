// Everything the aircraft flies past: runways and their lighting, airport
// buildings, the harbour village, lighthouse, ships, forests, boulders,
// glacierside huts and the illuminated checkpoint rings.

import {
  InstancedMesh, Mesh, MeshBuilder, Shader, primBox, primCylinder, primQuadXZ, primSphere, primTorus,
} from './gl.js';
import { GLOW_VS, GLOW_FS } from './shaders.js';
import { AIRPORTS, POI, WORLD, heightAt, normalAt } from './world.js';
import { clamp, mat4, m4mul, rng, smoothstep, trs } from './math.js';

const MAT = {
  painted: { color: [1, 1, 1], mode: 1, rough: 0.72, metal: 0.04, emissive: [0, 0, 0], opacity: 1 },
  metal: { color: [1, 1, 1], mode: 1, rough: 0.34, metal: 0.8, emissive: [0, 0, 0], opacity: 1 },
  marking: { color: [1, 1, 1], mode: 1, rough: 0.55, metal: 0.0, emissive: [0.07, 0.07, 0.06], opacity: 1 },
  foliage: { color: [1, 1, 1], mode: 1, rough: 0.88, metal: 0.0, emissive: [0, 0, 0], opacity: 1 },
};

const C = {
  asphalt: [0.215, 0.22, 0.235],
  asphaltDark: [0.15, 0.155, 0.17],
  concrete: [0.40, 0.40, 0.385],
  white: [0.92, 0.92, 0.89],
  yellow: [0.86, 0.70, 0.28],
  cream: [0.74, 0.72, 0.66],
  roof: [0.24, 0.26, 0.29],
  rustRoof: [0.42, 0.24, 0.18],
  stone: [0.34, 0.335, 0.31],
  darkStone: [0.22, 0.225, 0.22],
  glass: [0.16, 0.26, 0.32],
  steel: [0.52, 0.545, 0.57],
  red: [0.62, 0.16, 0.14],
  timber: [0.36, 0.28, 0.20],
  sail: [0.88, 0.87, 0.82],
  hull: [0.16, 0.19, 0.24],
  rust: [0.36, 0.22, 0.16],
};

const DIGITS = {
  0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg',
  7: 'abc', 8: 'abcdefg', 9: 'abcdfg',
};
const SEGMENTS = {
  a: [0, 2.0, 1, 2.0], b: [1, 1.0, 1, 2.0], c: [1, 0, 1, 1.0], d: [0, 0, 1, 0],
  e: [0, 0, 0, 1.0], f: [0, 1.0, 0, 2.0], g: [0, 1.0, 1, 1.0],
};

/** Lay a runway designator digit flat on the ground. */
function addDigit(mb, glyph, base, x, z, scale, flip, color) {
  const segs = DIGITS[glyph] ?? '';
  const bar = 0.26 * scale;
  for (const s of segs) {
    const [x0, y0, x1, y1] = SEGMENTS[s];
    let px = (x0 + x1) / 2 * scale + x;
    let pz = (y0 + y1) / 2 * scale + z;
    if (flip) { px = 2 * x - px; pz = 2 * z - pz; }
    const w = Math.abs(x1 - x0) * scale + bar;
    const l = Math.abs(y1 - y0) * scale + bar;
    const m = m4mul(mat4(), base, trs(mat4(), px, 0, pz));
    mb.add(primBox(w, 0.12, l), m, color);
  }
}

function habitableSlope(x, z) {
  const n = normalAt(x, z);
  return n[1];
}

export class Scenery {
  constructor(gl) {
    this.gl = gl;
    this.painted = new MeshBuilder();
    this.metal = new MeshBuilder();
    this.markings = new MeshBuilder();
    this.glow = new MeshBuilder();
    this.sprites = { white: [], amber: [], red: [], green: [] };
    this.beams = [];
    this.ships = [];
    this.rotors = [];

    for (const ap of AIRPORTS) this.buildAirport(ap);
    this.buildHarbour();
    this.buildLighthouse();
    this.buildShips();
    this.buildGlacierCamp();
    this.buildScatter();

    this.paintedMesh = this.painted.build(gl);
    this.metalMesh = this.metal.build(gl);
    this.markingMesh = this.markings.build(gl);
    this.glowMesh = this.glow.build(gl);
  }

  /* ------------------------------------------------------------- airports */
  buildAirport(ap) {
    const base = trs(mat4(), ap.x, ap.elevation, ap.z, -ap.heading);
    const L = (x, y, z, ry = 0, s = 1) => m4mul(mat4(), base, trs(mat4(), x, y, z, ry, 0, 0, s, s, s));
    const length = ap.length, width = ap.width;

    // runway slab
    this.painted.add(primBox(width + 10, 0.9, length + 8), L(0, -0.32, 0), C.asphaltDark);
    this.painted.add(primBox(width, 0.4, length), L(0, 0.02, 0), C.asphalt);

    // centreline dashes
    const dashCount = Math.floor(length / 62);
    for (let i = 0; i < dashCount; i++) {
      const z = -length / 2 + 44 + i * 62;
      if (z > length / 2 - 60) break;
      this.markings.add(primBox(0.9, 0.08, 26), L(0, 0.06, z), C.white);
    }
    // edge lines
    for (const side of [-1, 1]) {
      this.markings.add(primBox(0.75, 0.08, length - 30), L(side * (width / 2 - 2.4), 0.06, 0), C.white);
      this.markings.add(primBox(0.45, 0.08, length - 30), L(side * (width / 2 - 4.2), 0.06, 0), C.white);
    }
    // threshold piano keys at both ends
    for (const end of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const x = -width / 2 + 6 + i * ((width - 12) / 5);
        this.markings.add(primBox(2.4, 0.08, 22), L(x, 0.06, end * (length / 2 - 22)), C.white);
      }
      // aiming point bars
      for (const side of [-1, 1]) {
        this.markings.add(primBox(3.6, 0.08, 30), L(side * width * 0.22, 0.06, end * (length / 2 - 130)), C.white);
        this.markings.add(primBox(2.2, 0.08, 16), L(side * width * 0.22, 0.06, end * (length / 2 - 210)), C.white);
      }
    }
    // designators: 07 at the take-off end, 25 at the far end
    const designator = ap.id === 'harbour-point' ? ['0', '7'] : ['3', '5'];
    const designatorFar = ap.id === 'harbour-point' ? ['2', '5'] : ['1', '7'];
    addDigit(this.markings, designator[0], L(0, 0.07, 0), -5.6, -length / 2 + 76, 3.6, false, C.white);
    addDigit(this.markings, designator[1], L(0, 0.07, 0), 2.6, -length / 2 + 76, 3.6, false, C.white);
    addDigit(this.markings, designatorFar[0], L(0, 0.07, 0), 5.6, length / 2 - 76, 3.6, true, C.white);
    addDigit(this.markings, designatorFar[1], L(0, 0.07, 0), -2.6, length / 2 - 76, 3.6, true, C.white);

    // taxiway and apron on the right-hand side
    this.painted.add(primBox(22, 0.5, 190), L(150, 0.0, 0, Math.PI / 2), C.asphalt);
    this.painted.add(primBox(180, 0.5, 260), L(258, 0.0, -36), C.concrete);
    this.markings.add(primBox(0.6, 0.08, 190), L(150, 0.28, 0, Math.PI / 2), C.yellow);

    // hangars with gabled roofs
    for (let i = 0; i < 3; i++) {
      const hx = 300, hz = -120 + i * 78;
      this.painted.add(primBox(54, 15, 40), L(hx, 7.5, hz), C.cream);
      this.painted.add(primBox(56, 1.2, 42), L(hx, 15.4, hz), C.roof);
      const roof = primCylinder(21, 21, 44, 3, false);
      this.painted.add(roof, L(hx, 15.4, hz, Math.PI / 2, 1), C.roof);
      this.metal.add(primBox(0.6, 11, 34), L(hx - 27.2, 6, hz), C.steel);
      this.glow.add(primBox(0.4, 0.4, 20), L(hx - 27.4, 13.2, hz), [1, 0.75, 0.4]);
      this.sprites.amber.push([...this.worldOf(L(hx - 28, 4.5, hz)), 7]);
    }

    // control tower
    this.painted.add(primCylinder(5.2, 4.2, 24, 14, true), L(232, 12, 64), C.cream);
    this.metal.add(primCylinder(7.4, 6.4, 5.4, 14, true), L(232, 26.6, 64), C.glass);
    this.painted.add(primCylinder(8.0, 8.0, 0.8, 14, true), L(232, 29.6, 64), C.roof);
    this.metal.add(primBox(0.35, 7, 0.35), L(232, 33, 64), C.steel);
    this.sprites.red.push([...this.worldOf(L(232, 36.6, 64)), 5]);
    this.glow.add(primCylinder(6.6, 6.6, 0.35, 16, true), L(232, 26.0, 64), [0.5, 0.85, 0.95]);

    // fuel farm, trucks, containers
    for (const [fx, fz] of [[392, -110], [392, -60]]) {
      this.metal.add(primCylinder(7, 7, 10, 16, true), L(fx, 5, fz), C.steel);
      this.painted.add(primCylinder(7.3, 7.3, 0.7, 16, true), L(fx, 10.2, fz), C.cream);
    }
    for (const [tx, tz, rot] of [[214, -20, 0.4], [244, 28, -0.2], [176, 46, 1.1]]) {
      this.painted.add(primBox(3.2, 2.6, 8.4), L(tx, 1.6, tz, rot), C.cream);
      this.painted.add(primBox(3.0, 2.2, 2.4), L(tx, 1.4, tz + 5.2, rot), C.roof);
    }
    for (let i = 0; i < 5; i++) {
      this.painted.add(primBox(6.2, 2.8, 2.6), L(206 + (i % 2) * 7.4, 1.5, 96 + Math.floor(i / 2) * 3.4), i % 2 ? C.rust : C.hull);
    }

    // windsock
    this.metal.add(primCylinder(0.18, 0.12, 7, 6), L(196, 3.4, -64), C.steel);
    this.painted.add(primCylinder(0.55, 0.95, 3.4, 10, false), L(196, 7.2, -62.4, 0, 1), [0.9, 0.42, 0.12]);

    // runway edge lights and approach lighting
    const lightStep = 58;
    for (let i = 0; i * lightStep < length; i++) {
      const z = -length / 2 + i * lightStep;
      for (const side of [-1, 1]) {
        this.sprites.white.push([...this.worldOf(L(side * (width / 2 + 3), 0.6, z)), 1.15]);
      }
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        this.sprites.green.push([...this.worldOf(L(side * (width / 2 + 3), 0.6, -length / 2 - 2)), 1.0]);
        this.sprites.red.push([...this.worldOf(L(side * (width / 2 + 3), 0.6, length / 2 + 2)), 1.0]);
      }
    }
    for (let i = 1; i <= 12; i++) {
      const z = -length / 2 - i * 32;
      this.sprites.white.push([...this.worldOf(L(0, 0.8, z)), i < 5 ? 3.2 : 2.2]);
      if (i > 4) for (const side of [-1, 1]) this.sprites.white.push([...this.worldOf(L(side * 9, 0.8, z)), 0.85]);
    }
    // apron and taxiway lighting
    for (let i = 0; i < 8; i++) this.sprites.amber.push([...this.worldOf(L(240 + i * 22, 0.7, 60)), 1.0]);
    for (let i = 0; i < 6; i++) this.sprites.amber.push([...this.worldOf(L(150, 0.7, -110 + i * 44)), 0.95]);

    this.apronCenter = this.worldOf(L(258, 0, -36));
    this.towerPos = this.worldOf(L(232, 34, 64));
  }

  worldOf(m) { return [m[12], m[13], m[14]]; }

  /* ------------------------------------------------------------- harbour */
  buildHarbour() {
    const v = POI.village;
    const r = rng(9182);
    for (let i = 0; i < 110; i++) {
      const a = r() * Math.PI * 2;
      const rad = 40 + Math.pow(r(), 0.7) * 620;
      const x = v.x + Math.cos(a) * rad;
      const z = v.z + Math.sin(a) * rad * 0.75;
      const h = heightAt(x, z);
      if (h < 3 || h > 140) continue;
      if (habitableSlope(x, z) < 0.86) continue;
      const ry = r() * Math.PI * 2;
      const w = 7 + r() * 6, d = 8 + r() * 7, ht = 4 + r() * 2.5;
      const roofCol = r() > 0.45 ? C.rustRoof : C.roof;
      const wallCol = r() > 0.3 ? C.cream : [0.66, 0.62, 0.54];
      const m = trs(mat4(), x, h, z, ry);
      this.painted.add(primBox(w, ht, d), m4mul(mat4(), m, trs(mat4(), 0, ht / 2 - 0.4, 0)), wallCol);
      this.painted.add(primCylinder(w * 0.78, w * 0.78, d + 0.6, 3, false), m4mul(mat4(), m, trs(mat4(), 0, ht - 0.4, 0, Math.PI / 2, 0, 0, 1, 1, 1)), roofCol);
      if (r() > 0.6) this.painted.add(primBox(0.7, 2.4, 0.7), m4mul(mat4(), m, trs(mat4(), w * 0.25, ht + 1.4, 0)), C.stone);
    }

    // breakwater and pier
    const hb = POI.harbour;
    for (let i = 0; i < 26; i++) {
      const t = i / 25;
      const x = hb.x - 130 + t * 300;
      const z = hb.z - 40 + Math.sin(t * 2.2) * 20 + t * 40;
      const m = trs(mat4(), x, 1.2, z, Math.sin(i) * 0.2);
      this.painted.add(primBox(15, 4.4, 16), m, i % 3 === 0 ? C.darkStone : C.stone);
    }
    const pierX = hb.x + 150, pierZ = hb.z + 10;
    for (let i = 0; i < 12; i++) {
      this.painted.add(primBox(7, 0.6, 5.2), trs(mat4(), pierX + i * 5, 3.2, pierZ + i * 2), C.timber);
      this.metal.add(primCylinder(0.3, 0.3, 5.6, 6), trs(mat4(), pierX + i * 5, 1.2, pierZ + i * 2 + 2.4), C.timber);
    }
    // harbour cranes
    for (const [cx, cz] of [[pierX + 34, pierZ + 22], [pierX + 62, pierZ + 36]]) {
      this.metal.add(primBox(1.6, 22, 1.6), trs(mat4(), cx, 12, cz), C.steel);
      this.metal.add(primBox(1.4, 1.4, 26), trs(mat4(), cx, 22, cz - 8, 0.6), C.steel);
      this.metal.add(primBox(1.2, 10, 1.2), trs(mat4(), cx + 8, 17, cz - 20), C.steel);
    }
  }

  buildLighthouse() {
    const p = POI.lighthouse;
    let h = heightAt(p.x, p.z);
    if (h < 2) h = 6;
    const baseY = h - 1;
    this.painted.add(primCylinder(5.6, 5.0, 3, 18, true), trs(mat4(), p.x, baseY + 1.4, p.z), C.stone);
    for (let i = 0; i < 5; i++) {
      const r0 = 3.6 - i * 0.32;
      this.painted.add(primCylinder(r0, r0 - 0.3, 5.4, 18, false), trs(mat4(), p.x, baseY + 3 + i * 5.4, p.z), i % 2 ? C.white : C.red);
    }
    this.metal.add(primCylinder(4.4, 4.4, 0.7, 18, true), trs(mat4(), p.x, baseY + 30.4, p.z), C.steel);
    this.metal.add(primCylinder(2.6, 2.6, 3.4, 14, true), trs(mat4(), p.x, baseY + 32.4, p.z), [0.95, 0.86, 0.55]);
    this.painted.add(primCylinder(3.2, 1.4, 2.0, 14, true), trs(mat4(), p.x, baseY + 35.0, p.z), C.red);
    this.glow.add(primSphere(2.0, 12, 8), trs(mat4(), p.x, baseY + 32.6, p.z), [1.0, 0.85, 0.55]);

    // rotating beam
    const cone = primCylinder(0.6, 7.5, 220, 10, false);
    const beamMesh = new MeshBuilder();
    beamMesh.add(cone, trs(mat4(), 0, 0, -110, Math.PI / 2, 0, 0), [1, 0.9, 0.6]);
    this.beamMesh = beamMesh.build(this.gl);
    this.beams.push({ x: p.x, y: baseY + 32.6, z: p.z });
    this.lighthousePos = [p.x, baseY + 32.6, p.z];
  }

  buildShips() {
    const hb = POI.harbour;
    const specs = [
      { x: hb.x + 90, z: hb.z + 250, ry: 0.4, big: true },
      { x: hb.x - 160, z: hb.z + 190, ry: 1.9, big: false },
      { x: hb.x + 320, z: hb.z + 120, ry: 2.6, big: false },
    ];
    for (const s of specs) {
      const mb = new MeshBuilder();
      const len = s.big ? 78 : 30;
      const wid = s.big ? 16 : 8;
      mb.add(primBox(wid, 7, len), trs(mat4(), 0, 0, 0), C.hull);
      mb.add(primBox(wid * 0.8, 3.4, len * 0.55), trs(mat4(), 0, 5, -len * 0.15), [0.72, 0.72, 0.70]);
      mb.add(primBox(wid * 0.55, 3.2, len * 0.18), trs(mat4(), 0, 8.4, len * 0.28), [0.86, 0.86, 0.84]);
      if (s.big) {
        for (let i = 0; i < 4; i++) {
          for (let j = 0; j < 2; j++) {
            mb.add(primBox(6.4, 3.2, 6.2), trs(mat4(), (j - 0.5) * 7.4, 6.4, -len * 0.3 + i * 7.4), i % 2 ? C.rust : [0.18, 0.42, 0.50]);
          }
        }
      } else {
        mb.add(primCylinder(0.25, 0.2, 16, 6), trs(mat4(), 0, 16, 0), C.steel);
        mb.add(primBox(0.3, 5, 7), trs(mat4(), 0, 12, 4), C.sail);
      }
      const mesh = mb.build(this.gl);
      this.ships.push({ mesh, x: s.x, z: s.z, ry: s.ry, phase: Math.random() * 6.28, big: s.big });
    }
  }

  buildGlacierCamp() {
    const g = POI.glacier;
    const baseY = Math.max(heightAt(g.x, g.z), 600);
    this.painted.add(primBox(16, 5, 11), trs(mat4(), g.x, baseY + 2, g.z, 0.5), C.timber);
    this.painted.add(primCylinder(9, 9, 12, 3, false), trs(mat4(), g.x, baseY + 4.6, g.z, 0.5 + Math.PI / 2, 0, 0, 1, 1, 1), C.rustRoof);
    this.painted.add(primBox(7, 4, 7), trs(mat4(), g.x + 34, baseY + 1.6, g.z + 20, -0.4), C.cream);
    this.metal.add(primCylinder(0.2, 0.16, 9, 6), trs(mat4(), g.x - 14, baseY + 4, g.z - 8), C.steel);
    this.sprites.amber.push([g.x, baseY + 9, g.z - 8, 4]);
  }

  /* -------------------------------------------------------------- scatter */
  buildScatter() {
    const r = rng(4471);
    const tree = new MeshBuilder();
    tree.add(primCylinder(0.34, 0.24, 3.4, 5, false), trs(mat4(), 0, 1.7, 0), [0.20, 0.15, 0.11]);
    tree.add(primCylinder(0.02, 2.5, 5.6, 7, false), trs(mat4(), 0, 6.2, 0), [0.15, 0.29, 0.15]);
    tree.add(primCylinder(0.02, 1.9, 4.4, 7, false), trs(mat4(), 0, 9.6, 0), [0.18, 0.34, 0.17]);
    tree.add(primCylinder(0.02, 1.2, 3.2, 7, false), trs(mat4(), 0, 12.6, 0), [0.14, 0.30, 0.15]);
    const treePrim = { position: tree.position, normal: tree.normal, color: tree.color, uv: tree.uv, indices: tree.indices };

    const rock = new MeshBuilder();
    rock.add(primSphere(1, 7, 5, 0.72), null, [0.33, 0.32, 0.30]);
    const rockPrim = { position: rock.position, normal: rock.normal, color: rock.color, uv: rock.uv, indices: rock.indices };

    const trees = [];
    const rocks = [];
    const bushes = [];
    for (let i = 0; i < 42000 && trees.length < 3600; i++) {
      const x = (r() - 0.5) * WORLD.size * 0.92;
      const z = (r() - 0.5) * WORLD.size * 0.92;
      const h = heightAt(x, z);
      if (h < 4 || h > 1250) continue;
      const n = normalAt(x, z);
      const slope = 1 - n[1];
      if (slope > 0.42) continue;
      const dens = Math.max(0, (1 - slope * 2.2)) * (0.35 + 0.65 * Math.abs(Math.sin(x * 0.0012) * Math.cos(z * 0.0014)));
      if (r() > dens * 0.9) continue;
      if (h > 1050 && r() > 0.25) continue;
      const s = 0.62 + r() * 0.85;
      trees.push(x, h - 0.3, z, s, 0, Math.sin(r() * 3.1), 0, Math.cos(r() * 3.1));
    }
    for (let i = 0; i < 20000 && rocks.length < 1500; i++) {
      const x = (r() - 0.5) * WORLD.size * 0.92;
      const z = (r() - 0.5) * WORLD.size * 0.92;
      const h = heightAt(x, z);
      if (h < -4) continue;
      const n = normalAt(x, z);
      const slope = 1 - n[1];
      if (slope < 0.05 && r() > 0.25) continue;
      const s = 0.8 + r() * 3.6;
      rocks.push(x, h - 0.4 + r() * 0.5, z, s, 0, 0, 0, 1);
    }
    for (let i = 0; i < 12000 && bushes.length < 900; i++) {
      const x = (r() - 0.5) * WORLD.size * 0.5;
      const z = (r() - 0.5) * WORLD.size * 0.5;
      const h = heightAt(x, z);
      if (h < 5 || h > 500) continue;
      if (normalAt(x, z)[1] < 0.9) continue;
      bushes.push(x, h, z, 0.8 + r() * 1.1, 0, 0, 0, 1);
    }

    this.treeMesh = new InstancedMesh(this.gl, treePrim, tree.indices, trees);
    this.rockMesh = new InstancedMesh(this.gl, rockPrim, rock.indices, rocks);
    const bushPrim = new MeshBuilder();
    bushPrim.add(primSphere(1, 6, 4, 0.55), null, [0.17, 0.26, 0.13]);
    this.bushMesh = new InstancedMesh(this.gl, { position: bushPrim.position, normal: bushPrim.normal, color: bushPrim.color, uv: bushPrim.uv, indices: bushPrim.indices }, bushPrim.indices, bushes);
  }

  /* ---------------------------------------------------------------- draw */
  draw(env, drawMesh, drawInstanced) {
    const id = mat4();
    drawMesh(this.paintedMesh, id, MAT.painted, env);
    drawMesh(this.metalMesh, id, MAT.metal, env);
    drawMesh(this.markingMesh, id, MAT.marking, env);
    drawMesh(this.glowMesh, id, { ...MAT.marking, emissive: [1.4, 1.0, 0.55], mode: 1 }, env);
    drawInstanced(this.treeMesh, MAT.foliage, env);
    drawInstanced(this.rockMesh, MAT.painted, env);
    drawInstanced(this.bushMesh, MAT.foliage, env);
  }

  update(dt) {
    for (const s of this.ships) {
      s.phase += dt;
      s.roll = Math.sin(s.phase * 0.5) * 0.02;
      s.heave = Math.sin(s.phase * 0.62) * 0.35;
    }
  }

  shipTransforms() {
    return this.ships.map((s) => ({
      model: trs(mat4(), s.x, s.heave ?? 0, s.z, s.ry, 0, s.roll ?? 0),
      mesh: s.mesh,
    }));
  }
}

/** Build a ring transform whose +Y (the torus normal) points along the route. */
function ringMatrix(out, pos, forward, scale) {
  let nx = 0, ny = 0, nz = -1;
  if (forward) {
    const l = Math.hypot(forward[0], forward[1], forward[2]) || 1;
    nx = forward[0] / l; ny = forward[1] / l; nz = forward[2] / l;
  }
  // pick a stable "up" that is not parallel to the ring normal
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(ny) > 0.94) { ux = 1; uy = 0; uz = 0; }
  // t1 = normalize(cross(up, n))
  let t1x = uy * nz - uz * ny, t1y = uz * nx - ux * nz, t1z = ux * ny - uy * nx;
  const t1l = Math.hypot(t1x, t1y, t1z) || 1;
  t1x /= t1l; t1y /= t1l; t1z /= t1l;
  // t2 = cross(t1, n)
  const t2x = t1y * nz - t1z * ny, t2y = t1z * nx - t1x * nz, t2z = t1x * ny - t1y * nx;
  out[0] = t1x * scale; out[1] = t1y * scale; out[2] = t1z * scale; out[3] = 0;
  out[4] = nx * scale; out[5] = ny * scale; out[6] = nz * scale; out[7] = 0;
  out[8] = t2x * scale; out[9] = t2y * scale; out[10] = t2z * scale; out[11] = 0;
  out[12] = pos[0]; out[13] = pos[1]; out[14] = pos[2]; out[15] = 1;
  return out;
}

/** Illuminated checkpoint rings, rebuilt per mission. */
export class CheckpointField {
  constructor(gl) {
    this.gl = gl;
    this.shader = new Shader(gl, GLOW_VS, GLOW_FS, 'rings');
    const torus = primTorus(30, 1.45, 44, 8);
    this.mesh = new Mesh(gl, {
      position: torus.position,
      normal: torus.normal,
      color: new Array(torus.position.length).fill(1),
      uv: torus.uv,
      indices: torus.indices,
    }, torus.indices);
    this.rings = [];
  }

  setCheckpoints(points) {
    this.rings = points.map((p, i) => ({
      position: p.position,
      forward: p.forward,
      radius: p.radius ?? 30,
      index: i,
      state: i === 0 ? 'next' : 'pending',
      flash: 0,
      model: mat4(),
    }));
  }

  update(dt) {
    for (const r of this.rings) {
      r.flash = Math.max(0, r.flash - dt * 1.8);
      const s = (r.radius / 30) * 1.0;
      ringMatrix(r.model, r.position, r.forward, s);
    }
  }

  draw(env, time) {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    const s = this.shader.use();
    s.m4('uViewProj', env.viewProj);
    s.v3('uCameraPos', env.cameraPos);
    s.f('uTime', time);
    s.f('uMode', 0);
    for (const r of this.rings) {
      if (r.state === 'passed') continue;
      let color = [0.28, 0.85, 0.95];
      let pulse = 0.85 + Math.sin(time * 2.2 + r.index) * 0.15;
      if (r.state === 'next') { color = [1.0, 0.66, 0.20]; pulse = 1.15 + Math.sin(time * 4.2) * 0.22; }
      if (r.flash > 0) { color = [0.5, 1.0, 0.55]; pulse = 1.6; }
      s.v3('uColor', color);
      s.f('uPulse', pulse * (r.state === 'next' ? 1 : 0.55));
      s.f('uFade', 1);
      s.m4('uModel', r.model);
      this.mesh.draw();
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}

export { MAT };
