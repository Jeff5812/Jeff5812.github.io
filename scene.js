// "Building from 2078": an AI core prints a red city while data flows into it.
// Everything that moves repeats every LOOP seconds, so the offline renderer can
// produce a seamless loop. The live page uses the same scene and adds drag to
// look around, scroll to zoom and click the ground to print a tower.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

export const LOOP = 8;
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
const MAX_TOWERS = 24;     // towers a visitor can print on the live page
const MAX_BEAMS = 28;
const MAX_RIPPLES = 4;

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

// A looping building rises fast, stands, then sinks, so part of the city keeps being rebuilt.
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
  }`;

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
    uniforms: { uColor: { value: color }, uFace: { value: face } },
    vertexShader: `attribute vec3 aBary; varying vec3 vBary; varying vec3 vN; varying vec3 vV;
      void main() { vBary = aBary; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uFace; varying vec3 vBary; varying vec3 vN; varying vec3 vV;
      void main() {
        vec3 a = smoothstep(vec3(0.0), fwidth(vBary) * ${width.toFixed(2)}, vBary);
        float edge = 1.0 - min(min(a.x, a.y), a.z);
        float fres = pow(1.0 - abs(dot(vN, vV)), 2.0);
        gl_FragColor = vec4(uColor * (edge + uFace * (0.2 + fres)), 1.0); }`,
  }));
}

// Blueprint outlines: the full shape of a tower appears as lines just before it is printed.
const BOX_EDGES = [
  [-1, 0, -1, 1, 0, -1], [1, 0, -1, 1, 0, 1], [1, 0, 1, -1, 0, 1], [-1, 0, 1, -1, 0, -1],
  [-1, 1, -1, 1, 1, -1], [1, 1, -1, 1, 1, 1], [1, 1, 1, -1, 1, 1], [-1, 1, 1, -1, 1, -1],
  [-1, 0, -1, -1, 1, -1], [1, 0, -1, 1, 1, -1], [1, 0, 1, 1, 1, 1], [-1, 0, 1, -1, 1, 1],
].flat();
function blueprints(count, uTime, oneShot) {
  const V = count * 24;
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

function cityMaterial(uTime, uCore, oneShot, round = false) {
  return new THREE.ShaderMaterial({
    defines: { ...(oneShot ? { ONE_SHOT: 1 } : {}), ...(round ? { ROUND: 1 } : {}) },
    uniforms: { uTime, uCore, uRed: { value: RED }, uFog: { value: FOG }, uHaze: { value: HAZE }, uFogDensity: { value: FOG_DENSITY } },
    vertexShader: /* glsl */ `
      attribute float aPhase; attribute float aHeight; attribute float aSeed;
      uniform float uTime;
      varying vec3 vLocal; varying vec3 vNormal; varying vec3 vWorld; varying float vH; varying float vPrint; varying float vSeed; varying float vDepth;
      void main() {
        #ifdef ONE_SHOT
          float g = smoothstep(0.0, ${RISE.toFixed(2)}, uTime - aPhase);
          float printing = step(g, 0.995);
        #else
          float g = 1.0, printing = 0.0;
          if (aPhase >= 0.0) {
            float f = fract(uTime / ${LOOP.toFixed(1)} + aPhase);
            g = smoothstep(0.0, 0.22, f) * (1.0 - smoothstep(0.86, 1.0, f));
            printing = step(g, 0.985);
          }
        #endif
        g = max(g, 0.012);
        vec3 p = position;
        p.y *= g * aHeight;
        vLocal = p; vNormal = normal; vH = g * aHeight; vPrint = printing; vSeed = aSeed;
        vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vWorld = wp.xyz;
        vec4 mv = viewMatrix * wp;
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `${FOG_GLSL}
      uniform vec3 uRed; uniform vec3 uCore;
      varying vec3 vLocal; varying vec3 vNormal; varying vec3 vWorld; varying float vH; varying float vPrint; varying float vSeed; varying float vDepth;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        vec3 c;
        vec3 L = uCore - vWorld;
        float dist = length(L);
        float ndl = max(dot(vNormal, L / dist), 0.0);
        float att = 1.0 / (1.0 + dist * dist * 0.0035);
        if (vNormal.y > 0.5) {
          c = mix(vec3(0.04, 0.024, 0.027), uRed * 1.2, vPrint * 0.8);
          #ifdef ROUND
            c += smoothstep(0.43, 0.49, length(vLocal.xz)) * uRed * 0.45;
          #else
            c += smoothstep(0.465, 0.5, max(abs(vLocal.x), abs(vLocal.z))) * uRed * 0.45;
          #endif
          c += uRed * ndl * att * 0.3;
        } else {
          #ifdef ROUND
            float u = 0.0;
            vec2 cell = vec2((atan(vLocal.z, vLocal.x) / 6.2832 + 0.5) * 9.0, vLocal.y * 2.4);
          #else
            float u = abs(vNormal.x) > 0.5 ? vLocal.z : vLocal.x;
            vec2 cell = vec2((u + 0.5) * 3.0, vLocal.y * 2.4);
          #endif
          vec2 id = floor(cell), f = fract(cell);
          float win = step(0.12, f.x) * step(f.x, 0.88) * step(0.4, f.y) * step(f.y, 0.64);
          float lit = step(0.62, hash(id + vSeed));
          float hot = step(0.9, hash(id + 3.7));
          vec3 col = mix(uRed * 0.85, vec3(1.0, 0.82, 0.76) * 0.95, hot);
          c = vec3(0.026, 0.015, 0.019) + win * lit * col;
          c += smoothstep(0.46, 0.5, abs(u)) * uRed * 0.32;
          c += uRed * ndl * att * 0.5 + vec3(1.0, 0.7, 0.65) * ndl * att * att * 0.12;
          c *= 0.5 + 0.5 * smoothstep(0.0, 2.2, vLocal.y);
          c += smoothstep(vH - 0.4, vH, vLocal.y) * vPrint * vec3(1.8, 1.3, 1.2);
        }
        gl_FragColor = vec4(applyFog(c, vDepth), 1.0);
      }`,
  });
}

export function createScene(canvas, { width, height, pixelRatio = 1, viewShift = 0.18, live = false, bloom = 1.0 } = {}) {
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

  // ---- sky: a red glow on the horizon, like the background of the profile picture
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

  // ---- ground: a red grid, sonar rings from the core, ripples where a visitor clicks
  const ripples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: { uTime, uRed: { value: RED }, uRipples: { value: ripples }, uFog: { value: FOG }, uHaze: { value: HAZE }, uFogDensity: { value: FOG_DENSITY } },
      vertexShader: `varying vec3 vWorld; varying float vDepth;
        void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; vec4 mv = viewMatrix * w; vDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `${FOG_GLSL}
        uniform float uTime; uniform vec3 uRed; uniform vec4 uRipples[${MAX_RIPPLES}];
        varying vec3 vWorld; varying float vDepth;
        void main() {
          vec2 p = vWorld.xz / 2.7;
          vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p);
          float line = 1.0 - min(min(g.x, g.y), 1.0);
          float d = length(vWorld.xz);
          float ring = 0.0;
          for (int i = 0; i < 2; i++) {
            float r = fract(uTime / ${LOOP.toFixed(1)} * 2.0 + float(i) * 0.5) * 48.0;
            ring += exp(-pow((d - r) * 0.8, 2.0)) * (1.0 - r / 48.0);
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

  // ---- the city: most towers stand, about a fifth are reprinted every loop
  const lots = [];
  for (let x = -32; x <= 32; x += 2.7) {
    for (let z = -32; z <= 32; z += 2.7) {
      const jx = x + (rand() - 0.5) * 0.8, jz = z + (rand() - 0.5) * 0.8;
      const d = Math.hypot(jx, jz);
      const skip = rand(), dyn = rand(), hr = rand(), hr2 = rand(), w = rand(), dp = rand(), ph = rand(), sd = rand(), shape = rand(), sp = rand();
      if (d < 6.2 || d > 33 || skip < 0.1) continue;
      const ring = smooth(d, 7, 14);
      lots.push({
        x: jx, z: jz, w: 1.3 + w * 0.8, dpt: 1.3 + dp * 0.8,
        h: 0.8 + hr * 2.2 * (0.5 + ring) + ring * hr2 ** 3 * 8.5,
        phase: dyn < 0.22 ? ph : -1, seed: sd * 100,
      });
      const l = lots[lots.length - 1];
      l.round = l.phase < 0 && l.h > 3 && shape < 0.2;
      l.spire = l.phase < 0 && l.h > 5.5 && sp < 0.55 ? 1.2 + sp * 4 : 0;
    }
  }
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const m = new THREE.Matrix4();
  const q0 = new THREE.Quaternion();
  function instanced(geo, list, mat, place) {
    const g = geo.clone();
    const mesh = new THREE.InstancedMesh(g, mat, list.length);
    const ph = new Float32Array(list.length), ht = new Float32Array(list.length), sd = new Float32Array(list.length);
    list.forEach((l, i) => {
      const [pos, scale, h, phase] = place(l);
      m.compose(pos, q0, scale);
      mesh.setMatrixAt(i, m);
      ph[i] = phase; ht[i] = h; sd[i] = l.seed;
    });
    g.setAttribute("aPhase", new THREE.InstancedBufferAttribute(ph, 1));
    g.setAttribute("aHeight", new THREE.InstancedBufferAttribute(ht, 1));
    g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(sd, 1));
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  }
  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 24, 1).translate(0, 0.5, 0);
  instanced(box, lots.filter((l) => !l.round), cityMaterial(uTime, uCore, false),
    (l) => [new THREE.Vector3(l.x, 0, l.z), new THREE.Vector3(l.w, 1, l.dpt), l.h, l.phase]);
  instanced(cyl, lots.filter((l) => l.round), cityMaterial(uTime, uCore, false, true),
    (l) => [new THREE.Vector3(l.x, 0, l.z), new THREE.Vector3(l.w, 1, l.w), l.h, -1]);
  instanced(box, lots.filter((l) => l.spire), cityMaterial(uTime, uCore, false),
    (l) => [new THREE.Vector3(l.x, l.h, l.z), new THREE.Vector3(0.22, 1, 0.22), l.spire, -1]);
  const printers = lots.filter((l) => l.phase >= 0);
  const plans = blueprints(printers.length, uTime, false);
  printers.forEach((l, i) => plans.set(i, l.x, l.z, l.w, l.dpt, l.h, l.phase));
  scene.add(plans.lines);
  const towerPlans = blueprints(MAX_TOWERS, uTime, true);
  scene.add(towerPlans.lines);

  // ---- beacons blinking on the tallest roofs
  const tall = lots.filter((l) => l.phase < 0 && l.h > 5.5);
  const beaconGeo = new THREE.BufferGeometry();
  beaconGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tall.flatMap((l) => [l.x, l.h + l.spire + 0.2, l.z])), 3));
  beaconGeo.setAttribute("aSeed", new THREE.BufferAttribute(new Float32Array(tall.map(() => rand())), 1));
  const beacons = new THREE.Points(beaconGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime, uScale: { value: height * pixelRatio } },
    vertexShader: `attribute float aSeed; uniform float uTime; uniform float uScale; varying float vA;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vA = pow(0.5 + 0.5 * sin(uTime * ${((TAU / LOOP) * 4).toFixed(4)} + aSeed * 6.2832), 8.0);
        gl_PointSize = 3.2 * uScale / -mv.z * 0.16; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA; void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
      gl_FragColor = vec4(vec3(1.0, 0.25, 0.2) * 2.0, (1.0 - d * 2.0) * (0.25 + 0.75 * vA)); }`,
  }));
  beacons.frustumCulled = false;
  scene.add(beacons);

  // ---- towers printed by visitors on the live page
  const towerGeo = box.clone();
  const tPhase = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TOWERS).fill(-1e6), 1);
  const tHeight = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TOWERS), 1);
  const tSeed = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TOWERS), 1);
  towerGeo.setAttribute("aPhase", tPhase);
  towerGeo.setAttribute("aHeight", tHeight);
  towerGeo.setAttribute("aSeed", tSeed);
  const towers = new THREE.InstancedMesh(towerGeo, cityMaterial(uTime, uCore, true), MAX_TOWERS);
  towers.count = 0;
  towers.frustumCulled = false;
  scene.add(towers);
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
      uniforms: { uTime },
      vertexShader: `varying float vY; void main() { vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uTime; varying float vY; void main() {
        float a = smoothstep(${(-CORE_Y).toFixed(1)}, 0.0, vY) * 0.32 + 0.06;
        a *= 0.65 + 0.35 * sin(vY * 3.0 - uTime * ${((TAU / LOOP) * 6).toFixed(4)});
        gl_FragColor = vec4(1.0, 0.24, 0.18, a); }`,
    })
  );
  core.add(column);

  // ---- beams from the core to every tower being printed
  const beamGeo = new THREE.BufferGeometry();
  beamGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_BEAMS * 6), 3));
  const beams = new THREE.LineSegments(beamGeo, new THREE.LineBasicMaterial({ color: HOT.clone().multiplyScalar(1.7), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  beams.frustumCulled = false;
  scene.add(beams);
  const tips = Array.from({ length: MAX_BEAMS }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: WHITE, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    s.scale.setScalar(1.7);
    scene.add(s);
    return s;
  });

  // ---- data flowing in: three input nodes, pipes and packets
  const inputs = [new THREE.Vector3(-10, 14.5, 9), new THREE.Vector3(-6, 17, -13), new THREE.Vector3(11.5, 15, -13)];
  const pipes = inputs.map((p, i) => {
    const mid = p.clone().lerp(corePos, 0.5).add(new THREE.Vector3(0, 2.5 + i * 0.8, 0));
    const curve = new THREE.CatmullRomCurve3([p, mid, corePos.clone()]);
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 90, 0.05, 8), new THREE.MeshBasicMaterial({ color: RED.clone().multiplyScalar(1.1), transparent: true, opacity: 0.6 })));
    const node = new THREE.Group();
    node.position.copy(p);
    node.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.5, 1.5, 1.5)), new THREE.LineBasicMaterial({ color: SILVER.clone().multiplyScalar(1.6) })));
    node.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), new THREE.MeshBasicMaterial({ color: RED.clone().multiplyScalar(2.4) })));
    scene.add(node);
    const packets = Array.from({ length: 4 }, () => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: WHITE, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      s.scale.setScalar(1.15);
      scene.add(s);
      return s;
    });
    return { curve, node, packets, offset: i / 3 };
  });

  // ---- traffic: light trails circling the city on three lanes
  const lanes = [
    { r: 13, y: 6.2, speed: 1, cars: 9 },
    { r: 20, y: 9.4, speed: -1, cars: 11 },
    { r: 27, y: 5.0, speed: 1, cars: 12 },
  ];
  const TRAIL = 8;
  const trafficCount = lanes.reduce((n, l) => n + l.cars * TRAIL, 0);
  const tr = { lane: new Float32Array(trafficCount * 3), phase: new Float32Array(trafficCount), trail: new Float32Array(trafficCount) };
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
        vA = 1.0 - aTrail; vT = aTrail;
        gl_PointSize = (aTrail < 0.01 ? 2.8 : 1.8) * uScale / -mv.z * 0.16;
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA; varying float vT;
      void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
        vec3 c = mix(vec3(1.0, 0.93, 0.9), vec3(1.0, 0.16, 0.1), smoothstep(0.0, 0.35, vT));
        gl_FragColor = vec4(c * 1.6, (1.0 - d * 2.0) * vA * vA); }`,
  }));
  traffic.frustumCulled = false;
  scene.add(traffic);

  // ---- sparks drifting up
  const N = 650;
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
  sparks.frustumCulled = false;
  scene.add(sparks);

  // ---- bloom for the neon
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.75 * bloom, 0.42, 0.32);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  // ---- camera (the live page adds drag, zoom and pointer sway through `view`)
  const view = { yaw: 0, pitch: 0, radius: 46, swayX: 0, swayY: 0, shift: viewShift };
  let viewW = width, viewH = height;

  function placeCamera(t) {
    const w = (TAU * t) / LOOP;
    const yaw = 0.62 + 0.3 * Math.sin(w) + view.yaw + view.swayX * 0.1;
    const camY = 16 + 1.2 * Math.sin(w + 1) + view.pitch + view.swayY * 1.6;
    camera.position.set(Math.sin(yaw) * view.radius, camY, Math.cos(yaw) * view.radius);
    camera.lookAt(0, 6.5, 0);
    camera.setViewOffset(viewW, viewH, -viewW * view.shift, 0, viewW, viewH);
  }

  const v = new THREE.Vector3();
  function render(t) {
    const w = (TAU * t) / LOOP;
    uTime.value = t;

    shellA.rotation.set(0.35 * Math.sin(w), w, 0.2 * Math.cos(w));
    shellB.rotation.set(0.4 * Math.sin(2 * w), -2 * w, 0.3 * Math.cos(w));
    ringA.rotation.set(Math.PI / 2.6, w, 0);
    ringB.rotation.set(-Math.PI / 3.2, -w * 0.5, Math.PI / 7);
    sats.forEach((s, i) => {
      const a = w * 2 + (i * TAU) / 3;
      s.position.set(Math.cos(a) * 3.3, Math.sin(a) * 1.2, Math.sin(a) * 3.3);
    });
    const beat = 0.5 + 0.5 * Math.sin(w * 4);
    heart.scale.setScalar(0.92 + beat * 0.16);
    halo.material.opacity = 0.2 + beat * 0.16;
    core.position.y = CORE_Y + Math.sin(w) * 0.25;
    uCore.value.copy(core.position);

    // beams to towers being printed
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

    for (const p of pipes) {
      p.node.rotation.set(w * 0.5, w + p.offset * TAU, 0);
      p.packets.forEach((s, j) => {
        const u = fract(t / (LOOP / 4) + j / 4 + p.offset);
        s.position.copy(p.curve.getPointAt(u, v));
        s.material.opacity = Math.sin(u * Math.PI);
      });
    }

    placeCamera(t);
    composer.render();
  }

  // A visitor clicked: print a tower where the pointer meets the ground.
  const raycaster = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let nextTower = 0, nextRipple = 0;
  function build(ndcX, ndcY, now) {
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const hit = raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
    if (!hit) return false;
    return buildAt(hit.x, hit.z, now);
  }

  function buildAt(x, z, now) {
    const d = Math.hypot(x, z);
    if (d > 40) return false;
    ripples[nextRipple].set(x, z, now, 0);
    nextRipple = (nextRipple + 1) % MAX_RIPPLES;
    if (d < 5.5) return true; // too close to the core: just the ripple
    const i = nextTower;
    nextTower = (nextTower + 1) % MAX_TOWERS;
    const h = 4 + Math.random() * 3 + 4 * Math.exp(-((d - 11) ** 2) / 160);
    const w = 1.4 + Math.random() * 0.9, dp = 1.4 + Math.random() * 0.9;
    m.compose(new THREE.Vector3(x, 0, z), q0, new THREE.Vector3(w, 1, dp));
    towers.setMatrixAt(i, m);
    towers.instanceMatrix.needsUpdate = true;
    tPhase.array[i] = now; tHeight.array[i] = h; tSeed.array[i] = Math.random() * 100;
    tPhase.needsUpdate = tHeight.needsUpdate = tSeed.needsUpdate = true;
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
    traffic.material.uniforms.uScale.value = ht * pixelRatio;
    beacons.material.uniforms.uScale.value = ht * pixelRatio;
    sparks.material.uniforms.uScale.value = ht * pixelRatio;
  }

  function setPixelRatio(pr) {
    pixelRatio = pr;
    renderer.setPixelRatio(pr);
    composer.setPixelRatio(pr);
    resize(viewW, viewH);
  }

  return { render, resize, setPixelRatio, build, buildAt, view, renderer, camera };
}
