// Flight model: Newtonian forces with an inertial, aerodynamically damped airframe.
//
// The aircraft is not moved by setting a rate; it is moved by control surface deflections and the
// moments and forces that follow from them. Each axis has a moment of inertia and an aerodynamic
// damping that grows with dynamic pressure, so the airframe answers quickly at speed and heavily at
// the edge of the envelope, and it keeps rotating after you let go of the stick. Pitch and yaw also
// weathervane: the tail pulls the nose back towards the relative wind, which is what gives the
// aircraft speed stability, a nose-down tendency in the stall and the need for back pressure in a
// turn.
//
// Conventions: body axes are forward -Z, right +X, up +Y. Positive pitch rate is nose up, positive
// yaw is nose right, positive roll is right wing down.

import { FLIGHT } from './config.js';
import {
  clamp, damp, DEG, quat, RAD, qFromEuler, qIntegrate, qNorm, qRotate, v3, v3cross, v3len, v3norm,
} from './math.js';

const G = 9.81;
const RHO0 = 1.225;

export const AXES = {
  fwd: v3(0, 0, -1),
  up: v3(0, 1, 0),
  right: v3(1, 0, 0),
};

export function headingOf(q) {
  const f = qRotate(v3(), q, AXES.fwd);
  let h = Math.atan2(f[0], -f[2]) * RAD;
  if (h < 0) h += 360;
  return h;
}
export function pitchOf(q) {
  const f = qRotate(v3(), q, AXES.fwd);
  return Math.asin(clamp(f[1], -1, 1)) * RAD;
}
export function rollOf(q) {
  const r = qRotate(v3(), q, AXES.right);
  const u = qRotate(v3(), q, AXES.up);
  return Math.atan2(-r[1], u[1]) * RAD;
}

export class FlightModel {
  constructor() {
    this.position = v3(0, 800, 0);
    this.velocity = v3(0, 0, -90);
    this.orient = qFromEuler(quat(), 0, 0, 0);
    this.rate = { roll: 0, pitch: 0, yaw: 0 };
    this.surfaces = { roll: 0, pitch: 0, yaw: 0 };
    this.throttle = 0.7;
    this.thrustLevel = 0.7;
    this.rpm = 0.7;
    this.fuel = FLIGHT.fuelCapacity;
    this.onGround = false;
    this.crashed = false;
    this.landed = false;
    this.stall = 0;
    this.gLoad = 1;
    this.wind = v3(0, 0, 0);
    this.turbulence = 0;
    this.brake = 0;
    this.airborne = true;
    this.touchdownImpact = 0;
    this.aoa = 0;
    this.sideslip = 0;
    this.groundEffect = 0;
    this.gearRetractAlt = 40;
    this.gear = 1;          // 1 = down, 0 = up (mirrors the aircraft animation)
    this.lastGroundHeight = 0;
    this._f = v3(); this._u = v3(); this._r = v3();
    this._force = v3(); this._tmp = v3(); this._vAir = v3();
  }

  reset(config) {
    this.position = v3(...config.position);
    this.orient = qFromEuler(quat(), config.heading * DEG, (config.pitch ?? 0) * DEG, 0);
    const speed = config.speed ?? 90;
    const f = qRotate(v3(), this.orient, AXES.fwd);
    this.velocity = v3(f[0] * speed, (config.climb ?? 0), f[2] * speed);
    this.throttle = config.throttle ?? 0.7;
    this.thrustLevel = this.throttle;
    this.rpm = this.throttle;
    this.fuel = config.fuel ?? FLIGHT.fuelCapacity;
    this.onGround = !!config.onGround;
    this.crashed = false;
    this.landed = false;
    this.stall = 0;
    this.gLoad = 1;
    this.rate.roll = this.rate.pitch = this.rate.yaw = 0;
    this.surfaces.roll = this.surfaces.pitch = this.surfaces.yaw = 0;
    this.wind = v3(...(config.wind ?? [0, 0, 0]));
    this.turbulence = config.turbulence ?? 0;
    this.touchdownImpact = 0;
    this.brake = 0;
    this.airborne = !this.onGround;
  }

  get airspeedKmh() { return v3len(this.velocity) * 3.6; }
  get altitude() { return this.position[1]; }
  get vario() { return this.velocity[1]; }

  /**
   * @param {number} dt seconds
   * @param {{pitch:number, roll:number, yaw:number, throttle:number, brake:number}} controls
   * @param {(x:number,z:number)=>number} groundAt terrain height sampler
   */
  step(dt, controls, groundAt, env = {}) {
    if (this.crashed) return;
    const f = qRotate(this._f, this.orient, AXES.fwd);
    const u = qRotate(this._u, this.orient, AXES.up);
    const r = qRotate(this._r, this.orient, AXES.right);
    const groundH = groundAt(this.position[0], this.position[2]);
    this.lastGroundHeight = groundH;

    const density = Math.exp(-Math.max(0, this.position[1]) / 8200);
    this.throttle = clamp(this.throttle + controls.throttle * dt, 0, 1);
    this.brake = controls.brake;
    const hasFuel = this.fuel > 0;
    if (hasFuel) this.fuel = Math.max(0, this.fuel - FLIGHT.fuelBurnFull * (0.22 + this.throttle * 0.78) * dt * (0.7 + density * 0.3));
    // A turboprop does not answer the lever instantly.
    this.thrustLevel = damp(this.thrustLevel, hasFuel ? this.throttle : 0, FLIGHT.spool, dt);
    this.rpm = damp(this.rpm, hasFuel ? 0.22 + this.throttle * 0.78 : 0, 3.4, dt);

    // ---- air data
    const vAir = v3(this._vAir[0] = this.velocity[0] - this.wind[0],
      this._vAir[1] = this.velocity[1] - this.wind[1],
      this._vAir[2] = this.velocity[2] - this.wind[2]);
    const speed = v3len(vAir) || 0.001;
    const dir = v3norm(v3(), vAir);

    // body-frame flow: angle of attack positive with the nose above the flight path, sideslip
    // positive when the aircraft slides to its right
    const vb = qRotate(v3(), [-this.orient[0], -this.orient[1], -this.orient[2], this.orient[3]], vAir);
    const aoa = Math.atan2(-vb[1], Math.max(2, -vb[2]));
    const beta = Math.atan2(vb[0], Math.max(2, -vb[2]));
    this.aoa = aoa;
    this.sideslip = beta;

    const qbar = 0.5 * RHO0 * density * speed * speed;
    const qn = qbar / 2950;                 // 1.0 around 69 m/s at sea level

    // ---- lift coefficient: linear, then a soft break and a post-stall plateau
    const aStall = FLIGHT.stallAlpha;
    let cl;
    let stalled = 0;
    if (Math.abs(aoa) <= aStall) {
      cl = FLIGHT.liftSlope * aoa;
    } else {
      stalled = clamp((Math.abs(aoa) - aStall) / 0.30, 0, 1);
      const peak = FLIGHT.liftSlope * aStall;
      cl = Math.sign(aoa) * peak * (1 - FLIGHT.stallDrop * stalled);
    }
    this.stall = damp(this.stall, stalled, 5, dt);

    // ---- ground effect: the wing works better and drags less near the surface
    const span = 11.4;
    const agl = Math.max(0, this.position[1] - groundH);
    const ge = clamp(1 - agl / (span * 1.15), 0, 1) * (this.onGround ? 0 : 1);
    this.groundEffect = damp(this.groundEffect, ge, 6, dt);

    const liftDir = v3cross(v3(), r, dir);
    if (v3len(liftDir) < 0.001) liftDir[1] = 1; else v3norm(liftDir, liftDir);

    const induced = FLIGHT.inducedK * cl * cl * (1 - 0.45 * this.groundEffect);
    const dragCoef = FLIGHT.cd0 + induced + (1 - this.gear) * FLIGHT.gearDragBonus +
      this.brake * 0.05 + Math.abs(beta) * 0.55;
    // The wing gives up before the airframe does: above the limit the extra pull is simply not
    // there, and the buffet tells the pilot so.
    const maxLift = FLIGHT.gLimit * FLIGHT.mass * G;
    let liftMag = qbar * FLIGHT.wingArea * cl * (1 + 0.10 * this.groundEffect);
    const overG = Math.abs(liftMag) > maxLift;
    if (overG) liftMag = Math.sign(liftMag) * maxLift;
    const dragMag = qbar * FLIGHT.wingArea * dragCoef * (overG ? 1.25 : 1);
    const sideMag = qbar * FLIGHT.wingArea * 0.55 * Math.sin(beta);

    // ---- forces
    const F = this._force;
    // A propeller loses thrust as it outruns its own slipstream.
    const thrustFalloff = 1 - 0.55 * clamp(speed / 180, 0, 1);
    const thrust = hasFuel ? FLIGHT.maxThrust * this.thrustLevel * thrustFalloff * (0.4 + 0.6 * density) : 0;
    F[0] = f[0] * thrust - dir[0] * dragMag + liftDir[0] * liftMag + r[0] * sideMag;
    F[1] = f[1] * thrust - dir[1] * dragMag + liftDir[1] * liftMag + r[1] * sideMag - FLIGHT.mass * G;
    F[2] = f[2] * thrust - dir[2] * dragMag + liftDir[2] * liftMag + r[2] * sideMag;

    // Load factor: lift as a multiple of weight, so level flight reads 1.0 g.
    this.gLoad = damp(this.gLoad, liftMag / (FLIGHT.mass * G), 6, dt);

    // ---- control surfaces: they travel to the commanded position rather than snapping there
    const surf = this.surfaces;
    surf.roll = damp(surf.roll, controls.roll, 9, dt);
    surf.pitch = damp(surf.pitch, controls.pitch, 8, dt);
    surf.yaw = damp(surf.yaw, controls.yaw, 6.5, dt);

    // ---- angular dynamics: rate chases the moment's target through inertia and aero damping
    const authority = Math.min(1.15, Math.sqrt(Math.max(qn, 0.02)));
    const alphaErr = aoa - FLIGHT.trimAlpha;
    const stability = Math.min(1.8, Math.max(qn, 0.05));
    // Above a working angle of attack the restoring moment grows steeply. That is what stops a full
    // back stick from rotating the aircraft through the stall at any speed: it holds it there.
    const alphaOver = Math.max(0, aoa - 0.10);
    const pitchStable = alphaErr * FLIGHT.pitchStability + alphaOver * alphaOver * 90;

    const targetRoll = surf.roll * FLIGHT.rollRate * authority - beta * FLIGHT.dihedral;
    const targetPitch = surf.pitch * FLIGHT.pitchRate * authority - pitchStable * stability;
    // weathervane into the relative wind, plus the adverse yaw of aileron drag
    const targetYaw = surf.yaw * FLIGHT.yawRate * authority + beta * FLIGHT.yawStability * stability
      - this.rate.roll * FLIGHT.adverseYaw;

    const tau = (inertia, damping) => Math.max(0.05, inertia / (damping * qbar + 60));
    const kRoll = 1 - Math.exp(-dt / tau(FLIGHT.inertiaRoll, FLIGHT.dampRoll));
    const kPitch = 1 - Math.exp(-dt / tau(FLIGHT.inertiaPitch, FLIGHT.dampPitch));
    const kYaw = 1 - Math.exp(-dt / tau(FLIGHT.inertiaYaw, FLIGHT.dampYaw));

    this.rate.roll += (targetRoll - this.rate.roll) * kRoll;
    this.rate.pitch += (targetPitch - this.rate.pitch) * kPitch;
    this.rate.yaw += (targetYaw - this.rate.yaw) * kYaw;

    // a stalled wing drops and the airframe shakes
    if (overG) {
      this.rate.roll += (Math.random() - 0.5) * dt * 2.2;
      this.rate.pitch -= dt * 0.25;
    }
    if (stalled > 0) {
      this.rate.roll += (Math.random() - 0.5) * stalled * dt * 6.0;
      this.rate.yaw += (Math.random() - 0.5) * stalled * dt * 3.0;
    }

    // body axes: pitch about +X, yaw about -Y, roll about -Z
    qIntegrate(this.orient, this.orient, this.rate.pitch, -this.rate.yaw, -this.rate.roll, dt);

    // turbulence: small random attitude jolts in rough weather
    if (this.turbulence > 0 && !this.onGround) {
      this.orient[0] += (Math.random() - 0.5) * this.turbulence * dt * 0.045;
      this.orient[2] += (Math.random() - 0.5) * this.turbulence * dt * 0.045;
      qNorm(this.orient);
    }

    // ---- integrate
    const ax = F[0] / FLIGHT.mass, ay = F[1] / FLIGHT.mass, az = F[2] / FLIGHT.mass;
    this.velocity[0] += ax * dt;
    this.velocity[1] += ay * dt;
    this.velocity[2] += az * dt;
    this.position[0] += this.velocity[0] * dt;
    this.position[1] += this.velocity[1] * dt;
    this.position[2] += this.velocity[2] * dt;

    const gearHeight = 0.95;

    if (this.onGround) {
      this.groundStep(dt, controls, groundH, gearHeight);
    } else if (this.position[1] - groundH <= gearHeight) {
      this.position[1] = groundH + gearHeight;
      const sink = -this.velocity[1];
      this.touchdownImpact = sink;
      this.landed = true;
      this.onGround = true;
      this.velocity[1] = 0;
      this.rate.pitch = 0;
      // bleed a little energy on touchdown
      this.velocity[0] *= 0.985;
      this.velocity[2] *= 0.985;
    }

    // world bounds
    const lim = 9000;
    if (Math.abs(this.position[0]) > lim || Math.abs(this.position[2]) > lim) {
      this.position[0] = clamp(this.position[0], -lim, lim);
      this.position[2] = clamp(this.position[2], -lim, lim);
    }
    if (this.position[1] > 7200) { this.position[1] = 7200; this.velocity[1] = Math.min(0, this.velocity[1]); }
  }

  groundStep(dt, controls, groundH, gearHeight) {
    this.position[1] = groundH + gearHeight;
    if (this.velocity[1] < 0) this.velocity[1] = 0;

    // heading and pitch while rolling, damped roll
    const f = qRotate(v3(), this.orient, AXES.fwd);
    let heading = Math.atan2(f[0], -f[2]);
    let pitch = Math.asin(clamp(f[1], -1, 1));
    const speed = Math.hypot(this.velocity[0], this.velocity[2]);

    heading += controls.yaw * dt * 0.55 * clamp(speed / 26, 0, 1.4);
    if (speed > 30 && controls.pitch > 0.15) {
      pitch = Math.min(pitch + dt * 0.42, 0.20);
      if (pitch > 0.06) {
        // Rotate off the runway: the wheels leave the ground and the climb starts now, otherwise the
        // aircraft sits on the touchdown threshold and never gets airborne.
        this.onGround = false;
        this.airborne = true;
        this.landed = false;
        this.velocity[1] = Math.max(this.velocity[1], 1.6);
        this.position[1] = groundH + gearHeight + 0.08;
        return;
      }
    } else {
      pitch = damp(pitch, 0, 6, dt);
    }
    qFromEuler(this.orient, heading, pitch, 0);
    this.rate.pitch = 0;
    this.rate.roll = 0;

    // rolling friction and braking
    const mu = 0.008 + this.brake * 0.32;
    const decel = mu * 9.81;
    const spd = Math.hypot(this.velocity[0], this.velocity[2]);
    if (spd > 0.1) {
      const k = Math.max(0, 1 - (decel * dt) / spd);
      this.velocity[0] *= k;
      this.velocity[2] *= k;
    }
    // rim the heading velocity onto the runway direction when slow
    if (spd < 1.5 && this.throttle < 0.06) {
      this.velocity[0] = 0; this.velocity[2] = 0;
    }
  }
}

/** Convenience: the world-space point of the cockpit eye. */
export function cockpitEye(model, out = v3()) {
  const local = v3(0, 0.62, -1.55);
  qRotate(out, model.orient, local);
  out[0] += model.position[0];
  out[1] += model.position[1];
  out[2] += model.position[2];
  return out;
}
