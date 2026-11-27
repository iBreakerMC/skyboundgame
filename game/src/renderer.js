// Frame assembly: shadow pass, scene pass into an HDR target, bloom, then a
// filmic composite. Owns the terrain, sky, water, scenery and the aircraft.

import { RenderTarget, ShadowMap, Shader, drawFullscreen, fullscreenVao, m4identity } from './gl.js';
import {
  SCENE_VS, SCENE_FS, DEPTH_VS, DEPTH_FS, BRIGHT_FS, BLUR_FS, COMPOSITE_FS, FS_TRI_VS,
} from './shaders.js';
import { Terrain } from './terrain.js';
import { Sky, CloudLayer } from './sky.js';
import { Water } from './water.js';
import { Scenery, CheckpointField } from './scenery.js';
import { Kestrel9 } from './aircraft.js';
import {
  mat4, m4lookAt, m4mul, m4ortho, m4fromQuatPos, v3,
} from './math.js';

const TERRAIN_MAT = { mode: 2, rough: 0.92, metal: 0, emissive: [0, 0, 0], opacity: 1 };
const SUN = v3(-0.46, 0.34, 0.82);
const SUN_COLOR = v3(1.18, 0.94, 0.70);

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: true, alpha: false, depth: true, stencil: false,
      powerPreference: 'high-performance', preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.canvas = canvas;
    this.canFloat = !!gl.getExtension('EXT_color_buffer_float');
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    this.scene = new Shader(gl, SCENE_VS, SCENE_FS, 'scene');
    this.depth = new Shader(gl, DEPTH_VS, DEPTH_FS, 'depth');
    this.bright = new Shader(gl, FS_TRI_VS, BRIGHT_FS, 'bright');
    this.blur = new Shader(gl, FS_TRI_VS, BLUR_FS, 'blur');
    this.composite = new Shader(gl, FS_TRI_VS, COMPOSITE_FS, 'composite');
    this.fsVao = fullscreenVao(gl);

    this.terrain = new Terrain(gl);
    this.sky = new Sky(gl);
    this.water = new Water(gl, this.terrain.heightTexture);
    this.clouds = [
      new CloudLayer(gl, { altitude: 2300, coverage: 0.60, scale: 0.00016, size: 52000 }),
      new CloudLayer(gl, { altitude: 4200, coverage: 0.68, scale: 0.00010, size: 64000 }),
    ];
    this.scenery = new Scenery(gl);
    this.aircraft = new Kestrel9(gl);
    this.checkpoints = new CheckpointField(gl);
    this.shadow = new ShadowMap(gl, 1536);
    this.width = 1; this.height = 1; this.dpr = 1;
    this.target = null;
    this.bloomA = null; this.bloomB = null;
    this.quality = 'high';
    this.frameStats = { draws: 0 };
    const flags = new URLSearchParams(location.search);
    this.debug = { noShadow: flags.has('noshadow') };
  }

  resize(width, height, dpr) {
    const gl = this.gl;
    const w = Math.max(2, Math.round(width * dpr));
    const h = Math.max(2, Math.round(height * dpr));
    if (w === this.width && h === this.height) return;
    this.width = w; this.height = h; this.dpr = dpr;
    this.canvas.width = w;
    this.canvas.height = h;
    this.target = new RenderTarget(gl, w, h, { float: this.canFloat });
    const bw = Math.max(2, Math.round(w / 2)), bh = Math.max(2, Math.round(h / 2));
    this.bloomA = new RenderTarget(gl, bw, bh, { float: this.canFloat, depth: false });
    this.bloomB = new RenderTarget(gl, bw, bh, { float: this.canFloat, depth: false });
  }

  setQuality(q) {
    this.quality = q;
    this.shadow.size = q === 'low' ? 1024 : 1536;
  }

  env(camera, time, storm) {
    const gl = this.gl;
    const e = {
      viewProj: camera.viewProj,
      invViewProj: camera.invViewProj,
      cameraPos: camera.position,
      sunDir: SUN,
      sunColor: SUN_COLOR,
      time,
      storm,
      // Thinner than before so the far ranges stay readable at 20-40 km: distance itself does the
      // work, and the density only goes up with the storm.
      fogDensity: storm > 0.05 ? 0.000075 + storm * 0.00016 : 0.000030,
      heightFalloff: 2600 - storm * 1100,
      fogColor: v3(
        0.56 - storm * 0.14,
        0.67 - storm * 0.15,
        0.81 - storm * 0.13,
      ),
      camRight: v3(camera.view[0], camera.view[4], camera.view[8]),
      camUp: v3(camera.view[1], camera.view[5], camera.view[9]),
    };
    return e;
  }

  drawMesh(mesh, model, mat, env) {
    const s = this.scene;
    s.m4('uModel', model);
    s.f('uColorMode', mat.mode ?? 1);
    s.v3('uBaseColor', mat.color ?? [1, 1, 1]);
    s.v3('uEmissive', mat.emissive ?? [0, 0, 0]);
    s.f('uRoughness', mat.rough ?? 0.6);
    s.f('uMetalness', mat.metal ?? 0.0);
    s.f('uOpacity', mat.opacity ?? 1);
    s.f('uReceiveShadow', mat.receiveShadow === false ? 0 : 1);
    s.f('uInstanced', 0);
    s.f('uSway', 0);
    mesh.draw();
    this.frameStats.draws++;
  }

  drawInstanced(mesh, mat, env, sway = 0) {
    const s = this.scene;
    s.m4('uModel', m4identity(mat4()));
    s.f('uColorMode', mat.mode ?? 1);
    s.v3('uBaseColor', mat.color ?? [1, 1, 1]);
    s.v3('uEmissive', mat.emissive ?? [0, 0, 0]);
    s.f('uRoughness', mat.rough ?? 0.6);
    s.f('uMetalness', mat.metal ?? 0.0);
    s.f('uOpacity', 1);
    s.f('uReceiveShadow', 1);
    s.f('uInstanced', 1);
    s.f('uSway', sway);
    mesh.draw();
    this.frameStats.draws++;
  }

  applyCommon(env, aircraft) {
    const s = this.scene.use();
    s.m4('uViewProj', env.viewProj);
    s.m4('uLightViewProj', this.shadow.matrix);
    s.v3('uCameraPos', env.cameraPos);
    s.v3('uSunDir', env.sunDir);
    s.v3('uSunColor', env.sunColor);
    s.v3('uAmbientSky', [0.20, 0.28, 0.40]);
    s.v3('uAmbientGround', [0.11, 0.10, 0.085]);
    s.f('uTime', env.time);
    s.f('uStorm', env.storm);
    s.f('uFogDensity', env.fogDensity);
    s.f('uHeightFalloff', env.heightFalloff);
    s.v3('uFogColor', env.fogColor);
    s.f('uShadowStrength', this.debug.noShadow ? 0 : 0.48);
    s.f('uShadowTexel', 1 / this.shadow.size);
    s.f('uSnowLine', 1120 - env.storm * 160);
    s.tex('uShadowMap', 1, this.shadow.tex);
  }

  buildLightMatrix(ac) {
    const size = 95;
    const center = v3(ac.position[0], Math.max(ac.position[1] - 22, 0), ac.position[2]);
    const eye = v3(
      center[0] + SUN[0] * 320,
      center[1] + SUN[1] * 320,
      center[2] + SUN[2] * 320,
    );
    const view = m4lookAt(mat4(), eye, center, v3(0, 1, 0));
    const proj = m4ortho(mat4(), -size, size, -size, size, 40, 700);
    this.shadow.matrix = m4mul(mat4(), proj, view);
  }

  renderAircraft(env, acModel, aircraft, modelMatrix) {
    const s = this.scene;
    const paintMat = { mode: 1, rough: 0.38, metal: 0.14 };
    const metalMat = { mode: 1, rough: 0.26, metal: 0.88 };
    const glassMat = { mode: 3, rough: 0.1, metal: 0.2, opacity: 1 };

    s.m4('uModel', modelMatrix);
    s.v3('uBaseColor', [1, 1, 1]);
    s.v3('uEmissive', [0, 0, 0]);
    s.f('uColorMode', 1);
    s.f('uRoughness', paintMat.rough);
    s.f('uMetalness', paintMat.metal);
    s.f('uOpacity', 1);
    s.f('uInstanced', 0);
    s.f('uSway', 0);
    aircraft.paintMesh.draw();

    s.f('uRoughness', metalMat.rough);
    s.f('uMetalness', metalMat.metal);
    aircraft.metalMesh.draw();

    // control surfaces and gear, each with its own animated local transform
    s.f('uRoughness', paintMat.rough);
    s.f('uMetalness', paintMat.metal);
    for (const part of [...aircraft.ailerons, aircraft.elevator, aircraft.rudderPart]) {
      s.m4('uModel', m4mul(mat4(), modelMatrix, part.model));
      part.mesh.draw();
    }
    s.f('uRoughness', metalMat.rough);
    s.f('uMetalness', metalMat.metal);
    for (const g of aircraft.gearParts) {
      s.m4('uModel', m4mul(mat4(), modelMatrix, g.model));
      g.mesh.draw();
    }

    // propeller
    s.m4('uModel', m4mul(mat4(), modelMatrix, aircraft.propModel));
    s.f('uRoughness', 0.3);
    s.f('uMetalness', 0.5);
    aircraft.propMesh.draw();

    // glass canopy last so it blends over the airframe
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    s.m4('uModel', modelMatrix);
    s.f('uColorMode', 3);
    s.v3('uBaseColor', [0.30, 0.42, 0.48]);
    s.v3('uEmissive', [0.02, 0.03, 0.04]);
    s.f('uOpacity', 1);
    aircraft.glassMesh.draw();
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // lit lamps: position lights, beacon
    s.f('uColorMode', 1);
    s.m4('uModel', modelMatrix);
    s.v3('uEmissive', [3.4, 0.55, 0.35]);
    s.f('uRoughness', 0.4);
    s.f('uMetalness', 0);
    aircraft.lampMesh.draw();
    this.frameStats.draws++;
  }

  render(state) {
    const gl = this.gl;
    const { camera, aircraft, time, storm } = state;
    const env = this.env(camera, time, storm);
    this.frameStats.draws = 0;

    // ---------------------------------------------------------- shadow pass
    this.buildLightMatrix(aircraft);
    this.depth.use();
    this.shadow.bind();
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    const acModel = m4fromQuatPos(mat4(), aircraft.orient, aircraft.position);
    const d = this.depth;
    d.m4('uViewProj', this.shadow.matrix);
    d.m4('uModel', acModel);
    const ac = this.aircraft;
    ac.paintMesh.draw();
    ac.metalMesh.draw();
    for (const part of [...ac.ailerons, ac.elevator, ac.rudderPart]) {
      d.m4('uModel', m4mul(mat4(), acModel, part.model));
      part.mesh.draw();
    }
    for (const g of ac.gearParts) {
      d.m4('uModel', m4mul(mat4(), acModel, g.model));
      g.mesh.draw();
    }
    d.m4('uModel', m4mul(mat4(), acModel, ac.propModel));
    ac.propMesh.draw();

    // ----------------------------------------------------------- scene pass
    this.target.bind();
    gl.clearColor(0.05, 0.08, 0.12, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    this.sky.draw(env);
    this.applyCommon(env, aircraft);

    // terrain: biome-coloured height field, drawn as concentric LOD rings (near detail to far
    // silhouettes). The lowest ring is dropped on the low quality setting.
    const lodMax = Number(new URLSearchParams(location.search).get('lod'));
    const keep = Number.isFinite(lodMax) && lodMax > 0 ? Math.min(4, lodMax) : this.quality === 'low' ? 3 : 4;
    for (const ring of this.terrain.rings.slice(0, keep)) this.drawMesh(ring.mesh, m4identity(mat4()), TERRAIN_MAT, env);

    const Q = new URLSearchParams(location.search);
    if (!Q.has('nowater')) this.water.draw(env);

    this.applyCommon(env, aircraft);
    if (!Q.has('noscenery')) this.scenery.draw(env, (m, model, mat) => this.drawMesh(m, model, mat, env), (m, mat, e) => this.drawInstanced(m, mat, e, mat === this.scenery.foliageMat ? 1 : 0));
    for (const ship of this.scenery.shipTransforms()) {
      this.drawMesh(ship.mesh, ship.model, { mode: 1, rough: 0.7, metal: 0.1 }, env);
    }

    if (!state.cockpit) this.renderAircraft(env, acModel, this.aircraft, acModel);

    // propeller disc at high rpm
    if (this.aircraft.propBlur > 0.02 && !state.cockpit) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false);
      const gs = this.checkpoints.shader.use();
      gs.m4('uViewProj', env.viewProj);
      gs.v3('uCameraPos', env.cameraPos);
      gs.v3('uColor', [0.55, 0.55, 0.55]);
      gs.f('uPulse', this.aircraft.propBlur * 0.55);
      gs.f('uFade', 1);
      gs.f('uMode', 1);
      gs.f('uTime', time);
      gs.m4('uModel', m4mul(mat4(), acModel, this.aircraft.propBase));
      this.aircraft.discMesh.draw();
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      this.applyCommon(env, aircraft);
    }

    // checkpoint rings
    this.checkpoints.draw(env, time);

    // clouds (soft, drawn after the hard geometry)
    if (!new URLSearchParams(location.search).has('noclouds')) for (const layer of this.clouds) layer.draw(env);

    // effects: touchdown spray, dust, smoke, rain
    if (state.sprites) state.sprites(env);

    // --------------------------------------------------------------- bloom
    gl.disable(gl.DEPTH_TEST);
    if (this.quality !== 'low' && !new URLSearchParams(location.search).has('nobloom')) {
      this.bloomA.bind();
      this.bright.use().tex('uTex', 0, this.target.color).f('uThreshold', 1.18);
      drawFullscreen(gl, this.fsVao);
      this.bloomB.bind();
      this.blur.use().tex('uTex', 0, this.bloomA.color).v2('uDir', 1.4 / this.bloomA.width, 0);
      drawFullscreen(gl, this.fsVao);
      this.bloomA.bind();
      this.blur.use().tex('uTex', 0, this.bloomB.color).v2('uDir', 0, 1.4 / this.bloomA.height);
      drawFullscreen(gl, this.fsVao);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    this.composite.use()
      .tex('uScene', 0, this.target.color)
      .tex('uBloom', 1, this.quality === 'low' ? this.target.color : this.bloomA.color)
      .f('uBloomAmt', this.quality === 'low' || new URLSearchParams(location.search).has('nobloom') ? 0 : 0.30)
      .f('uVignette', 0.55)
      .f('uStorm', storm)
      .f('uFlash', state.flash ?? 0)
      .v2('uResolution', this.width, this.height);
    drawFullscreen(gl, this.fsVao);
    gl.enable(gl.DEPTH_TEST);
  }
}
