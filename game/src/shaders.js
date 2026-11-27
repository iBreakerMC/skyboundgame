// GLSL sources for the Southern Circuit renderer. Kept as strings so the game
// stays a pure static bundle: nothing is fetched, nothing is built.

const NOISE = `
float hash12(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++){ s += vnoise(p) * a; p *= 2.03; a *= 0.5; }
  return s;
}
float hash13(vec3 p){
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float vnoise3(vec3 p){
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), u.x);
  float b = mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), u.x);
  float c = mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), u.x);
  float d = mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}
float fbm3(vec3 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++){ s += vnoise3(p) * a; p *= 2.07; a *= 0.5; }
  return s;
}
`;

const ATMOS = `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uTime;
uniform float uStorm;

vec3 skyGradient(vec3 dir, vec3 sunDir, vec3 sunColor, float storm){
  float t = clamp(dir.y, 0.0, 1.0);
  vec3 zenith  = mix(vec3(0.035, 0.135, 0.36), vec3(0.13, 0.16, 0.20), storm);
  vec3 horizon = mix(vec3(0.50, 0.60, 0.72), vec3(0.30, 0.33, 0.36), storm);
  vec3 c = mix(horizon, zenith, pow(t, 0.44));
  float s = max(dot(dir, sunDir), 0.0);
  c += sunColor * pow(s, 7.0) * (0.20 - storm * 0.13);
  c += sunColor * pow(s, 240.0) * 0.6 * (1.0 - storm * 0.8);
  // warm band above the horizon at golden hour
  c += sunColor * 0.16 * exp(-abs(dir.y - 0.012) * 20.0) * (1.0 - storm * 0.6);
  c = mix(vec3(0.20, 0.26, 0.33), c, smoothstep(-0.15, 0.015, dir.y));
  return c;
}

// Aerial perspective: the density of the air between camera and surface is integrated with an
// exponential height falloff, so haze piles up along the horizon and thins when you look down from
// altitude. The haze itself is tinted towards the sun, which is what makes distant ranges read as
// separate layers instead of a flat grey wall.
vec3 applyFog(vec3 color, vec3 worldPos, vec3 camPos, float density, float heightFalloff, vec3 fogColor){
  vec3 d = worldPos - camPos;
  float dist = length(d);
  float k = 1.0 / max(heightFalloff, 200.0);
  float h0 = max(camPos.y, 0.0);
  float dy = d.y;
  float od = abs(dy) > 2.0 ? (1.0 - exp(-dy * k)) / (dy * k) : 1.0;
  float thickness = exp(-h0 * k) * clamp(od, 0.15, 3.2);
  float f = 1.0 - exp(-pow(dist * density, 1.7) * (0.35 + thickness * 1.4));
  vec3 haze = mix(fogColor, uSunColor * 0.92 + vec3(0.10, 0.09, 0.06), 0.22 * pow(max(dot(normalize(d + 1e-4), uSunDir), 0.0), 2.5));
  return mix(color, haze, clamp(f, 0.0, 0.985));
}
`;

/* -------------------------------------------------------------- scene pass */
export const SCENE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aColor;
layout(location=3) in vec2 aUV;
layout(location=4) in vec4 iPosScale;
layout(location=5) in vec4 iQuat;

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform mat4 uLightViewProj;
uniform float uInstanced;
uniform float uTime;
uniform float uSway;

out vec3 vWorld;
out vec3 vNormal;
out vec3 vColor;
out vec2 vUV;
out vec4 vLightPos;

vec3 rotateQ(vec4 q, vec3 v){
  vec3 t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

void main(){
  vec3 p = aPos;
  vec3 n = aNormal;
  mat4 model = uModel;
  if (uInstanced > 0.5){
    p = rotateQ(iQuat, p) * iPosScale.w + iPosScale.xyz;
    n = rotateQ(iQuat, n);
    if (uSway > 0.5){
      float w = sin(uTime * 1.1 + iPosScale.x * 0.09 + iPosScale.z * 0.07) * 0.045;
      p.x += w * max(p.y, 0.0) * 0.35;
      p.z += w * 0.6 * max(p.y, 0.0) * 0.3;
    }
    model = mat4(1.0);
  }
  vec4 world = model * vec4(p, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(model) * n);
  vColor = aColor;
  vUV = aUV;
  vLightPos = uLightViewProj * world;
  gl_Position = uViewProj * world;
}`;

export const SCENE_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec3 vColor;
in vec2 vUV;
in vec4 vLightPos;

uniform vec3 uCameraPos;
uniform vec3 uBaseColor;
uniform vec3 uEmissive;
uniform float uRoughness;
uniform float uMetalness;
uniform float uColorMode;      // 0 flat, 1 vertex colour, 2 terrain, 3 glass
uniform float uOpacity;
uniform float uFogDensity;
uniform float uHeightFalloff;
uniform vec3 uFogColor;
uniform vec3 uAmbientSky;
uniform vec3 uAmbientGround;
uniform sampler2D uShadowMap;
uniform float uShadowStrength;
uniform float uShadowTexel;
uniform float uReceiveShadow;
uniform float uSnowLine;

out vec4 outColor;

${NOISE}
${ATMOS}

// ---- terrain surface: pasture, scrub, sand, stratified rock, scree and snow
vec3 terrainColor(vec3 p, vec3 n, float detailFade){
  float h = p.y;
  float slope = 1.0 - clamp(n.y, 0.0, 1.0);
  float macro = fbm(p.xz * 0.0016 + 3.7);
  float field = fbm(p.xz * 0.0042 + 11.0);
  float blocks = fbm(p.xz * 0.0011 - 5.0);   // large pasture blocks, so the lowlands have structure
  float detail = fbm3(p * 0.030);
  float strata = fbm3(vec3(p.x * 0.0035, p.y * 0.055, p.z * 0.0035));
  // Low frequency only: a high-frequency micro term aliases into corduroy at grazing angles.
  float micro = vnoise(p.xz * 0.09) * detailFade;

  // lowland cover: pasture, hay, scrub and hedgerows, never one flat green
  vec3 pasture = mix(vec3(0.19, 0.29, 0.115), vec3(0.40, 0.47, 0.19), macro);
  pasture = mix(pasture, vec3(0.49, 0.45, 0.22), smoothstep(0.46, 0.68, field) * 0.55);
  pasture = mix(pasture, vec3(0.12, 0.19, 0.10), smoothstep(0.50, 0.30, blocks) * 0.45);
  pasture *= 0.90 + 0.18 * micro;

  // rock: bedding planes, darker in the joints, brighter where the face is exposed
  vec3 rock = mix(vec3(0.20, 0.19, 0.19), vec3(0.35, 0.32, 0.29), strata);
  rock = mix(rock, vec3(0.13, 0.13, 0.14), smoothstep(0.56, 0.90, strata) * 0.34);
  rock *= 0.78 + 0.42 * smoothstep(0.25, 0.75, field);
  // gullies and buttresses down the faces, so a wide cliff is not one flat plane
  rock *= 0.80 + 0.40 * detail;

  vec3 sand = vec3(0.80, 0.72, 0.55);
  vec3 scree = mix(vec3(0.36, 0.33, 0.30), vec3(0.47, 0.43, 0.38), detail);

  vec3 c = pasture;
  c = mix(c, vec3(0.44, 0.42, 0.24), smoothstep(0.58, 0.86, macro) * 0.38);   // dry summer pasture
  // beach: only a few metres above the waterline, and only on gentle ground
  c = mix(sand, c, smoothstep(1.2, 6.0, h + detail * 3.0) * smoothstep(0.50, 0.24, slope));
  // exposed rock takes over with slope; scree fans gather at the foot of the cliffs
  float rockMask = smoothstep(0.26, 0.55, slope + (detail - 0.5) * 0.20);
  c = mix(c, rock, rockMask);
  c = mix(c, scree, smoothstep(0.52, 0.80, slope) * smoothstep(0.30, 0.72, detail) * 0.8);
  // treeline: above it there is only rock, scree and snow
  float alpine = smoothstep(uSnowLine - 660.0, uSnowLine - 240.0, h + (macro - 0.5) * 140.0);
  c = mix(c, rock * 1.02 + scree * 0.12, alpine * 0.90);
  // snow: patchy, wind-scoured at the crests, thin on the steeps
  float alt = h + (macro - 0.5) * 320.0 + (detail - 0.5) * 140.0 + (blocks - 0.5) * 180.0;
  float snowMask = smoothstep(uSnowLine + 60.0, uSnowLine + 430.0, alt) * smoothstep(0.62, 0.28, slope);
  snowMask = max(snowMask, smoothstep(0.80, 0.40, slope) * smoothstep(uSnowLine + 380.0, uSnowLine + 90.0, h) * step(uSnowLine, h) * 0.7);
  vec3 snow = mix(vec3(0.82, 0.87, 0.94), vec3(0.96, 0.98, 1.0), micro * 0.5 + 0.5);
  c = mix(c, snow, snowMask);
  // wet sand at the waterline, and a cool cast in the gullies
  c = mix(c, vec3(0.40, 0.38, 0.33), smoothstep(4.0, 0.4, h) * 0.60);
  // steep faces sit in their own shade, and none of this detail should shimmer at distance
  c *= mix(1.0, 0.84, smoothstep(0.50, 0.88, slope));
  c = mix(c, c * 0.96, 1.0 - detailFade);
  return c;
}

float shadowFactor(){
  if (uReceiveShadow < 0.5) return 1.0;
  vec3 p = vLightPos.xyz / vLightPos.w;
  if (p.x < -1.0 || p.x > 1.0 || p.y < -1.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  vec2 uv = p.xy * 0.5 + 0.5;
  float z = p.z * 0.5 + 0.5;
  float bias = 0.0022;
  float sum = 0.0;
  for (int y = -1; y <= 1; y++){
    for (int x = -1; x <= 1; x++){
      float d = texture(uShadowMap, uv + vec2(float(x), float(y)) * uShadowTexel).r;
      sum += z - bias <= d ? 1.0 : 0.0;
    }
  }
  return mix(1.0, sum / 9.0, uShadowStrength);
}

void main(){
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 V = normalize(uCameraPos - vWorld);
  vec3 base = uBaseColor;
  float occlusion = 1.0;
  bool terrain = uColorMode > 1.5 && uColorMode < 2.5;
  if (uColorMode > 0.5 && uColorMode < 1.5) base = vColor;
  else if (terrain){
    float dist = length(vWorld - uCameraPos);
    float detailFade = 1.0 - smoothstep(1500.0, 9000.0, dist);
    base = terrainColor(vWorld, n, detailFade);
    occlusion = mix(0.55, 1.0, vColor.r);
    // Detail normals stop the coarse LOD facets reading as flat plates. They fade out with
    // distance so they cannot shimmer once a pixel is wider than the detail itself.
    // Two octaves at most, and only where the surface is not seen edge-on: that is the whole
    // difference between detail and moire.
    float grazing = smoothstep(0.10, 0.42, abs(dot(n, V)));
    float fade = detailFade * grazing;
    if (fade > 0.01){
      vec2 q = vWorld.xz * 0.045;
      float d0 = vnoise(q) + vnoise(q * 3.1) * 0.35;
      float dx = vnoise(q + vec2(0.9, 0.0)) + vnoise((q + vec2(0.9, 0.0)) * 3.1) * 0.35;
      float dz = vnoise(q + vec2(0.0, 0.9)) + vnoise((q + vec2(0.0, 0.9)) * 3.1) * 0.35;
      n = normalize(n + vec3(d0 - dx, 0.0, d0 - dz) * (0.9 * fade));
    }
  }

  float ndl = max(dot(n, uSunDir), 0.0);
  float shadow = shadowFactor();

  // soft wrapped diffuse for a filmic, non-harsh falloff
  float wrap = clamp((dot(n, uSunDir) + 0.12) / 1.12, 0.0, 1.0);
  vec3 diffuse = base * uSunColor * (wrap * 0.98 * shadow) * (1.0 - uStorm * 0.55);
  // hemispheric ambient with sky bounce
  float skyAmt = 0.5 + 0.5 * n.y;
  vec3 ambient = base * mix(uAmbientGround, uAmbientSky, skyAmt) * (0.85 - uStorm * 0.2);

  vec3 color = (diffuse + ambient * 0.62) * occlusion;

  // gentle view-facing fill so backlit surfaces never go to mud
  color += base * uSunColor * 0.18 * max(dot(n, V), 0.0) * (1.0 - uStorm * 0.3);

  // specular
  vec3 H = normalize(uSunDir + V);
  float shininess = mix(220.0, 6.0, uRoughness);
  float spec = pow(max(dot(n, H), 0.0), shininess) * (1.0 - uRoughness);
  float fres = pow(1.0 - max(dot(n, V), 0.0), 4.0);
  vec3 envDir = reflect(-V, n);
  vec3 env = skyGradient(envDir, uSunDir, uSunColor, uStorm);
  color += uSunColor * spec * ndl * shadow * mix(0.5, 2.2, uMetalness) * 1.6;
  // Grass and rock are rough: almost none of the sky should be reflected off them, or ground seen
  // at a shallow angle turns the colour of the sky.
  color += env * fres * mix(0.06, 0.55, uRoughness < 0.35 ? 1.0 : 0.25) * (terrain ? 0.18 : 1.0);
  color = mix(color, color + env * 0.5, uMetalness * 0.55);

  // glass canopy
  if (uColorMode > 2.5){
    float f = pow(1.0 - max(dot(n, V), 0.0), 2.2);
    vec3 glass = env * (0.25 + f * 0.9) + vec3(0.06, 0.09, 0.11);
    float a = clamp(0.30 + f * 0.7, 0.0, 1.0);
    color = mix(glass, base, 0.12);
    color += uEmissive;
    color = applyFog(color, vWorld, uCameraPos, uFogDensity, uHeightFalloff, uFogColor);
    outColor = vec4(color, a * uOpacity);
    return;
  }

  color += uEmissive;
  color = applyFog(color, vWorld, uCameraPos, uFogDensity, uHeightFalloff, uFogColor);
  outColor = vec4(color, uOpacity);
}`;

export const DEPTH_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
uniform mat4 uModel;
void main(){ gl_Position = uViewProj * uModel * vec4(aPos, 1.0); }`;

export const DEPTH_FS = `#version 300 es
precision highp float;
void main(){}`;

/* -------------------------------------------------------------------- sky */
export const SKY_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
out vec3 vDir;
void main(){
  vec4 near = uInvViewProj * vec4(aPos, -1.0, 1.0);
  vec4 far = uInvViewProj * vec4(aPos, 1.0, 1.0);
  vDir = normalize((far.xyz / far.w) - (near.xyz / near.w));
  gl_Position = vec4(aPos, 1.0, 1.0);
}`;

export const SKY_FS = `#version 300 es
precision highp float;
in vec3 vDir;
uniform vec3 uCameraPos;
out vec4 outColor;

${NOISE}
${ATMOS}

void main(){
  vec3 dir = normalize(vDir);
  vec3 c = skyGradient(dir, uSunDir, uSunColor, uStorm);

  // high cirrus streaks projected on a dome, drifting slowly
  if (dir.y > 0.02){
    vec2 uv = dir.xz / (dir.y + 0.16) * 0.55;
    float cir = fbm(uv * 1.6 + vec2(uTime * 0.004, uTime * 0.0016));
    cir = smoothstep(0.52, 0.82, cir) * smoothstep(0.02, 0.28, dir.y);
    vec3 cirCol = mix(vec3(0.92, 0.94, 0.98), uSunColor * 1.15, 0.35);
    c = mix(c, cirCol, cir * mix(0.32, 0.06, uStorm));
    // sun disc, softened by haze
    float s = dot(dir, uSunDir);
    c += uSunColor * smoothstep(0.9994, 0.99985, s) * 2.2 * (1.0 - uStorm * 0.9);
  }

  // distant rain shafts in storm weather
  if (uStorm > 0.05 && dir.y > 0.0){
    vec2 uv = dir.xz / (dir.y + 0.08);
    float rain = smoothstep(0.55, 0.95, fbm(uv * 2.4 + vec2(uTime * 0.02, 0.0)));
    c = mix(c, vec3(0.20, 0.23, 0.26), rain * uStorm * 0.5 * smoothstep(0.4, 0.0, dir.y));
  }
  outColor = vec4(c, 1.0);
}`;

/* ------------------------------------------------------------------ water */
export const WATER_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=3) in vec2 aUV;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vWorld;
out vec2 vUV;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vUV = w.xz;
  gl_Position = uViewProj * w;
}`;

export const WATER_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec2 vUV;
uniform vec3 uCameraPos;
uniform sampler2D uHeightTex;
uniform float uWorldSize;
uniform float uFogDensity;
uniform float uHeightFalloff;
uniform vec3 uFogColor;
uniform float uShallow;
out vec4 outColor;

${NOISE}
${ATMOS}

vec3 waveNormal(vec2 p, float t){
  float e = 1.4;
  vec2 dir1 = normalize(vec2(0.8, 0.6));
  vec2 dir2 = normalize(vec2(-0.5, 0.86));
  vec2 dir3 = normalize(vec2(0.2, -0.98));
  float a = 1.0 + uStorm * 2.2;
  float h = 0.0;
  h += sin(dot(p, dir1) * 0.085 + t * 1.05) * 0.55;
  h += sin(dot(p, dir2) * 0.145 - t * 1.45) * 0.30 * a;
  h += sin(dot(p, dir3) * 0.31 + t * 2.1) * 0.16 * a;
  h += (fbm(p * 0.035 + vec2(t * 0.10, -t * 0.06)) - 0.5) * 0.9;
  float hx = 0.0, hz = 0.0;
  vec2 d1 = dir1, d2 = dir2, d3 = dir3;
  hx += cos(dot(p, d1) * 0.085 + t * 1.05) * 0.55 * 0.085 * d1.x;
  hz += cos(dot(p, d1) * 0.085 + t * 1.05) * 0.55 * 0.085 * d1.y;
  hx += cos(dot(p, d2) * 0.145 - t * 1.45) * 0.30 * a * 0.145 * d2.x;
  hz += cos(dot(p, d2) * 0.145 - t * 1.45) * 0.30 * a * 0.145 * d2.y;
  hx += cos(dot(p, d3) * 0.31 + t * 2.1) * 0.16 * a * 0.31 * d3.x;
  hz += cos(dot(p, d3) * 0.31 + t * 2.1) * 0.16 * a * 0.31 * d3.y;
  vec3 n = normalize(vec3(-hx * 5.0, 1.0, -hz * 5.0));
  return n;
}

void main(){
  vec3 V = normalize(uCameraPos - vWorld);
  vec3 n = waveNormal(vUV, uTime);
  float ndv = max(dot(n, V), 0.0);
  float fres = pow(1.0 - ndv, 4.0);

  vec3 R = reflect(-V, n);
  R.y = abs(R.y) * 0.85 + 0.02;
  vec3 refl = skyGradient(normalize(R), uSunDir, uSunColor, uStorm);

  // sea floor depth from the terrain height texture
  vec2 uv = vUV / uWorldSize + 0.5;
  float floorH = texture(uHeightTex, uv).r;
  float depth = max(0.0, -floorH);
  float shallow = smoothstep(46.0, 3.0, depth) * uShallow;

  vec3 deep = mix(vec3(0.010, 0.048, 0.098), vec3(0.028, 0.055, 0.068), uStorm);
  vec3 shallowCol = mix(vec3(0.055, 0.30, 0.33), vec3(0.09, 0.20, 0.22), uStorm);
  vec3 water = mix(deep, shallowCol, shallow);
  water = mix(water, water * 1.5 + vec3(0.01, 0.05, 0.05), shallow * 0.5);

  vec3 color = mix(water, refl * vec3(0.72, 0.84, 0.98), clamp(0.05 + fres * 0.40, 0.0, 0.62));

  // sun glitter
  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(dot(n, H), 0.0), 520.0);
  float broad = pow(max(dot(n, H), 0.0), 34.0) * 0.10;
  color += uSunColor * (spec * 3.2 + broad) * (1.0 - uStorm * 0.7);

  // breaker foam along the shoreline
  float foamBand = smoothstep(26.0, 1.0, depth);
  float foamNoise = fbm(vUV * 0.11 + vec2(uTime * 0.16, uTime * 0.11));
  float foam = smoothstep(0.42, 0.78, foamNoise * 0.7 + foamBand * 0.65) * foamBand;
  foam += smoothstep(0.7, 0.95, fbm(vUV * 0.5 - uTime * 0.25)) * foamBand * 0.4;
  color = mix(color, vec3(0.94, 0.97, 1.0), clamp(foam, 0.0, 0.9) * 0.85);

  color = applyFog(color, vWorld, uCameraPos, uFogDensity, uHeightFalloff, uFogColor);
  outColor = vec4(color, 1.0);
}`;

/* -------------------------------------------------------------- clouds */
export const CLOUD_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec3 vWorld;
out vec2 vUV;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vUV = w.xz;
  gl_Position = uViewProj * w;
}`;

export const CLOUD_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec2 vUV;
uniform vec3 uCameraPos;
uniform float uCoverage;
uniform float uScale;
uniform float uFogDensity;
uniform vec3 uFogColor;
uniform float uHeightFalloff;
out vec4 outColor;

${NOISE}
${ATMOS}

void main(){
  vec2 p = vUV * uScale + vec2(uTime * 0.0035, uTime * 0.0012);
  float warp = fbm(p * 0.4 + uTime * 0.002);
  vec2 q = p + vec2(warp * 0.9, warp * 0.6);
  float base = fbm(q);
  float billow = fbm(q * 2.3 + 4.0);
  float d = base * 0.72 + billow * 0.38;
  float cover = uCoverage;
  float alpha = smoothstep(cover, cover + 0.22, d);
  if (alpha < 0.008) discard;

  vec3 lit = mix(vec3(0.30, 0.34, 0.40), vec3(1.0, 0.98, 0.95), smoothstep(0.0, 0.6, base));
  lit = mix(lit, uSunColor * 0.9 + vec3(0.25, 0.22, 0.2), 0.25);
  lit *= 1.0 - uStorm * 0.55;
  // soft shading towards the layer's underside
  lit *= 0.82 + 0.35 * smoothstep(0.3, 0.9, base);
  float dist = length(vWorld - uCameraPos);
  alpha *= smoothstep(60.0, 420.0, dist);
  float f = 1.0 - exp(-pow(dist * uFogDensity * 0.75, 1.7));
  vec3 color = mix(lit, uFogColor, clamp(f, 0.0, 0.8));
  outColor = vec4(color, alpha * 0.72);
}`;

/* ----------------------------------------------------------------- glow */
export const GLOW_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=3) in vec2 aUV;
uniform mat4 uViewProj;
uniform mat4 uModel;
uniform vec3 uCameraPos;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUV;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(mat3(uModel) * aNormal);
  vUV = aUV;
  gl_Position = uViewProj * w;
}`;

export const GLOW_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUV;
uniform vec3 uCameraPos;
uniform vec3 uColor;
uniform float uTime;
uniform float uPulse;
uniform float uMode;      // 0 ring, 1 billboard halo, 2 light point
uniform float uFade;
out vec4 outColor;

${NOISE}

void main(){
  vec3 V = normalize(uCameraPos - vWorld);
  float a;
  vec3 c = uColor;
  if (uMode < 0.5){
    float rim = pow(1.0 - abs(dot(normalize(vNormal), V)), 1.4);
    float bands = 0.55 + 0.45 * sin(vUV.x * 96.0 - uTime * 3.4);
    a = (0.30 + rim * 0.85) * (0.65 + 0.35 * bands);
    a *= uPulse;
  } else if (uMode < 1.5){
    float r = length(vUV * 2.0 - 1.0);
    a = smoothstep(1.0, 0.0, r);
    a = pow(a, 2.6) * uPulse;
    c *= 1.4;
  } else {
    float r = length(vUV * 2.0 - 1.0);
    a = smoothstep(1.0, 0.15, r) * uPulse;
  }
  a *= uFade;
  if (a < 0.004) discard;
  outColor = vec4(c * a, a);
}`;

/* ------------------------------------------------------------- particles */
export const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=3) in vec2 aUV;
layout(location=4) in vec4 iPosScale;
layout(location=5) in vec4 iQuat;
uniform mat4 uViewProj;
uniform vec3 uCameraPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
out vec2 vUV;
out float vFade;
out float vSeed;
void main(){
  vec3 center = iPosScale.xyz;
  float size = iPosScale.w;
  vec3 p = center + uCamRight * aPos.x * size + uCamUp * aPos.y * size;
  vec4 clip = uViewProj * vec4(p, 1.0);
  float dist = length(center - uCameraPos);
  vFade = clamp(1.0 - dist / 900.0, 0.0, 1.0) * clamp(size * 40.0, 0.0, 1.0);
  vUV = aPos.xy;
  vSeed = iQuat.x;
  gl_Position = clip;
}`;

export const PARTICLE_FS = `#version 300 es
precision highp float;
in vec2 vUV;
in float vFade;
in float vSeed;
uniform vec3 uColor;
uniform float uMode;   // 0 smoke/spray puff, 1 rain streak, 2 spark
out vec4 outColor;
void main(){
  float r = length(vUV);
  float a;
  if (uMode < 0.5){
    a = smoothstep(1.0, 0.05, r) * 0.5;
  } else if (uMode < 1.5){
    a = smoothstep(1.0, 0.2, abs(vUV.x) * 3.0) * (1.0 - abs(vUV.y));
  } else {
    a = smoothstep(1.0, 0.0, r);
  }
  a *= vFade;
  if (a < 0.01) discard;
  outColor = vec4(uColor, a);
}`;

/* ------------------------------------------------------------------ post */
export const FS_TRI_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUV;
void main(){
  vUV = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const BRIGHT_FS = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uTex;
uniform float uThreshold;
out vec4 outColor;
void main(){
  vec3 c = texture(uTex, vUV).rgb;
  float l = max(c.r, max(c.g, c.b));
  float k = smoothstep(uThreshold, uThreshold + 0.55, l);
  outColor = vec4(c * k, 1.0);
}`;

export const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uTex;
uniform vec2 uDir;
out vec4 outColor;
void main(){
  vec3 sum = texture(uTex, vUV).rgb * 0.227;
  sum += texture(uTex, vUV + uDir * 1.3846).rgb * 0.316;
  sum += texture(uTex, vUV - uDir * 1.3846).rgb * 0.316;
  sum += texture(uTex, vUV + uDir * 3.2308).rgb * 0.070;
  sum += texture(uTex, vUV - uDir * 3.2308).rgb * 0.070;
  outColor = vec4(sum, 1.0);
}`;

export const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUV;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomAmt;
uniform float uVignette;
uniform float uStorm;
uniform float uFlash;
uniform vec2 uResolution;
out vec4 outColor;

vec3 aces(vec3 x){
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main(){
  vec3 scene = texture(uScene, vUV).rgb;
  vec3 bloom = texture(uBloom, vUV).rgb;
  vec3 c = scene + bloom * uBloomAmt;
  c = aces(c * 1.05);
  // gentle split-tone: cool shadows, warm highs
  c = mix(c, c * vec3(0.96, 1.0, 1.06), 0.35);
  c = pow(c, vec3(0.96));
  float vig = smoothstep(1.15, 0.25, length((vUV - 0.5) * vec2(1.06, 1.0)) * 1.35);
  c *= mix(1.0, vig, uVignette);
  c = mix(c, c * vec3(0.92, 0.95, 1.0), uStorm * 0.5);
  c += uFlash;
  outColor = vec4(c, 1.0);
}`;
