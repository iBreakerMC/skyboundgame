// Chase and cockpit cameras with smoothed follow, speed-linked field of view and
// impact shake. The chase camera is the game's signature view.

import {
  clamp, damp, mat4, m4invert, m4lookAt, m4mul, m4perspective, qRotate, v3, v3lerp, v3norm,
} from './math.js';
import { AXES } from './flight.js';

export class Camera {
  constructor() {
    this.position = v3(0, 900, 400);
    this.view = mat4();
    this.proj = mat4();
    this.viewProj = mat4();
    this.invViewProj = mat4();
    this.fov = 58;
    // The terrain reaches 65 km, so the far plane sits just beyond it. Depth is 24-bit, and the
    // near plane is pushed out as far as a cockpit view allows to keep enough precision out there.
    this.near = 1.2;
    this.far = 72000;
    this.up = v3(0, 1, 0);
    this.target = v3();
    this.eye = v3();
  }

  lookAt(eye, target, up) {
    this.position[0] = eye[0]; this.position[1] = eye[1]; this.position[2] = eye[2];
    m4lookAt(this.view, eye, target, up);
    this.eye[0] = eye[0]; this.eye[1] = eye[1]; this.eye[2] = eye[2];
  }

  setProjection(aspect) {
    m4perspective(this.proj, this.fov * Math.PI / 180, aspect, this.near, this.far);
    m4mul(this.viewProj, this.proj, this.view);
    m4invert(this.invViewProj, this.viewProj);
  }
}

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'chase';
    this.pos = v3();
    this.look = v3();
    this.up = v3(0, 1, 0);
    this.shake = 0;
    this.fov = 58;
    this.initialised = false;
    this.dist = 10.4;
    this.height = 2.7;
    this.blend = 1;
  }

  reset() { this.initialised = false; this.blend = 1; }

  /** @param {{position,orient,velocity}} ac @param {(x:number,z:number)=>number} groundAt */
  update(dt, ac, { groundAt, speedKmh, stall, turbulence, cockpit, aspect, gLoad = 1 }) {
    const fwd = qRotate(v3(), ac.orient, AXES.fwd);
    const up = qRotate(v3(), ac.orient, AXES.up);
    const right = qRotate(v3(), ac.orient, AXES.right);
    const cam = this.camera;

    if (cockpit) {
      const eye = v3(0, 0.60, -1.42);
      qRotate(eye, ac.orient, eye);
      eye[0] += ac.position[0]; eye[1] += ac.position[1]; eye[2] += ac.position[2];
      this.pos[0] = eye[0]; this.pos[1] = eye[1]; this.pos[2] = eye[2];
      this.up[0] = damp(this.up[0], up[0], 26, dt);
      this.up[1] = damp(this.up[1], up[1], 26, dt);
      this.up[2] = damp(this.up[2], up[2], 26, dt);
      v3norm(this.up, this.up);
      const t = v3(fwd[0] * 200, fwd[1] * 200, fwd[2] * 200);
      t[0] += eye[0]; t[1] += eye[1]; t[2] += eye[2];
      cam.lookAt(this.pos, t, this.up);
      cam.fov = 64;
      this.initialised = true;
      this.blend = 1;
    } else {
      const speedT = clamp((speedKmh - 120) / 300, 0, 1);
      const o = this.override;
      const wantDist = (o?.dist ?? this.dist) + (o ? 0 : speedT * 3.2);
      const wantHeight = (o?.height ?? this.height) + (o ? 0 : speedT * 0.9);
      const offset = v3(
        right[0] * 0.0 - fwd[0] * wantDist + up[0] * wantHeight,
        right[1] * 0.0 - fwd[1] * wantDist + up[1] * wantHeight,
        right[2] * 0.0 - fwd[2] * wantDist + up[2] * wantHeight,
      );
      const desired = v3(ac.position[0] + offset[0], ac.position[1] + offset[1], ac.position[2] + offset[2]);

      if (!this.initialised) {
        this.pos[0] = desired[0]; this.pos[1] = desired[1]; this.pos[2] = desired[2];
        this.initialised = true;
      }
      const rate = 7.5 - speedT * 1.4;
      this.pos[0] = damp(this.pos[0], desired[0], rate, dt);
      this.pos[1] = damp(this.pos[1], desired[1], rate, dt);
      this.pos[2] = damp(this.pos[2], desired[2], rate, dt);

      // keep the camera out of the ground
      const gh = groundAt(this.pos[0], this.pos[2]);
      if (this.pos[1] < gh + 2.4) this.pos[1] = damp(this.pos[1], gh + 2.4, 12, dt);

      // look slightly ahead of the nose so checkpoints stay framed
      const lookAhead = 16 + speedT * 26;
      this.look[0] = ac.position[0] + fwd[0] * lookAhead + up[0] * 1.6;
      this.look[1] = ac.position[1] + fwd[1] * lookAhead + up[1] * 1.6;
      this.look[2] = ac.position[2] + fwd[2] * lookAhead + up[2] * 1.6;

      const targetUp = v3lerp(v3(), v3(0, 1, 0), up, 0.42);
      v3norm(targetUp, targetUp);
      this.up[0] = damp(this.up[0], targetUp[0], 4.2, dt);
      this.up[1] = damp(this.up[1], targetUp[1], 4.2, dt);
      this.up[2] = damp(this.up[2], targetUp[2], 4.2, dt);
      v3norm(this.up, this.up);
      cam.lookAt(this.pos, this.look, this.up);
      cam.fov = this.override?.fov ?? (56 + speedT * 9);
      this.blend = 1;
    }

    // shake: engine buzz, stall buffet, weather, and the airframe loading up in a hard turn
    let intensity = 0.02 + (stall * 0.5) + turbulence * 0.12 + Math.min(0.05, Math.max(0, gLoad - 1) * 0.006);
    this.shake = damp(this.shake, intensity, 6, dt);
    if (this.shake > 0.001) {
      const t = performance.now() * 0.001;
      const s = this.shake;
      const jx = Math.sin(t * 47.0) * s * 0.34 + Math.sin(t * 91.0) * s * 0.18;
      const jy = Math.cos(t * 53.0) * s * 0.30 + Math.sin(t * 77.0) * s * 0.14;
      const jz = Math.sin(t * 61.0) * s * 0.22;
      cam.position[0] += jx; cam.position[1] += jy; cam.position[2] += jz;
      // rebuild the view matrix with the same target direction
      const target = v3(
        cam.position[0] + (this.look[0] - cam.position[0]),
        cam.position[1] + (this.look[1] - cam.position[1]),
        cam.position[2] + (this.look[2] - cam.position[2]),
      );
      m4lookAt(cam.view, cam.position, target, this.up);
    }
    cam.setProjection(aspect);
    return cam;
  }
}

/** Slow orbit used behind the menu, so the title screen shows the aircraft. */
export class CinematicCamera {
  constructor(camera) { this.camera = camera; this.t = 0; }

  update(dt, center, radius = 26, height = 7) {
    this.t += dt;
    const a = this.t * 0.10;
    const eye = v3(
      center[0] + Math.cos(a) * radius,
      center[1] + height + Math.sin(this.t * 0.24) * 1.6,
      center[2] + Math.sin(a) * radius,
    );
    this.camera.lookAt(eye, v3(center[0], center[1] + 1.0, center[2]), v3(0, 1, 0));
  }
}
