// Instanced camera-facing sprites: runway lights, checkpoint haloes, touchdown
// spray, dust, rain and damage smoke. One draw call per system.

import { Mesh, Shader } from './gl.js';
import { PARTICLE_VS, PARTICLE_FS } from './shaders.js';
import { v3 } from './math.js';

export class SpriteSystem {
  constructor(gl, capacity, mode = 0) {
    this.gl = gl;
    this.capacity = capacity;
    this.mode = mode;
    this.shader = new Shader(gl, PARTICLE_VS, PARTICLE_FS, 'sprites');
    const quad = {
      position: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
      normal: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      color: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      uv: [0, 0, 1, 0, 1, 1, 0, 1],
    };
    this.mesh = new Mesh(gl, quad, [0, 1, 2, 0, 2, 3]);

    // per-instance data is streamed each frame
    this.data = new Float32Array(capacity * 8);
    this.count = 0;
    this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.mesh.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(5, 1);
    gl.bindVertexArray(null);
  }

  begin() { this.count = 0; }

  push(x, y, z, size, seed = 0) {
    if (this.count >= this.capacity) return;
    const o = this.count * 8;
    const d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = size;
    d[o + 4] = seed; d[o + 5] = 0; d[o + 6] = 0; d[o + 7] = 1;
    this.count++;
  }

  upload() {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data.subarray(0, Math.max(1, this.count) * 8));
  }

  draw(env, color, mode = this.mode, blend = 'add') {
    if (this.count === 0) return;
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, blend === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    const s = this.shader.use();
    s.m4('uViewProj', env.viewProj);
    s.v3('uCameraPos', env.cameraPos);
    s.v3('uCamRight', env.camRight);
    s.v3('uCamUp', env.camUp);
    s.v3('uColor', color);
    s.f('uMode', mode);
    gl.bindVertexArray(this.mesh.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, this.count);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}

/** A pool of short-lived world-space particles with simple ballistic motion. */
export class EffectPool {
  constructor(gl, capacity = 900) {
    this.gl = gl;
    this.capacity = capacity;
    this.items = [];
    this.sprites = new SpriteSystem(gl, capacity, 0);
  }

  spawn(x, y, z, opts = {}) {
    if (this.disabled) return;
    if (this.items.length >= this.capacity) this.items.shift();
    this.items.push({
      x, y, z,
      vx: opts.vx ?? 0, vy: opts.vy ?? 0, vz: opts.vz ?? 0,
      life: 0, maxLife: opts.life ?? 1.4,
      size: opts.size ?? 1.2,
      grow: opts.grow ?? 1.6,
      drag: opts.drag ?? 1.4,
      gravity: opts.gravity ?? 0.4,
    });
  }

  update(dt, groundAt) {
    const out = [];
    for (const p of this.items) {
      p.life += dt;
      if (p.life >= p.maxLife) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vz *= k;
      p.vy = p.vy * k - p.gravity * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const g = groundAt(p.x, p.z);
      if (p.y < g) { p.y = g; p.vy = Math.abs(p.vy) * 0.2; }
      out.push(p);
    }
    this.items = out;
  }

  build() {
    this.sprites.begin();
    for (const p of this.items) {
      const t = p.life / p.maxLife;
      const size = p.size * (1 + t * p.grow);
      this.sprites.push(p.x, p.y, p.z, size, t);
    }
    this.sprites.upload();
  }

  draw(env, color) { this.sprites.draw(env, color, 0, 'alpha'); }
}

export const _v3 = v3;
