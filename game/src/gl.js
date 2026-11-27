// Thin, opinionated WebGL2 layer: shader uniforms by name, meshes from arrays,
// a geometry builder for procedural shapes, textures and render targets.

import { m4identity, m4mul, mat4, trs } from './math.js';

/* ----------------------------------------------------------------- shader */
export class Shader {
  constructor(gl, vsSource, fsSource, name = 'shader') {
    this.gl = gl;
    this.name = name;
    const vs = compile(gl, gl.VERTEX_SHADER, vsSource, name + ':vs');
    const fs = compile(gl, gl.FRAGMENT_SHADER, fsSource, name + ':fs');
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`${name} link failed: ${gl.getProgramInfoLog(p)}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = p;
    this.cache = new Map();
  }

  use() { this.gl.useProgram(this.program); return this; }

  loc(n) {
    let l = this.cache.get(n);
    if (l === undefined) { l = this.gl.getUniformLocation(this.program, n); this.cache.set(n, l); }
    return l;
  }
  f(n, v) { const l = this.loc(n); if (l) this.gl.uniform1f(l, v); return this; }
  i(n, v) { const l = this.loc(n); if (l) this.gl.uniform1i(l, v); return this; }
  v2(n, a, b) { const l = this.loc(n); if (l) this.gl.uniform2f(l, a, b); return this; }
  v3(n, v) { const l = this.loc(n); if (l) this.gl.uniform3f(l, v[0], v[1], v[2]); return this; }
  v4(n, a, b, c, d) { const l = this.loc(n); if (l) this.gl.uniform4f(l, a, b, c, d); return this; }
  m4(n, m) { const l = this.loc(n); if (l) this.gl.uniformMatrix4fv(l, false, m); return this; }
  tex(n, unit, texture) {
    const l = this.loc(n);
    if (!l) return this;
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
    this.gl.uniform1i(l, unit);
    return this;
  }
}

function compile(gl, type, src, label) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    throw new Error(`${label} compile failed: ${log}\n${numberLines(src)}`);
  }
  return s;
}
function numberLines(src) {
  return src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
}

/* ------------------------------------------------------------------- mesh */
export class Mesh {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {{position: number[], normal: number[], color: number[], uv: number[]}} data
   * @param {number[]} indices
   */
  constructor(gl, data, indices, instanced = false) {
    this.gl = gl;
    this.count = indices.length;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    const layout = [
      ['position', 0, 3],
      ['normal', 1, 3],
      ['color', 2, 3],
      ['uv', 3, 2],
    ];
    for (const [key, loc, size] of layout) {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data[key]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }
    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices.length > 65535 ? new Uint32Array(indices) : new Uint16Array(indices), gl.STATIC_DRAW);
    this.indexType = indices.length > 65535 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    gl.bindVertexArray(null);
  }

  draw() {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.count, this.indexType, 0);
  }
}

/** An instanced prop: one mesh, N transforms uploaded as three vec4 attributes. */
export class InstancedMesh {
  constructor(gl, data, indices, transforms) {
    this.gl = gl;
    this.base = new Mesh(gl, data, indices);
    this.count = transforms.length / 3;
    gl.bindVertexArray(this.base.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(transforms), gl.STATIC_DRAW);
    // 8 floats per instance: xyz + scale, then a rotation quaternion
    const stride = 32;
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(5, 1);
    gl.bindVertexArray(null);
  }
  draw() {
    const gl = this.gl;
    gl.bindVertexArray(this.base.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, this.base.count, this.base.indexType, 0, this.count);
  }
}

/* -------------------------------------------------------- geometry builder */
export class MeshBuilder {
  constructor() {
    this.position = [];
    this.normal = [];
    this.color = [];
    this.uv = [];
    this.indices = [];
  }

  /** Append a primitive under a 4x4 transform with a flat or per-vertex colour. */
  add(prim, m = null, color = [0.7, 0.7, 0.7], uvScale = 1) {
    const base = this.position.length / 3;
    const n = prim.position.length / 3;
    const e = m || m4identity(mat4());
    const nrm = m4identity(mat4());
    // rotation-only part for normals
    nrm[0] = e[0]; nrm[1] = e[1]; nrm[2] = e[2];
    nrm[4] = e[4]; nrm[5] = e[5]; nrm[6] = e[6];
    nrm[8] = e[8]; nrm[9] = e[9]; nrm[10] = e[10];
    for (let i = 0; i < n; i++) {
      const x = prim.position[i * 3], y = prim.position[i * 3 + 1], z = prim.position[i * 3 + 2];
      this.position.push(
        e[0] * x + e[4] * y + e[8] * z + e[12],
        e[1] * x + e[5] * y + e[9] * z + e[13],
        e[2] * x + e[6] * y + e[10] * z + e[14],
      );
      const nx = prim.normal[i * 3], ny = prim.normal[i * 3 + 1], nz = prim.normal[i * 3 + 2];
      const tx = nrm[0] * nx + nrm[4] * ny + nrm[8] * nz;
      const ty = nrm[1] * nx + nrm[5] * ny + nrm[9] * nz;
      const tz = nrm[2] * nx + nrm[6] * ny + nrm[10] * nz;
      const l = Math.hypot(tx, ty, tz) || 1;
      this.normal.push(tx / l, ty / l, tz / l);
      if (Array.isArray(color[0])) this.color.push(color[i][0], color[i][1], color[i][2]);
      else this.color.push(color[0], color[1], color[2]);
      this.uv.push(prim.uv[i * 2] * uvScale, prim.uv[i * 2 + 1] * uvScale);
    }
    for (let i = 0; i < prim.indices.length; i++) this.indices.push(base + prim.indices[i]);
    return this;
  }

  build(gl) { return new Mesh(gl, this, this.indices); }
  static create(gl, data, indices) { return new Mesh(gl, data, indices); }
}

/* ------------------------------------------------------------- primitives */
export function primBox(sx, sy, sz, uvs = 1) {
  const x = sx / 2, y = sy / 2, z = sz / 2;
  const p = [], n = [], uv = [], idx = [];
  const faces = [
    [[1, 0, 0], [[x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z]]],
    [[-1, 0, 0], [[-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z]]],
    [[0, 1, 0], [[-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]]],
    [[0, -1, 0], [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]]],
    [[0, 0, 1], [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]]],
    [[0, 0, -1], [[x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z]]],
  ];
  for (const [nrm, quad] of faces) {
    const base = p.length / 3;
    const quadUV = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (let i = 0; i < 4; i++) {
      p.push(...quad[i]); n.push(...nrm); uv.push(quadUV[i][0] * uvs, quadUV[i][1] * uvs);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { position: p, normal: n, uv, indices: idx };
}

export function primCylinder(rBottom, rTop, height, seg = 16, caps = true) {
  const p = [], n = [], uv = [], idx = [];
  const hy = height / 2;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const slope = (rBottom - rTop) / height;
    const nl = Math.hypot(1, slope);
    p.push(ca * rBottom, -hy, sa * rBottom); n.push(ca / nl, slope / nl, sa / nl); uv.push(i / seg, 0);
    p.push(ca * rTop, hy, sa * rTop); n.push(ca / nl, slope / nl, sa / nl); uv.push(i / seg, 1);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, c, b, b, c, d);
  }
  if (caps) {
    if (rTop > 0) {
      const base = p.length / 3;
      p.push(0, hy, 0); n.push(0, 1, 0); uv.push(0.5, 0.5);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        p.push(Math.cos(a) * rTop, hy, Math.sin(a) * rTop); n.push(0, 1, 0);
        uv.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
      }
      for (let i = 0; i < seg; i++) idx.push(base, base + 1 + i, base + 2 + i);
    }
    if (rBottom > 0) {
      const base = p.length / 3;
      p.push(0, -hy, 0); n.push(0, -1, 0); uv.push(0.5, 0.5);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        p.push(Math.cos(a) * rBottom, -hy, Math.sin(a) * rBottom); n.push(0, -1, 0);
        uv.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
      }
      for (let i = 0; i < seg; i++) idx.push(base, base + 2 + i, base + 1 + i);
    }
  }
  return { position: p, normal: n, uv, indices: idx };
}

export function primSphere(r, seg = 16, rings = 10, squashY = 1) {
  const p = [], n = [], uv = [], idx = [];
  for (let y = 0; y <= rings; y++) {
    const v = y / rings, phi = v * Math.PI;
    for (let x = 0; x <= seg; x++) {
      const u = x / seg, th = u * Math.PI * 2;
      const nx = Math.sin(phi) * Math.cos(th), ny = Math.cos(phi), nz = Math.sin(phi) * Math.sin(th);
      p.push(nx * r, ny * r * squashY, nz * r); n.push(nx, ny / squashY, nz); uv.push(u, 1 - v);
    }
  }
  for (let y = 0; y < rings; y++) {
    for (let x = 0; x < seg; x++) {
      const a = y * (seg + 1) + x, b = a + seg + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return { position: p, normal: n, uv, indices: idx };
}

export function primTorus(R, r, segR = 32, segT = 10) {
  const p = [], n = [], uv = [], idx = [];
  for (let i = 0; i <= segR; i++) {
    const u = (i / segR) * Math.PI * 2, cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j <= segT; j++) {
      const v = (j / segT) * Math.PI * 2, cv = Math.cos(v), sv = Math.sin(v);
      p.push((R + r * cv) * cu, r * sv, (R + r * cv) * su);
      n.push(cv * cu, sv, cv * su);
      uv.push(i / segR, j / segT);
    }
  }
  for (let i = 0; i < segR; i++) {
    for (let j = 0; j < segT; j++) {
      const a = i * (segT + 1) + j, b = a + segT + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return { position: p, normal: n, uv, indices: idx };
}

/** Quad in the XZ plane facing +Y, centred, size sx by sz. */
export function primQuadXZ(sx, sz) {
  const x = sx / 2, z = sz / 2;
  return {
    position: [-x, 0, z, x, 0, z, x, 0, -z, -x, 0, -z],
    normal: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
    uv: [0, 0, 1, 0, 1, 1, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
  };
}

/** Quad in the XY plane facing +Z. */
export function primQuadXY(sx, sy) {
  const x = sx / 2, y = sy / 2;
  return {
    position: [-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0],
    normal: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    uv: [0, 0, 1, 0, 1, 1, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
  };
}

/** A lofted hull: rings of (x,y) profiles swept along z, with smooth normals. */
export function primLoft(sections) {
  // sections: [{ z, points: [[x,y], ...] }] all with the same point count
  const p = [], n = [], uv = [], idx = [];
  const rings = sections.length;
  const seg = sections[0].points.length;
  for (let s = 0; s < rings; s++) {
    const sec = sections[s];
    const prev = sections[Math.max(0, s - 1)], next = sections[Math.min(rings - 1, s + 1)];
    for (let i = 0; i < seg; i++) {
      const [x, y] = sec.points[i];
      const [px, py] = prev.points[i];
      const [nx2, ny2] = next.points[i];
      // tangent along the ring
      const i0 = (i - 1 + seg) % seg, i1 = (i + 1) % seg;
      const ta = [sec.points[i1][0] - sec.points[i0][0], sec.points[i1][1] - sec.points[i0][1], 0];
      const tb = [nx2 - px, ny2 - py, next.z - prev.z];
      const nxv = ta[1] * tb[2] - ta[2] * tb[1];
      const nyv = ta[2] * tb[0] - ta[0] * tb[2];
      const nzv = ta[0] * tb[1] - ta[1] * tb[0];
      const l = Math.hypot(nxv, nyv, nzv) || 1;
      p.push(x, y, sec.z);
      n.push(nxv / l, nyv / l, nzv / l);
      uv.push(i / seg, s / (rings - 1));
    }
  }
  for (let s = 0; s < rings - 1; s++) {
    for (let i = 0; i < seg; i++) {
      const i2 = (i + 1) % seg;
      const a = s * seg + i, b = s * seg + i2, c = (s + 1) * seg + i, d = (s + 1) * seg + i2;
      idx.push(a, c, b, b, c, d);
    }
  }
  return { position: p, normal: n, uv, indices: idx };
}

/** Airfoil-ish wing panel: a tapered, swept, dihedral slab with rounded edges. */
export function primWingPanel(rootChord, tipChord, span, thickness, sweep, dihedral, taperRound = 0.35) {
  const p = [], n = [], uv = [], idx = [];
  const sections = 6, chordSeg = 12;
  const airfoil = (t) => {
    // NACA-ish half thickness along chord (t: 0 leading -> 1 trailing)
    return 2.5 * Math.sqrt(Math.max(0, t * (1 - t))) * (1 - t * 0.35);
  };
  for (let s = 0; s <= sections; s++) {
    const u = s / sections;
    const chord = rootChord + (tipChord - rootChord) * u;
    const xoff = sweep * u;
    const yoff = Math.sin(dihedral) * span * u;
    for (let c = 0; c <= chordSeg; c++) {
      const tc = c / chordSeg;
      const chordPos = -chord * tc + chord / 2;
      const th = airfoil(tc) * thickness * (1 - u * taperRound * 0.55);
      for (const side of [1, -1]) {
        p.push(xoff + u * span, yoff + th * side, chordPos);
        n.push(0, side, 0);
        uv.push(u, tc);
      }
    }
  }
  const per = (chordSeg + 1) * 2;
  for (let s = 0; s < sections; s++) {
    for (let c = 0; c < chordSeg; c++) {
      for (let side = 0; side < 2; side++) {
        const a = s * per + c * 2 + side, b = a + 2;
        const cc = (s + 1) * per + c * 2 + side, d = cc + 2;
        if (side === 0) idx.push(a, b, cc, b, d, cc);
        else idx.push(a, cc, b, b, cc, d);
      }
    }
  }
  return { position: p, normal: n, uv, indices: idx };
}

/* -------------------------------------------------------------- utilities */
export function createTexture(gl, width, height, { internalFormat = gl.RGBA8, format = gl.RGBA, type = gl.UNSIGNED_BYTE, data = null, filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE, mips = false } = {}) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  if (mips) gl.generateMipmap(gl.TEXTURE_2D);
  return t;
}

export class RenderTarget {
  constructor(gl, width, height, { float = false, depth = true } = {}) {
    this.gl = gl;
    this.width = width;
    this.height = height;
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    this.color = createTexture(gl, width, height, {
      internalFormat: float ? gl.RGBA16F : gl.RGBA8,
      format: gl.RGBA,
      type: float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
    });
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.color, 0);
    if (depth) {
      this.depth = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  bind() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.width, this.height);
  }
}

export class ShadowMap {
  constructor(gl, size = 2048) {
    this.gl = gl;
    this.size = size;
    this.fbo = gl.createFramebuffer();
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.tex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.matrix = m4identity(mat4());
  }
  bind() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.size, this.size);
    gl.clear(gl.DEPTH_BUFFER_BIT);
  }
}

export function drawFullscreen(gl, vao) {
  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

export function fullscreenVao(gl) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return vao;
}

export { m4mul, m4identity, trs };
