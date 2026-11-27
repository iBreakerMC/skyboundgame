// Sky dome (full-screen atmospheric shader) and the drifting cloud layers.

import { Shader, fullscreenVao, drawFullscreen, Mesh, primQuadXZ } from './gl.js';
import { SKY_VS, SKY_FS, CLOUD_VS, CLOUD_FS } from './shaders.js';
import { mat4, m4identity, trs } from './math.js';

export class Sky {
  constructor(gl) {
    this.gl = gl;
    this.shader = new Shader(gl, SKY_VS, SKY_FS, 'sky');
    this.vao = fullscreenVao(gl);
  }

  draw(env) {
    const gl = this.gl;
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    const s = this.shader.use();
    s.m4('uInvViewProj', env.invViewProj);
    s.v3('uCameraPos', env.cameraPos);
    s.v3('uSunDir', env.sunDir);
    s.v3('uSunColor', env.sunColor);
    s.f('uTime', env.time);
    s.f('uStorm', env.storm);
    drawFullscreen(gl, this.vao);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }
}

export class CloudLayer {
  constructor(gl, { altitude, size = 46000, coverage = 0.62, scale = 0.00022, order = 0 }) {
    this.gl = gl;
    this.altitude = altitude;
    this.coverage = coverage;
    this.scale = scale;
    this.order = order;
    this.shader = new Shader(gl, CLOUD_VS, CLOUD_FS, 'clouds');
    const q = primQuadXZ(size, size);
    this.mesh = new Mesh(gl, {
      position: q.position.slice(), normal: q.normal.slice(),
      color: new Array(12).fill(1), uv: [0, 0, 1, 0, 1, 1, 0, 1],
    }, q.indices);
    this.model = trs(mat4(), 0, altitude, 0);
  }

  draw(env) {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    const s = this.shader.use();
    s.m4('uViewProj', env.viewProj);
    s.m4('uModel', this.model);
    s.v3('uCameraPos', env.cameraPos);
    s.f('uTime', env.time);
    s.f('uStorm', env.storm);
    s.f('uCoverage', this.coverage - env.storm * 0.16);
    s.f('uScale', this.scale);
    s.f('uFogDensity', env.fogDensity);
    s.f('uHeightFalloff', env.heightFalloff);
    s.v3('uFogColor', env.fogColor);
    s.v3('uSunDir', env.sunDir);
    s.v3('uSunColor', env.sunColor);
    this.mesh.draw();
    gl.enable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }
}

/** A soft, additive halo used for sun glints, runway lights and ring cores. */
export function haloQuad(gl) {
  const mesh = new Mesh(gl, {
    position: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
    normal: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    color: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    uv: [0, 0, 1, 0, 1, 1, 0, 1],
  }, [0, 1, 2, 0, 2, 3]);
  return mesh;
}

export { m4identity };
