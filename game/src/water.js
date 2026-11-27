// Ocean and alpine lake surfaces. One shader: animated swell, sky reflection,
// sun glitter and shoreline foam driven by the terrain height texture.

import { Mesh, Shader, primCylinder, primQuadXZ } from './gl.js';
import { WATER_VS, WATER_FS } from './shaders.js';
import { LAKES, WORLD } from './world.js';
import { mat4, trs } from './math.js';

export class Water {
  constructor(gl, heightTexture) {
    this.gl = gl;
    this.heightTexture = heightTexture;
    this.shader = new Shader(gl, WATER_VS, WATER_FS, 'water');

    // Big enough to run past the far terrain ring: the sea meets the sky at the horizon.
    const q = primQuadXZ(200000, 200000);
    this.ocean = new Mesh(gl, {
      position: q.position.slice(),
      normal: q.normal.slice(),
      color: new Array(12).fill(1),
      uv: [0, 0, 1, 0, 1, 1, 0, 1],
    }, q.indices);

    this.lakes = LAKES.map((lake) => {
      const prim = primCylinder(lake.r * 1.9, lake.r * 1.9, 1.0, 40, false);
      const mesh = new Mesh(gl, {
        position: prim.position, normal: prim.normal,
        color: new Array(prim.position.length).fill(1), uv: prim.uv,
      }, prim.indices);
      return { mesh, model: trs(mat4(), lake.x, lake.level, lake.z) };
    });
  }

  draw(env) {
    const gl = this.gl;
    const s = this.shader.use();
    s.m4('uViewProj', env.viewProj);
    s.v3('uCameraPos', env.cameraPos);
    s.tex('uHeightTex', 0, this.heightTexture);
    s.f('uWorldSize', WORLD.size);
    s.f('uTime', env.time);
    s.f('uFogDensity', env.fogDensity);
    s.f('uHeightFalloff', env.heightFalloff);
    s.v3('uFogColor', env.fogColor);
    s.v3('uSunDir', env.sunDir);
    s.v3('uSunColor', env.sunColor);
    s.f('uStorm', env.storm);
    s.f('uShallow', 1);

    gl.disable(gl.CULL_FACE);
    s.m4('uModel', trs(mat4(), 0, -0.05, 0));
    this.ocean.draw();

    s.f('uShallow', 0.25);
    for (const lake of this.lakes) {
      s.m4('uModel', lake.model);
      lake.mesh.draw();
    }
    gl.enable(gl.CULL_FACE);
  }
}
