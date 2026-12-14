import Hls from "/assets/vendor/hls.mjs";
import { FilesetResolver, FaceLandmarker } from "/vendor/vision_bundle.mjs";
import {
  WebGLRenderer,
  SRGBColorSpace,
  Scene,
  OrthographicCamera,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  BufferGeometry,
  BufferAttribute,
  DynamicDrawUsage,
  VideoTexture,
} from "/vendor/three.module.js";
import { FaceMeshFaceGeometry, FACES, UVS } from "/vendor/face/face.js";

const video = document.querySelector("#player");
const canvas = document.querySelector("#view");
const statusEl = document.querySelector("#status");

const wantWorker = new URLSearchParams(location.search).has("worker");
const renderer = new WebGLRenderer({ antialias: true, canvas, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
const scene = new Scene();
const camera = new OrthographicCamera(1, 1, 1, 1, -1000, 1000);

const MAX_FACES = 5;
const NUM_LANDMARKS = 468;
const RIGHT_EYE = [33, 133, 159, 145];
const LEFT_EYE = [263, 362, 386, 374];
const MOUTH_CORNERS = [61, 291];
const NOSE = [1, 4, 5, 195, 98, 327];
const NOSE_WINGS = [98, 327];
const RIGHT_BROW = [107, 66, 105, 63, 70];
const LEFT_BROW = [336, 296, 334, 293, 300];
const MOUTH_CENTER = NUM_LANDMARKS;
const BASE_COUNT = 468 + 1;

function boundaryLoops(indices) {
  const count = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      const a = indices[i + k];
      const b = indices[i + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const entry = count.get(key);
      if (entry) entry.n += 1;
      else count.set(key, { n: 1, a, b });
    }
  }
  const edges = [...count.values()].filter((e) => e.n === 1);
  const loops = [];
  const loopOf = new Map();
  for (const edge of edges) {
    let loop = loopOf.get(edge.a) || loopOf.get(edge.b);
    if (!loop) loops.push((loop = { vertices: new Set(), edges: [] }));
    loop.edges.push(edge);
    for (const v of [edge.a, edge.b]) {
      const other = loopOf.get(v);
      if (other && other !== loop) {
        loop.edges.push(...other.edges);
        for (const u of other.vertices) {
          loop.vertices.add(u);
          loopOf.set(u, loop);
        }
        loops.splice(loops.indexOf(other), 1);
      }
      loop.vertices.add(v);
      loopOf.set(v, loop);
    }
  }
  return loops.sort((a, b) => b.vertices.size - a.vertices.size);
}

const [outline, mouthHole] = boundaryLoops(FACES);
const baseFaces = [...FACES];
for (const { a, b } of mouthHole.edges) baseFaces.push(b, a, MOUTH_CENTER);
const mouthLoop = [...mouthHole.vertices];

const rings = new Array(BASE_COUNT).fill(Infinity);
const neighbours = Array.from({ length: BASE_COUNT }, () => new Set());
for (let i = 0; i < baseFaces.length; i += 3) {
  for (let k = 0; k < 3; k += 1) {
    const a = baseFaces[i + k];
    const b = baseFaces[i + ((k + 1) % 3)];
    neighbours[a].add(b);
    neighbours[b].add(a);
  }
}
const queue = [...outline.vertices];
for (const v of queue) rings[v] = 0;
for (let q = 0; q < queue.length; q += 1) {
  for (const n of neighbours[queue[q]]) {
    if (rings[n] === Infinity) {
      rings[n] = rings[queue[q]] + 1;
      queue.push(n);
    }
  }
}
const smoothstep = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const EDGE_RINGS = 3;
const baseEdge = rings.map((r) => smoothstep(r / EDGE_RINGS));

const DIVISIONS = 4;
const perTriangle = ((DIVISIONS + 1) * (DIVISIONS + 2)) / 2;
const vertexCount = (baseFaces.length / 3) * perTriangle;
const corners = new Uint16Array(vertexCount * 3);
const weights = new Float32Array(vertexCount * 3);
const edge = new Float32Array(vertexCount);
const indices = [];
const rowStart = [];
for (let i = 0, offset = 0; i <= DIVISIONS; i += 1) {
  rowStart.push(offset);
  offset += DIVISIONS + 1 - i;
}
for (let t = 0; t < baseFaces.length / 3; t += 1) {
  const first = t * perTriangle;
  const id = (i, j) => first + rowStart[i] + j;
  for (let i = 0; i <= DIVISIONS; i += 1) {
    for (let j = 0; j <= DIVISIONS - i; j += 1) {
      const v = id(i, j);
      const w = [i / DIVISIONS, j / DIVISIONS, (DIVISIONS - i - j) / DIVISIONS];
      edge[v] = 0;
      for (let k = 0; k < 3; k += 1) {
        corners[v * 3 + k] = baseFaces[t * 3 + k];
        weights[v * 3 + k] = w[k];
        edge[v] += w[k] * baseEdge[baseFaces[t * 3 + k]];
      }
      if (j < DIVISIONS - i) indices.push(v, id(i + 1, j), id(i, j + 1));
      if (j < DIVISIONS - i - 1)
        indices.push(id(i + 1, j), id(i + 1, j + 1), id(i, j + 1));
    }
  }
}

function pickBumps(count) {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const uvCenter = (ids) =>
    ids.reduce(
      (c, i) => [c[0] + UVS[i][0] / ids.length, c[1] + UVS[i][1] / ids.length],
      [0, 0],
    );
  const avoid = [
    [uvCenter(RIGHT_EYE), 0.11],
    [uvCenter(LEFT_EYE), 0.11],
    [uvCenter(MOUTH_CORNERS), 0.17],
    [UVS[1], 0.08],
    [UVS[6], 0.07],
    [uvCenter(RIGHT_BROW), 0.06],
    [uvCenter(LEFT_BROW), 0.06],
  ];
  const bumps = [];
  for (let attempt = 0; attempt < 5000 && bumps.length < count; attempt += 1) {
    const landmark = Math.floor(random() * NUM_LANDMARKS);
    if (rings[landmark] < 2) continue;
    const [u, v] = UVS[landmark];
    if (avoid.some(([[x, y], r]) => Math.hypot(u - x, v - y) < r)) continue;
    if (
      bumps.some(
        (b) =>
          Math.hypot(u - UVS[b.landmark][0], v - UVS[b.landmark][1]) < 0.065,
      )
    )
      continue;
    bumps.push({
      landmark,
      size: 0.22 + 0.18 * random(),
      phase: random() * Math.PI * 2,
      speed: 0.8 + random(),
    });
  }
  return bumps;
}
const bumps = pickBumps(22);

const background = new Mesh(
  new PlaneGeometry(1, 1),
  new MeshBasicMaterial({ depthWrite: false, side: DoubleSide }),
);
background.position.z = -999;
background.renderOrder = -1;
scene.add(background);

const faceBaseMaterial = new MeshBasicMaterial({
  vertexColors: true,
  side: DoubleSide,
});
const wireMaterial = new MeshBasicMaterial({
  color: 0xff2a8a,
  wireframe: true,
  depthTest: false,
});

function createRig() {
  const geometry = new BufferGeometry();
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3).fill(1);
  geometry.setAttribute(
    "position",
    new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage),
  );
  geometry.setAttribute(
    "uv",
    new BufferAttribute(uvs, 2).setUsage(DynamicDrawUsage),
  );
  geometry.setAttribute(
    "color",
    new BufferAttribute(colors, 3).setUsage(DynamicDrawUsage),
  );
  geometry.setIndex(indices);

  const mesh = new Mesh(geometry, faceBaseMaterial);
  const wire = new Mesh(geometry, wireMaterial);
  mesh.visible = false;
  wire.visible = false;
  scene.add(mesh, wire);

  return {
    geometry,
    mesh,
    wire,
    source: new FaceMeshFaceGeometry({ useVideoTexture: true }),
    active: false,
    talk: 0,
    bx: new Float32Array(BASE_COUNT),
    by: new Float32Array(BASE_COUNT),
    bz: new Float32Array(BASE_COUNT),
    bu: new Float32Array(BASE_COUNT),
    bv: new Float32Array(BASE_COUNT),
  };
}

const rigs = Array.from({ length: MAX_FACES }, createRig);

const shapes = {
  eyeSize: 0,
  eyeSpacing: 0,
  mouthSize: 0,
  noseSize: 0,
  noseHeight: 0,
  browHeight: 0,
  bumpiness: 0,
};
const presets = {
  none: [0, 0, 0, 0, 0, 0, 0],
  crtac: [0.85, -0.3, 0.2, -0.25, 0, 0.5, 0],
  zaba: [0.3, 0.35, 0.7, 0.4, -0.3, -0.4, 0.8],
  krompir: [0.15, 0.1, 0.55, 0.5, -0.5, -0.2, 0.9],
  van: [1, 0.2, -0.45, -0.4, 0.3, 0.6, 0],
};

let warpOn = false;
let wireOn = false;
function setMode(rawMode) {
  const mode = rawMode in presets ? rawMode : "none";
  const values = presets[mode];
  Object.keys(shapes).forEach((key, i) => {
    shapes[key] = values[i];
  });
  warpOn = mode !== "none";
  for (const b of document.querySelectorAll("[data-mode]")) {
    const on = b.dataset.mode === mode;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
  localStorage.setItem("informer-mode", mode);
}

for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => {
    setMode(button.dataset.mode);
    unlockSound();
  });
}
setMode(localStorage.getItem("informer-mode") ?? "none");

document.querySelector("#warp")?.addEventListener("click", (e) => {
  warpOn = !warpOn;
  e.currentTarget.classList.toggle("on", warpOn);
});
document.querySelector("#wire")?.addEventListener("click", (e) => {
  wireOn = !wireOn;
  e.currentTarget.classList.toggle("on", wireOn);
});

const animalEl = document.querySelector("#animal");
const brandBug = document.querySelector("#brand-bug");
const brandImg = document.querySelector("#brand-img");
const brandFaces = [
  "/assets/design/skalper-mark.png",
  "/assets/design/asim.png",
  "/assets/design/asame.png",
];
let brandIndex = 0;
let lastBrand = performance.now() - (10 * 60 * 1000 - 12000);

function maybeBrand() {
  if (performance.now() - lastBrand < 10 * 60 * 1000) return;
  lastBrand = performance.now();
  brandIndex = (brandIndex + 1) % brandFaces.length;
  brandImg.src = brandFaces[brandIndex];
  brandBug.classList.add("on");
  setTimeout(() => brandBug.classList.remove("on"), 4600);
}
const animalNames = {
  horse: "konj",
  horse2: "konj",
  horse3: "frktanje",
  monkey: "majmun",
  monkey2: "majmun",
  rooster: "petao",
};
const animalEmoji = {
  horse: "🐴",
  horse2: "🐴",
  horse3: "🐴",
  monkey: "🐒",
  monkey2: "🐒",
  rooster: "🐓",
};
let animalOn = true;
// Every load starts with sound; the toggle only affects the current session.
let soundOn = true;
let audioCtx = null;
const buffers = {};
let nextAnimal = 0;
const soundBtn = document.querySelector("#sound");
const animalsBtn = document.querySelector("#animals");

animalsBtn.classList.toggle("on", animalOn);
animalsBtn.setAttribute("aria-pressed", String(animalOn));
animalsBtn.addEventListener("click", () => {
  animalOn = !animalOn;
  animalsBtn.classList.toggle("on", animalOn);
  animalsBtn.setAttribute("aria-pressed", String(animalOn));
  localStorage.setItem("informer-animals", animalOn ? "1" : "0");
});

function paintSound() {
  const audible = soundOn && !video.muted;
  soundBtn.classList.toggle("on", audible);
  soundBtn.setAttribute("aria-pressed", String(audible));
  soundBtn.textContent = audible ? "🔊 zvuk" : "🔇 zvuk";
}

function initAudio() {
  if (audioCtx) return;
  audioCtx = new AudioContext();
  Promise.all(
    Object.keys(animalNames).map(async (name) => {
      const response = await fetch(`./sounds/${name}.m4a`);
      buffers[name] = await audioCtx.decodeAudioData(
        await response.arrayBuffer(),
      );
    }),
  ).then(() => {
    nextAnimal = performance.now() + 1200;
  });
}

// Browsers only allow audio after a real user gesture (tap, click, key).
// These are the events that count as one; listen until unmuting succeeds.
const gestureEvents = ["pointerup", "touchend", "click", "keydown"];
function onGesture() {
  unlockSound();
}
function listenForGesture() {
  for (const type of gestureEvents) {
    document.addEventListener(type, onGesture, { capture: true });
  }
}
function stopListening() {
  for (const type of gestureEvents) {
    document.removeEventListener(type, onGesture, { capture: true });
  }
}

async function unlockSound() {
  if (!soundOn) return false;
  initAudio();
  audioCtx.resume().catch(() => {});
  if (!video.muted && !video.paused) {
    stopListening();
    paintSound();
    return true;
  }
  video.muted = false;
  try {
    await video.play();
  } catch {
    video.muted = true;
    video.play().catch(() => {});
    paintSound();
    return false;
  }
  stopListening();
  paintSound();
  return true;
}

soundBtn.addEventListener("click", () => {
  if (soundOn && !video.muted) {
    soundOn = false;
    video.muted = true;
    paintSound();
  } else {
    soundOn = true;
    unlockSound();
  }
});

function playAnimal(name) {
  if (!audioCtx || !buffers[name]) return;
  const source = audioCtx.createBufferSource();
  const gain = audioCtx.createGain();
  source.buffer = buffers[name];
  source.playbackRate.value = 0.86 + Math.random() * 0.3;
  gain.gain.value = 0.55 + Math.random() * 0.2;
  source.connect(gain).connect(audioCtx.destination);
  source.start();
  animalEl.textContent = `${animalEmoji[name]} ${animalNames[name]}`;
  animalEl.classList.add("on");
  setTimeout(() => animalEl.classList.remove("on"), 1100);
  if (!video.muted) {
    video.volume = 0.45;
    setTimeout(() => {
      video.volume = 1;
    }, 600);
  }
}

function maybeAnimal() {
  const now = performance.now();
  if (!animalOn || !soundOn || !audioCtx || now < nextAnimal) return;
  const roll = Math.random();
  const name =
    roll < 0.25
      ? "horse"
      : roll < 0.4
        ? "horse2"
        : roll < 0.55
          ? "horse3"
          : roll < 0.75
            ? "monkey"
            : roll < 0.9
              ? "monkey2"
              : "rooster";
  playAnimal(name);
  nextAnimal = now + 8000 + Math.random() * 9000;
}

window.__playAnimal = playAnimal;
window.__unlockAudio = unlockSound;
window.__sounds = () => Object.keys(buffers);
window.__animalDebug = () => ({
  animalOn,
  hasCtx: Boolean(audioCtx),
  state: audioCtx?.state,
  next: Math.round(nextAnimal - performance.now()),
});

const centerOf = (rig, ids) =>
  ids.reduce(
    (c, i) => ({
      x: c.x + rig.bx[i] / ids.length,
      y: c.y + rig.by[i] / ids.length,
    }),
    {
      x: 0,
      y: 0,
    },
  );
const distance = (rig, a, b) =>
  Math.hypot(rig.bx[a] - rig.bx[b], rig.by[a] - rig.by[b]);
const falloff = (x) => (x >= 1 ? 0 : (1 - x * x) * (1 - x * x));
const falloffSlope = (x) => (x >= 1 ? 0 : -4 * x * (1 - x * x));
const LIGHT = { x: -0.6, y: 0.8 };
const SHADING = 0.35;

function readBase(rig) {
  const p = rig.source.positions;
  const t = rig.source.uvs;
  rig.bx[MOUTH_CENTER] = rig.by[MOUTH_CENTER] = rig.bz[MOUTH_CENTER] = 0;
  rig.bu[MOUTH_CENTER] = rig.bv[MOUTH_CENTER] = 0;
  for (let j = 0; j < NUM_LANDMARKS; j += 1) {
    rig.bx[j] = p[j * 3];
    rig.by[j] = p[j * 3 + 1];
    rig.bz[j] = p[j * 3 + 2];
    rig.bu[j] = t[j * 2];
    rig.bv[j] = t[j * 2 + 1];
  }
  for (const j of mouthLoop) {
    rig.bx[MOUTH_CENTER] += rig.bx[j] / mouthLoop.length;
    rig.by[MOUTH_CENTER] += rig.by[j] / mouthLoop.length;
    rig.bz[MOUTH_CENTER] += rig.bz[j] / mouthLoop.length;
    rig.bu[MOUTH_CENTER] += rig.bu[j] / mouthLoop.length;
    rig.bv[MOUTH_CENTER] += rig.bv[j] / mouthLoop.length;
  }
}

function buildEffects(rig, time) {
  const eyes = [RIGHT_EYE, LEFT_EYE].map((ids, i) => {
    const iris = i === 0 ? rig.source.rightIris : rig.source.leftIris;
    return rig.source.hasIrises
      ? { x: iris.position.x, y: iris.position.y }
      : centerOf(rig, ids);
  });
  const eyeWidth = (distance(rig, 33, 133) + distance(rig, 263, 362)) / 2;
  const mid = {
    x: (eyes[0].x + eyes[1].x) / 2,
    y: (eyes[0].y + eyes[1].y) / 2,
  };
  const mouth = centerOf(rig, [...MOUTH_CORNERS, 13, 14]);
  const mouthWidth = distance(rig, ...MOUTH_CORNERS);

  const magnify = [];
  const move = [];
  for (const eye of eyes) {
    magnify.push({
      ...eye,
      radius: eyeWidth * 1.1,
      scale: shapes.eyeSize,
      bump: false,
    });
    move.push({
      ...eye,
      radius: eyeWidth * 1.7,
      dx: (eye.x - mid.x) * shapes.eyeSpacing,
      dy: (eye.y - mid.y) * shapes.eyeSpacing,
    });
  }
  magnify.push({
    ...mouth,
    radius: mouthWidth,
    scale: shapes.mouthSize,
    bump: false,
  });

  const faceHeight = distance(rig, 152, 10);
  const up = {
    x: (rig.bx[10] - rig.bx[152]) / faceHeight,
    y: (rig.by[10] - rig.by[152]) / faceHeight,
  };
  const nose = centerOf(rig, NOSE);
  const noseWidth = distance(rig, ...NOSE_WINGS);
  magnify.push({
    ...nose,
    radius: noseWidth * 1.3,
    scale: shapes.noseSize,
    bump: false,
  });
  const noseShift = shapes.noseHeight * noseWidth * 0.6;
  move.push({
    ...nose,
    radius: noseWidth * 1.6,
    dx: up.x * noseShift,
    dy: up.y * noseShift,
  });

  const browShift = shapes.browHeight * eyeWidth * 0.45;
  for (const ids of [RIGHT_BROW, LEFT_BROW]) {
    const brow = centerOf(rig, ids);
    move.push({
      ...brow,
      radius: distance(rig, ids[0], ids[4]) * 0.9,
      dx: up.x * browShift,
      dy: up.y * browShift,
    });
  }
  if (shapes.bumpiness > 0) {
    for (const b of bumps) {
      const wobble = 0.65 + 0.35 * Math.sin(time * b.speed + b.phase);
      magnify.push({
        x: rig.bx[b.landmark],
        y: rig.by[b.landmark],
        radius: eyeWidth * b.size,
        scale: 0.5 * shapes.bumpiness * wobble,
        bump: true,
      });
    }
  }
  return { magnify, move };
}

function warpRig(rig, time) {
  readBase(rig);
  const { magnify, move } = buildEffects(rig, time);
  const positions = rig.geometry.getAttribute("position").array;
  const uvs = rig.geometry.getAttribute("uv").array;
  const colors = rig.geometry.getAttribute("color").array;

  for (let v = 0; v < vertexCount; v += 1) {
    let x = 0;
    let y = 0;
    let z = 0;
    let u = 0;
    let t = 0;
    for (let k = 0; k < 3; k += 1) {
      const c = corners[v * 3 + k];
      const w = weights[v * 3 + k];
      x += w * rig.bx[c];
      y += w * rig.by[c];
      z += w * rig.bz[c];
      u += w * rig.bu[c];
      t += w * rig.bv[c];
    }
    let dx = 0;
    let dy = 0;
    let light = 0;
    for (const m of magnify) {
      const ox = x - m.x;
      const oy = y - m.y;
      const r = Math.hypot(ox, oy) / m.radius;
      if (r >= 1) continue;
      const f = falloff(r) * m.scale;
      dx += ox * f;
      dy += oy * f;
      if (m.bump && r > 0) {
        light -=
          SHADING *
          m.scale *
          falloffSlope(r) *
          ((ox * LIGHT.x + oy * LIGHT.y) / (r * m.radius));
      }
    }
    for (const m of move) {
      const r = Math.hypot(x - m.x, y - m.y) / m.radius;
      if (r >= 1) continue;
      const f = falloff(r);
      dx += m.dx * f;
      dy += m.dy * f;
    }
    const e = edge[v];
    positions[v * 3] = x + dx * e;
    positions[v * 3 + 1] = y + dy * e;
    positions[v * 3 + 2] = z;
    uvs[v * 2] = u;
    uvs[v * 2 + 1] = t;
    const shade = Math.pow(1 + Math.min(Math.max(light, -0.12), 0.3) * e, 2.2);
    colors[v * 3] = shade;
    colors[v * 3 + 1] = shade;
    colors[v * 3 + 2] = shade;
  }
  for (const name of ["position", "uv", "color"]) {
    rig.geometry.getAttribute(name).needsUpdate = true;
  }
  rig.geometry.computeBoundingSphere();
}

let width = 0;
let height = 0;
let lastMs = 0;
let lastDebug = "";
let fps = 0;
let frames = 0;
let fpsTime = performance.now();

function fit() {
  const rect = canvas.getBoundingClientRect();
  renderer.setSize(rect.width, rect.height, false);
}
new ResizeObserver(fit).observe(canvas);
fit();

function syncSize() {
  if (
    video.videoWidth &&
    (width !== video.videoWidth || height !== video.videoHeight)
  ) {
    width = video.videoWidth;
    height = video.videoHeight;
    camera.left = -0.5 * width;
    camera.right = 0.5 * width;
    camera.top = 0.5 * height;
    camera.bottom = -0.5 * height;
    camera.updateProjectionMatrix();
    for (const rig of rigs) rig.source.setSize(width, height);
    background.scale.set(width, height, 1);
  }
}

async function startPlayer() {
  const direct = new URLSearchParams(location.search).get("video");
  if (direct) {
    video.loop = true;
    video.src = direct;
    video.play().catch(() => {});
    return;
  }
  const src = video.dataset.src;
  if (Hls.isSupported()) {
    const hls = new Hls({ enableWorker: true });
    hls.loadSource(src);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
  } else {
    video.src = src;
    video.play().catch(() => {});
  }
}

async function main() {
  await startPlayer();

  statusEl.textContent = "ucitavam model…";
  let worker = null;
  let workerReady = false;
  let workerPending = false;

  if (wantWorker) {
    worker = new Worker(new URL("./worker.js", import.meta.url), {
      type: "module",
    });
    workerReady = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 6000);
      worker.addEventListener("message", (event) => {
        if (event.data.type === "ready") {
          clearTimeout(timer);
          resolve(true);
        }
        if (event.data.type === "error") {
          clearTimeout(timer);
          resolve(false);
        }
      });
      worker.addEventListener("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
      worker.postMessage({ type: "init" });
    });
  }

  const vision = await FilesetResolver.forVisionTasks("/vendor/wasm");
  const landmarker = workerReady
    ? null
    : await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: "/models/face_landmarker.task",
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numFaces: MAX_FACES,
        minFaceDetectionConfidence: 0.42,
        minFacePresenceConfidence: 0.42,
        minTrackingConfidence: 0.42,
        outputFaceBlendshapes: true,
      });
  const tileLandmarker = await FaceLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: "/models/face_landmarker.task",
      delegate: "CPU",
    },
    runningMode: "IMAGE",
    numFaces: 3,
    minFaceDetectionConfidence: 0.14,
  });
  window.__landmarker = landmarker;
  window.__tiles = tileLandmarker;
  let lastTime = -1;
  let lastDetect = 0;
  let lastTile = 0;
  const tileCanvas = document.createElement("canvas");
  const tileCtx = tileCanvas.getContext("2d", { willReadFrequently: true });

  window.__tileFaces = () => tileFaces(performance.now() + 2000);
  function tileFaces(now) {
    if (now - lastTile < 500 || !width || !height) return [];
    lastTile = now;
    const faces = [];
    const tileWidth = 0.3;
    for (let t = 0; t < 5; t += 1) {
      const fw = tileWidth;
      const fx = (1 - fw) * (t / 4);
      const sx = fx * width;
      const sw = fw * width;
      tileCanvas.width = 560;
      tileCanvas.height = Math.round((560 * height) / sw);
      tileCtx.drawImage(
        video,
        sx,
        0,
        sw,
        height,
        0,
        0,
        tileCanvas.width,
        tileCanvas.height,
      );
      const result = tileLandmarker.detect(tileCanvas);
      for (const landmarks of result.faceLandmarks ?? []) {
        faces.push(
          landmarks.map((point) => ({
            x: fx + point.x * fw,
            y: point.y,
            z: point.z,
          })),
        );
      }
    }
    return faces;
  }

  const videoTexture = new VideoTexture(video);
  videoTexture.colorSpace = SRGBColorSpace;
  background.material.map = videoTexture;
  faceBaseMaterial.map = videoTexture;

  function applyEntries(entries, fromTiles) {
    const faces = entries
      .map(({ landmarks, shapes }) => {
        const left = landmarks[33];
        const right = landmarks[263];
        // Blendshapes are unavailable on tile passes; estimate openness from lips.
        const upper = landmarks[13];
        const lower = landmarks[14];
        const mouth = Math.hypot(
          landmarks[61].x - landmarks[291].x,
          landmarks[61].y - landmarks[291].y,
        );
        const open =
          Math.hypot(upper.x - lower.x, upper.y - lower.y) /
          Math.max(0.001, mouth);
        const jaw = fromTiles
          ? Math.min(1, open * 3)
          : (shapes?.find((c) => c.categoryName === "jawOpen")?.score ?? 0);
        return {
          landmarks,
          jaw,
          span: Math.hypot(left.x - right.x, left.y - right.y),
        };
      })
      .sort((a, b) => b.span - a.span);

    const unique = [];
    for (const face of faces) {
      const centre = face.landmarks[1];
      if (
        unique.some(
          (u) =>
            Math.hypot(
              u.landmarks[1].x - centre.x,
              u.landmarks[1].y - centre.y,
            ) < 0.045,
        )
      ) {
        continue;
      }
      unique.push(face);
      if (unique.length >= MAX_FACES) break;
    }

    lastDebug = `${unique.length} detektovano${fromTiles ? " (tiles)" : ""}`;
    if (unique.length) window.__lastFaceAt = performance.now();
    const hold = performance.now() - (window.__lastFaceAt ?? 0) < 1300;
    rigs.forEach((rig, i) => {
      const face = unique[i];
      if (face) {
        rig.active = true;
        rig.talk = face.jaw ?? 0;
        rig.source.update(face.landmarks, false);
      } else if (!hold) {
        rig.active = false;
        rig.talk = 0;
      }
    });
  }

  if (worker) {
    worker.addEventListener("message", (event) => {
      if (event.data.type !== "result") return;
      workerPending = false;
      lastMs = event.data.inferenceMs;
      let entries = (event.data.faces ?? []).map((face) => ({
        landmarks: face.landmarks,
        shapes: face.blendshapes,
      }));
      let fromTiles = false;
      if (entries.length === 0) {
        entries = tileFaces(performance.now()).map((landmarks) => ({
          landmarks,
          shapes: null,
        }));
        fromTiles = true;
      }
      applyEntries(entries, fromTiles);
    });
  }

  const detect = () => {
    if (
      video.readyState >= 2 &&
      video.currentTime !== lastTime &&
      performance.now() - lastDetect > 55
    ) {
      lastTime = video.currentTime;
      lastDetect = performance.now();

      try {
        if (workerReady) {
          if (!workerPending) {
            workerPending = true;
            createImageBitmap(video)
              .then((bitmap) =>
                worker.postMessage({ type: "frame", bitmap }, [bitmap]),
              )
              .catch(() => {
                workerPending = false;
              });
          }
        } else {
          const started = performance.now();
          const result = landmarker.detectForVideo(video, performance.now());
          let entries = (result.faceLandmarks ?? []).map((landmarks, i) => ({
            landmarks,
            shapes: result.faceBlendshapes?.[i]?.categories ?? null,
          }));
          let fromTiles = false;
          if (entries.length === 0) {
            entries = tileFaces(performance.now()).map((landmarks) => ({
              landmarks,
              shapes: null,
            }));
            fromTiles = true;
          }
          lastMs = performance.now() - started;
          applyEntries(entries, fromTiles);
        }
      } catch (error) {
        lastDebug = `greska: ${error.message}`;
      }
    }
    requestAnimationFrame(detect);
  };
  detect();

  const render = () => {
    syncSize();
    for (const rig of rigs) {
      if (rig.active && warpOn) warpRig(rig, performance.now() / 1000);
      rig.mesh.visible = rig.active && warpOn;
      rig.wire.visible = rig.active && wireOn;
    }
    renderer.render(scene, camera);

    frames += 1;
    const now = performance.now();
    if (now - fpsTime > 700) {
      const active = rigs.filter((r) => r.active).length;
      fps = Math.round((frames * 1000) / (now - fpsTime));
      frames = 0;
      fpsTime = now;
      statusEl.textContent = `${active ? `${active} lica` : "nema lica"} · ${fps} fps · detekcija ${Math.round(lastMs)} ms${lastDebug && !active ? ` · ${lastDebug}` : ""}`;
      maybeAnimal();
      maybeBrand();
      statusEl.classList.toggle("err", !active);
    }
    requestAnimationFrame(render);
  };
  render();

  // Fullscreen the whole stage so effects and overlays stay. iPhone has no
  // element fullscreen, so it falls back to a fixed full-viewport stage.
  const stage = document.querySelector("#stage");
  const fsBtn = document.querySelector("#fs");
  const coarse = matchMedia("(pointer: coarse)").matches;
  const fsElement = () =>
    document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
  const paintFs = () => {
    const on = fsElement() === stage || stage.classList.contains("pseudo-fs");
    stage.classList.toggle("is-fs", on);
    document.documentElement.classList.toggle("fs-lock", on);
    const label = on ? "Izađi iz celog ekrana" : "Ceo ekran";
    fsBtn.setAttribute("aria-label", label);
    fsBtn.title = `${label} (F)`;
  };
  const enterFs = async () => {
    try {
      if (stage.requestFullscreen) {
        await stage.requestFullscreen({ navigationUI: "hide" });
      } else if (stage.webkitRequestFullscreen) {
        stage.webkitRequestFullscreen();
      } else {
        throw new Error("no element fullscreen");
      }
      if (coarse) screen.orientation?.lock?.("landscape").catch(() => {});
    } catch {
      stage.classList.add("pseudo-fs");
    }
    paintFs();
  };
  const exitFs = () => {
    if (stage.classList.contains("pseudo-fs")) {
      stage.classList.remove("pseudo-fs");
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.webkitExitFullscreen?.();
    }
    try {
      screen.orientation?.unlock?.();
    } catch {}
    paintFs();
  };
  const toggleFs = () =>
    stage.classList.contains("is-fs") ? exitFs() : enterFs();
  fsBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleFs();
  });
  stage.addEventListener("dblclick", (event) => {
    if (!event.target.closest("button")) toggleFs();
  });
  document.addEventListener("fullscreenchange", paintFs);
  document.addEventListener("webkitfullscreenchange", paintFs);
  addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      return;
    if (event.key === "Escape" && stage.classList.contains("pseudo-fs")) {
      exitFs();
    } else if (event.key === "f" || event.key === "F") {
      toggleFs();
    }
  });

  const hideBtn = document.querySelector("#hide");
  hideBtn.addEventListener("click", () => {
    const hidden = document.body.classList.toggle("hide-ui");
    hideBtn.classList.toggle("on", hidden);
    hideBtn.setAttribute("aria-pressed", String(hidden));
  });

  // Try with sound first; if the browser refuses, play muted and switch
  // sound on at the first gesture anywhere. No overlay either way.
  video.muted = false;
  paintSound();
  listenForGesture();
  video
    .play()
    .then(() => {
      initAudio();
      if (audioCtx.state === "running") stopListening();
    })
    .catch(() => {
      video.muted = true;
      paintSound();
      video.play().catch(() => {});
    });

  const modeKeys = Object.keys(presets);
  addEventListener("keydown", (event) => {
    if (!event.shiftKey) return;
    const index = Number(event.key) - 1;
    const mode = modeKeys[index];
    if (mode) setMode(mode);
  });
}

main().catch((error) => {
  statusEl.textContent = `greška: ${error.message}`;
  statusEl.classList.add("err");
});
