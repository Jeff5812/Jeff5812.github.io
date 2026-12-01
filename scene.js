// The 3D city behind Ifiok Columba's GitHub banner and jeff5812.github.io.
// A glowing AI core floats over a red city at night. Every project is a landmark
// tower: the core can aim at one, fire a beam and power it up from the ground.
// Floating cubes feed data into the core and a radio mast stands for contact.
// Ambient motion repeats every LOOP seconds, so the banner can loop seamlessly.
// The host page drives the story through `view` (camera) and `state`.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export const LOOP = 8;
export const OVERVIEW = { tx: 0, ty: 6.5, tz: 0, yaw: 0.62, elev: 0.2, dist: 47 };
const TAU = Math.PI * 2;
const RED = new THREE.Color("#F01010");
const HOT = new THREE.Color("#FF5040");
const WHITE = new THREE.Color("#FFF1EC");
const SILVER = new THREE.Color("#C9CDD3");
const FOG = new THREE.Color("#0B0508");
const FOG_DENSITY = 0.0165;
const SKY = new THREE.Vector3(0.42, 0.03, 0.025);
const HAZE = new THREE.Color(SKY.x * 0.62, SKY.y * 0.62, SKY.z * 0.62);
const CORE_Y = 12;
const RISE = 1.8;          // seconds a visitor's tower takes to print
const MAX_TOWERS = 24;
const MAX_BEAMS = 28;
const MAX_RIPPLES = 6;

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const fract = (x) => x - Math.floor(x);
const smooth = (x, a, b) => THREE.MathUtils.smoothstep(x, a, b);
function loopGrow(t, phase) {
  if (phase < 0) return 1;
  const f = fract(t / LOOP + phase);
  return smooth(f, 0, 0.22) * (1 - smooth(f, 0.86, 1));
}

const FOG_GLSL = /* glsl */ `
  uniform vec3 uFog; uniform vec3 uHaze; uniform float uFogDensity;
  vec3 applyFog(vec3 c, float depth) {
    float f = 1.0 - exp(-uFogDensity * uFogDensity * depth * depth);
    vec3 fc = mix(uFog, uHaze, smoothstep(70.0, 260.0, depth));
    return mix(c, fc, clamp(f, 0.0, 1.0));
  }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`;
const fogUniforms = () => ({ uFog: { value: FOG }, uHaze: { value: HAZE }, uFogDensity: { value: FOG_DENSITY } });

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.22, "rgba(255,200,190,0.6)");
  grad.addColorStop(1, "rgba(255,40,30,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Thick glowing edges on a see-through solid, drawn from barycentric coordinates.
function crystal(geo, color, face = 0.35, width = 1.8) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const bary = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) bary.set([1, 0, 0, 0, 1, 0, 0, 0, 1], i * 3);
  g.setAttribute("aBary", new THREE.BufferAttribute(bary, 3));
  return new THREE.Mesh(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: color }, uFace: { value: face }, uBoost: { value: 1 } },
    vertexShader: `attribute vec3 aBary; varying vec3 vBary; varying vec3 vN; varying vec3 vV;
      void main() { vBary = aBary; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uFace; uniform float uBoost; varying vec3 vBary; varying vec3 vN; varying vec3 vV;
      void main() {
        vec3 a = smoothstep(vec3(0.0), fwidth(vBary) * ${width.toFixed(2)}, vBary);
        float edge = 1.0 - min(min(a.x, a.y), a.z);
        float fres = pow(1.0 - abs(dot(vN, vV)), 2.0);
        gl_FragColor = vec4(uColor * uBoost * (edge + uFace * (0.2 + fres)), 1.0); }`,
  }));
}

// Blueprint outlines: the full shape of a tower appears as lines just before it is printed.
const BOX_EDGES = [
  [-1, 0, -1, 1, 0, -1], [1, 0, -1, 1, 0, 1], [1, 0, 1, -1, 0, 1], [-1, 0, 1, -1, 0, -1],
  [-1, 1, -1, 1, 1, -1], [1, 1, -1, 1, 1, 1], [1, 1, 1, -1, 1, 1], [-1, 1, 1, -1, 1, -1],
  [-1, 0, -1, -1, 1, -1], [1, 0, -1, 1, 1, -1], [1, 0, 1, 1, 1, 1], [-1, 0, 1, -1, 1, 1],
].flat();
function blueprints(count, uTime, oneShot) {
  const V = Math.max(count, 1) * 24;
  const geo = new THREE.BufferGeometry();
  const corner = new Float32Array(V * 3);
  for (let i = 0; i < count; i++) corner.set(BOX_EDGES, i * 72);
  geo.setAttribute("position", new THREE.BufferAttribute(corner, 3));
  const attrs = {
    aCenter: new THREE.BufferAttribute(new Float32Array(V * 2), 2),
    aSize: new THREE.BufferAttribute(new Float32Array(V * 3), 3),
    aPhase: new THREE.BufferAttribute(new Float32Array(V).fill(-1e6), 1),
  };
  for (const [k, a] of Object.entries(attrs)) geo.setAttribute(k, a);
  const lines = new THREE.LineSegments(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    defines: oneShot ? { ONE_SHOT: 1 } : {},
    uniforms: { uTime, uColor: { value: HOT.clone().multiplyScalar(1.5) } },
    vertexShader: `attribute vec2 aCenter; attribute vec3 aSize; attribute float aPhase; uniform float uTime; varying float vA; varying float vY;
      void main() {
        #ifdef ONE_SHOT
          float age = uTime - aPhase;
          vA = smoothstep(-0.05, 0.15, age) * (1.0 - smoothstep(${RISE.toFixed(2)}, ${(RISE + 0.6).toFixed(2)}, age));
        #else
          float f = fract(uTime / ${LOOP.toFixed(1)} + aPhase + 0.03);
          vA = smoothstep(0.0, 0.03, f) * (1.0 - smoothstep(0.24, 0.32, f));
        #endif
        vY = position.y;
        vec3 p = vec3(aCenter.x + position.x * aSize.x * 0.5, position.y * aSize.z, aCenter.y + position.z * aSize.y * 0.5);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: `uniform vec3 uColor; varying float vA; varying float vY;
      void main() { if (vA < 0.01) discard; gl_FragColor = vec4(uColor, vA * (0.55 + 0.45 * vY)); }`,
  }));
  lines.frustumCulled = false;
  function set(i, x, z, w, d, h, phase) {
    for (let v = i * 24; v < i * 24 + 24; v++) {
      attrs.aCenter.setXY(v, x, z);
      attrs.aSize.setXYZ(v, w, d, h);
      attrs.aPhase.setX(v, phase);
    }
    for (const a of Object.values(attrs)) a.needsUpdate = true;
  }
  return { lines, set };
}

// Generic city blocks. Unit geometry (y 0..1), real size in the instance matrix so
// the raycaster sees the real buildings; aPhase < 0 means the block never reprints.
function cityMaterial(uTime, uCore, oneShot, round = false) {
  return new THREE.ShaderMaterial({
    defines: { ...(oneShot ? { ONE_SHOT: 1 } : {}), ...(round ? { ROUND: 1 } : {}) },
    uniforms: { uTime, uCore, uRed: { value: RED }, ...fogUniforms() },
    vertexShader: /* glsl */ `
      attribute float aPhase; attribute float aSeed; attribute float aFlash;
      uniform float uTime;
      varying vec3 vWorld; varying vec3 vNormal; varying vec2 vUV; varying float vTop; varying float vBase;
      varying float vPrint; varying float vSeed; varying float vFlash; varying float vDepth;
      void main() {
        float g = 1.0, printing = 0.0;
        #ifdef ONE_SHOT
          g = smoothstep(0.0, ${RISE.toFixed(2)}, uTime - aPhase);
          printing = step(g, 0.995);
        #else
          if (aPhase >= 0.0) {
            float f = fract(uTime / ${LOOP.toFixed(1)} + aPhase);
            g = smoothstep(0.0, 0.22, f) * (1.0 - smoothstep(0.86, 1.0, f));
            printing = step(g, 0.985);
          }
        #endif
        g = max(g, 0.012);
        vec3 p = position;
        p.y *= g;
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vWorld = wp.xyz;
        vNormal = normal;
        vUV = position.xz;
        vTop = (modelMatrix * instanceMatrix * vec4(0.0, g, 0.0, 1.0)).y;
        vBase = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;
        vPrint = printing; vSeed = aSeed; vFlash = uTime - aFlash;
        vec4 mv = viewMatrix * wp;
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `${FOG_GLSL}
      uniform vec3 uRed; uniform vec3 uCore;
      varying vec3 vWorld; varying vec3 vNormal; varying vec2 vUV; varying float vTop; varying float vBase;
      varying float vPrint; varying float vSeed; varying float vFlash; varying float vDepth;
      void main() {
        vec3 L = uCore - vWorld;
        float dist = length(L);
        float ndl = max(dot(vNormal, L / dist), 0.0);
        float att = 1.0 / (1.0 + dist * dist * 0.0035);
        float y = vWorld.y - vBase;
        // a visitor clicked this block: light runs up it
        float fl = (vFlash >= 0.0 && vFlash < 1.6) ? 1.0 - vFlash / 1.6 : 0.0;
        float wave = smoothstep(0.0, 0.8, vBase + (vTop - vBase) * clamp(vFlash * 1.5, 0.0, 1.0) - vWorld.y) * fl;
        vec3 c;
        if (vNormal.y > 0.5) {
          c = mix(vec3(0.04, 0.024, 0.027), uRed * 1.2, max(vPrint * 0.8, fl * 0.7));
          #ifdef ROUND
            c += smoothstep(0.43, 0.49, length(vUV)) * uRed * 0.45;
          #else
            c += smoothstep(0.465, 0.5, max(abs(vUV.x), abs(vUV.y))) * uRed * 0.45;
          #endif
          c += uRed * ndl * att * 0.3;
        } else {
          #ifdef ROUND
            float u = 0.0;
            vec2 cell = vec2((atan(vUV.y, vUV.x) / 6.2832 + 0.5) * 9.0, y * 2.4);
          #else
            float u = abs(vNormal.x) > 0.5 ? vUV.y : vUV.x;
            vec2 cell = vec2((u + 0.5) * 3.0, y * 2.4);
          #endif
          vec2 id = floor(cell), f = fract(cell);
          float win = step(0.12, f.x) * step(f.x, 0.88) * step(0.4, f.y) * step(f.y, 0.64);
          float lit = max(step(0.62, hash(id + vSeed)), wave);
          float hot = max(step(0.9, hash(id + 3.7)), wave);
          vec3 col = mix(uRed * 0.85, vec3(1.0, 0.82, 0.76) * 0.95, hot);
          c = vec3(0.026, 0.015, 0.019) + win * lit * col * (1.0 + wave * 1.5);
          c += smoothstep(0.46, 0.5, abs(u)) * uRed * (0.32 + wave);
          c += uRed * ndl * att * 0.5 + vec3(1.0, 0.7, 0.65) * ndl * att * att * 0.12;
          c *= 0.5 + 0.5 * smoothstep(0.0, 2.2, vWorld.y);
          c += smoothstep(vTop - 0.4, vTop, vWorld.y) * vPrint * vec3(1.8, 1.3, 1.2);
        }
        gl_FragColor = vec4(applyFog(c, vDepth), 1.0);
      }`,
  });
}

// Landmark towers (projects, the contact mast). uPower is how far up the tower is
// lit: 0 shows only a red blueprint, 1 is fully powered. uGlow is hover/focus.
function landmarkMaterial({ uCore, center, h, w, sides, rot, seed, windows = 1 }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCore, uRed: { value: RED }, ...fogUniforms(),
      uCenter: { value: new THREE.Vector2(center.x, center.z) }, uH: { value: h }, uSides: { value: sides },
      uRot: { value: rot }, uSeed: { value: seed }, uPower: { value: 1 }, uGlow: { value: 0 }, uWindows: { value: windows }, uScale: { value: new THREE.Vector3(w, h, w) },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uScale;
      varying vec3 vWorld; varying vec3 vN; varying float vDepth;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vN = normalize(normal / uScale);
        vec4 mv = viewMatrix * wp;
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `${FOG_GLSL}
      uniform vec3 uRed; uniform vec3 uCore; uniform vec2 uCenter; uniform float uH; uniform float uSides; uniform float uRot;
      uniform float uSeed; uniform float uPower; uniform float uGlow; uniform float uWindows;
      varying vec3 vWorld; varying vec3 vN; varying float vDepth;
      void main() {
        vec2 rel = vWorld.xz - uCenter;
        float ang = atan(rel.x, rel.y);
        float y = vWorld.y;
        float level = uPower * (uH + 0.6);
        float lit = 1.0 - smoothstep(level - 0.06, level + 0.06, y);
        float front = (1.0 - smoothstep(0.0, 0.55, abs(y - level))) * step(0.002, uPower) * step(uPower, 0.996);
        float edge = 0.0;
        if (uSides > 0.5) {
          float seg = 6.2832 / uSides;
          float k = fract((ang - uRot) / seg);
          edge = 1.0 - smoothstep(0.035, 0.12, min(k, 1.0 - k) * seg * length(rel));
        }
        float fy = fract(y / 2.25);
        float floorLine = 1.0 - smoothstep(0.02, 0.06, min(fy, 1.0 - fy) * 2.25);
        vec3 L = uCore - vWorld;
        float dist = length(L);
        float ndl = max(dot(vN, L / dist), 0.0);
        float att = 1.0 / (1.0 + dist * dist * 0.0035);
        vec3 c;
        if (vN.y > 0.5) {
          vec3 dark = vec3(0.03, 0.018, 0.02) + uRed * 0.12;
          vec3 on = vec3(0.06, 0.03, 0.03) + uRed * (0.35 + ndl * att * 0.4);
          c = mix(dark, on, lit);
        } else {
          vec2 cell = vec2((ang / 6.2832 + 0.5) * 16.0, y / 0.45);
          vec2 id = floor(cell), f = fract(cell);
          float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.34, f.y) * step(f.y, 0.66) * uWindows;
          float on = step(0.42, hash(id + uSeed));
          vec3 winCol = mix(vec3(1.0, 0.5, 0.44), vec3(1.0, 0.86, 0.8), hash(id + 9.0));
          vec3 dark = vec3(0.022, 0.013, 0.016) + uRed * (edge * 0.42 + floorLine * 0.16);
          vec3 bright = vec3(0.03, 0.018, 0.022) + win * on * winCol * 1.1
                      + uRed * (edge * 1.0 + floorLine * 0.38) + uRed * ndl * att * 0.55;
          c = mix(dark, bright, lit);
          c += uGlow * (uRed * 0.3 + edge * vec3(1.0, 0.55, 0.5) * 0.9 + win * on * 0.35 + floorLine * uRed * 0.6);
          c *= 0.55 + 0.45 * smoothstep(0.0, 2.5, y);
        }
        c += front * vec3(1.9, 1.35, 1.25);
        gl_FragColor = vec4(applyFog(c, vDepth), 1.0);
      }`,
  });
}

function additive(color, opacity = 1) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
}

export function createScene(canvas, opts = {}) {
  let { width, height, pixelRatio = 1 } = opts;
  const {
    viewShift = 0.18, live = false, bloom = 1, landmarks: layout = [],
    dynamicShare = 0.22, sparkCount = 650, trafficShare = 1, sonar = true,
    calm = false,           // banner: only the story moves, the background holds still
  } = opts;
  const uCalm = { value: calm ? 1 : 0 };
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: !live, powerPreference: "high-performance" });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.background = FOG.clone();
  const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 900);
  const uTime = { value: 0 };
  const uCore = { value: new THREE.Vector3(0, CORE_Y, 0) };
  const glow = glowTexture();
  const rand = rng(2078);
  const corePos = new THREE.Vector3(0, CORE_Y, 0);
  const pickables = [];

  // ---- sky
  scene.add(new THREE.Mesh(
    new THREE.SphereGeometry(500, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vDir; void main() {
        float h = vDir.y;
        float glow = h < 0.0 ? 0.62 : mix(0.62, 1.0, smoothstep(0.0, 0.03, h)) * exp(-max(h - 0.03, 0.0) * 7.0);
        vec3 c = mix(vec3(0.016, 0.008, 0.011), vec3(${SKY.x}, ${SKY.y}, ${SKY.z}), glow);
        gl_FragColor = vec4(c, 1.0); }`,
    })
  ));

  // ---- ground: grid, optional sonar rings from the core, ripples
  const ripples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { uTime, uRed: { value: RED }, uRipples: { value: ripples }, uSonar: { value: sonar ? 1 : 0 }, ...fogUniforms() },
      vertexShader: `varying vec3 vWorld; varying float vDepth;
        void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; vec4 mv = viewMatrix * w; vDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `${FOG_GLSL}
        uniform float uTime; uniform vec3 uRed; uniform vec4 uRipples[${MAX_RIPPLES}]; uniform float uSonar;
        varying vec3 vWorld; varying float vDepth;
        void main() {
          vec2 p = vWorld.xz / 2.7;
          vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p);
          float line = 1.0 - min(min(g.x, g.y), 1.0);
          float d = length(vWorld.xz);
          float ring = 0.0;
          for (int i = 0; i < 2; i++) {
            float r = fract(uTime / ${LOOP.toFixed(1)} * 2.0 + float(i) * 0.5) * 48.0;
            ring += exp(-pow((d - r) * 0.8, 2.0)) * (1.0 - r / 48.0) * uSonar;
          }
          for (int i = 0; i < ${MAX_RIPPLES}; i++) {
            vec4 rp = uRipples[i];
            float age = uTime - rp.z;
            if (age > 0.0 && age < 2.4) {
              float dd = length(vWorld.xz - rp.xy);
              ring += exp(-pow((dd - age * 7.0) * 1.3, 2.0)) * (1.0 - age / 2.4) * 1.6;
            }
          }
          vec3 c = vec3(0.022, 0.011, 0.014) + uRed * line * 0.42 + uRed * ring * 0.85;
          c += uRed * 0.4 * exp(-d * 0.17);
          gl_FragColor = vec4(applyFog(c, vDepth), 1.0);
        }`,
    })
  );
  scene.add(ground);

  // ---- landmark positions (projects and the contact mast)
  const landmarks = layout.map((L) => {
    const a = THREE.MathUtils.degToRad(L.angle);
    return { ...L, w: L.w || 2.6, h: L.h || 11, center: new THREE.Vector3(Math.sin(a) * L.radius, 0, Math.cos(a) * L.radius) };
  });
  const byId = Object.fromEntries(landmarks.map((L) => [L.id, L]));

  // ---- generic city, kept clear of the landmarks
  const lots = [];
  for (let x = -32; x <= 32; x += 2.7) {
    for (let z = -32; z <= 32; z += 2.7) {
      const jx = x + (rand() - 0.5) * 0.8, jz = z + (rand() - 0.5) * 0.8;
      const d = Math.hypot(jx, jz);
      const skip = rand(), dyn = rand(), hr = rand(), hr2 = rand(), w = rand(), dp = rand(), ph = rand(), sd = rand(), shape = rand(), sp = rand();
      if (d < 6.2 || d > 33 || skip < 0.1) continue;
      if (landmarks.some((L) => Math.hypot(jx - L.center.x, jz - L.center.z) < L.w * 0.75 + 1.9)) continue;
      const ring = smooth(d, 7, 14);
      const l = {
        x: jx, z: jz, w: 1.3 + w * 0.8, dpt: 1.3 + dp * 0.8,
        h: 0.8 + hr * 2.0 * (0.5 + ring) + ring * hr2 ** 3 * 4.6,
        phase: dyn < dynamicShare ? ph : -1, seed: sd * 100,
      };
      l.round = l.phase < 0 && l.h > 3 && shape < 0.2;
      l.spire = l.phase < 0 && l.h > 4.6 && sp < 0.5 ? 1.2 + sp * 3.2 : 0;
      lots.push(l);
    }
  }
  const m = new THREE.Matrix4();
  const q0 = new THREE.Quaternion();
  const cityMeshes = [];
  function instanced(geo, list, mat, place) {
    const g = geo.clone();
    const mesh = new THREE.InstancedMesh(g, mat, Math.max(list.length, 1));
    mesh.count = list.length;
    const ph = new Float32Array(Math.max(list.length, 1)), sd = new Float32Array(Math.max(list.length, 1));
    const fl = new Float32Array(Math.max(list.length, 1)).fill(-100);
    list.forEach((l, i) => {
      const [pos, scale, phase] = place(l);
      m.compose(pos, q0, scale);
      mesh.setMatrixAt(i, m);
      ph[i] = phase; sd[i] = l.seed;
    });
    g.setAttribute("aPhase", new THREE.InstancedBufferAttribute(ph, 1));
    g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(sd, 1));
    g.setAttribute("aFlash", new THREE.InstancedBufferAttribute(fl, 1));
    mesh.frustumCulled = false;
    mesh.computeBoundingSphere();
    scene.add(mesh);
    cityMeshes.push(mesh);
    return mesh;
  }
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 24, 1).translate(0, 0.5, 0);
  instanced(box, lots.filter((l) => !l.round), cityMaterial(uTime, uCore, false),
    (l) => [new THREE.Vector3(l.x, 0, l.z), new THREE.Vector3(l.w, l.h, l.dpt), l.phase]);
  instanced(cyl, lots.filter((l) => l.round), cityMaterial(uTime, uCore, false, true),
    (l) => [new THREE.Vector3(l.x, 0, l.z), new THREE.Vector3(l.w, l.h, l.w), -1]);
  instanced(box, lots.filter((l) => l.spire), cityMaterial(uTime, uCore, false),
    (l) => [new THREE.Vector3(l.x, l.h, l.z), new THREE.Vector3(0.22, l.spire, 0.22), -1]);
  const printers = lots.filter((l) => l.phase >= 0);
  const plans = blueprints(printers.length, uTime, false);
  printers.forEach((l, i) => plans.set(i, l.x, l.z, l.w, l.dpt, l.h, l.phase));
  scene.add(plans.lines);

  // ---- beacons on the tallest roofs
  const tall = lots.filter((l) => l.phase < 0 && l.h > 4.6);
  const beaconGeo = new THREE.BufferGeometry();
  beaconGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tall.flatMap((l) => [l.x, l.h + l.spire + 0.2, l.z])), 3));
  beaconGeo.setAttribute("aSeed", new THREE.BufferAttribute(new Float32Array(tall.map(() => rand())), 1));
  const beacons = new THREE.Points(beaconGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime, uCalm, uScale: { value: height * pixelRatio } },
    vertexShader: `attribute float aSeed; uniform float uTime; uniform float uCalm; uniform float uScale; varying float vA;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vA = uCalm > 0.5 ? 0.35 : pow(0.5 + 0.5 * sin(uTime * ${((TAU / LOOP) * 4).toFixed(4)} + aSeed * 6.2832), 8.0);
        gl_PointSize = 3.2 * uScale / -mv.z * 0.16; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA; void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
      gl_FragColor = vec4(vec3(1.0, 0.25, 0.2) * 2.0, (1.0 - d * 2.0) * (0.25 + 0.75 * vA)); }`,
  }));
  beacons.frustumCulled = false;
  scene.add(beacons);

  // ---- landmark towers
  const SHAPES = {
    box: () => ({ geo: new THREE.BoxGeometry(1, 1, 1), sides: 4, rot: Math.PI / 4 }),
    taper: () => ({ geo: new THREE.CylinderGeometry(0.34, 0.6, 1, 4, 1).rotateY(Math.PI / 4), sides: 4, rot: Math.PI / 4 }),
    hex: () => ({ geo: new THREE.CylinderGeometry(0.47, 0.55, 1, 6, 1), sides: 6, rot: 0 }),
    round: () => ({ geo: new THREE.CylinderGeometry(0.5, 0.5, 1, 40, 1), sides: 0, rot: 0 }),
    mast: () => ({ geo: new THREE.CylinderGeometry(0.09, 0.22, 1, 6, 1), sides: 6, rot: 0 }),
  };
  for (const L of landmarks) {
    const kind = L.kind === "contact" ? "mast" : L.shape || "box";
    const { geo, sides, rot } = SHAPES[kind]();
    geo.translate(0, 0.5, 0);
    const mat = landmarkMaterial({ uCore, center: L.center, h: L.h, w: L.w, sides, rot, seed: rand() * 100, windows: L.kind === "contact" ? 0 : 1 });
    const body = new THREE.Mesh(geo, mat);
    body.scale.set(L.w, L.h, L.w);
    body.position.copy(L.center);
    body.userData.id = L.id;
    scene.add(body);
    pickables.push(body);
    const crown = new THREE.Mesh(new THREE.TorusGeometry(L.kind === "contact" ? 0.9 : L.w * 0.55, 0.05, 8, 64), additive(RED.clone().multiplyScalar(2.2)));
    crown.position.set(L.center.x, L.h + 0.9, L.center.z);
    scene.add(crown);
    const antenna = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.2, 0.08).translate(0, 1.1, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.02, 0.02) }));
    antenna.position.set(L.center.x, L.h, L.center.z);
    scene.add(antenna);
    const tip = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: HOT, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    tip.position.set(L.center.x, L.h + 2.25, L.center.z);
    tip.scale.setScalar(1.1);
    scene.add(tip);
    const base = new THREE.Mesh(new THREE.RingGeometry(L.w * 0.62, L.w * 0.78, 64).rotateX(-Math.PI / 2), additive(RED.clone().multiplyScalar(1.6), 0.4));
    base.position.set(L.center.x, 0.05, L.center.z);
    scene.add(base);
    const waves = L.kind === "contact"
      ? [0, 1, 2].map(() => { const r = new THREE.Mesh(new THREE.TorusGeometry(1, 0.035, 6, 64), additive(HOT.clone().multiplyScalar(1.8), 0)); r.position.set(L.center.x, L.h + 2.25, L.center.z); scene.add(r); return r; })
      : [];
    Object.assign(L, { body, mat, crown, tip, base, waves, anchor: new THREE.Vector3(L.center.x, L.h + 3.4, L.center.z) });
  }

  // ---- visitor towers (live page)
  const towerGeo = box.clone();
  const tPhase = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TOWERS).fill(-1e6), 1);
  const tSeed = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TOWERS), 1);
  const tFlash = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TOWERS).fill(-100), 1);
  towerGeo.setAttribute("aPhase", tPhase);
  towerGeo.setAttribute("aSeed", tSeed);
  towerGeo.setAttribute("aFlash", tFlash);
  const towers = new THREE.InstancedMesh(towerGeo, cityMaterial(uTime, uCore, true), MAX_TOWERS);
  towers.count = 0;
  towers.frustumCulled = false;
  scene.add(towers);
  const towerPlans = blueprints(MAX_TOWERS, uTime, true);
  scene.add(towerPlans.lines);
  const towerList = [];

  // ---- the AI core
  const core = new THREE.Group();
  core.position.copy(corePos);
  core.scale.setScalar(1.2);
  scene.add(core);
  const heart = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 16), new THREE.MeshBasicMaterial({ color: WHITE.clone().multiplyScalar(1.15) }));
  const shellA = crystal(new THREE.IcosahedronGeometry(2.3, 0), RED.clone().multiplyScalar(2.3), 0.22, 2.4);
  const shellB = crystal(new THREE.OctahedronGeometry(1.4, 0), SILVER.clone().multiplyScalar(1.2), 0.15, 1.6);
  const ringA = new THREE.Mesh(new THREE.TorusGeometry(3.3, 0.04, 8, 180), new THREE.MeshBasicMaterial({ color: SILVER.clone().multiplyScalar(1.7) }));
  const ringB = new THREE.Mesh(new THREE.TorusGeometry(4.15, 0.03, 8, 180), new THREE.MeshBasicMaterial({ color: RED.clone().multiplyScalar(2.6) }));
  core.add(heart, shellA, shellB, ringA, ringB);
  const sats = [0, 1, 2].map(() => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 8), new THREE.MeshBasicMaterial({ color: WHITE.clone().multiplyScalar(2.2) }));
    core.add(s);
    return s;
  });
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: HOT, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  halo.scale.setScalar(7);
  core.add(halo);
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(0.3, 1.3, CORE_Y, 28, 1, true).translate(0, -CORE_Y / 2, 0),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime, uCalm },
      vertexShader: `varying float vY; void main() { vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uTime; uniform float uCalm; varying float vY; void main() {
        float a = smoothstep(${(-CORE_Y).toFixed(1)}, 0.0, vY) * 0.32 + 0.06;
        a *= mix(0.65 + 0.35 * sin(vY * 3.0 - uTime * ${((TAU / LOOP) * 6).toFixed(4)}), 0.8, uCalm);
        gl_FragColor = vec4(1.0, 0.24, 0.18, a); }`,
    })
  );
  core.add(column);
  const corePick = new THREE.Mesh(new THREE.SphereGeometry(3.6, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
  corePick.position.copy(corePos);
  corePick.userData.id = "about";
  scene.add(corePick);
  pickables.push(corePick);

  // ---- the core's main beam (aimed by the host) with packets running along it
  const mainBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.1, 1, 12, 1, true).translate(0, 0.5, 0),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime, uAmount: { value: 0 }, uLen: { value: 1 } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uTime; uniform float uAmount; uniform float uLen; varying vec2 vUv; void main() {
        float flow = 0.6 + 0.4 * smoothstep(0.3, 0.9, fract(vUv.y * uLen / 1.6 - uTime * 2.5));
        gl_FragColor = vec4(vec3(1.0, 0.36, 0.28) * 2.2 * flow, uAmount); }`,
    })
  );
  mainBeam.visible = false;
  mainBeam.frustumCulled = false;
  scene.add(mainBeam);
  const beamPackets = Array.from({ length: 4 }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: WHITE, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    s.scale.setScalar(1.25);
    s.visible = false;
    scene.add(s);
    return s;
  });

  // ---- thin beams to ambient printing blocks and visitor towers
  const beamGeo = new THREE.BufferGeometry();
  beamGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_BEAMS * 6), 3));
  const beams = new THREE.LineSegments(beamGeo, new THREE.LineBasicMaterial({ color: HOT.clone().multiplyScalar(1.7), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  beams.frustumCulled = false;
  scene.add(beams);
  const tips = Array.from({ length: MAX_BEAMS }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: WHITE, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    s.scale.setScalar(1.7);
    s.visible = false;
    scene.add(s);
    return s;
  });

  // ---- data flowing in: three input nodes (the host names them), pipes and packets
  const inputs = [new THREE.Vector3(-10, 14.5, 9), new THREE.Vector3(-6, 17, -13), new THREE.Vector3(11.5, 15, -13)];
  const nodes = inputs.map((p, i) => {
    const mid = p.clone().lerp(corePos, 0.5).add(new THREE.Vector3(0, 2.5 + i * 0.8, 0));
    const curve = new THREE.CatmullRomCurve3([p, mid, corePos.clone()]);
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 90, 0.05, 8), new THREE.MeshBasicMaterial({ color: RED.clone().multiplyScalar(1.1), transparent: true, opacity: 0.6 })));
    const node = new THREE.Group();
    node.position.copy(p);
    node.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.5, 1.5, 1.5)), new THREE.LineBasicMaterial({ color: SILVER.clone().multiplyScalar(1.6) })));
    const inner = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), new THREE.MeshBasicMaterial({ color: RED.clone().multiplyScalar(2.4) }));
    node.add(inner);
    scene.add(node);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.6, 2.6), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.copy(p);
    hit.userData.id = "tools";
    scene.add(hit);
    pickables.push(hit);
    const packets = Array.from({ length: 4 }, () => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: WHITE, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      s.scale.setScalar(1.15);
      scene.add(s);
      return s;
    });
    return { curve, node, inner, packets, offset: i / 3, anchor: p.clone().add(new THREE.Vector3(0, 1.9, 0)) };
  });

  // ---- traffic: light trails circling the city
  const lanes = [
    { r: 13, y: 6.2, speed: 1, cars: Math.round(9 * trafficShare) },
    { r: 20, y: 9.4, speed: -1, cars: Math.round(11 * trafficShare) },
    { r: 27, y: 5.0, speed: 1, cars: Math.round(12 * trafficShare) },
  ];
  const TRAIL = 8;
  const trafficCount = Math.max(1, lanes.reduce((n, l) => n + l.cars * TRAIL, 0));
  const tr = { lane: new Float32Array(trafficCount * 3), phase: new Float32Array(trafficCount), trail: new Float32Array(trafficCount).fill(2) };
  let k = 0;
  for (const l of lanes) {
    for (let c = 0; c < l.cars; c++) {
      const ph = (c + rand() * 0.6) / l.cars;
      const lift = (rand() - 0.5) * 1.2;
      const rr = l.r + (rand() - 0.5) * 0.6;
      for (let s = 0; s < TRAIL; s++, k++) {
        tr.lane.set([rr, l.y + lift, l.speed], k * 3);
        tr.phase[k] = ph;
        tr.trail[k] = s / (TRAIL - 1);
      }
    }
  }
  const trafficGeo = new THREE.BufferGeometry();
  trafficGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(trafficCount * 3), 3));
  trafficGeo.setAttribute("aLane", new THREE.BufferAttribute(tr.lane, 3));
  trafficGeo.setAttribute("aPhase", new THREE.BufferAttribute(tr.phase, 1));
  trafficGeo.setAttribute("aTrail", new THREE.BufferAttribute(tr.trail, 1));
  const traffic = new THREE.Points(trafficGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime, uScale: { value: height * pixelRatio } },
    vertexShader: `attribute vec3 aLane; attribute float aPhase; attribute float aTrail; uniform float uTime; uniform float uScale; varying float vA; varying float vT;
      void main() {
        float a = aPhase * ${TAU.toFixed(5)} + uTime * ${(TAU / LOOP).toFixed(5)} * aLane.z - aTrail * 0.11 * sign(aLane.z);
        vec3 p = vec3(cos(a) * aLane.x, aLane.y, sin(a) * aLane.x);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vA = aTrail > 1.5 ? 0.0 : 1.0 - aTrail; vT = aTrail;
        gl_PointSize = (aTrail < 0.01 ? 2.8 : 1.8) * uScale / -mv.z * 0.16;
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA; varying float vT;
      void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5 || vA <= 0.0) discard;
        vec3 c = mix(vec3(1.0, 0.93, 0.9), vec3(1.0, 0.16, 0.1), smoothstep(0.0, 0.35, vT));
        gl_FragColor = vec4(c * 1.6, (1.0 - d * 2.0) * vA * vA); }`,
  }));
  traffic.frustumCulled = false;
  scene.add(traffic);

  // ---- sparks drifting up
  const N = Math.max(1, sparkCount);
  const pos = new Float32Array(N * 3), seeds = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const r = 5 + rand() * 32, a = rand() * TAU;
    pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = rand() * 24; pos[i * 3 + 2] = Math.sin(a) * r;
    seeds[i] = rand();
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  sparkGeo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
  const sparks = new THREE.Points(sparkGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime, uScale: { value: height * pixelRatio } },
    vertexShader: `attribute float aSeed; uniform float uTime; uniform float uScale; varying float vA; varying float vSeed;
      void main() {
        vec3 p = position;
        p.y = mod(p.y + uTime * ${(24 / LOOP).toFixed(4)}, 24.0);
        vSeed = aSeed;
        vA = smoothstep(0.0, 3.0, p.y) * (1.0 - smoothstep(17.0, 24.0, p.y));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (0.8 + aSeed * 1.5) * uScale / -mv.z * 0.11;
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uTime; varying float vA; varying float vSeed;
      void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
        float tw = 0.6 + 0.4 * sin(uTime * ${((TAU / LOOP) * 3).toFixed(4)} + vSeed * 40.0);
        vec3 c = mix(vec3(1.0, 0.18, 0.12), vec3(1.0, 0.9, 0.86), step(0.82, vSeed));
        gl_FragColor = vec4(c, (1.0 - d * 2.0) * vA * tw); }`,
  }));
  sparks.visible = sparkCount > 0;
  sparks.frustumCulled = false;
  scene.add(sparks);

  // ---- bloom
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(width, height), 0.75 * bloom, 0.42, 0.32));
  composer.addPass(new OutputPass());

  // ---- what the host controls
  const view = { ...OVERVIEW, shift: viewShift, shiftY: 0 };
  const state = {
    power: {},              // landmark id -> 0..1 (missing = 1)
    glow: {},               // id -> 0..1 hover/focus ("about" = core, "tools" = cubes)
    aim: null,              // THREE.Vector3 the core looks at
    aimAmount: 0,           // 0..1
    charge: 0,              // 0..1 the core winding up
    beam: { to: null, amount: 0 },
  };
  let viewW = width, viewH = height;

  function placeCamera() {
    const ce = Math.cos(view.elev);
    camera.position.set(view.tx + Math.sin(view.yaw) * ce * view.dist, view.ty + Math.sin(view.elev) * view.dist, view.tz + Math.cos(view.yaw) * ce * view.dist);
    camera.lookAt(view.tx, view.ty, view.tz);
    camera.setViewOffset(viewW, viewH, -viewW * view.shift, viewH * view.shiftY, viewW, viewH);
    camera.updateMatrixWorld();
  }

  const aimer = new THREE.Object3D();
  const qFree = new THREE.Quaternion(), qAim = new THREE.Quaternion(), eul = new THREE.Euler();
  const v = new THREE.Vector3(), v2 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

  function render(t) {
    const w = (TAU * t) / LOOP;
    uTime.value = t;
    const charge = state.charge;

    // core: free spin, blended toward aiming at state.aim
    core.position.y = CORE_Y + (calm ? 0 : Math.sin(w) * 0.25);
    uCore.value.copy(core.position);
    const jitter = charge * 0.5 * Math.sin(t * 19);
    shellA.rotation.set(0.35 * Math.sin(w) + jitter * 0.3, w + jitter, 0.2 * Math.cos(w));
    shellA.material.uniforms.uBoost.value = 1 + charge * 0.6 + (state.glow.about || 0) * 0.5;
    ringB.rotation.set(-Math.PI / 3.2, -w * 0.5 - jitter, Math.PI / 7);
    const aimOn = state.aim && state.aimAmount > 0.001;
    if (aimOn) {
      aimer.position.copy(core.position);
      aimer.lookAt(state.aim);
      qAim.copy(aimer.quaternion);
    }
    eul.set(Math.PI / 2.6, w, 0);
    qFree.setFromEuler(eul);
    ringA.quaternion.copy(qFree);
    if (aimOn) ringA.quaternion.slerp(qAim, state.aimAmount);
    eul.set(0.4 * Math.sin(2 * w), -2 * w, 0.3 * Math.cos(w));
    qFree.setFromEuler(eul);
    shellB.quaternion.copy(qFree);
    if (aimOn) {
      shellB.quaternion.slerp(qAim, state.aimAmount);
      v.copy(state.aim).sub(core.position).normalize().multiplyScalar(0.4 * state.aimAmount);
      heart.position.copy(v);
    } else heart.position.set(0, 0, 0);
    sats.forEach((s, i) => {
      const a = w * 2 + (i * TAU) / 3;
      s.position.set(Math.cos(a) * 3.3, Math.sin(a) * 1.2, Math.sin(a) * 3.3);
    });
    const beat = 0.5 + 0.5 * Math.sin(w * 4);
    heart.scale.setScalar(0.92 + beat * 0.16 + charge * 0.35);
    halo.scale.setScalar(7 * (1 + charge * 0.5 + (state.glow.about || 0) * 0.35));
    halo.material.opacity = 0.2 + (calm ? 0.08 : beat * 0.16) + charge * 0.3 + (state.glow.about || 0) * 0.2;

    // landmarks
    for (const L of landmarks) {
      const p = state.power[L.id] ?? 1;
      const g = state.glow[L.id] || 0;
      L.mat.uniforms.uPower.value = p;
      L.mat.uniforms.uGlow.value = g;
      const on = smooth(p, 0.85, 1);
      L.crown.material.opacity = 0.12 + on * 0.75 + g * 0.4;
      const wob = calm ? 0 : 1;
      L.crown.rotation.set(Math.PI / 2 + 0.18 * wob * Math.sin(w + L.center.x), 0.18 * wob * Math.cos(w + L.center.z), 0);
      L.crown.position.y = L.h + 0.9 + Math.sin(w * 2 + L.center.x) * 0.12 * wob;
      L.crown.scale.setScalar(1 + g * 0.18);
      L.tip.material.opacity = (calm ? 0.5 : 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(w * 4 + L.center.z), 6)) * (0.25 + on * 0.75);
      L.base.material.opacity = 0.18 + on * 0.32 + g * 0.5;
      L.waves.forEach((r, i) => {
        const f = fract(t / (LOOP / 4) + i / 3);
        r.scale.setScalar(0.4 + f * 3.4);
        r.rotation.x = Math.PI / 2;
        r.material.opacity = calm ? 0 : (1 - f) * (0.55 + g * 0.45) * (0.3 + on * 0.7);
      });
    }

    // tool nodes
    const tg = state.glow.tools || 0;
    for (const p of nodes) {
      p.node.rotation.set(w * 0.5, w + p.offset * TAU, 0);
      p.node.scale.setScalar(1 + tg * 0.25);
      p.inner.material.color.copy(RED).multiplyScalar(2.4 + tg * 2);
      p.packets.forEach((s, j) => {
        const u = fract(t / (LOOP / 4) + j / 4 + p.offset);
        s.position.copy(p.curve.getPointAt(u, v));
        s.material.opacity = Math.sin(u * Math.PI);
      });
    }

    // the main beam
    const b = state.beam;
    if (b.to && b.amount > 0.01) {
      const from = v2.copy(core.position);
      const dir = v.copy(b.to).sub(from);
      const len = dir.length();
      mainBeam.visible = true;
      mainBeam.position.copy(from);
      mainBeam.quaternion.setFromUnitVectors(up, dir.normalize());
      mainBeam.scale.set(1 + b.amount * 0.6, len, 1 + b.amount * 0.6);
      mainBeam.material.uniforms.uAmount.value = b.amount;
      mainBeam.material.uniforms.uLen.value = len;
      beamPackets.forEach((s, i) => {
        const u = fract(t * 1.1 + i / 4);
        s.visible = true;
        s.position.copy(from).addScaledVector(dir, u * len);
        s.material.opacity = Math.sin(u * Math.PI) * b.amount;
      });
    } else {
      mainBeam.visible = false;
      beamPackets.forEach((s) => (s.visible = false));
    }

    // thin beams to ambient printing blocks and visitor towers
    const arr = beamGeo.attributes.position.array;
    let n = 0;
    const beamTo = (x, top, z, seed) => {
      if (n >= MAX_BEAMS) return;
      arr.set([core.position.x, core.position.y, core.position.z, x, top, z], n * 6);
      tips[n].position.set(x, top, z);
      tips[n].visible = true;
      tips[n].material.opacity = 0.65 + 0.35 * Math.sin(w * 16 + seed);
      n++;
    };
    for (const l of printers) {
      if (fract(t / LOOP + l.phase) > 0.22) continue;
      const g = loopGrow(t, l.phase);
      if (g > 0.03 && g < 0.97) beamTo(l.x, l.h * g, l.z, l.seed);
    }
    for (const tw of towerList) {
      const g = smooth(t - tw.start, 0, RISE);
      if (g > 0 && g < 0.995) beamTo(tw.x, tw.h * g, tw.z, tw.seed);
    }
    for (let i = n; i < MAX_BEAMS; i++) tips[i].visible = false;
    beamGeo.attributes.position.needsUpdate = true;
    beamGeo.setDrawRange(0, n * 2);
    beams.material.opacity = 0.7 + 0.3 * Math.sin(w * 24);

    placeCamera();
    composer.render();
  }

  // ---- picking, labels and camera framing
  const raycaster = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const ndc = new THREE.Vector2();
  function pick(x, y) {
    ndc.set(x, y);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(pickables, false)[0];
    if (hit) return { kind: "landmark", id: hit.object.userData.id, point: hit.point };
    const city = raycaster.intersectObjects(cityMeshes, false)[0];
    if (city) return { kind: "building", mesh: city.object, instanceId: city.instanceId, point: city.point };
    const p = raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
    return p ? { kind: "ground", point: p } : null;
  }
  const pv = new THREE.Vector3();
  function project(p, out = {}) {
    pv.copy(p).project(camera);
    out.x = (pv.x * 0.5 + 0.5) * viewW;
    out.y = (-pv.y * 0.5 + 0.5) * viewH;
    out.visible = pv.z < 1 && pv.z > -1;
    return out;
  }
  function focusOf(id, { dist = 22, side = 0.42, elev = 0.17, avoid = true } = {}) {
    if (id === "about") return { tx: 0, ty: CORE_Y - 1.5, tz: 0, yaw: OVERVIEW.yaw + 0.3, elev: 0.1, dist: 30 };
    if (id === "tools") return { tx: -1.5, ty: 13.5, tz: -3, yaw: OVERVIEW.yaw - 0.15, elev: 0.16, dist: 36 };
    const L = byId[id];
    if (!L) return { ...OVERVIEW };
    const out = Math.atan2(L.center.x, L.center.z);
    const T = v.set(L.center.x, L.h * 0.55, L.center.z).lerp(v2.set(0, CORE_Y * 0.75, 0), 0.3);
    const clearance = (yaw) => {
      const cx = T.x + Math.sin(yaw) * Math.cos(elev) * dist, cz = T.z + Math.cos(yaw) * Math.cos(elev) * dist;
      let best = 1e9;
      for (const o of landmarks) if (o !== L) best = Math.min(best, Math.hypot(cx - o.center.x, cz - o.center.z));
      return best;
    };
    const yaw = !avoid || clearance(out + side) >= clearance(out - side) ? out + side : out - side;
    return { tx: T.x, ty: T.y, tz: T.z, yaw, elev, dist };
  }
  function anchorOf(id) {
    if (id === "about") return core.position.clone().add(new THREE.Vector3(0, 6.2, 0));
    if (id === "tools") return nodes[1].anchor.clone();
    return byId[id] ? byId[id].anchor.clone() : null;
  }
  function topOf(id) {
    const L = byId[id];
    return L ? new THREE.Vector3(L.center.x, L.h * (state.power[L.id] ?? 1), L.center.z) : core.position.clone();
  }

  let nextTower = 0, nextRipple = 0;
  function setRipple(i, x, z, t0) { ripples[i % MAX_RIPPLES].set(x, z, t0, 0); }
  function addRipple(x, z, t0) { setRipple(nextRipple, x, z, t0); nextRipple = (nextRipple + 1) % MAX_RIPPLES; }
  function flashBuilding(mesh, instanceId, t0) {
    const a = mesh.geometry.attributes.aFlash;
    a.setX(instanceId, t0);
    a.needsUpdate = true;
  }
  function buildAt(x, z, now) {
    const d = Math.hypot(x, z);
    if (d > 40) return false;
    addRipple(x, z, now);
    if (d < 5.5) return true;
    const i = nextTower;
    nextTower = (nextTower + 1) % MAX_TOWERS;
    const h = 4 + Math.random() * 3 + 4 * Math.exp(-((d - 11) ** 2) / 160);
    const w = 1.4 + Math.random() * 0.9, dp = 1.4 + Math.random() * 0.9;
    m.compose(new THREE.Vector3(x, 0, z), q0, new THREE.Vector3(w, h, dp));
    towers.setMatrixAt(i, m);
    towers.instanceMatrix.needsUpdate = true;
    tPhase.array[i] = now; tSeed.array[i] = Math.random() * 100;
    tPhase.needsUpdate = tSeed.needsUpdate = true;
    towers.count = Math.max(towers.count, i + 1);
    towerList[i] = { x, z, h, start: now, seed: tSeed.array[i] };
    towerPlans.set(i, x, z, w, dp, h, now);
    return true;
  }

  function resize(wd, ht) {
    viewW = wd; viewH = ht;
    renderer.setSize(wd, ht, false);
    composer.setSize(wd, ht);
    camera.aspect = wd / ht;
    camera.updateProjectionMatrix();
    for (const mtl of [traffic.material, beacons.material, sparks.material]) mtl.uniforms.uScale.value = ht * pixelRatio;
  }
  function setPixelRatio(pr) {
    pixelRatio = pr;
    renderer.setPixelRatio(pr);
    composer.setPixelRatio(pr);
    resize(viewW, viewH);
  }

  return {
    render, resize, setPixelRatio, view, state, camera, renderer,
    landmarks, nodes, pick, project, focusOf, anchorOf, topOf,
    setRipple, addRipple, flashBuilding, buildAt, corePosition: () => core.position.clone(),
  };
}
