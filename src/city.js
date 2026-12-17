import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

/* ──────────────────────────────────────────────────────────────
   Night City — one amber-graded world the whole portfolio rides through.
   Units: one city block = 1. Street grid pitch P. Blocks centred on i*P.
   ────────────────────────────────────────────────────────────── */

const P = 1.28;              // block + street
const B = 1.0;               // block size
const FOG = new THREE.Color("#3d1d09");
const AMBER = new THREE.Color("#ff8a1e");
const WARM = new THREE.Color("#ffd9a8");
const MOON_DIR = new THREE.Vector3(-0.45, 0.55, -0.7).normalize();   // where the key light comes from
const MOON_SEEN = new THREE.Vector3(-0.3, 0.14, -0.94).normalize();  // where the disc sits in frame

export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const street = (k) => k * P + P / 2; // street centre-line from a street index

/* The avenue — the story's main street. It runs from the foot of your building straight into
   downtown, lined with the four venues, and opens into a plaza at the last stop. */
const AVE_HALF = B / 2 + (P - B);        // 0.78: block column 0 + both of its streets
const AVE_Z0 = 3 * P - B / 2;            // 3.34: foot of your building
const AVE_Z1 = -19 * P - B / 2;          // -24.82: where it opens into the plaza
const PLAZA_Z = -21 * P;                 // -26.88: plaza centre
const PLAZA_X = P + B / 2;               // 1.78
const PLAZA_Z0 = -20 * P + B / 2, PLAZA_Z1 = -22 * P - B / 2;
const TERMINUS_Z = -23 * P;              // the tower that closes the vista
const TERMINUS_FACE = TERMINUS_Z + (B - 0.05) / 2;
const KERB = 0.58;                       // road | pavement

export const VENUES = [
  { sign: "PROJECTS", j: -2, side: -1 },
  { sign: "OPEN SOURCE", j: -6, side: 1 },
  { sign: "CP STATS", j: -10, side: -1 },
  { sign: "TECH STACK", j: -14, side: 1 },
].map((v, k) => {
  const face = v.side * (P - (B - 0.05) / 2);           // facade that looks onto the avenue
  return {
    ...v, n: k + 1, i: v.side, z: v.j * P, face,
    sign: v.sign,
    signPos: new THREE.Vector3(face - v.side * 0.11, 0.76, v.j * P + 0.22),
  };
});

/* The street screens: one per stop, standing on the pavement, angled toward whoever walks up.
   They carry what used to be the overlay card: 0 is the directory at the entrance, 5 the plaza. */
export const EYE = 0.135;                 // walking height (the figure on the roof is 0.11 tall)
const KW = 0.36, KH = 0.225;
export const KIOSKS = [
  { side: 1, z: 1.42 },
  ...VENUES.map((v) => ({ side: v.side, z: v.z + 0.14 })),
  { side: 0, z: PLAZA_Z + 1.0, big: true },
].map((k, n) => {
  const s = k.big ? 1.3 : 1;
  const ang = -k.side * 0.5;
  return {
    n, side: k.side, ang, w: KW * s, h: KH * s,
    c: new THREE.Vector3(k.side * 0.645, 0.07 + (KH * s) / 2, k.z),
    nrm: new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang)),
  };
});

function buildRoute() {
  const a = new THREE.Vector3(0, 0.03, AVE_Z0 - 0.02);
  const b = new THREE.Vector3(0, 0.03, PLAZA_Z);
  const path = new THREE.CurvePath();
  path.add(new THREE.LineCurve3(a, b));
  return { path, tOf: (z) => (a.z - z) / (a.z - b.z) };
}

/* ───────────── Shaders ───────────── */

const fogGLSL = /* glsl */ `
  uniform vec3 uFog;
  uniform float uFogDensity;
  vec3 applyFog(vec3 col, vec3 world, float k) {
    float d = length(world - cameraPosition);
    float f = 1.0 - exp(-uFogDensity * uFogDensity * d * d * k);
    // low haze that pools between the towers
    f = max(f, (1.0 - smoothstep(0.0, 1.4, world.y)) * smoothstep(3.0, 28.0, d) * 0.55);
    return mix(col, uFog, clamp(f, 0.0, 1.0));
  }
`;

/* Every surface is a real lit material (MeshStandardMaterial: base colour → lights → shadows).
   We only inject what a stock material can't know: windows, street paint, street-lamp light, our fog. */

const HASH = /* glsl */ `
  float kgHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float kgNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(kgHash(i), kgHash(i + vec2(1, 0)), f.x), mix(kgHash(i + vec2(0, 1)), kgHash(i + vec2(1, 1)), f.x), f.y);
  }
`;

const WINDOW_GLSL = /* glsl */ `
  vec3 kgN = normalize(vWNrm);
  if (abs(kgN.y) < 0.5) {
    bool sideX = abs(kgN.x) > 0.5;
    float u = sideX ? (vWPos.z - vBox.y) : (vWPos.x - vBox.x);
    float halfW = sideX ? vBox.w : vBox.z;
    float hh = vWPos.y - vSpan.x;
    float H = vSpan.y - vSpan.x;
    bool glass = vType > 0.5;
    vec2 cs = glass ? vec2(0.06, 0.1) : vec2(0.085, 0.105);
    vec2 g = vec2(u / cs.x + 0.5, hh / cs.y);
    vec2 cell = floor(g);
    vec2 f = fract(g);
    vec2 w = fwidth(g);
    vec4 bx = glass ? vec4(0.07, 0.93, 0.12, 0.96) : vec4(0.25, 0.75, 0.28, 0.82);
    float win = smoothstep(bx.x - w.x, bx.x + w.x, f.x) * smoothstep(bx.y + w.x, bx.y - w.x, f.x)
              * smoothstep(bx.z - w.y, bx.z + w.y, f.y) * smoothstep(bx.w + w.y, bx.w - w.y, f.y);
    // whole windows only: solid corners, solid roof line, shopfronts on the street
    float inside = step(abs(cell.x * cs.x) + cs.x * 0.5, halfW - 0.012);
    float belowTop = step((cell.y + 1.0) * cs.y, H - 0.02);
    float shopRow = step(vSpan.x, 0.01) * (1.0 - step(1.0, cell.y));
    win *= inside * belowTop * (1.0 - shopRow);

    float litRatio = (glass ? 0.1 : 0.05) + 0.18 * pow(fract(vSeed * 7.13), 2.0);
    litRatio *= step(0.22, fract(vSeed * 3.71));
    vec2 run = vec2(floor((cell.x + 40.0) / 3.0), cell.y);
    float rnd = kgHash(run + vSeed * 31.7 + kgN.x * 13.1 + kgN.z * 5.3);
    float lit = step(1.0 - litRatio, rnd);
    vec3 wc = mix(uAmber, uWarm, step(0.8, kgHash(run * 1.7 + vSeed))) * (0.55 + 1.25 * kgHash(run + 3.1));
    wc *= 0.7 + 0.45 * smoothstep(0.2, 1.0, f.y);          // ceiling lights: brighter at the top
    wc *= 0.88 + 0.12 * sin(uTime * 0.6 + rnd * 40.0);

    // far away the grid would shimmer — fade it to its average
    float lod = clamp(1.0 - max(w.x, w.y) * 1.3, 0.0, 1.0);
    float avgF = glass ? 0.75 : 0.25;
    kgWin = mix(avgF, win, lod);
    kgGlow = mix(mix(uAmber, uWarm, 0.3) * litRatio * avgF * 0.8, wc * win * lit, lod);
    // dark glass still reflects: street glow low down, night sky higher up
    vec3 refl = mix(uAmber * 0.045, vec3(0.012, 0.016, 0.024), smoothstep(0.0, 5.0, vWPos.y));
    kgGlow += refl * win * (1.0 - lit) * lod * (0.7 + 0.6 * f.y);

    float shopOn = step(0.4, fract(vSeed * 5.17)) * shopRow * step(0.012, hh) * step(hh, 0.07) * step(abs(u), halfW - 0.02);
    kgGlow += mix(uWarm, uAmber, 0.5) * shopOn * 0.9;

    // window glass: dark, slightly cool, glossy (roughness set below)
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.01, 0.012, 0.016), kgWin);
  }
`;

const LAMP_H_GLSL = "0.30";
const GROUND_GLSL = /* glsl */ `
  {
    float P = ${P.toFixed(4)};
    float hb = ${(B / 2).toFixed(4)};
    vec2 p = vWPos.xz;
    vec2 l = p - floor(p / P + 0.5) * P;
    vec2 a = abs(l);
    float m = max(a.x, a.y);
    float walk = step(m, hb + 0.065);
    float curb = smoothstep(hb + 0.056, hb + 0.065, m) * walk;
    vec3 c = mix(vec3(0.02, 0.019, 0.018), vec3(0.085, 0.075, 0.066), walk);   // asphalt / pavement
    c = mix(c, vec3(0.13, 0.12, 0.11), curb);                                 // kerb stone
    float road = 1.0 - walk;
    float lineA = (1.0 - smoothstep(0.0035, 0.0065, abs(a.y - P * 0.5))) * step(0.5, fract(p.x * 5.0)) * step(a.x, hb);
    float lineB = (1.0 - smoothstep(0.0035, 0.0065, abs(a.x - P * 0.5))) * step(0.5, fract(p.y * 5.0)) * step(a.y, hb);
    c = mix(c, vec3(0.3, 0.22, 0.1), clamp(lineA + lineB, 0.0, 1.0) * road); // centre-line paint
    diffuseColor.rgb = c;
    kgWin = road * 0.35;                                                      // asphalt a touch glossy
    // street lamps: corner + mid-block, light falling on the paving
    vec2 la = l - vec2(hb + 0.035);
    vec2 lb = l - vec2(0.0, hb + 0.035);
    float pool = exp(-dot(la, la) / 0.075) + 0.6 * exp(-dot(lb, lb) / 0.05);
    kgGlow = (c * 6.5 + 0.004) * uAmber * pool;

    float ax = abs(p.x);
    if (ax < ${AVE_HALF.toFixed(3)} && p.y < ${AVE_Z0.toFixed(3)} && p.y > ${AVE_Z1.toFixed(3)}) {
      // ── the avenue: wide pavements, a median, two lanes each way, zebras at every cross street
      float zs = (floor((p.y - P * 0.5) / P + 0.5)) * P + P * 0.5;     // nearest cross street
      float mouth = step(abs(p.y - zs), (P - 2.0 * hb) * 0.5);
      float side = step(${KERB.toFixed(3)}, ax) * (1.0 - mouth);
      vec2 tj = abs(fract(p / 0.06) - 0.5);
      vec3 pave = vec3(0.092, 0.082, 0.072) * (0.84 + 0.16 * step(0.07, min(tj.x, tj.y)));
      c = mix(vec3(0.022, 0.02, 0.019), pave, side);
      c = mix(c, vec3(0.15, 0.14, 0.13), (1.0 - smoothstep(0.004, 0.008, abs(ax - ${KERB.toFixed(3)}))) * (1.0 - mouth));
      float median = 1.0 - step(0.035, ax);
      c = mix(c, vec3(0.11, 0.1, 0.09), median);
      float roadA = (1.0 - side) * (1.0 - median) * step(ax, ${KERB.toFixed(3)});
      float lane = (1.0 - smoothstep(0.004, 0.007, abs(ax - 0.31))) * step(0.45, fract(p.y * 2.2)) * (1.0 - mouth);
      float edgeL = (1.0 - smoothstep(0.003, 0.006, abs(ax - 0.555))) * (1.0 - mouth);
      float zebra = step(abs(abs(p.y - zs) - 0.2), 0.045) * step(0.5, fract(p.x * 12.0)) * step(0.05, ax);
      c = mix(c, vec3(0.32, 0.29, 0.25), clamp((lane + edgeL) * 0.8 + zebra * 0.7, 0.0, 1.0) * roadA);
      diffuseColor.rgb = c;
      kgWin = roadA * 0.45;
      // pavement lamps both sides, every half block
      float lz = p.y - (floor(p.y / (P * 0.5)) + 0.5) * (P * 0.5);
      vec2 lq = vec2(ax - 0.63, lz);
      kgGlow = (c * 6.5 + 0.004) * uAmber * exp(-dot(lq, lq) / 0.05);
      // each venue spills warm light onto its pavement
    { vec2 v = p - vec2(${VENUES[0].signPos.x.toFixed(3)}, ${(VENUES[0].z + 0.1).toFixed(3)}); kgGlow += (c * 9.0 + 0.01) * uWarm * exp(-dot(v, v) / 0.06); }
    { vec2 v = p - vec2(${VENUES[1].signPos.x.toFixed(3)}, ${(VENUES[1].z + 0.1).toFixed(3)}); kgGlow += (c * 9.0 + 0.01) * uWarm * exp(-dot(v, v) / 0.06); }
    { vec2 v = p - vec2(${VENUES[2].signPos.x.toFixed(3)}, ${(VENUES[2].z + 0.1).toFixed(3)}); kgGlow += (c * 9.0 + 0.01) * uWarm * exp(-dot(v, v) / 0.06); }
    { vec2 v = p - vec2(${VENUES[3].signPos.x.toFixed(3)}, ${(VENUES[3].z + 0.1).toFixed(3)}); kgGlow += (c * 9.0 + 0.01) * uWarm * exp(-dot(v, v) / 0.06); }
    } else if (ax < ${PLAZA_X.toFixed(3)} && p.y < ${PLAZA_Z0.toFixed(3)} && p.y > ${PLAZA_Z1.toFixed(3)}) {
      // ── the plaza: big stone tiles, amber rings inlaid around the last-stop beacon
      vec2 q = p - vec2(0.0, ${PLAZA_Z.toFixed(3)});
      float rr = length(q);
      vec2 tj = abs(fract(p / 0.16) - 0.5);
      c = vec3(0.1, 0.09, 0.08) * (0.82 + 0.18 * step(0.05, min(tj.x, tj.y)));
      diffuseColor.rgb = c;
      kgWin = 0.25;
      float rings = 0.0;
      for (int k = 1; k <= 3; k++) rings += 1.0 - smoothstep(0.004, 0.01, abs(rr - 0.42 * float(k)));
      kgGlow = uAmber * rings * 0.55 + (c * 8.0) * uAmber * exp(-rr * rr / 0.5);
    }

    // ── rain: everything near the route is wet, and the wet mirrors the lights
    vec3 V = normalize(vWPos - cameraPosition);
    float fres = pow(1.0 - abs(V.y), 4.0);
    float puddle = smoothstep(0.5, 0.72, kgNoise(p * 2.3) * 0.7 + kgNoise(p * 9.0) * 0.3);
    float wet = 0.45 + 0.55 * puddle;
    kgWin = max(kgWin, 0.55 + 0.4 * puddle);
    diffuseColor.rgb *= 1.0 - 0.35 * puddle;                       // wet stone goes darker
    kgGlow += uFog * (0.18 + 0.5 * puddle) * fres;                  // the hazy sky in the water
    if (ax < ${(PLAZA_X + 0.1).toFixed(3)} && p.y < ${AVE_Z0.toFixed(3)} && p.y > ${PLAZA_Z1.toFixed(3)} && V.y < -0.004) {
      vec3 R = vec3(V.x, -V.y, V.z);
      float hl = max(length(R.xz), 1e-4);
      vec2 Rh = R.xz / hl;
      float slope = R.y / hl;                                       // rise per unit of ground
      vec3 refl = vec3(0.0);
      // pavement lamps: two rows, every half block
      {
        vec2 q = p + Rh * (${LAMP_H_GLSL} / slope);
        float dz = q.y - ${(AVE_Z0 - P * 0.25).toFixed(4)};
        float lz = dz - floor(dz / ${(P * 0.5).toFixed(4)} + 0.5) * ${(P * 0.5).toFixed(4)};
        vec2 d = vec2(abs(q.x) - 0.63, lz);
        vec2 rh = vec2(Rh.x * sign(q.x), Rh.y);
        float par = dot(d, rh), perp = d.x * rh.y - d.y * rh.x;
        float inside = step(${AVE_Z1.toFixed(3)}, q.y) * step(q.y, ${AVE_Z0.toFixed(3)});
        refl += mix(uWarm, uAmber, 0.55) * 2.4 * exp(-perp * perp / 0.00018 - par * par / 0.006) * inside;
      }
      // neon blades + street screens: vertical strips of light
      for (int i = 0; i < 10; i++) {
        vec4 L = uVL[i];
        if (abs(L.y - p.y) > 9.0) continue;
        vec2 s2 = L.xy - p;
        float t = dot(s2, Rh);
        if (t <= 0.0) continue;
        float perp = abs(s2.x * Rh.y - s2.y * Rh.x);
        float y = t * slope;
        float span = smoothstep(L.z - 0.06, L.z, y) * smoothstep(L.w + 0.06, L.w, y);
        float hw = uVW[i];
        refl += uVC[i] * span * exp(-perp * perp / (hw * hw));
      }
      // traffic: headlights and tail-lights smear into long streaks
      vec2 qc = p + Rh * (0.025 / slope);
      for (int i = 0; i < 34; i++) {
        if (i >= uCarN) break;
        vec4 cc = uCars[i];
        vec2 q = qc;
        if (abs(q.y - cc.y) > 0.5 || abs(q.x - cc.x) > 0.12) continue;
        vec2 dh = q - vec2(cc.x, cc.y + cc.z * 0.069);
        vec2 dt = q - vec2(cc.x, cc.y - cc.z * 0.069);
        float ph = dot(dh, Rh), qh = dh.x * Rh.y - dh.y * Rh.x;
        float pt = dot(dt, Rh), qt = dt.x * Rh.y - dt.y * Rh.x;
        refl += uWarm * 0.8 * exp(-qh * qh / 0.0007 - ph * ph / 0.004);
        refl += vec3(1.0, 0.16, 0.05) * 1.1 * exp(-qt * qt / 0.0007 - pt * pt / 0.004);
      }
      kgGlow += refl * wet * (0.3 + 0.7 * fres) * 0.55;
      // raindrops landing in the puddles (only near you — you can't see them further out)
      if (length(vWPos - cameraPosition) < 3.0) {
      vec2 rc = p * 34.0;
      vec2 ci = floor(rc);
      float rn = kgHash(ci + 7.0);
      float ph = fract(uTime * 1.1 + rn);
      float rr = length(fract(rc) - 0.5 - (vec2(kgHash(ci + 3.1), kgHash(ci + 5.7)) - 0.5) * 0.4);
      float ring = (1.0 - smoothstep(0.0, 0.05, abs(rr - ph * 0.42))) * (1.0 - ph) * step(0.55, rn);
      kgGlow += mix(uWarm, uAmber, 0.5) * ring * puddle * 0.08 * (1.0 - smoothstep(1.0, 3.0, length(vWPos - cameraPosition)));
      }
    }
  }
`;

let patchId = 0;
function patch(mat, shared, { windows = false, ground = false, rim = false, extra = null } = {}) {
  mat.fog = false;
  const key = `kg-${windows}-${ground}-${rim}`;
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uFog: shared.uFog, uFogDensity: shared.uFogDensity,
      uAmber: shared.uAmber, uWarm: shared.uWarm, uTime: shared.uTime,
    }, extra ?? {});
    const winVary = "varying float vSeed; varying float vType; varying vec4 vBox; varying vec2 vSpan;";
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>
        varying vec3 vWPos; varying vec3 vWNrm;
        ${windows ? "attribute float aSeed; attribute float aType; " + winVary : ""}`)
      .replace("#include <project_vertex>", `#include <project_vertex>
        mat4 kgM = modelMatrix;
        #ifdef USE_INSTANCING
          kgM = modelMatrix * instanceMatrix;
        #endif
        vWPos = (kgM * vec4(transformed, 1.0)).xyz;
        vWNrm = normalize(mat3(kgM) * objectNormal);
        ${windows ? `
        vec3 kgS = vec3(length(kgM[0].xyz), length(kgM[1].xyz), length(kgM[2].xyz));
        vBox = vec4(kgM[3].x, kgM[3].z, kgS.x * 0.5, kgS.z * 0.5);
        vSpan = vec2(kgM[3].y, kgM[3].y + kgS.y);
        vSeed = aSeed; vType = aType;` : ""}`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vWPos; varying vec3 vWNrm;
        uniform vec3 uAmber; uniform vec3 uWarm; uniform float uTime;
        ${windows ? winVary : ""}
        ${ground ? "uniform vec4 uVL[10]; uniform vec3 uVC[10]; uniform float uVW[10]; uniform vec4 uCars[34]; uniform int uCarN;" : ""}
        ${fogGLSL}
        ${HASH}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float kgWin = 0.0; vec3 kgGlow = vec3(0.0);
        ${windows ? WINDOW_GLSL : ""}
        ${ground ? GROUND_GLSL : ""}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.38, kgWin);`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance += kgGlow;
        // sodium light from the street climbing every wall — it lights the material's own colour
        totalEmissiveRadiance += diffuseColor.rgb * uAmber * pow(1.0 - smoothstep(0.0, 2.6, vWPos.y), 2.0) * 1.3;
        ${rim ? "totalEmissiveRadiance += uAmber * pow(1.0 - max(dot(normal, normalize(vViewPosition)), 0.0), 6.0) * 0.45;" : ""}`)
      .replace("#include <fog_fragment>", "gl_FragColor.rgb = applyFog(gl_FragColor.rgb, vWPos, 1.0);");
  };
  return mat;
}

const worldVert = /* glsl */ `
  varying vec3 vWorld;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const routeFrag = /* glsl */ `
  uniform vec3 uAmber;
  uniform float uTime;
  uniform float uDraw;
  varying vec3 vWorld;
  varying vec2 vUv;
  ${fogGLSL}
  void main() {
    float t = vUv.x;
    if (t > uDraw) discard;
    // data pulses flowing toward downtown
    float pulse = smoothstep(0.93, 1.0, fract(t * 9.0 - uTime * 0.22));
    float head = smoothstep(uDraw - 0.025, uDraw, t) * step(uDraw, 0.999);
    vec3 col = uAmber * (0.9 + 1.8 * pulse + 3.0 * head);
    gl_FragColor = vec4(applyFog(col, vWorld, 0.45), 1.0);
  }
`;

const beamFrag = /* glsl */ `
  uniform vec3 uAmber;
  uniform float uTime;
  uniform float uOn;
  varying vec2 vUv;
  void main() {
    float a = pow(1.0 - vUv.y, 3.0) * 0.28 * uOn;
    a *= 0.85 + 0.15 * sin(uTime * 2.0);
    gl_FragColor = vec4(uAmber * 0.9 * a, a);
  }
`;

const skyFrag = /* glsl */ `
  uniform vec3 uFog;
  uniform vec3 uMoon;
  varying vec3 vWorld;
  void main() {
    vec3 d = normalize(vWorld - cameraPosition);
    float md = max(dot(d, uMoon), 0.0);
    float h = d.y;
    vec3 top = vec3(0.004, 0.003, 0.003);
    vec3 mid = vec3(0.018, 0.009, 0.005);
    vec3 c = mix(uFog, mid, smoothstep(-0.02, 0.16, h));
    c = mix(c, top, smoothstep(0.16, 0.7, h));
    c += vec3(1.0, 0.84, 0.66) * (smoothstep(0.99955, 0.9997, md) * 1.6 + pow(md, 900.0) * 0.3 + pow(md, 60.0) * 0.035);
    gl_FragColor = vec4(c, 1.0);
  }
`;

/* ───────────── City ───────────── */

export function createCity(canvas, { small = false, reducedMotion = false, stops = [] } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const fogDensity = 0.05;
  scene.fog = new THREE.FogExp2(FOG, fogDensity);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.02, 300);

  const shared = {
    uFog: { value: FOG },
    uFogDensity: { value: fogDensity },
    uAmber: { value: AMBER },
    uWarm: { value: WARM },
    uTime: { value: 0 },
  };

  /* Sky */
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(200, 32, 16),
    new THREE.ShaderMaterial({ vertexShader: worldVert, fragmentShader: skyFrag, uniforms: { uFog: shared.uFog, uMoon: { value: MOON_SEEN } }, side: THREE.BackSide, depthWrite: false, fog: false })
  );
  scene.add(sky);

  /* ───────────── 1. MODEL ───────────── */
  const r = rng(7);
  const m4 = new THREE.Matrix4();
  const GX = small ? 12 : 17;
  const GZ0 = small ? -40 : -48, GZ1 = 7;
  const DT = new THREE.Vector2(-1.2, -27); // downtown centre
  const ROOF_BLOCK = [0, 3];
  const ROOF_H = 4.4;
  const rx = ROOF_BLOCK[0] * P, rz = ROOF_BLOCK[1] * P;

  /* ───────────── 2. BASE COLOUR ───────────── */
  const MASONRY = ["#6e5c4d", "#5b5049", "#7d6c5c", "#4c443e", "#8b7867", "#40382f", "#6a6058", "#76574a"];
  const GLASS = ["#1d252e", "#262c33", "#1a1b1f", "#2a2622"];
  const GEAR = ["#4d4a47", "#5d5853", "#3e3b38", "#55504a"];
  const col = (hex) => new THREE.Color(hex);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];

  // [x, y, z, w, h, d, ...extra, color]
  const shafts = [], trims = [], gear = [], aviation = [];

  function tower(x, z, w, d, h, seed, downtown, forceGlass) {
    const glass = forceGlass ?? r() < 0.15 + 0.4 * downtown;
    const body = col(pick(glass ? GLASS : MASONRY));
    const trim = glass ? col("#3d3934") : body.clone().multiplyScalar(1.45);
    let y = 0;
    if (h > 1.3 && r() < 0.5) {                  // podium with a cornice
      const ph = 0.15 + r() * 0.1;
      shafts.push([x, 0, z, w, ph, d, seed, 0, col(pick(MASONRY))]);
      trims.push([x, ph, z, w + 0.024, 0.016, d + 0.024, trim]);
      y = ph + 0.016; h -= y; w *= 0.84; d *= 0.84;
    }
    const tiers = h > 2.6 ? (h > 4.5 && r() < 0.5 ? 3 : r() < 0.65 ? 2 : 1) : 1;
    const bands = !glass && !small && h > 0.7 && r() < 0.55 ? 0.3 + r() * 0.3 : 0;
    let left = h;
    for (let t = 0; t < tiers; t++) {
      const last = t === tiers - 1;
      const th = last ? left : left * (0.6 + r() * 0.2);
      shafts.push([x, y, z, w, th, d, seed, glass ? 1 : 0, body]);
      if (bands) for (let yy = y + bands; yy < y + th - 0.08; yy += bands) trims.push([x, yy, z, w + 0.012, 0.007, d + 0.012, trim]);
      trims.push([x, y + th, z, w + 0.018, 0.02, d + 0.018, trim]);   // cornice / parapet cap
      y += th + 0.02; left -= th;
      if (!last) { const k = 0.68 + r() * 0.14; w *= k; d *= k; }       // setback
    }
    // roof plant: AC rooms, lift housings
    const ng = w > 0.22 ? 1 + Math.floor(r() * 3) : 0;
    for (let g = 0; g < ng; g++) {
      const gw = w * (0.18 + r() * 0.3), gd = d * (0.18 + r() * 0.3), gh = 0.03 + r() * 0.07;
      gear.push([x + (r() - 0.5) * (w - gw) * 0.9, y, z + (r() - 0.5) * (d - gd) * 0.9, gw, gh, gd, col(pick(GEAR))]);
    }
    if (y > 4.2 && r() < 0.65) {                 // masts on the tallest, with aviation lights
      const mh = 0.35 + r() * 0.9;
      gear.push([x, y, z, 0.014, mh, 0.014, col("#59544f")]);
      aviation.push([x, y + mh, z]);
    }
  }

  for (let i = -GX; i <= GX; i++) {
    for (let j = GZ0; j <= GZ1; j++) {
      const cx = i * P, cz = j * P;
      if (i === ROOF_BLOCK[0] && j === ROOF_BLOCK[1]) {
        shafts.push([cx, 0, cz, 0.92, ROOF_H, 0.92, r(), 0, col("#5b5049")]);
        continue;
      }
      // the avenue and its plaza stay open
      if (i === 0 && j <= 2 && j >= -19) continue;
      if (Math.abs(i) <= 1 && j <= -20 && j >= -22) continue;
      // the tower at the end of the avenue
      if (i === 0 && j === -23) { tower(cx, cz, B - 0.05, B - 0.05, 8.5, r(), 1, true); continue; }
      // venues: low, solid, one building per block — a storefront with a sign
      const venue = VENUES.find((v) => v.i === i && v.j === j);
      if (venue) {
        const w = B - 0.05, h = 1.25 + venue.n * 0.12, body = col(["#7d6c5c", "#6e5c4d", "#76574a", "#8b7867"][venue.n - 1]);
        const trim = body.clone().multiplyScalar(1.45);
        shafts.push([cx, 0, cz, w, h, w, 0.5 + venue.n * 0.01, 0, body]);
        for (let yy = 0.32; yy < h - 0.08; yy += 0.32) trims.push([cx, yy, cz, w + 0.012, 0.008, w + 0.012, trim]);
        trims.push([cx, h, cz, w + 0.02, 0.024, w + 0.02, trim]);
        gear.push([cx - venue.side * 0.15, h + 0.024, cz, 0.22, 0.07, 0.3, col("#4d4a47")]);
        continue;
      }
      const dd = Math.hypot(cx - DT.x, (cz - DT.y) * 0.8);
      const downtown = Math.exp(-(dd * dd) / (2 * 8.5 * 8.5));
      let base = 0.45 + 6.8 * downtown + 1.1 * Math.exp(-(dd * dd) / (2 * 22 * 22));
      // keep the view from the rooftop open
      if (cz > -2.5 && Math.abs(cx) < 3.2) base = Math.min(base, 1.6);
      if (cz > 0) base *= 0.75;

      const split = r();
      const lots = split < 0.42 ? [[0, 0, 1, 1]] : split < 0.7
        ? (r() < 0.5 ? [[-0.25, 0, 0.5, 1], [0.25, 0, 0.5, 1]] : [[0, -0.25, 1, 0.5], [0, 0.25, 1, 0.5]])
        : [[-0.25, -0.25, 0.5, 0.5], [0.25, -0.25, 0.5, 0.5], [-0.25, 0.25, 0.5, 0.5], [0.25, 0.25, 0.5, 0.5]];

      for (const [ox, oz, sw, sd] of lots) {
        const gap = 0.05;
        let h = base * (0.35 + r() * 0.95) + Math.pow(r(), 7) * 5 * (0.3 + downtown);
        h = Math.max(0.22, h);
        tower(cx + ox * B, cz + oz * B, sw * B - gap, sd * B - gap, h, r(), downtown);
      }
    }
  }

  // draw near → far so the depth test throws away hidden facades before they're shaded
  const nearFirst = (a, b) => (b[2] - a[2]) || (Math.abs(a[0]) - Math.abs(b[0]));
  shafts.sort(nearFirst); trims.sort(nearFirst); gear.sort(nearFirst);

  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  function instanced(list, mat) {
    const mesh = new THREE.InstancedMesh(box.clone(), mat, list.length);
    list.forEach((b, k) => {
      m4.makeScale(b[3], b[4], b[5]).setPosition(b[0], b[1], b[2]);
      mesh.setMatrixAt(k, m4);
      mesh.setColorAt(k, b[b.length - 1]);
    });
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }

  const facadeMat = patch(new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0 }), shared, { windows: true });
  const trimMat = patch(new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0 }), shared);
  const gearMat = patch(new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.35 }), shared);

  const facades = instanced(shafts, facadeMat);
  facades.geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(Float32Array.from(shafts, (b) => b[6]), 1));
  facades.geometry.setAttribute("aType", new THREE.InstancedBufferAttribute(Float32Array.from(shafts, (b) => b[7]), 1));
  instanced(trims, trimMat);
  instanced(gear, gearMat);

  // Shadow casters: the moon's shadow camera only ever sees the streets around the route,
  // so only those towers go into the shadow pass (layer 1 = shadow-only, never drawn on screen).
  const SHADOW = 1;
  const casterList = shafts.filter((b) => Math.abs(b[0]) < 14 && b[2] > -40);
  const casters = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial(), casterList.length);
  casterList.forEach((b, k) => { m4.makeScale(b[3], b[4], b[5]).setPosition(b[0], b[1], b[2]); casters.setMatrixAt(k, m4); });
  casters.castShadow = true;
  casters.frustumCulled = false;
  casters.layers.set(SHADOW);
  scene.add(casters);

  /* Ground: asphalt, pavements, kerbs, paint, lamp pools — and, in the rain, reflections of every light */
  const wetU = {
    uVL: { value: Array.from({ length: 10 }, () => new THREE.Vector4(0, 999, 0, 0)) },
    uVC: { value: Array.from({ length: 10 }, () => new THREE.Color(0, 0, 0)) },
    uVW: { value: new Array(10).fill(0.05) },
    uCars: { value: Array.from({ length: 34 }, () => new THREE.Vector4()) },
    uCarN: { value: 0 },
  };
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(260, 260).rotateX(-Math.PI / 2),
    patch(new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0 }), shared, { ground: true, extra: wetU })
  );
  ground.position.set(0, 0, -20);
  ground.receiveShadow = true;
  scene.add(ground);

  /* Street lamps near the route — the pools on the ground come from these */
  const lampSpots = [];
  for (let i = -10; i <= 10; i++) for (let j = -36; j <= 6; j++) {
    const cx = i * P, cz = j * P, o = B / 2 + 0.035;
    for (const [x, z] of [[cx + o, cz + o], [cx, cz + o]]) {
      const inAve = Math.abs(x) < AVE_HALF + 0.02 && z < AVE_Z0 && z > AVE_Z1;
      const inPlaza = Math.abs(x) < PLAZA_X + 0.02 && z < PLAZA_Z0 + 0.02 && z > PLAZA_Z1 - 0.02;
      if (!inAve && !inPlaza) lampSpots.push([x, z]);
    }
  }
  for (let z = AVE_Z0 - P * 0.25; z > AVE_Z1; z -= P * 0.5) lampSpots.push([-0.63, z], [0.63, z]);
  const LAMP_H = 0.3;
  const poles = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.008, LAMP_H, 0.008).translate(0, LAMP_H / 2, 0),
    patch(new THREE.MeshStandardMaterial({ color: 0x2a2826, roughness: 0.5, metalness: 0.5 }), shared),
    lampSpots.length
  );
  const heads = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.026, 0.007, 0.018),
    new THREE.MeshBasicMaterial({ color: WARM.clone().lerp(AMBER, 0.55).multiplyScalar(3.2) }),
    lampSpots.length
  );
  lampSpots.forEach(([x, z], k) => {
    m4.makeTranslation(x, 0, z); poles.setMatrixAt(k, m4);
    m4.makeTranslation(x, LAMP_H, z); heads.setMatrixAt(k, m4);
  });
  poles.castShadow = true;
  poles.layers.enable(SHADOW);
  poles.frustumCulled = heads.frustumCulled = false;
  scene.add(poles, heads);

  /* Aviation lights on the masts */
  const avi = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.012, 8, 6),
    new THREE.MeshBasicMaterial({ color: new THREE.Color("#ff4a12").multiplyScalar(5) }),
    Math.max(1, aviation.length)
  );
  aviation.forEach(([x, y, z], k) => { m4.makeTranslation(x, y, z); avi.setMatrixAt(k, m4); });
  avi.count = aviation.length;
  avi.frustumCulled = false;
  scene.add(avi);

  /* Route */
  const route = buildRoute();
  const routeUniforms = { ...shared, uDraw: { value: reducedMotion ? 1 : 0 } };
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(route.path, 600, 0.012, 8, false),
    new THREE.ShaderMaterial({ vertexShader: worldVert, fragmentShader: routeFrag, uniforms: routeUniforms })
  );
  scene.add(tube);

  /* Markers: a pulsing ring on each venue's pavement, and one light column at the plaza */
  const markers = [];
  const ringAt = (x, z, rad) => {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(rad, rad + 0.025, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: AMBER.clone().multiplyScalar(4), transparent: true, opacity: 0 })
    );
    ring.position.set(x, 0.006, z);
    scene.add(ring);
    return ring;
  };
  const plazaBeamU = { uAmber: shared.uAmber, uTime: shared.uTime, uOn: { value: reducedMotion ? 1 : 0 } };
  const plazaBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.045, 1, 24, 1, true).translate(0, 0.5, 0),
    new THREE.ShaderMaterial({ vertexShader: worldVert, fragmentShader: beamFrag, uniforms: plazaBeamU,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
  );
  plazaBeam.scale.set(1, 7, 1);
  plazaBeam.position.set(0, 0, PLAZA_Z);
  scene.add(plazaBeam);
  markers.push({ ring: ringAt(0, PLAZA_Z, 0.12), t: 1, beam: plazaBeamU });

  /* Venue signs: vertical neon blades hung off each facade, readable down the avenue */
  const fontReady = document.fonts?.load?.('600 80px "Unbounded Variable"') ?? Promise.resolve();
  function neonCanvas(w, h, paint) {
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const draw = () => { paint(cv.getContext("2d"), w, h); tex.needsUpdate = true; };
    draw();
    fontReady.then(draw, draw);
    return tex;
  }
  function neonFrame(g, w, h) {
    g.fillStyle = "#0b0705"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "#ff9a3a"; g.lineWidth = 7; g.shadowColor = "#ff8a1e"; g.shadowBlur = 26;
    g.strokeRect(18, 18, w - 36, h - 36);
    g.shadowBlur = 0; g.lineWidth = 2; g.strokeStyle = "rgba(255,154,58,0.5)";
    g.strokeRect(32, 32, w - 64, h - 64);
  }
  function glowText(g, text, x, y) {
    g.shadowColor = "#ff8a1e"; g.shadowBlur = 30; g.fillStyle = "#ffe3bf";
    g.fillText(text, x, y); g.shadowBlur = 10; g.fillText(text, x, y); g.shadowBlur = 0;
  }
  const frameMat = patch(new THREE.MeshStandardMaterial({ color: 0x2b2622, roughness: 0.4, metalness: 0.7 }), shared);
  const signs = VENUES.map((v) => {
    const letters = [...v.sign];
    const H = 0.8, W = 0.2;
    const tex = neonCanvas(256, 1024, (g, w, h) => {
      neonFrame(g, w, h);
      g.textAlign = "center"; g.textBaseline = "middle";
      g.font = '500 34px "JetBrains Mono Variable", monospace';
      g.fillStyle = "#ff9a3a"; g.fillText(String(v.n).padStart(2, "0"), w / 2, 78);
      const step = (h - 190) / letters.length;
      g.font = `640 ${Math.min(118, step * 0.92)}px "Unbounded Variable", sans-serif`;
      letters.forEach((ch, k) => glowText(g, ch, w / 2, 140 + step * (k + 0.5)));
    });
    const face = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.2, 1.2, 1.2) });
    const sign = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.026), [frameMat, frameMat, frameMat, frameMat, face, face]);
    sign.rotation.y = v.side * Math.PI / 2;           // the blade sticks out from the wall, faces up/down the avenue
    sign.position.copy(v.signPos);
    sign.castShadow = true; sign.layers.enable(SHADOW);
    scene.add(sign);
    // bracket back to the wall
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.13), frameMat);
    arm.rotation.y = Math.PI / 2;
    arm.position.set(v.face - v.side * 0.06, v.signPos.y + H / 2 - 0.03, v.signPos.z);
    scene.add(arm);
    // storefront: a lit doorway on the pavement
    const door = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.085),
      new THREE.MeshBasicMaterial({ color: WARM.clone().lerp(AMBER, 0.4).multiplyScalar(1.7) }));
    door.rotation.y = -v.side * Math.PI / 2;
    door.position.set(v.face - v.side * 0.003, 0.05, v.z - 0.24);
    scene.add(door);
    return { face, level: 1.2, lit: 0, flickerAt: -9 };
  });
  // the last stop: a long sign across the base of the tower at the end of the avenue
  const lastTex = neonCanvas(1024, 256, (g, w, h) => {
    neonFrame(g, w, h);
    g.textAlign = "center"; g.textBaseline = "middle";
    g.font = '500 30px "JetBrains Mono Variable", monospace';
    g.fillStyle = "#ff9a3a"; g.fillText("05", 92, h / 2);
    g.font = '640 96px "Unbounded Variable", sans-serif';
    glowText(g, "LAST STOP", w / 2 + 30, h / 2 + 4);
  });
  const lastFace = new THREE.MeshBasicMaterial({ map: lastTex, color: new THREE.Color(1.2, 1.2, 1.2) });
  const lastSign = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.21), lastFace);
  lastSign.position.set(0, 0.62, TERMINUS_FACE + 0.012);
  scene.add(lastSign);
  signs.push({ face: lastFace, level: 1, lit: 0, flickerAt: -9 });

  /* Street screens — the stop's card, in the world */
  const pad2 = (n) => String(n).padStart(2, "0");
  const LASTN = KIOSKS.length - 1;
  function wrap(g, text, maxW) {
    const words = text.split(" "), lines = [];
    let line = "";
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (g.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  }
  function fitFont(g, text, weight, family, max, maxW) {
    let size = max;
    g.font = `${weight} ${size}px ${family}`;
    while (g.measureText(text).width > maxW && size > 20) { size -= 4; g.font = `${weight} ${size}px ${family}`; }
    return size;
  }
  // directory rows on the entrance board: [y0, y1] in canvas px
  const ROW0 = 318, ROWH = 54;
  function paintKiosk(g, w, h, n, hover) {
    const st = stops[n] ?? { title: "", label: "" };
    g.clearRect(0, 0, w, h);
    g.fillStyle = "#0a0604"; g.fillRect(0, 0, w, h);
    const glow = g.createRadialGradient(w * 0.2, h * 0.1, 0, w * 0.2, h * 0.1, w * 0.9);
    glow.addColorStop(0, "rgba(255,138,30,0.16)"); glow.addColorStop(1, "rgba(255,138,30,0)");
    g.fillStyle = glow; g.fillRect(0, 0, w, h);
    g.fillStyle = "rgba(255,200,150,0.035)";
    for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);           // scanlines
    g.strokeStyle = "#ff9a3a"; g.lineWidth = 5; g.shadowColor = "#ff8a1e"; g.shadowBlur = 18;
    g.strokeRect(14, 14, w - 28, h - 28); g.shadowBlur = 0;

    const X = 64, R = w - 64;
    g.textBaseline = "alphabetic"; g.textAlign = "left";
    g.font = '500 25px "JetBrains Mono Variable", monospace';
    g.fillStyle = "#ff9a3a";
    g.fillText(n === 0 ? "YOU'VE LANDED" : n === LASTN ? "LAST STOP" : `STOP ${pad2(n)}`, X, 84);
    g.fillStyle = "rgba(255,227,191,0.45)";
    g.fillText(`${pad2(n)} / ${pad2(LASTN)}`, X + g.measureText(n === 0 ? "YOU'VE LANDED" : n === LASTN ? "LAST STOP" : `STOP ${pad2(n)}`).width + 22, 84);
    // where you are on the street: one pip per stop
    for (let k = 0; k <= LASTN; k++) {
      const px = R - (LASTN - k) * 34 - 14;
      g.fillStyle = k < n ? "#ff9a3a" : k === n ? "#ffe3bf" : "rgba(255,154,58,0.22)";
      if (k === n) { g.shadowColor = "#ff8a1e"; g.shadowBlur = 16; }
      g.fillRect(px - (k === n ? 11 : 7), 70 - (k === n ? 11 : 7), k === n ? 22 : 14, k === n ? 22 : 14);
      g.shadowBlur = 0;
    }

    const titleSize = fitFont(g, st.title, 640, '"Unbounded Variable", sans-serif', n === 0 ? 92 : 112, R - X);
    g.shadowColor = "#ff8a1e"; g.shadowBlur = 28; g.fillStyle = "#ffe3bf";
    g.fillText(st.title, X - 4, 132 + titleSize * 0.82); g.shadowBlur = 8; g.fillText(st.title, X - 4, 132 + titleSize * 0.82);
    g.shadowBlur = 0;

    if (n === 0) {
      g.font = '400 25px "JetBrains Mono Variable", monospace';
      g.fillStyle = "rgba(255,227,191,0.7)";
      g.fillText(`${LASTN} stops ahead — scroll to walk, or tap one`, X, 282);
      for (let k = 1; k <= LASTN; k++) {
        const y0 = ROW0 + (k - 1) * ROWH;
        const on = hover === k;
        if (on) { g.fillStyle = "rgba(255,154,58,0.16)"; g.fillRect(X - 14, y0, R - X + 28, ROWH - 6); }
        g.strokeStyle = "rgba(255,154,58,0.25)"; g.lineWidth = 2;
        g.beginPath(); g.moveTo(X, y0 + ROWH - 3); g.lineTo(R, y0 + ROWH - 3); g.stroke();
        g.font = '500 25px "JetBrains Mono Variable", monospace';
        g.fillStyle = "#ff9a3a"; g.fillText(pad2(k), X, y0 + 37);
        g.font = '600 27px "Unbounded Variable", sans-serif';
        g.fillStyle = on ? "#fff3e0" : "#ffe3bf"; g.fillText((stops[k]?.label ?? "").toUpperCase(), X + 64, y0 + 38);
        g.textAlign = "right"; g.font = '500 27px "JetBrains Mono Variable", monospace';
        g.fillStyle = on ? "#ffe3bf" : "rgba(255,154,58,0.7)"; g.fillText("→", R, y0 + 37);
        g.textAlign = "left";
      }
      return;
    }
    g.font = '400 29px "JetBrains Mono Variable", monospace';
    g.fillStyle = "rgba(255,227,191,0.78)";
    wrap(g, st.teaser ?? "", R - X).slice(0, 3).forEach((ln, i) => g.fillText(ln, X, 300 + i * 44));

    // the button: tap the screen, or press enter
    const label = `${(st.cta ?? "enter").toUpperCase()}  ↵`;
    g.font = '600 26px "Unbounded Variable", sans-serif';
    const bw = g.measureText(label).width + 64, by = h - 148, bh = 74;
    g.shadowColor = "#ff8a1e"; g.shadowBlur = hover === 0 ? 34 : 16;
    g.fillStyle = hover === 0 ? "#ffb35c" : "#ff9a2e";
    g.fillRect(X, by, bw, bh); g.shadowBlur = 0;
    g.fillStyle = "#140a04"; g.fillText(label, X + 32, by + 48);
    // and what's next down the street
    g.textAlign = "right";
    if (n < LASTN) {
      g.font = '500 22px "JetBrains Mono Variable", monospace';
      g.fillStyle = "rgba(255,227,191,0.5)"; g.fillText("NEXT  ▸", R, by + 26);
      g.font = '600 26px "Unbounded Variable", sans-serif';
      g.fillStyle = "#ff9a3a"; g.fillText(`${pad2(n + 1)} ${(stops[n + 1]?.label ?? "").toUpperCase()}`, R, by + 64);
    } else {
      g.font = '500 22px "JetBrains Mono Variable", monospace';
      g.fillStyle = "rgba(255,227,191,0.5)"; g.fillText("END OF THE LINE", R, by + 46);
    }
    g.textAlign = "left";
  }

  const screenMeshes = [];
  const kiosks = KIOSKS.map((k) => {
    const cv = document.createElement("canvas");
    cv.width = 1024; cv.height = 640;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const ks = { ...k, cv, tex, hover: -1, level: 0.55, lit: 0, flickerAt: -9 };
    ks.draw = () => { paintKiosk(cv.getContext("2d"), cv.width, cv.height, k.n, ks.hover); tex.needsUpdate = true; };
    ks.draw();
    fontReady.then(ks.draw, ks.draw);
    const grp = new THREE.Group();
    grp.position.copy(k.c);
    grp.rotation.y = k.ang;
    ks.face = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(0.55, 0.55, 0.55) });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(k.w, k.h), ks.face);
    screen.position.z = 0.0075;
    screen.userData.stop = k.n;
    screenMeshes.push(screen);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(k.w + 0.022, k.h + 0.022, 0.014), frameMat);
    const legH = k.c.y - k.h / 2;
    for (const sx of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.012, legH + 0.01, 0.012), frameMat);
      leg.position.set(sx * k.w * 0.36, -k.h / 2 - legH / 2, 0);
      leg.castShadow = true; leg.layers.enable(SHADOW);
      grp.add(leg);
    }
    housing.castShadow = true; housing.layers.enable(SHADOW);
    grp.add(housing, screen);
    scene.add(grp);
    return ks;
  });

  // reflection sources for the wet street: 4 neon blades + the screens
  VENUES.forEach((v, i) => {
    wetU.uVL.value[i].set(v.signPos.x, v.signPos.z, v.signPos.y - 0.4, v.signPos.y + 0.4);
    wetU.uVW.value[i] = 0.03;
  });
  kiosks.forEach((k, i) => {
    wetU.uVL.value[4 + i].set(k.c.x, k.c.z, k.c.y - k.h / 2, k.c.y + k.h / 2);
    wetU.uVW.value[4 + i] = k.w * 0.32;
  });

  /* Rain: thin streaks in a box that travels with the camera */
  const RAIN = small ? 1600 : 3600;
  const rainPos = new Float32Array(RAIN * 2 * 3), rainEnd = new Float32Array(RAIN * 2);
  for (let k = 0; k < RAIN; k++) {
    const x = r(), y = r(), z = r();
    for (let e = 0; e < 2; e++) {
      rainPos.set([x, y, z], (k * 2 + e) * 3);
      rainEnd[k * 2 + e] = e;
    }
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
  rainGeo.setAttribute("aEnd", new THREE.BufferAttribute(rainEnd, 1));
  const rainU = { uTime: shared.uTime, uCam: { value: new THREE.Vector3() }, uAmt: { value: 0.6 }, uAmber: shared.uAmber };
  const rain = new THREE.LineSegments(rainGeo, new THREE.ShaderMaterial({
    uniforms: rainU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime; uniform vec3 uCam;
      attribute float aEnd;
      varying float vA;
      void main() {
        vec3 box = vec3(2.6, 1.8, 2.6);
        vec3 sp = position * box;
        sp.y -= uTime * 2.4 * (0.85 + 0.3 * position.x);
        sp.x -= uTime * 0.25;
        vec3 w = uCam + mod(sp - uCam + box * 0.5, box) - box * 0.5;
        w += vec3(0.006, -0.042, 0.0) * aEnd;
        vec4 mv = viewMatrix * vec4(w, 1.0);
        float d = length(w - uCam);
        vA = (1.0 - aEnd * 0.85) * smoothstep(0.05, 0.25, d) * (1.0 - smoothstep(0.7, 1.3, d));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uAmt; uniform vec3 uAmber;
      varying float vA;
      void main() { gl_FragColor = vec4(mix(vec3(0.75, 0.72, 0.7), uAmber, 0.45) * 0.32 * vA * uAmt, 1.0); }`,
  }));
  rain.frustumCulled = false;
  scene.add(rain);

  /* Traffic */
  const carCount = small ? 140 : 320;
  const carGeoX = new THREE.BoxGeometry(0.075, 0.018, 0.03);
  const carGeoZ = new THREE.BoxGeometry(0.03, 0.018, 0.075);
  const carMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const carsX = new THREE.InstancedMesh(carGeoX, carMat, carCount / 2);
  const carsZ = new THREE.InstancedMesh(carGeoZ, carMat, carCount / 2);
  const cars = [];
  const tail = AMBER.clone().multiplyScalar(1.6);
  const head = WARM.clone().multiplyScalar(1.5);
  for (let k = 0; k < carCount; k++) {
    const axis = k < carCount / 2 ? 0 : 1;
    const dir = r() < 0.5 ? 1 : -1;
    let line = axis === 0
      ? street(Math.floor(GZ0 + r() * (GZ1 - GZ0)))
      : street(Math.floor(-GX + r() * GX * 2));
    if (axis === 1 && Math.abs(line) < PLAZA_X + 0.3) line = street(r() < 0.5 ? -3 : 2);
    const span = axis === 0 ? [-GX * P, GX * P] : [GZ0 * P, GZ1 * P];
    cars.push({ axis, dir, line: line + dir * 0.045, pos: span[0] + r() * (span[1] - span[0]), span, speed: 0.5 + r() * 0.9 });
    (axis === 0 ? carsX : carsZ).setColorAt(axis === 0 ? k : k - carCount / 2, dir > 0 ? tail : head);
  }
  carsX.frustumCulled = carsZ.frustumCulled = false;
  scene.add(carsX, carsZ);

  /* Avenue traffic: proper cars at street scale — body, cabin, head- and tail-lights.
     Right-hand traffic: the right lanes drive away from you, the left lanes come toward you. */
  const AVE_CARS = small ? 18 : 34;
  const carPaint = ["#2a2724", "#3b2f27", "#1e2226", "#4a4038", "#5c1f14", "#24282c", "#6b5a44"].map(col);
  const carBody = new THREE.InstancedMesh(new THREE.BoxGeometry(0.056, 0.026, 0.135).translate(0, 0.019, 0),
    patch(new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.4 }), shared), AVE_CARS);
  const carCabin = new THREE.InstancedMesh(new THREE.BoxGeometry(0.046, 0.022, 0.066).translate(0, 0.043, -0.006),
    patch(new THREE.MeshStandardMaterial({ color: 0x0d0f12, roughness: 0.15, metalness: 0.2 }), shared), AVE_CARS);
  const carHead = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.007, 0.004).translate(0, 0.024, -0.069),
    new THREE.MeshBasicMaterial({ color: WARM.clone().multiplyScalar(3.5) }), AVE_CARS);
  const carTail = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.006, 0.004).translate(0, 0.026, 0.069),
    new THREE.MeshBasicMaterial({ color: new THREE.Color("#ff3a14").multiplyScalar(2.6) }), AVE_CARS);
  const aveCars = [];
  for (let k = 0; k < AVE_CARS; k++) {
    const away = k % 2 === 0;                                   // right side, driving away (-z)
    const lane = (r() < 0.5 ? 0.17 : 0.44) * (away ? 1 : -1);
    aveCars.push({ x: lane, z: AVE_Z1 + r() * (AVE_Z0 - AVE_Z1), dir: away ? -1 : 1, speed: 0.55 + r() * 0.45 });
    carBody.setColorAt(k, carPaint[Math.floor(r() * carPaint.length)]);
  }
  const q180 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const qId = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), cpos = new THREE.Vector3();
  function moveAvenueCars(dt) {
    aveCars.forEach((c, k) => {
      c.z += c.dir * c.speed * dt;
      if (c.z < AVE_Z1) c.z = AVE_Z0 - 0.2;
      if (c.z > AVE_Z0 - 0.2) c.z = AVE_Z1;
      m4.compose(cpos.set(c.x, 0, c.z), c.dir < 0 ? qId : q180, one);
      carBody.setMatrixAt(k, m4); carCabin.setMatrixAt(k, m4); carHead.setMatrixAt(k, m4); carTail.setMatrixAt(k, m4);
      wetU.uCars.value[k].set(c.x, c.z, c.dir, 0);
    });
    wetU.uCarN.value = aveCars.length;
    carBody.instanceMatrix.needsUpdate = carCabin.instanceMatrix.needsUpdate = true;
    carHead.instanceMatrix.needsUpdate = carTail.instanceMatrix.needsUpdate = true;
  }
  moveAvenueCars(0);
  for (const m of [carBody, carCabin, carHead, carTail]) { m.frustumCulled = false; scene.add(m); }

  /* Rooftop + you */
  const roofTop = ROOF_H;
  const concrete = patch(new THREE.MeshStandardMaterial({ color: 0x6d655d, roughness: 0.9 }), shared);
  const metal = patch(new THREE.MeshStandardMaterial({ color: 0x5a5652, roughness: 0.45, metalness: 0.6 }), shared);
  const tankMat = patch(new THREE.MeshStandardMaterial({ color: 0x4d3a2b, roughness: 0.8 }), shared);
  const dark = concrete;
  const roofGroup = new THREE.Group();
  const add = (geo, x, y, z, mat = dark) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; m.layers.enable(SHADOW); roofGroup.add(m); return m; };
  // parapet
  const ph = 0.035, half = 0.46;
  add(new THREE.BoxGeometry(0.92, ph, 0.02), rx, roofTop + ph / 2, rz - half);
  add(new THREE.BoxGeometry(0.92, ph, 0.02), rx, roofTop + ph / 2, rz + half);
  add(new THREE.BoxGeometry(0.02, ph, 0.92), rx - half, roofTop + ph / 2, rz);
  add(new THREE.BoxGeometry(0.02, ph, 0.92), rx + half, roofTop + ph / 2, rz);
  // AC units, a water tank, an antenna with a slow beacon
  add(new THREE.BoxGeometry(0.16, 0.08, 0.12), rx - 0.22, roofTop + 0.04, rz + 0.2, metal);
  add(new THREE.BoxGeometry(0.12, 0.06, 0.12), rx - 0.25, roofTop + 0.03, rz + 0.02, metal);
  add(new THREE.CylinderGeometry(0.07, 0.07, 0.14, 24), rx + 0.25, roofTop + 0.07, rz + 0.28, tankMat);
  add(new THREE.CylinderGeometry(0.004, 0.004, 0.5, 6), rx - 0.36, roofTop + 0.25, rz + 0.36, metal);
  const beaconMat = new THREE.MeshBasicMaterial({ color: AMBER.clone().multiplyScalar(5) });
  const beacon = add(new THREE.SphereGeometry(0.008, 10, 8), rx - 0.36, roofTop + 0.5, rz + 0.36, beaconMat);

  // the figure: standing at the edge, looking at the city
  const fig = new THREE.Group();
  // silhouette with a backlit amber rim — the city behind you lights your edges
  const body = patch(new THREE.MeshStandardMaterial({ color: 0x1e1a17, roughness: 0.85 }), shared, { rim: true });
  const part = (geo, x, y, z) => { const m = new THREE.Mesh(geo, body); m.position.set(x, y, z); m.castShadow = true; m.layers.enable(SHADOW); fig.add(m); return m; };
  const S = 0.11; // figure height
  // legs
  part(new THREE.CylinderGeometry(S * 0.048, S * 0.04, S * 0.46, 12), -S * 0.052, S * 0.23, 0);
  part(new THREE.CylinderGeometry(S * 0.048, S * 0.04, S * 0.46, 12), S * 0.052, S * 0.23, 0);
  // hoodie: one smooth lathe silhouette, hands in pockets
  const prof = [
    [0.0, 0.40], [0.105, 0.40], [0.125, 0.47], [0.14, 0.58], [0.155, 0.69],
    [0.15, 0.76], [0.12, 0.80], [0.075, 0.83], [0.0, 0.84],
  ].map(([x, y]) => new THREE.Vector2(x * S, y * S));
  part(new THREE.LatheGeometry(prof, 28), 0, 0, 0).scale.set(1, 1, 0.68);
  // shoulders and arms, hanging slightly away from the body
  part(new THREE.CapsuleGeometry(S * 0.05, S * 0.17, 6, 12), 0, S * 0.755, 0).rotation.z = Math.PI / 2;
  for (const sgn of [-1, 1]) {
    const arm = part(new THREE.CapsuleGeometry(S * 0.038, S * 0.27, 6, 12), sgn * S * 0.165, S * 0.6, 0);
    arm.rotation.z = sgn * 0.1;
  }
  // head under a hood
  part(new THREE.SphereGeometry(S * 0.088, 20, 14), 0, S * 0.915, -S * 0.005);
  part(new THREE.SphereGeometry(S * 0.098, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), 0, S * 0.915, S * 0.012);
  fig.position.set(rx + 0.12, roofTop, rz - 0.41);
  roofGroup.add(fig);
  scene.add(roofGroup);

  /* ───────────── 3. LIGHT + SHADE ───────────── */
  // sky fill: cool from above, amber bounce from the streets below
  scene.add(new THREE.HemisphereLight(0x1b2233, 0x4a2208, 1.6));
  // the moon: the one cool key light, casting soft shadows across roofs and streets
  const moon = new THREE.DirectionalLight(0xb7c3e0, 2.1);
  moon.castShadow = true;
  moon.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
  Object.assign(moon.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 90 });
  moon.shadow.camera.updateProjectionMatrix();
  moon.shadow.bias = -0.0004;
  moon.shadow.normalBias = 0.015;
  moon.shadow.radius = 3;
  moon.shadow.camera.layers.set(SHADOW);
  scene.add(moon, moon.target);
  // downtown glow: warm light on every face that looks toward the centre
  const cityLight = new THREE.DirectionalLight(0xff8a30, 0.6);
  cityLight.position.set(-1, 2.5, -10);
  scene.add(cityLight);

  const focus = new THREE.Vector3(), fwd = new THREE.Vector3();
  function aimMoon() {
    camera.getWorldDirection(fwd);
    fwd.y = 0; fwd.normalize();
    focus.copy(camera.position).addScaledVector(fwd, 7).setY(0);
    // snap to shadow texels so edges don't crawl as the camera moves
    const texel = 22 / moon.shadow.mapSize.x;
    focus.x = Math.round(focus.x / texel) * texel;
    focus.z = Math.round(focus.z / texel) * texel;
    moon.target.position.copy(focus);
    moon.position.copy(focus).addScaledVector(MOON_DIR, 40);
  }

  /* Dust motes catching the light — sparse, soft */
  const dustN = small ? 120 : 260;
  const dpos = new Float32Array(dustN * 3);
  for (let k = 0; k < dustN; k++) {
    dpos[k * 3] = (r() - 0.5) * 6;
    dpos[k * 3 + 1] = 0.5 + r() * 5;
    dpos[k * 3 + 2] = 4.5 - r() * 9;
  }
  const dGeo = new THREE.BufferGeometry();
  dGeo.setAttribute("position", new THREE.BufferAttribute(dpos, 3));
  const dc = document.createElement("canvas");
  dc.width = dc.height = 64;
  const dg = dc.getContext("2d");
  const grad = dg.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.35)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  dg.fillStyle = grad; dg.fillRect(0, 0, 64, 64);
  const dust = new THREE.Points(dGeo, new THREE.PointsMaterial({
    size: 0.022, map: new THREE.CanvasTexture(dc), color: AMBER.clone().multiplyScalar(1.4),
    transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  scene.add(dust);

  /* Post: bloom gives the city its glow */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.8, 0.62, 0.62);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  /* ───────────── Camera choreography ───────────── */

  // Rooftop pose: hovering just off the edge, over the street, behind your shoulder.
  const ROOF_POS = new THREE.Vector3(rx - 0.03, roofTop + 0.2, rz - 0.02);
  const ROOF_LOOK = new THREE.Vector3(1.05, 2.3, -14);
  const ROOF_LOOK_TALL = new THREE.Vector3(3.6, 2.2, -14); // portrait: turn so the figure sits in frame
  // Intro: from high above the whole route, descending to the rooftop.
  const INTRO_POS = new THREE.Vector3(6, 22, 12);
  const INTRO_LOOK = new THREE.Vector3(-0.5, 0, -14);

  // Avenue: you walk it at eye height. At each stop you stand in front of its screen.
  const STOP_POS = KIOSKS.map(() => new THREE.Vector3());
  const STOP_LOOK = KIOSKS.map(() => new THREE.Vector3());
  const streetFovFor = (a) => (a < 1 ? 64 : 52);
  function frameStops(a) {
    const tanV = Math.tan(THREE.MathUtils.degToRad(streetFovFor(a) / 2)), tanH = tanV * a;
    const portrait = a < 1;
    KIOSKS.forEach((k, i) => {
      const f = portrait ? 0.86 : k.side ? 0.4 : 0.46;         // share of the screen width it fills
      const d = Math.max(k.w / (f * 2 * tanH), k.h / ((portrait ? 0.4 : 0.56) * 2 * tanV));
      STOP_POS[i].copy(k.c).addScaledVector(k.nrm, d).setY(EYE);
      // look at the screen, then swing toward the street so the avenue keeps going beside it
      tmpA.subVectors(k.c, STOP_POS[i]);
      const swing = portrait || !k.side ? 0 : k.side * Math.atan(0.42 * tanH);
      const cs = Math.cos(swing), sn = Math.sin(swing);
      STOP_LOOK[i].set(tmpA.x * cs + tmpA.z * sn, tmpA.y, -tmpA.x * sn + tmpA.z * cs).add(STOP_POS[i]);
    });
  }

  // Dive: step over the edge, fall past your own facade, land in front of the directory.
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
  const diveCurve = new THREE.CatmullRomCurve3([
    ROOF_POS.clone(),
    new THREE.Vector3(-0.16, roofTop + 0.38, 2.95),
    new THREE.Vector3(-0.04, 1.6, 2.75),
    new THREE.Vector3(0.2, 0.3, 2.2),
    new THREE.Vector3(),
  ], false, "centripetal");
  const DIVE_DOWN_LOOK = new THREE.Vector3(0, 0, -3);
  const ENTRY_LOOK = STOP_LOOK[0];

  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const parallax = new THREE.Vector2(), mouse = new THREE.Vector2();
  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    mouse.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
  }, { passive: true });

  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // how strongly you're standing at stop k (1 at the stop, 0 between stops)
  const dwell = (ave, k) => 1 - smooth(0.1, 0.4, Math.abs(ave - k));
  let walked = 0, lastZ = 0;

  function choreograph(intro, dive, ave) {
    // 1. intro descent onto the rooftop
    const e = ease(intro);
    pos.lerpVectors(INTRO_POS, ROOF_POS, e);
    pos.y += Math.sin(e * Math.PI) * 1.5;
    look.lerpVectors(INTRO_LOOK, camera.aspect < 1 ? ROOF_LOOK_TALL : ROOF_LOOK, e);
    if (dive <= 0) return;

    // 2. the dive
    if (dive < 1) {
      diveCurve.getPoint(ease(dive), tmpA);
      pos.lerp(tmpA, smooth(0, 0.08, dive));
      if (dive < 0.45) look.lerp(DIVE_DOWN_LOOK, ease(dive / 0.45));
      else look.copy(DIVE_DOWN_LOOK).lerp(ENTRY_LOOK, ease((dive - 0.45) / 0.55));
      return;
    }

    // 3. the avenue: walk from screen to screen
    const k = Math.min(STOP_POS.length - 2, Math.floor(ave));
    const t = ave - k;
    const m = ease(smooth(0.18, 0.82, t));
    pos.lerpVectors(STOP_POS[k], STOP_POS[k + 1], m);
    pos.x *= 1 - 0.75 * Math.sin(m * Math.PI);                  // walk up the middle between stops
    // footsteps
    walked += Math.abs(pos.z - lastZ); lastZ = pos.z;
    pos.y += Math.abs(Math.sin(walked * 9)) * 0.004 * Math.sin(m * Math.PI);
    ahead.set(pos.x * 0.3, EYE + 0.025, pos.z - 5);
    look.copy(ahead);
    look.lerp(STOP_LOOK[k], dwell(ave, k));
    look.lerp(STOP_LOOK[k + 1], dwell(ave, k + 1));
  }

  /* ───────────── Frame ───────────── */

  let aspect = 1;
  function resize() {
    const w = innerWidth, h = innerHeight;
    const dpr = Math.min(devicePixelRatio, small ? 1.5 : 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);
    bloom.resolution.set(w / 2, h / 2);
    aspect = w / h;
    camera.aspect = aspect;
    camera.fov = aspect < 1 ? 58 : 40;
    camera.updateProjectionMatrix();
    frameStops(aspect);
    diveCurve.points[diveCurve.points.length - 1].copy(STOP_POS[0]);
  }
  let streetFov = 0;
  resize();

  const v = new THREE.Vector3();
  function project(p, out) {
    v.copy(p).project(camera);
    out.x = (v.x * 0.5 + 0.5) * innerWidth;
    out.y = (-v.y * 0.5 + 0.5) * innerHeight;
    out.visible = v.z < 1 && v.x > -1.1 && v.x < 1.1 && v.y > -1.1 && v.y < 1.1;
    out.depth = camera.position.distanceTo(p);
    return out;
  }

  function update(time, dt, intro, dive, ave = 0) {
    shared.uTime.value = time;

    // the route draws itself as the camera arrives
    routeUniforms.uDraw.value = reducedMotion ? 1 : Math.max(routeUniforms.uDraw.value, smooth(0.15, 0.95, intro));
    markers.forEach((m, i) => {
      const on = smooth(m.t, m.t + 0.04, routeUniforms.uDraw.value);
      if (m.beam) m.beam.uOn.value = on;
      const k = (time * 0.6 + i * 0.37) % 1;
      m.ring.scale.setScalar(1 + k * 1.6);
      m.ring.material.opacity = on * (1 - k) * 0.9;
    });

    // signs + screens: idle glow; the stop you're standing at flares up with a neon flicker
    const onStreet = dive >= 1;
    kiosks.forEach((ks, i) => {
      const w = dive >= 0.9 ? dwell(ave, i) * smooth(0.9, 1, dive) : 0;
      if (w > 0.5 && !ks.lit) { ks.lit = 1; ks.flickerAt = time; }
      if (w < 0.3) ks.lit = 0;
      let lv = 0.42 + 0.33 * w + (ks.hover >= 0 ? 0.06 : 0);
      const ft = time - ks.flickerAt;
      if (ft < 0.55) lv *= [1, 0.3, 1, 0.45, 1, 0.2, 1][Math.floor(ft / 0.08)] ?? 1;
      ks.level += (lv - ks.level) * (ft < 0.55 ? 1 : 1 - Math.exp(-8 * dt));
      ks.face.color.setScalar(ks.level);
      wetU.uVC.value[4 + i].copy(WARM).lerp(AMBER, 0.4).multiplyScalar(0.55 * ks.level);
    });
    signs.forEach((sg, i) => {
      const w = onStreet ? dwell(ave, i + 1) : 0;
      if (w > 0.5 && !sg.lit) { sg.lit = 1; sg.flickerAt = time; }
      if (w < 0.3) sg.lit = 0;
      let lv = 0.95 + 0.55 * w;
      const ft = time - sg.flickerAt;
      if (ft < 0.55) lv *= [1, 0.25, 1, 0.4, 1, 0.15, 1][Math.floor(ft / 0.08)] ?? 1;
      sg.level += (lv - sg.level) * (ft < 0.55 ? 1 : 1 - Math.exp(-8 * dt));
      sg.face.color.setScalar(sg.level);
      if (i < 4) wetU.uVC.value[i].copy(AMBER).lerp(WARM, 0.3).multiplyScalar(0.9 * sg.level);
    });
    rainU.uAmt.value = 0.35 + 0.65 * smooth(0.3, 1, dive);

    // the lens opens a little at street level
    streetFov += ((onStreet ? 1 : smooth(0.4, 1, dive)) - streetFov) * (1 - Math.exp(-4 * dt));
    camera.fov = (aspect < 1 ? 58 : 40) + (streetFovFor(aspect) - (aspect < 1 ? 58 : 40)) * streetFov;
    camera.updateProjectionMatrix();

    // traffic
    if (!reducedMotion) {
      let ix = 0, iz = 0;
      for (const c of cars) {
        c.pos += c.dir * c.speed * dt;
        if (c.pos > c.span[1]) c.pos = c.span[0];
        if (c.pos < c.span[0]) c.pos = c.span[1];
        if (c.axis === 0) { m4.makeTranslation(c.pos, 0.02, c.line); carsX.setMatrixAt(ix++, m4); }
        else { m4.makeTranslation(c.line, 0.02, c.pos); carsZ.setMatrixAt(iz++, m4); }
      }
      carsX.instanceMatrix.needsUpdate = carsZ.instanceMatrix.needsUpdate = true;
      moveAvenueCars(dt);

      const dp = dGeo.attributes.position.array;
      for (let k = 0; k < dustN; k++) {
        dp[k * 3 + 1] += Math.sin(time * 0.3 + k) * 0.0006 + 0.0009;
        if (dp[k * 3 + 1] > 6) dp[k * 3 + 1] = 0.5;
      }
      dGeo.attributes.position.needsUpdate = true;
    }

    beaconMat.color.copy(AMBER).multiplyScalar(Math.sin(time * 2.2) > 0.6 ? 6 : 0.4);
    avi.visible = (time % 1.6) < 0.9;

    choreograph(intro, dive, ave);

    // breathing + parallax — subtle, cinematic
    const k = 1 - Math.exp(-3 * dt);
    parallax.lerp(mouse, k);
    const sway = reducedMotion ? 0 : 1;
    camera.position.copy(pos);
    const sk = 1 - 0.85 * streetFov;                            // hold still at street level
    camera.position.x += (parallax.x * 0.06 + Math.sin(time * 0.35) * 0.012) * sway * sk;
    camera.position.y += (-parallax.y * 0.035 + Math.sin(time * 0.5) * 0.008) * sway * sk;
    tmpA.copy(look);
    tmpA.x += parallax.x * 0.5 * sway * sk;
    tmpA.y -= parallax.y * 0.3 * sway * sk;
    camera.lookAt(tmpA);

    rainU.uCam.value.copy(camera.position);
    aimMoon();
    composer.render();
  }

  /* What's under the pointer: a stop's screen (and, on the directory, which row) */
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pickScreen(x, y) {
    ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(screenMeshes, false)[0];
    if (!hit || hit.distance > 2.2) return null;
    const n = hit.object.userData.stop;
    const cy = (1 - hit.uv.y) * 640;
    let row = 0;
    if (n === 0) {
      row = Math.floor((cy - ROW0) / ROWH) + 1;
      if (cy < ROW0 || row < 1 || row > LASTN) row = -1;
    }
    return { stop: n, row };
  }
  function setHover(n, row) {
    kiosks.forEach((ks) => {
      const h = ks.n === n ? row : -1;
      if (ks.hover !== h) { ks.hover = h; ks.draw(); }
    });
  }

  /* Compile every shader and upload every texture now, behind the loader, so the first
     seconds of the ride don't stutter. Renders the three views the ride passes through. */
  async function warmup() {
    if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
    const draw = routeUniforms.uDraw.value;
    for (const [d, a] of [[1, 0], [1, 3], [0.5, 0]]) update(0, 0.016, 1, d, a);
    update(0, 0, 0, 0, 0);
    routeUniforms.uDraw.value = draw;
    streetFov = 0;
    kiosks.forEach((k) => { k.lit = 0; });
    signs.forEach((sg) => { sg.lit = 0; });
  }

  return {
    update, resize, project, pick: pickScreen, setHover, warmup,
    stops: [
      new THREE.Vector3(rx + 0.12, roofTop + 0.13, rz - 0.41),
      ...VENUES.map((v) => v.signPos.clone().setY(v.signPos.y + 0.44)),
      new THREE.Vector3(0, 1.1, PLAZA_Z),
    ],
    renderer, scene, moon,
  };
}
