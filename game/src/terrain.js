// Terrain: one height field drawn as a stack of concentric LOD rings.
//
// Each ring is the square annulus between its own outer half-size and the previous ring's outer
// half-size, so the rings tile the world with no overlap. Cell size grows 4x per ring while the
// vertex budget stays flat, which is what buys the view distance: roughly 8 m cells under the
// aircraft, 32 m out to 4 km, 128 m out to 16 km and 512 m silhouettes at 65 km. Every ring hangs a
// skirt off its inner and outer edges, so the T-junctions where a fine ring meets a coarse one are
// hidden instead of cracking open.
//
// Heights come from world.js, so the renderer, the collider and the water shader all agree.

import { Mesh } from './gl.js';
import { heightAt, WORLD } from './world.js';

/**
 * inner/outer are half-sizes in metres; cell is the grid spacing. `inner` must be a multiple of
 * `cell` and `outer` a multiple of `inner` for the rings to line up.
 */
export const RINGS = [
  { inner: 0, outer: 1024, cell: 8 },        // under the aircraft: 8 m
  { inner: 1024, outer: 4096, cell: 32 },    // pattern and fields: 32 m
  { inner: 4096, outer: 16384, cell: 128 },  // valleys and ridges: 128 m
  { inner: 16384, outer: 65536, cell: 512 }, // far ranges on the horizon: 512 m
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Height sampler for a ring. A coarse grid must represent the average of the fine surface, not a
 * lucky point sample of it: without this, a 128 m cell that happens to land on a ridge crest sticks
 * up through its neighbours as a floating plate. Sub-samples are spaced inside the cell.
 */
function ringSampler(cell) {
  const taps = cell >= 256 ? 4 : cell >= 96 ? 3 : 1;
  if (taps === 1) return (x, z) => heightAt(x, z);
  const offsets = [];
  for (let t = 0; t < taps; t++) offsets.push((t + 0.5) / taps - 0.5);
  return (x, z) => {
    let sum = 0;
    for (const ox of offsets) for (const oz of offsets) sum += heightAt(x + ox * cell, z + oz * cell);
    return sum / (taps * taps);
  };
}

/** Build one ring's mesh: annulus grid plus edge skirts, with baked cavity and slope shading. */
function buildRing(gl, { inner, outer, cell }, label) {
  const heightSample = ringSampler(cell);
  const n = Math.round((outer * 2) / cell) + 1; // vertices across the whole square
  const half = n >> 1;
  const a = Math.round(inner / cell);           // hole half-size, in cells
  const h0 = half - a;
  const h1 = half + a;

  // A cell belongs to the ring unless it lies wholly inside the hole. Integer tests keep the hole
  // edge exact, which matters when a ring's inner edge has to meet the previous ring's outer edge.
  const cellUsed = (i, j) => !(a > 0 && i >= h0 && i <= h1 - 1 && j >= h0 && j <= h1 - 1);
  const vertexUsed = (i, j) => a === 0 || i < h0 || i > h1 || j < h0 || j > h1;

  const position = [];
  const normal = [];
  const color = [];
  const uv = [];
  const indices = [];
  const grid = new Int32Array(n * n).fill(-1);
  const heights = new Float32Array(n * n);

  const sample = (i, j, fallback) => {
    const k = grid[j * n + i];
    return k < 0 ? fallback : heights[k];
  };

  for (let j = 0; j < n; j++) {
    const z = -outer + j * cell;
    for (let i = 0; i < n; i++) {
      if (!vertexUsed(i, j)) continue;
      const x = -outer + i * cell;
      const h = heightSample(x, z);

      // normal from the grid, one-sided at the ring's edge
      const hl = sample(Math.max(0, i - 1), j, h);
      const hr = sample(Math.min(n - 1, i + 1), j, h);
      const hd = sample(i, Math.max(0, j - 1), h);
      const hu = sample(i, Math.min(n - 1, j + 1), h);
      const nx = (hl - hr) / (2 * cell);
      const nz = (hd - hu) / (2 * cell);
      const len = Math.hypot(nx, 1, nz);
      normal.push(nx / len, 1 / len, nz / len);

      // cavity shading: ground below its neighbourhood sits in the shade of its own slopes
      const avg = (sample(Math.max(0, i - 2), j, h) + sample(Math.min(n - 1, i + 2), j, h) +
        sample(i, Math.max(0, j - 2), h) + sample(i, Math.min(n - 1, j + 2), h)) * 0.25;
      // 1.0 on level ground, darker in hollows. The clamp at the top keeps the detail from making
      // ridges glow, which is the giveaway of a baked ambient term.
      const ao = clamp(1.0 + (h - avg) / (cell * 4.0), 0.55, 1.0);

      grid[j * n + i] = position.length / 3;
      heights[grid[j * n + i]] = h;
      position.push(x, h, z);
      color.push(ao, ao, ao);
      uv.push(0, 0);
    }
  }

  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      if (!cellUsed(i, j)) continue;
      const bl = grid[j * n + i], br = grid[j * n + i + 1];
      const tl = grid[(j + 1) * n + i], tr = grid[(j + 1) * n + i + 1];
      if (bl < 0 || br < 0 || tl < 0 || tr < 0) continue;
      indices.push(bl, tl, br, br, tl, tr);
    }
  }

  // ---- skirts: duplicate an edge one drop below the surface and stitch it to the ring
  // Enough to swallow the crack where a coarse edge meets a fine one, and no more: a deep skirt
  // shows up as a cliff when a ring boundary crosses a mountainside.
  const drop = cell * 2.2 + 26;
  const addSkirt = (loop) => {
    for (let e = 0; e < loop.length - 1; e++) {
      const a0 = loop[e], b0 = loop[e + 1];
      const base = position.length / 3;
      for (const v of [a0, b0]) {
        position.push(position[v * 3], position[v * 3 + 1] - drop, position[v * 3 + 2]);
        normal.push(normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]);
        color.push(color[v * 3] * 0.85, color[v * 3 + 1] * 0.85, color[v * 3 + 2] * 0.85);
        uv.push(0, 0);
      }
      indices.push(a0, base, b0, b0, base, base + 1);
    }
  };

  if (a > 0) {
    const loop = [];
    for (let i = h0; i <= h1; i++) loop.push(grid[h0 * n + i]);
    for (let j = h0 + 1; j <= h1; j++) loop.push(grid[j * n + h1]);
    for (let i = h1 - 1; i >= h0; i--) loop.push(grid[h1 * n + i]);
    for (let j = h1 - 1; j >= h0 + 1; j--) loop.push(grid[j * n + h0]);
    loop.push(grid[h0 * n + h0]);
    addSkirt(loop);
  }

  {
    const loop = [];
    for (let i = 0; i < n; i++) loop.push(grid[i]);
    for (let j = 1; j < n; j++) loop.push(grid[j * n + n - 1]);
    for (let i = n - 2; i >= 0; i--) loop.push(grid[(n - 1) * n + i]);
    for (let j = n - 2; j >= 1; j--) loop.push(grid[j * n]);
    loop.push(grid[0]);
    addSkirt(loop);
  }

  const mesh = new Mesh(gl, { position, normal, color, uv }, indices);
  return { mesh, label, inner, outer, cell, vertices: position.length / 3, triangles: indices.length / 3 };
}

export class Terrain {
  constructor(gl) {
    this.gl = gl;
    this.rings = RINGS.map((level, i) => buildRing(gl, level, `lod${i}`));
    this.heightTexture = this.buildHeightTexture(gl, 512);
    this.vertices = this.rings.reduce((s, r) => s + r.vertices, 0);
    this.triangles = this.rings.reduce((s, r) => s + r.triangles, 0);
  }

  /** Height field for the water shader: shallows, foam and shoreline depth. */
  buildHeightTexture(gl, res) {
    const data = new Float32Array(res * res);
    const step = WORLD.size / res;
    for (let j = 0; j < res; j++) {
      const z = -WORLD.size / 2 + (j + 0.5) * step;
      for (let i = 0; i < res; i++) {
        const x = -WORLD.size / 2 + (i + 0.5) * step;
        data[j * res + i] = heightAt(x, z);
      }
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, res, res, 0, gl.RED, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  draw() { for (const ring of this.rings) ring.mesh.draw(); }
}
