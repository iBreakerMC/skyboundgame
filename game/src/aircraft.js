// The Kestrel-9: an original single-seat high-performance turboprop, built from
// procedural geometry. Fuselage and cowling are lofted, the wing and tail are
// tapered aerofoil slabs, and the propeller, gear and control surfaces are
// separate parts so they can animate.

import {
  MeshBuilder, primBox, primCylinder, primLoft, primSphere, primWingPanel,
} from './gl.js';
import { mat4, m4mul, trs } from './math.js';

const CREAM = [0.87, 0.86, 0.81];
const NAVY = [0.055, 0.102, 0.19];
const AMBER = [0.86, 0.545, 0.12];
const CYAN = [0.16, 0.62, 0.70];
const DARK = [0.13, 0.14, 0.16];
const STEEL = [0.42, 0.45, 0.49];
const TYRE = [0.055, 0.055, 0.06];

function mirrorX(prim) {
  const position = prim.position.map((v, i) => (i % 3 === 0 ? -v : v));
  const normal = prim.normal.map((v, i) => (i % 3 === 0 ? -v : v));
  const idx = [];
  for (let i = 0; i < prim.indices.length; i += 3) {
    idx.push(prim.indices[i], prim.indices[i + 2], prim.indices[i + 1]);
  }
  return { position, normal, uv: prim.uv.slice(), indices: idx };
}

function ellipseRing(hw, hh, yc, segments = 20) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push([Math.cos(a) * hw, yc + Math.sin(a) * hh]);
  }
  return pts;
}

function fuselageSections() {
  const rings = [
    [-4.62, 0.035, 0.035, 0.01],
    [-4.34, 0.15, 0.15, 0.02],
    [-3.96, 0.30, 0.31, 0.02],
    [-3.34, 0.46, 0.49, 0.01],
    [-2.70, 0.545, 0.57, -0.01],
    [-1.90, 0.565, 0.60, -0.03],
    [-0.70, 0.555, 0.585, -0.04],
    [0.55, 0.50, 0.51, -0.03],
    [1.80, 0.375, 0.40, 0.00],
    [2.90, 0.27, 0.31, 0.03],
    [3.85, 0.175, 0.235, 0.07],
    [4.70, 0.075, 0.135, 0.10],
  ];
  return rings.map(([z, hw, hh, yc]) => ({ z, points: ellipseRing(hw, hh, yc) }));
}

function cowlSections() {
  const rings = [
    [-3.98, 0.36, 0.37, 0.02],
    [-3.70, 0.445, 0.465, 0.015],
    [-3.26, 0.505, 0.535, 0.005],
    [-2.86, 0.525, 0.555, 0.0],
  ];
  return rings.map(([z, hw, hh, yc]) => ({ z, points: ellipseRing(hw, hh, yc) }));
}

function paintStripes(mb) {
  // Racing cheatline that follows the fuselage taper, plus an amber underline.
  const stations = [
    [-2.2, 0.575], [-1.2, 0.572], [0.0, 0.545], [1.2, 0.475], [2.4, 0.36], [3.4, 0.245],
  ];
  for (let i = 0; i < stations.length - 1; i++) {
    const [z0, w0] = stations[i];
    const [z1, w1] = stations[i + 1];
    const len = z1 - z0;
    const w = (w0 + w1) * 0.5;
    for (const side of [1, -1]) {
      mb.add(primBox(0.028, 0.13, len), trs(mat4(), side * (w - 0.005), -0.02, (z0 + z1) / 2), NAVY);
      mb.add(primBox(0.024, 0.045, len), trs(mat4(), side * (w - 0.012), -0.125, (z0 + z1) / 2), AMBER);
    }
  }
}

export class Kestrel9 {
  constructor(gl) {
    this.gl = gl;
    this.propAngle = 0;
    this.rpm = 0;
    this.gear = 1;          // 1 = down, 0 = up
    this.parts = [];
    this.build(gl);
  }

  build(gl) {
    const paint = new MeshBuilder();
    const metal = new MeshBuilder();
    const glass = new MeshBuilder();
    const lamp = new MeshBuilder();

    /* ---- fuselage ---- */
    paint.add(primLoft(fuselageSections()), null, CREAM);
    paint.add(primLoft(cowlSections()), null, NAVY);
    // dark radome and exhaust stack
    paint.add(primCylinder(0.185, 0.06, 0.42, 14, true), trs(mat4(), 0, 0.02, -4.32, 0, Math.PI / 2, 0), DARK);
    metal.add(primCylinder(0.085, 0.075, 0.30, 10), trs(mat4(), 0.30, -0.12, -3.15, 0, Math.PI / 2, 0, 1, 1, 1), DARK);
    metal.add(primCylinder(0.085, 0.075, 0.30, 10), trs(mat4(), -0.30, -0.12, -3.15, 0, Math.PI / 2, 0), DARK);
    // dorsal spine fairing
    paint.add(primLoft([
      { z: -2.35, points: ellipseRing(0.10, 0.09, 0.50, 10) },
      { z: -1.2, points: ellipseRing(0.13, 0.10, 0.56, 10) },
      { z: 0.4, points: ellipseRing(0.10, 0.08, 0.50, 10) },
      { z: 1.9, points: ellipseRing(0.07, 0.06, 0.40, 10) },
    ]), null, NAVY);
    paintStripes(paint);

    /* ---- wings ---- */
    const wing = primWingPanel(1.92, 1.02, 4.86, 0.115, 0.42, 4.5 * Math.PI / 180);
    const wingM = trs(mat4(), 0.52, -0.18, 0.18);
    paint.add(wing, wingM, CREAM);
    paint.add(mirrorX(wing), wingM, CREAM);
    // navy wingtip caps and amber leading-edge accents
    for (const side of [1, -1]) {
      const tipX = 0.52 + 4.86 * 0.955;
      const tipY = -0.18 + Math.sin(4.5 * Math.PI / 180) * 4.86 * 0.955;
      paint.add(primWingPanel(0.42, 0.34, 0.42, 0.10, 0.02, 0), trs(mat4(), side * tipX, tipY, 0.30), NAVY);
      paint.add(primBox(0.55, 0.02, 0.10), trs(mat4(), side * 2.55, tipY * 0.52 - 0.135, -0.62), AMBER);
      paint.add(primBox(0.55, 0.02, 0.10), trs(mat4(), side * 2.55, tipY * 0.52 - 0.125, 0.95), AMBER);
      // roundel: navy disc with amber ring
      paint.add(primCylinder(0.30, 0.30, 0.012, 20), trs(mat4(), side * 3.35, tipY * 0.66 - 0.10, 0.05), NAVY);
      paint.add(primCylinder(0.20, 0.20, 0.014, 20), trs(mat4(), side * 3.35, tipY * 0.66 - 0.094, 0.05), AMBER);
    }

    /* ---- tail ---- */
    const fin = primWingPanel(1.55, 0.86, 1.62, 0.10, 0.62, 0);
    paint.add(fin, trs(mat4(), 0, 0.30, 3.55, 0, 0, Math.PI / 2), CREAM);
    paint.add(primBox(0.055, 0.30, 0.9), trs(mat4(), 0, 1.62, 4.12, 0, 0, 0), NAVY);
    paint.add(primBox(0.06, 0.16, 0.5), trs(mat4(), 0, 1.86, 4.22), AMBER);
    const stab = primWingPanel(1.05, 0.58, 1.95, 0.075, 0.30, 0);
    const stabM = trs(mat4(), 0.12, 0.20, 4.02);
    paint.add(stab, stabM, CREAM);
    paint.add(mirrorX(stab), stabM, CREAM);

    /* ---- canopy ---- */
    glass.add(primSphere(1, 18, 9, 1), trs(mat4(), 0, 0.38, -1.15, 0, 0, 0, 0.50, 0.62, 1.36), [0.30, 0.40, 0.45]);
    metal.add(primCylinder(0.035, 0.035, 0.86, 8), trs(mat4(), 0, 0.72, -0.28, 0, Math.PI / 2, 0), STEEL);
    for (const z of [-2.42, 0.02]) {
      metal.add(primBox(0.045, 0.24, 0.05), trs(mat4(), 0, 0.62, z), STEEL);
    }
    // ejection seat headrest visible through the glass
    paint.add(primBox(0.24, 0.30, 0.18), trs(mat4(), 0, 0.42, -0.72), DARK);

    /* ---- gear: nose leg and two mains, each on its own pivot ---- */
    const gearParts = [];
    const buildGear = (x, z, length, wheelR, drop) => {
      const g = new MeshBuilder();
      g.add(primCylinder(0.052, 0.045, length, 8), trs(mat4(), 0, -length / 2, 0), STEEL);
      g.add(primBox(0.10, 0.10, 0.20), trs(mat4(), 0, 0, 0), DARK);
      g.add(primCylinder(wheelR, wheelR, 0.13, 14), trs(mat4(), 0, -length - wheelR * 0.2, 0, 0, 0, Math.PI / 2), TYRE);
      g.add(primCylinder(wheelR * 0.42, wheelR * 0.42, 0.145, 10), trs(mat4(), 0, -length - wheelR * 0.2, 0, 0, 0, Math.PI / 2), STEEL);
      const pivot = trs(mat4(), x, drop, z);
      gearParts.push({ builder: g, pivot, x, z });
    };
    buildGear(0.0, -3.05, 0.62, 0.24, -0.28);
    buildGear(1.02, 0.28, 0.72, 0.30, -0.34);
    buildGear(-1.02, 0.28, 0.72, 0.30, -0.34);

    /* ---- propeller ---- */
    const prop = new MeshBuilder();
    prop.add(primCylinder(0.20, 0.055, 0.56, 16, true), trs(mat4(), 0, 0, 0.0, 0, Math.PI / 2, 0), AMBER);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const blade = primBox(0.11, 1.42, 0.042);
      prop.add(blade, trs(mat4(), Math.cos(a) * 0.78, Math.sin(a) * 0.78, 0, 0, 0, a + Math.PI / 2), DARK);
      prop.add(primBox(0.09, 0.20, 0.05), trs(mat4(), Math.cos(a) * 1.42, Math.sin(a) * 1.42, 0, 0, 0, a + Math.PI / 2), AMBER);
    }
    this.propMesh = prop.build(gl);
    this.propBase = trs(mat4(), 0, 0.01, -4.52);
    this.propModel = mat4();

    /* ---- nav lights ---- */
    lamp.add(primSphere(0.055, 8, 6), trs(mat4(), -5.30, 0.22, 0.30), [1, 1, 1]);
    lamp.add(primSphere(0.055, 8, 6), trs(mat4(), 5.30, 0.22, 0.30), [1, 1, 1]);
    lamp.add(primSphere(0.05, 8, 6), trs(mat4(), 0, 1.95, 4.42), [1, 1, 1]);
    lamp.add(primSphere(0.045, 8, 6), trs(mat4(), 0, 0.10, 4.62), [1, 1, 1]);

    this.paintMesh = paint.build(gl);
    this.metalMesh = metal.build(gl);
    this.glassMesh = glass.build(gl);
    this.lampMesh = lamp.build(gl);

    this.gearParts = gearParts.map((g) => ({
      mesh: g.builder.build(gl),
      pivot: g.pivot,
      model: mat4(),
      side: Math.sign(g.x),
    }));

    /* ---- animated control surfaces, pivoted at their hinge lines ---- */
    const mkAileron = (side) => {
      const b = new MeshBuilder();
      b.add(primBox(1.15, 0.032, 0.34), trs(mat4(), 0, 0, -0.17), CREAM);
      b.add(primBox(1.15, 0.034, 0.05), trs(mat4(), 0, 0, -0.34), NAVY);
      return { mesh: b.build(gl), pivot: trs(mat4(), side * 3.55, -0.09, 0.88), model: mat4(), side };
    };
    this.ailerons = [mkAileron(1), mkAileron(-1)];

    const elev = new MeshBuilder();
    elev.add(primBox(3.10, 0.032, 0.32), trs(mat4(), 0, 0, -0.16), CREAM);
    this.elevator = { mesh: elev.build(gl), pivot: trs(mat4(), 0, 0.24, 4.42), model: mat4() };

    const rud = new MeshBuilder();
    rud.add(primBox(0.03, 1.25, 0.36), trs(mat4(), 0, 0.62, -0.18), CREAM);
    rud.add(primBox(0.038, 1.25, 0.06), trs(mat4(), 0, 0.62, -0.36), NAVY);
    this.rudderPart = { mesh: rud.build(gl), pivot: trs(mat4(), 0, 0.62, 4.60), model: mat4() };

    /* ---- spinning prop disc for high rpm ---- */
    const disc = new MeshBuilder();
    disc.add(primCylinder(1.62, 1.62, 0.005, 40), trs(mat4(), 0, 0, 0, 0, Math.PI / 2, 0), [0.2, 0.2, 0.2]);
    this.discMesh = disc.build(gl);
  }

  /** Animate propeller, gear and control surfaces. */
  update(dt, state) {
    this.rpm += (state.rpm - this.rpm) * Math.min(1, dt * 3.2);
    this.propAngle += dt * (this.rpm * 34 + 2.0);
    const gearTarget = state.onGround || state.altitude < state.gearRetractAlt ? 1 : 0;
    this.gear += Math.sign(gearTarget - this.gear) * Math.min(Math.abs(gearTarget - this.gear), dt * 0.42);

    trs(this.propModel, 0, 0.01, -4.52, 0, 0, this.propAngle);
    m4mul(this.propModel, this.propBase, this.propModel);

    const ail = state.rollInput * 0.42;
    for (const a of this.ailerons) {
      // differential aileron: the rising wing's aileron goes up
      trs(a.model, 0, 0, 0, 0, -a.side * -ail, 0);
      m4mul(a.model, a.pivot, a.model);
    }
    trs(this.elevator.model, 0, 0, 0, 0, -state.pitchInput * 0.4, 0);
    m4mul(this.elevator.model, this.elevator.pivot, this.elevator.model);
    trs(this.rudderPart.model, 0, 0, 0, -state.yawInput * 0.38, 0, 0);
    m4mul(this.rudderPart.model, this.rudderPart.pivot, this.rudderPart.model);

    for (const g of this.gearParts) {
      const angle = (1 - this.gear) * (g.z < 0 ? -1.55 : 1.55) * (g.side === 0 ? 1 : 1);
      trs(g.model, 0, 0, 0, 0, 0, g.z < 0 ? angle : -angle * g.side);
      m4mul(g.model, g.pivot, g.model);
    }
  }

  get propBlur() { return Math.min(1, Math.max(0, (this.rpm - 0.45) * 2.2)); }
}
