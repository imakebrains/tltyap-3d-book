// TLTYAP 3D book: the coffee-desk set (Cycles lighting baked into lightmaps) + a live paperback you can open.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import CONFIG from "../config.js";
import { Book, BOOK, BACK_LINK_UV } from "./book.js";
import { FinishShader } from "./finish.js";
import { makeSteam } from "./steam.js";
import { makeLibrary } from "./room.js";

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const params = new URLSearchParams(location.search);
// inside another site's page (iframe): never trap the host page's scrolling (vertical swipes and the wheel scroll the page)
const EMBED = window.self !== window.top || params.has("embed");

// ---------------------------------------------------------------- quality tier
const coarse = window.matchMedia("(pointer: coarse)").matches;
const small = Math.min(screen.width, screen.height) < 820;
let tier = CONFIG.quality === "auto" ? (coarse || small ? "lo" : "hi") : CONFIG.quality === "low" ? "lo" : "hi";
if (params.get("q") === "lo" || params.get("q") === "hi") tier = params.get("q");
const HI = tier === "hi";
document.documentElement.style.setProperty("--accent", CONFIG.colors.accent);
document.documentElement.style.setProperty("--text", CONFIG.colors.text);
document.documentElement.style.setProperty("--bg", CONFIG.colors.background);

// ---------------------------------------------------------------- renderer, scene, camera
const container = $("stage");
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, HI ? 1.75 : 1.5));
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = Math.pow(2, -0.1) * 1.0;   // Blender scene exposure -0.1
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(CONFIG.colors.background).convertSRGBToLinear();
const camera = new THREE.PerspectiveCamera(28, container.clientWidth / container.clientHeight, 0.01, 30);

// Blender (Z up) -> three (Y up)
const b2t = (v) => new THREE.Vector3(v[0], v[2], -v[1]);

// ---------------------------------------------------------------- loading
const manager = new THREE.LoadingManager();
let progress = 0;
manager.onProgress = (_u, loaded, total) => {
  progress = loaded / total;
  $("bar").style.transform = `scaleX(${progress})`;
  $("pct").textContent = Math.round(progress * 100) + "%";
};
const texLoader = new THREE.TextureLoader(manager);
const gltfLoader = new GLTFLoader(manager);
const fileLoader = new THREE.FileLoader(manager); fileLoader.setResponseType("json");
const loadTex = (url, { srgb = true, flipY = true } = {}) => new Promise((res, rej) => texLoader.load(url, (t) => {
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.flipY = flipY; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  res(t);
}, undefined, rej));
const loadJSON = (url) => new Promise((res, rej) => fileLoader.load(url, res, undefined, rej));
const loadGLB = (url) => new Promise((res, rej) => gltfLoader.load(url, res, undefined, rej));

const A = "assets/";
const SET_PARTS = {
  // name: [roughness, envMapIntensity, physical extras]
  desk: { rough: 0.5, env: 0.35 },
  shelf: { rough: 0.65, env: 0.25 },
  spines: { rough: 0.6, env: 0.2 },
  mug: { rough: 0.14, env: 1.0, clearcoat: 1 },
  bag: { rough: 0.8, env: 0.15 },
  props: { rough: 0.7, env: 0.25 },
};

const TIERED = [];   // [key in R, path with {pt}, loader options] for every texture that has a hi / lo pair
// swap each light texture for its sharp twin, one file at a time after the first frame. GPU textures have a fixed
// size, so the sharp image gets a NEW texture (a clone keeps every wrap / repeat / colour-space setting made on the
// light one) and every material property or shader uniform that pointed at the old one is pointed at the new one.
function retarget(old, nt) {
  const seen = new Set();
  scene.traverse((o) => {
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      if (seen.has(m)) continue; seen.add(m);
      for (const k of Object.keys(m)) if (m[k] === old) m[k] = nt;
      if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u && u.value === old) u.value = nt;
    }
  });
  if (book && book.tex) for (const k of Object.keys(book.tex)) if (book.tex[k] === old) book.tex[k] = nt;
}
async function upgradeTextures(R) {
  for (const [key, path, opts] of TIERED) {
    const t = R[key];
    if (!t) continue;
    try {
      const hi = await loadTex(path.replace("{pt}", "hi"), opts);
      const nt = t.clone(); nt.source = hi.source; nt.needsUpdate = true;
      retarget(t, nt); R[key] = nt; t.dispose();
    } catch (e) { /* keep the light one */ }
  }
}
async function loadAll() {
  window.__pending = ["set_info.json", "toc.json"];
  const setInfo = await loadJSON(A + "set/set_info.json");
  const toc = await loadJSON(A + "toc.json");
  // everyone starts on the light ("lo") textures so the book appears fast; on capable screens the sharp ("hi") set
  // replaces them in place a moment later (upgradeTextures). The contents pages are read at once, so they start sharp.
  const pt = "lo", ptPages = HI ? "hi" : "lo";
  const T = (key, path, opts) => { TIERED.push([key, path, opts]); return loadTex(path.replace("{pt}", pt), opts); };
  const jobs = {
    env: new Promise((res) => new RGBELoader(manager).load(A + "set/env_512.hdr", res, undefined, () => res(null))),
    gobo: loadTex(A + "set/gobo.webp", { srgb: false }).catch(() => null),
    room_glb: loadGLB(`${A}room/room_static.glb`).catch(() => null),
    room_books: fetch(`${A}room/room_books.bin`).then((r) => { if (!r.ok || /html/i.test(r.headers.get("content-type") || "")) throw new Error("room_books"); return r.arrayBuffer(); }).then((b) => new Float32Array(b)).catch(() => null),
    room_atlas: T("room_atlas", `${A}room/{pt}/spines.webp`, { flipY: false }).catch(() => null),
    room_lm_static: T("room_lm_static", `${A}room/{pt}/lm_room_static.webp`, { srgb: false, flipY: false }).catch(() => null),
    room_lm_books: T("room_lm_books", `${A}room/{pt}/lm_room_books.webp`, { srgb: false }).catch(() => null),
    room_floor: T("room_floor", `${A}room/{pt}/floor.webp`, { flipY: false }).catch(() => null),
    room_walnut: T("room_walnut", `${A}room/{pt}/walnut.webp`, { flipY: false }).catch(() => null),
    room_leather: T("room_leather", `${A}room/{pt}/leather.webp`, { flipY: false }).catch(() => null),
    room_rug: T("room_rug", `${A}room/{pt}/rug.webp`, { flipY: false }).catch(() => null),
    room_globe: T("room_globe", `${A}room/{pt}/globe.webp`, { flipY: false }).catch(() => null),
    front: T("front", `${A}book/{pt}/cover_front.webp`),
    back: T("back", `${A}book/{pt}/cover_back.webp`),
    spine: T("spine", `${A}book/{pt}/cover_spine.webp`),
    toc1: loadTex(`${A}pages/${ptPages}/toc1.webp`),
    paperN: loadTex(`${A}book/paper_n.webp`, { srgb: false }).catch(() => null),
    coverR: loadTex(`${A}book/cover_r.webp`, { srgb: false }).catch(() => null),
    toc2: loadTex(`${A}pages/${ptPages}/toc2.webp`),
  };
  for (const k of Object.keys(SET_PARTS)) {
    jobs["glb_" + k] = loadGLB(`${A}set/set_${k}.glb`).catch(() => null);
    jobs["lm_" + k] = T("lm_" + k, `${A}set/{pt}/lm_${k}.webp`, { flipY: false }).catch(() => null);
  }
  window.__pending = Object.keys(jobs);
  for (const [k, p] of Object.entries(jobs)) Promise.resolve(p).finally(() => { window.__pending = window.__pending.filter((x) => x !== k); });
  const keys = Object.keys(jobs), vals = await Promise.all(Object.values(jobs));
  const out = { setInfo, toc };
  keys.forEach((k, i) => (out[k] = vals[i]));
  return out;
}

// ---------------------------------------------------------------- build the world
let deskPose, deskAnchor, steam, book, controls, composer, bokeh, finish, bloom, spot, shadowCatcher, contact;
const pickables = [];
const chapterTex = new Map();
let tocEntries = [];
let enabledChapters = new Set();
const state = { mode: "loading", busy: false, chapter: null, lastInput: performance.now() };

function buildSet(R) {
  const info = R.setInfo;
  for (const [k, o] of Object.entries(SET_PARTS)) {
    const lm = R["lm_" + k];
    if (!lm || !R["glb_" + k] || !info.lightmaps[k]) continue;     // a part that is not in this build
    const kk = info.lightmaps[k].k;
    const root = R["glb_" + k].scene;
    root.traverse((m) => {
      if (!m.isMesh) return;
      // the baked Cycles light is the whole look: unlit material (live lights would double it). The glazed mug
      // keeps a reflection of the room on top.
      if (o.clearcoat) {
        // glazed mug: baked print and light as emission, plus a live glossy glaze (room reflections, sun glints)
        m.material = new THREE.MeshPhysicalMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: lm, emissiveIntensity: kk,
          roughness: 0.16, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.9, specularIntensity: 0.6 });
      } else {
        m.material = new THREE.MeshBasicMaterial({ map: lm, color: new THREE.Color(kk, kk, kk) });
      }
      m.receiveShadow = false; m.castShadow = false;   // their shadows are baked
    });
    scene.add(root);
    if (k === "bag") addContactShadow(root, 0.62);
  }

  // environment rendered from the set in Cycles
  const pmrem = new THREE.PMREMGenerator(renderer);
  if (R.env) {
    scene.environment = pmrem.fromEquirectangular(R.env).texture;
    scene.environmentIntensity = 1.0;
    scene.environmentRotation = new THREE.Euler(0, 0, 0);   // the Cycles equirect matches three's convention
    R.env.dispose();
  } else {
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.08;
  }
  pmrem.dispose();

  // window sun with the mullion gobo, as a far, narrow spot (shadows + stripes on the live book)
  const sun = info.lights.window_sun;
  const g = info.gobo || { sun_color: sun.color, sun_energy: sun.energy, fov_deg: 15.7, target: [0, 0, 0],
    spot_pos: sun.dir.map((d) => -d * 4.0) };
  spot = new THREE.SpotLight(new THREE.Color().fromArray(g.sun_color), g.sun_energy, 0, THREE.MathUtils.degToRad(g.fov_deg) / 2, 0.0, 0);
  spot.position.copy(b2t(g.spot_pos));
  spot.target.position.copy(b2t(g.target));
  if (R.gobo) spot.map = R.gobo;
  spot.castShadow = true;
  spot.shadow.mapSize.set(HI ? 2048 : 1024, HI ? 2048 : 1024);
  spot.shadow.camera.near = 3.0; spot.shadow.camera.far = 5.0;
  spot.shadow.bias = -0.0001; spot.shadow.normalBias = 0.0009; spot.shadow.radius = 3;
  scene.add(spot, spot.target);

  // book shadow onto the baked desk: only where the window light actually falls (cookie), so no double shadow
  const sm = new THREE.ShadowMaterial({ opacity: 0.62, color: 0x0a0503 });
  sm.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      "gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );",
      `float ck = 1.0;
      #if NUM_SPOT_LIGHT_MAPS > 0
        vec3 sc = vSpotLightCoord[ 0 ].xyz / vSpotLightCoord[ 0 ].w;
        ck = texture2D( spotLightMap[ 0 ], sc.xy ).r;
      #endif
      gl_FragColor = vec4( color, opacity * ck * ( 1.0 - getShadowMask() ) );`);
  };
  shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.0), sm);
  shadowCatcher.rotation.x = -Math.PI / 2; shadowCatcher.position.set(0, 0.0022, 0);
  shadowCatcher.receiveShadow = true;
  scene.add(shadowCatcher);

  // the library around the desk: real geometry with baked Cycles light (round 2), haze by fog
  const room = info.room2;
  if (room && R.room_glb && R.room_books && R.room_atlas && R.room_lm_static && R.room_lm_books) {
    scene.add(makeLibrary({ glb: R.room_glb, books: R.room_books, atlas: R.room_atlas, lmStatic: R.room_lm_static, lmBooks: R.room_lm_books,
      maps: { floor: R.room_floor, walnut: R.room_walnut, leather: R.room_leather, rug: R.room_rug, globe: R.room_globe }, info: room }));
    scene.fog = new THREE.FogExp2(new THREE.Color(0.075, 0.056, 0.04), 0.075);
  }
  // desk pedestals down to the floor (the set bake stops at the desk top)
  const ped = new THREE.MeshStandardMaterial({ color: 0x1c120c, roughness: 0.55, envMapIntensity: 0.6 });
  // round 4: the desk body (pedestals, drawers, modesty panel, apron) is real baked geometry in room_static now
  if ((info.room2 || info.room) && !(info.room2 && info.room2.desk_body)) {
    const z0 = (info.room2 || info.room).room[4];
    for (const sx of [-1, 1]) {
      const pm = new THREE.Mesh(new THREE.BoxGeometry(0.34, -0.033 - z0, 1.1), ped);
      pm.position.set(sx * 0.52, (z0 - 0.033) / 2, -0.05);
      scene.add(pm);
    }
  }

  // steam over the mug (the still has it; the bake can't)
  const mugTop = b2t([0.19, 0.26, 0.108]);
  steam = makeSteam({ position: mugTop, width: 0.085, height: 0.2, intensity: 0.35 });
  scene.add(steam);
}

// a soft contact shadow where an object stands on the desk (round 2: the coffee bag looked like it floated)
function addContactShadow(obj, strength) {
  const bb = new THREE.Box3().setFromObject(obj);
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d");
  const img = g.createImageData(128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const dx = Math.max(0, Math.abs(x - 63.5) / 63.5 - 0.62) / 0.38, dy = Math.max(0, Math.abs(y - 63.5) / 63.5 - 0.55) / 0.45;
    const d = Math.min(1, Math.hypot(dx, dy));
    const a = Math.pow(1 - d, 2.2);
    img.data.set([8, 5, 3, Math.round(255 * a)], (y * 128 + x) * 4);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: strength, depthWrite: false, toneMapped: false }));
  m.rotation.x = -Math.PI / 2;
  m.scale.set((bb.max.x - bb.min.x) * 1.25, (bb.max.z - bb.min.z) * 1.5, 1);
  m.position.set((bb.min.x + bb.max.x) / 2, Math.max(0.0004, bb.min.y + 0.0005), (bb.min.z + bb.max.z) / 2);
  m.renderOrder = -1;
  scene.add(m);
  return m;
}

function bookMatrix(info) {
  // my book frame -> Blender book-local -> Blender world -> three
  const Mb = new THREE.Matrix4().fromArray(info.book.matrix_world.flat()).transpose();
  const zmin = info.book.local_min[2];
  const xmin = info.book.local_min[0];
  const Aof = new THREE.Matrix4().set(1, 0, 0, xmin, 0, 0, -1, 0, 0, 1, 0, zmin, 0, 0, 0, 1);
  const B = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
  return B.multiply(Mb).multiply(Aof);
}

function buildBook(R) {
  tocEntries = R.toc.entries;
  const chs = CONFIG.chapters === "all" ? tocEntries.filter((e) => e.chapter).map((e) => e.chapter) : CONFIG.chapters;
  enabledChapters = new Set(chs);
  book = new Book({ textures: { front: R.front, back: R.back, spine: R.spine, toc1: R.toc1, toc2: R.toc2, paperN: R.paperN, coverR: R.coverR }, renderer, tocEntries, chapterTextures: chapterTex });
  const M = bookMatrix(R.setInfo);
  M.decompose(book.group.position, book.group.quaternion, book.group.scale);
  scene.add(book.group);
  book.sheetL.castShadow = book.sheetR.castShadow = false;
  book.group.updateMatrixWorld(true);
  if (R.glb_props) prepNotesFlatten(R);
  pickables.push(book.sheetL, book.sheetR, book.frontCover, book.backCover, book.spine, book.blockR.mesh, book.blockL.mesh);

  // the book's resting pose on the desk (inspect mode lifts it off and brings it back here)
  deskPose = { p: book.group.position.clone(), q: book.group.quaternion.clone() };
  deskAnchor = new THREE.Group(); deskAnchor.position.copy(deskPose.p); deskAnchor.quaternion.copy(deskPose.q);
  scene.add(deskAnchor);
  // soft contact shadow under the book (stays on the desk; fades when the book is picked up)
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d");
  const grd = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  grd.addColorStop(0, "rgba(10,6,4,0.62)"); grd.addColorStop(0.55, "rgba(10,6,4,0.3)"); grd.addColorStop(1, "rgba(10,6,4,0)");
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const ct = new THREE.CanvasTexture(c); ct.colorSpace = THREE.SRGBColorSpace;
  contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: ct, transparent: true, depthWrite: false, toneMapped: false }));
  contact.rotation.x = -Math.PI / 2; contact.position.y = 0.0003; contact.renderOrder = -1;
  deskAnchor.add(contact);

  // chapter openers load on demand (hover / click) and then quietly in the background once the book is up
}
// only the first page of each chapter exists; fetch it when it is about to be needed, never all of them at start
const chapterJobs = new Map();
function ensureChapter(n) {
  if (!chapterJobs.has(n)) {
    const pt = HI ? "hi" : "lo";
    chapterJobs.set(n, loadTexDirect(`${A}pages/${pt}/ch${String(n).padStart(2, "0")}.webp`)
      .then((t) => { t.anisotropy = renderer.capabilities.getMaxAnisotropy(); chapterTex.set(n, t); return t; })
      .catch((e) => { chapterJobs.delete(n); throw e; }));
  }
  return chapterJobs.get(n);
}
async function prefetchChapters() {   // one at a time, so it never competes with what the reader is doing
  await new Promise((r) => setTimeout(r, 2500));
  for (const n of enabledChapters) { try { await ensureChapter(n); } catch (e) { /* try again on demand */ } }
}
// the loose notes under the book curl up a few mm; where the open book's left half lies on them, press them flat
let notes = null;
function prepNotesFlatten(R) {
  const inv = book.group.matrixWorld.clone().invert();
  R.glb_props.scene.traverse((m) => {
    if (!m.isMesh) return;
    m.updateMatrixWorld(true);
    const pos = m.geometry.attributes.position, orig = pos.array.slice(), idx = [], lim = [];
    const toLocal = inv.clone().multiply(m.matrixWorld), toMesh = m.matrixWorld.clone().invert().multiply(book.group.matrixWorld);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toLocal);
      if (v.x < 0.004 && v.x > -BOOK.W - 0.01 && Math.abs(v.z) < BOOK.H / 2 + 0.01 && v.y > -0.0004) {
        // the same point pressed down to just under the book's underside, back in mesh space
        const flat = v.clone(); flat.y = -0.0004; flat.applyMatrix4(toMesh);
        idx.push(i); lim.push(flat.x, flat.y, flat.z);
      }
    }
    if (idx.length) notes = { pos, orig, idx, lim, k: -1 };
  });
}
function updateNotes() {
  if (!notes) return;
  const k = clamp((book.coverAngle - 0.15) / 0.4, 0, 1);
  if (Math.abs(k - notes.k) < 1e-3) return;
  notes.k = k;
  const a = notes.pos.array;
  notes.idx.forEach((i, j) => {
    for (let c = 0; c < 3; c++) a[i * 3 + c] = notes.orig[i * 3 + c] + (notes.lim[j * 3 + c] - notes.orig[i * 3 + c]) * k;
  });
  notes.pos.needsUpdate = true;
}
const directLoader = new THREE.TextureLoader();
const loadTexDirect = (url) => new Promise((res, rej) => directLoader.load(url, (t) => { t.colorSpace = THREE.SRGBColorSpace; res(t); }, undefined, rej));

// ---------------------------------------------------------------- post
const FinishPass = () => new ShaderPass(FinishShader);
function buildPost() {
  const w = container.clientWidth, h = container.clientHeight;
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: HI ? 4 : 2 });
  composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.addPass(new RenderPass(scene, camera));
  if (CONFIG.idleDepthOfField && HI) {
    bokeh = new BokehPass(scene, camera, { focus: 0.45, aperture: 0.0, maxblur: 0.006 });
    composer.addPass(bokeh);
  }
  bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.16, 0.55, 1.6);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  finish = FinishPass();
  finish.uniforms.grain.value = CONFIG.grain;
  composer.addPass(finish);
}

// ---------------------------------------------------------------- camera helpers (book-local poses)
const tmpM = new THREE.Matrix4();
function local2world(v) { return new THREE.Vector3(...v).applyMatrix4(book.group.matrixWorld); }
function fitFactor() {
  // pull back just enough that the open spread (about 0.34 m across) fits the screen width
  const v = THREE.MathUtils.degToRad(baseFov());
  const h = 2 * Math.atan(Math.tan(v / 2) * camera.aspect);
  const need = 0.17 / Math.tan(h / 2);
  return clamp(need / Math.hypot(...READ.pos), 1, 2.2);
}
function baseFov() { return camera.aspect < 1 ? 42 : 28; }

// the reading pose: above the spread, slightly from the front
const READ = { pos: [0.0, 0.5, 0.3], tgt: [0.0, 0.0, 0.012] };
let HERO = null;    // the Blender still's camera (matches the poster), filled from set_info.json
function heroFromBlender(info) {
  const c = info.camera;
  const Mc = new THREE.Matrix4().compose(new THREE.Vector3(...c.loc), new THREE.Quaternion().setFromEuler(new THREE.Euler(...c.rot, "XYZ")), new THREE.Vector3(1, 1, 1));
  const B = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
  const M = B.multiply(Mc);
  const pos = new THREE.Vector3(), q = new THREE.Quaternion(); M.decompose(pos, q, new THREE.Vector3());
  const focusDist = b2t(c.focus).distanceTo(pos);
  const tgt = pos.clone().add(new THREE.Vector3(0, 0, -1).applyQuaternion(q).multiplyScalar(focusDist));
  const hfov = 2 * Math.atan(c.sensor / 2 / c.lens);
  return { pos, tgt, hfov };
}
function heroFov() {
  // the poster is a 16:9 still shown with object-fit cover: match its crop exactly
  const a = Math.max(camera.aspect, 16 / 9);
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(HERO.hfov / 2) / a));
}
function applyHero() {
  camera.position.copy(HERO.pos); camera.lookAt(HERO.tgt); camera.fov = heroFov(); camera.updateProjectionMatrix();
}

function applyPose(p, f = fitFactor()) {
  const tgt = local2world(p.tgt);
  const pos = local2world(p.tgt.map((t, i) => t + (p.pos[i] - t) * f));
  camera.position.copy(pos); camera.lookAt(tgt);
  if (controls) controls.target.copy(tgt);
}

// ---------------------------------------------------------------- intro (real time)
const KEYS = [
  // t (s), camera position, target: book-local metres (spine at x = 0, pages +x, head -z). Key 0 = the hero still.
  { t: 0.0, hero: true },
  { t: 2.2, pos: [-0.11, 0.03, 0.2], tgt: [0.0, 0.012, 0.075] },
  { t: 4.6, pos: [-0.088, 0.032, -0.02], tgt: [0.0, 0.012, -0.045] },
  { t: 6.6, pos: [0.03, 0.24, 0.24], tgt: [0.075, 0.012, 0.0] },
  { t: 9.6, pos: [-0.03, 0.38, 0.33], tgt: [0.0, 0.0, 0.01] },
  { t: 12.2, pos: READ.pos, tgt: READ.tgt },
];
let intro = null, intro_fov0 = 28;
function startRealtimeIntro() {
  const f = fitFactor();
  const P = KEYS.map((k) => k.hero ? HERO.pos.clone() : local2world(k.tgt.map((t, i) => t + (k.pos[i] - t) * (k.t > 6 ? f : Math.min(f, 1.4)))));
  const Tg = KEYS.map((k) => k.hero ? HERO.tgt.clone() : local2world(k.tgt));
  intro_fov0 = camera.fov;
  const cp = new THREE.CatmullRomCurve3(P, false, "centripetal");
  const ct = new THREE.CatmullRomCurve3(Tg, false, "centripetal");
  const tk = KEYS.map((k) => k.t);
  const dur = tk[tk.length - 1];
  intro = { t: 0, dur, cp, ct, tk, events: [
    { at: 6.5, fn: () => book.openCover(3.0) },
    { at: 6.9, fn: () => flipToContents({ leaves: 6, dur: 2.5, stagger: 0.22 }) },   // the first leaves follow the cover
  ] };
  state.mode = "intro";
  $("skip").hidden = !CONFIG.intro.allowSkip;
}
function introU(t) {
  const tk = intro.tk; const n = tk.length - 1;
  if (t >= tk[n]) return 1;
  let i = 0; while (t > tk[i + 1]) i++;
  const local = (t - tk[i]) / (tk[i + 1] - tk[i]);
  // ease each segment gently, keep a little speed through the keys
  const e = 0.65 * ease(local) + 0.35 * local;
  return (i + e) / n;
}
function stepIntro(dt) {
  intro.t += dt;
  const u = introU(intro.t);
  camera.position.copy(intro.cp.getPoint(u));
  camera.lookAt(intro.ct.getPoint(u));
  // lens: from the still's long lens to the interactive one over the first move
  const k = clamp(intro.t / 2.2, 0, 1);
  camera.fov = intro_fov0 + (baseFov() - intro_fov0) * ease(k); camera.updateProjectionMatrix();
  for (const ev of intro.events) if (!ev.done && intro.t >= ev.at) { ev.done = true; ev.fn(); }
  if (intro.t >= intro.dur && !book.tasks.length) endIntro();
}
async function skipIntro() {
  if (state.mode !== "intro" && state.mode !== "video") return;
  if (state.mode === "video") { finishVideoIntro(true); return; }
  intro = null;
  book.tasks = []; book.leaves.forEach((l) => (l.busy = false));
  book.coverAngle = 1; setContentsInstant();
  endIntro();
}
function setContentsInstant() {
  book.f = tocF(); book.setSpread("toc1", "toc2"); book.update(0);
}
function endIntro() {
  intro = null;
  $("skip").hidden = true;
  applyPose(READ);
  startInteractive("contents");
}

// ---------------------------------------------------------------- intro (pre-rendered video)
let videoEl = null;
function startVideoIntro() {
  const v = CONFIG.intro.video;
  videoEl = $("introVideo");
  const big = HI && window.innerWidth * devicePixelRatio > 2200 && v.mp4Hi;
  videoEl.innerHTML = (v.webm ? `<source src="${v.webm}" type="video/webm">` : "") + `<source src="${big ? v.mp4Hi : v.mp4}" type="video/mp4">`;
  videoEl.poster = v.poster || "";
  videoEl.hidden = false; videoEl.muted = true; videoEl.playsInline = true;
  state.mode = "video";
  $("skip").hidden = !CONFIG.intro.allowSkip;
  // the live scene waits underneath on the clip's last frame
  const ec = v.endCamera;
  camera.position.copy(b2t(ec.position)); camera.lookAt(b2t(ec.target));
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan((ec.sensorMm / 2) / ec.lensMm / Math.max(camera.aspect, 1)));
  camera.updateProjectionMatrix();
  if (v.endBookState === "contents") { book.coverAngle = 1; setContentsInstant(); }
  videoEl.onended = () => finishVideoIntro(false);
  videoEl.onerror = () => finishVideoIntro(true);
  // a missing file errors on the <source> elements, not the video: fall back to the live scene
  const srcs = videoEl.querySelectorAll("source");
  if (srcs.length) srcs[srcs.length - 1].addEventListener("error", () => finishVideoIntro(true));
  setTimeout(() => { if (state.mode === "video" && videoEl.currentTime === 0) finishVideoIntro(true); }, 6000);
  videoEl.load();
  videoEl.play().catch(() => finishVideoIntro(true));
}
function finishVideoIntro(cut) {
  if (state.mode !== "video") return;
  const v = CONFIG.intro.video;
  videoEl.style.transition = `opacity ${cut ? 0.3 : v.crossfadeSeconds}s ease`;
  videoEl.style.opacity = 0;
  setTimeout(() => { videoEl.hidden = true; videoEl.pause(); }, (cut ? 0.3 : v.crossfadeSeconds) * 1000 + 50);
  $("skip").hidden = true;
  const ec = v.endCamera;
  controlsTargetOverride = b2t(ec.target);
  startInteractive(v.endBookState === "contents" ? "contents" : "closed");
}
let controlsTargetOverride = null;

// ---------------------------------------------------------------- interactive
function startInteractive(mode) {
  state.mode = mode;
  const fovTarget = baseFov();
  // ease the lens back to the interactive one
  const f0 = camera.fov; let k = 0;
  const lensTask = () => { k = Math.min(1, k + 0.04); camera.fov = f0 + (fovTarget - f0) * ease(k); camera.updateProjectionMatrix(); if (k < 1) requestAnimationFrame(lensTask); };
  lensTask();

  controls = new OrbitControls(camera, renderer.domElement);
  const tgt = controlsTargetOverride || local2world(READ.tgt);
  controls.target.copy(tgt);
  controls.enableDamping = true; controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.rotateSpeed = 0.55; controls.zoomSpeed = 0.8;
  const d = camera.position.distanceTo(tgt);
  controls.minDistance = 0.17; controls.maxDistance = Math.max(0.9, d * 1.5);
  controls.minPolarAngle = 0.08; controls.maxPolarAngle = THREE.MathUtils.degToRad(76);
  // full 360 spin; never below the desk top (see keepInRoom for the shelf side)
  controls.addEventListener("start", () => (state.lastInput = performance.now()));
  controls.addEventListener("change", () => (state.lastInput = performance.now()));
  controls.update();
  if (EMBED) { controls.enableZoom = false; renderer.domElement.style.touchAction = "pan-y"; }

  if (CONFIG.showHint) {
    $("hint").textContent = coarse ? "Drag to look around · tap a chapter" : "Drag to look around · click a chapter";
    $("hint").classList.add("show");
    setTimeout(() => $("hint").classList.remove("show"), 7000);
  }
  $("ui").classList.add("live");
  updateButtons();
}

function updateButtons() {
  const insp = state.mode === "inspect";
  $("contentsBtn").hidden = state.mode !== "chapter";
  $("closeBtn").hidden = !(state.mode === "contents" || state.mode === "chapter");
  $("openBtn").hidden = state.mode !== "closed";
  $("inspectBtn").hidden = insp || !["closed", "contents", "chapter"].includes(state.mode);
  $("putBtn").hidden = !insp;
  $("replayBtn").hidden = CONFIG.intro.mode === "none" || !["closed", "contents", "chapter", "inspect"].includes(state.mode);
  // while something is moving, no button that would do nothing (same as the no-WebGL viewer)
  if (state.busy) for (const id of ["contentsBtn", "closeBtn", "openBtn", "inspectBtn", "putBtn", "replayBtn"]) $(id).hidden = true;
}
function resetInspectInput() { insp.pointers.clear(); insp.drag = null; insp.pinch = null; insp.vx = insp.vy = 0; }

// ---------------------------------------------------------------- replay intro (Drew 12-11)
let replaying = false;
async function replayIntro() {
  if (replaying || state.busy || !["closed", "contents", "chapter", "inspect"].includes(state.mode)) return;
  replaying = true;
  const fade = $("fade");
  fade.classList.add("on"); setTip(null); book.setHighlight(null);
  await new Promise((r) => setTimeout(r, 450));
  if (controls) { controls.dispose(); controls = null; }
  book.tasks = []; book.leaves.forEach((l) => (l.busy = false));
  book.group.position.copy(deskPose.p); book.group.quaternion.copy(deskPose.q);
  contact.material.opacity = 1;
  book.f = 0; book.setSpread("blank", "blank"); book.coverAngle = 0; book.update(0);
  state.chapter = null;
  $("ui").classList.remove("live"); $("hint").classList.remove("show");
  applyHero();
  if (CONFIG.intro.mode === "video") startVideoIntro(); else startRealtimeIntro();
  updateButtons();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  fade.classList.remove("on");
  replaying = false;
}

// ---------------------------------------------------------------- pick up / inspect
const insp = { q: new THREE.Quaternion(), dist: 0.5, vx: 0, vy: 0, touched: false, k: 0, drag: null, pinch: null, pointers: new Map() };
// the held book must stay above the desk: when the camera looks steeply down, bring it nearer (round 2 fix: from the
// default contents view the book used to end up under the desk top)
function inspMaxDist() {
  const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
  return dir.y < -0.05 ? Math.max(0.24, (camera.position.y - 0.1) / -dir.y) : 1.0;
}
function floatPose(dist) {
  // in front of the camera, cover facing it, head up
  const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
  const up = camera.up.clone().applyQuaternion(camera.quaternion).normalize();
  const n = dir.clone().negate();
  const Z = up.clone().sub(n.clone().multiplyScalar(up.dot(n))).normalize().negate();
  const X = new THREE.Vector3().crossVectors(n, Z);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, n, Z));
  const center = camera.position.clone().add(dir.multiplyScalar(dist));
  return { center, q };
}
const BOOK_CENTER = new THREE.Vector3(BOOK.W / 2, BOOK.T / 2, 0);
function placeByCenter(center, q) {
  book.group.quaternion.copy(q);
  book.group.position.copy(center).sub(BOOK_CENTER.clone().applyQuaternion(q));
}
function tweenTask(dur, fn) {
  return new Promise((res) => { let t = 0; const task = { done: false, step: (dt) => { t += dt; const k = clamp(t / dur, 0, 1); fn(k); if (k >= 1) { task.done = true; res(); } } }; book.tasks.push(task); });
}
async function pickUp() {
  run(async () => {
    resetInspectInput();
    if (state.mode === "contents" || state.mode === "chapter") {
      if (book.f > 0.001) await book.flipTo(0, "blank", "blank", { leaves: 6, dur: 0.75, stagger: 0.09 });
      await book.closeCover(1.4);
    }
    state.mode = "lifting"; updateButtons(); controls.enabled = false; setTip(null);
    const c0 = BOOK_CENTER.clone().applyQuaternion(book.group.quaternion).add(book.group.position);
    const q0 = book.group.quaternion.clone();
    const vf = THREE.MathUtils.degToRad(camera.fov);
    const want = clamp(0.34 / (2 * Math.tan(vf / 2) * Math.min(1, camera.aspect)), 0.3, 1.0);   // the book fills ~3/4 of the view
    // looking steeply down there is no room above the desk at that distance: step the camera back along its view line
    const cam0 = camera.position.clone(), vdir = new THREE.Vector3(); camera.getWorldDirection(vdir);
    const back = Math.max(0, want - inspMaxDist());
    const cam1 = cam0.clone().addScaledVector(vdir, -back);
    camera.position.copy(cam1); insp.dist = want;
    const target = floatPose(insp.dist);
    camera.position.copy(cam0);
    // a gentle tilt on the way up, as if lifted by one edge
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.25);
    await tweenTask(1.3, (k) => {
      const e = ease(k);
      const mid = c0.clone().lerp(target.center, e); mid.y += Math.sin(Math.PI * e) * 0.06;
      const q = q0.clone().slerp(target.q, e).multiply(new THREE.Quaternion().slerp(tilt, Math.sin(Math.PI * e) * 0.6));
      placeByCenter(mid, q);
      camera.position.lerpVectors(cam0, cam1, e);
      contact.material.opacity = 1 - e;
    });
    insp.q.copy(target.q); insp.touched = false; insp.vx = insp.vy = 0;
    state.mode = "inspect"; announce("Holding the book. Drag to turn it.");
  });
}
async function putDown() {
  run(async () => {
    resetInspectInput();
    state.mode = "lowering"; updateButtons();
    const c0 = BOOK_CENTER.clone().applyQuaternion(book.group.quaternion).add(book.group.position);
    const q0 = book.group.quaternion.clone();
    const c1 = BOOK_CENTER.clone().applyQuaternion(deskPose.q).add(deskPose.p);
    await tweenTask(1.2, (k) => {
      const e = 1 - Math.pow(1 - k, 3);
      const mid = c0.clone().lerp(c1, e); mid.y += Math.sin(Math.PI * e) * 0.04;
      placeByCenter(mid, q0.clone().slerp(deskPose.q, ease(k)));
      contact.material.opacity = e;
    });
    // tiny settle as it lands
    await tweenTask(0.35, (k) => {
      const w = Math.sin(k * Math.PI * 2) * (1 - k) * 0.012;
      placeByCenter(c1.clone().add(new THREE.Vector3(0, Math.abs(w) * 0.05, 0)), deskPose.q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), w)));
    });
    book.group.position.copy(deskPose.p); book.group.quaternion.copy(deskPose.q);
    contact.material.opacity = 1;
    controls.enabled = true; state.mode = "closed"; announce("Book back on the desk");
  });
}
function stepInspect(dt) {
  if (state.mode !== "inspect" || state.busy) return;
  if (!insp.touched && !insp.drag) insp.vx = 0.35;          // gentle turntable until touched
  if (!insp.drag) { insp.vx *= insp.touched ? Math.pow(0.04, dt) : 1; insp.vy *= Math.pow(0.04, dt); }
  const up = camera.up.clone().applyQuaternion(camera.quaternion).normalize();
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const dq = new THREE.Quaternion().setFromAxisAngle(up, insp.vx * dt).multiply(new THREE.Quaternion().setFromAxisAngle(right, insp.vy * dt));
  insp.q.premultiply(dq).normalize();
  insp.dist = Math.min(insp.dist, inspMaxDist());
  const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
  placeByCenter(camera.position.clone().add(dir.multiplyScalar(insp.dist)), insp.q);
}

const tocF = () => (12 - 1) / 2 / BOOK.TOTAL_LEAVES;              // right page = contents p. xii (PDF 12)
const chF = (pdf) => (pdf - 1) / 2 / BOOK.TOTAL_LEAVES;           // right page = chapter opener (odd PDF page)
const leavesFor = (f0, f1) => clamp(Math.round(Math.abs(f1 - f0) * BOOK.TOTAL_LEAVES / 14) + 3, 3, 9);

async function flipToContents(opts = {}) {
  const f1 = tocF();
  await book.flipTo(f1, "toc1", "toc2", { leaves: leavesFor(book.f, f1), ...opts });
}

async function run(fn) {
  if (state.busy) return; state.busy = true; setTip(null); book.setHighlight(null); updateButtons();
  try { await fn(); } finally { state.busy = false; updateButtons(); }
}

function goChapter(n) {
  const e = tocEntries.find((x) => x.chapter === n);
  if (!e || !enabledChapters.has(n)) return;
  if (state.mode === "chapter" && state.chapter === n) return;      // already open on it
  run(async () => {
    // wait for the page image if it is still on its way (before anything moves, so a failure leaves the book as it was)
    try { await Promise.race([ensureChapter(n), new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 15000))]); }
    catch (err) { announce("That page could not load. Check the connection and try again."); return; }
    if (state.mode === "closed") await openBook(false);
    const f1 = chF(e.pdf);
    await book.flipTo(f1, "backlink", "ch" + n, { leaves: leavesFor(book.f, f1), dur: 0.9, stagger: 0.12 });
    state.mode = "chapter"; state.chapter = n;
    announce(`Chapter ${n}: ${e.title}. First page.`);
  });
}
function goContents() {
  run(async () => { await flipToContents({ dur: 0.9, stagger: 0.12 }); state.mode = "contents"; state.chapter = null; announce("Contents"); });
}
async function openBook(toContents = true) {
  const cover = book.openCover(1.9);
  if (toContents) {
    await tweenTask(0.3, () => {});          // the first leaves lift a beat after the cover
    await flipToContents({ leaves: 5, dur: 1.7, stagger: 0.16 });
    state.mode = "contents";
  }
  await cover;
}
function closeBook() {
  run(async () => {
    // Drew 12-11: the reverse of the open, one fluent move: the leaves turn back first and the cover follows close
    // behind them (it starts just after the last leaf so it always stays under it), all landing together
    const open = book.f > 0.001;
    const pages = open ? book.flipTo(0, "blank", "blank", { leaves: 5, dur: 1.5, stagger: 0.12 }) : Promise.resolve();
    if (open) await tweenTask(0.6, () => {});
    await Promise.all([pages, book.closeCover(1.6)]);
    state.mode = "closed"; announce("Book closed");
  });
}

// ---------------------------------------------------------------- picking
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let down = null;
function pick(ev) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(pickables.filter((o) => o.visible), false);
  return hits[0] || null;
}
function tocHit(hit) {
  if (!hit || !hit.uv) return null;
  const isL = hit.object === book.sheetL, isR = hit.object === book.sheetR;
  if (!isL && !isR) return null;
  const page = isL ? "toc1" : "toc2";
  // sheet uv: u from the gutter; the left page image is mirrored onto it
  const u = isL ? 1 - hit.uv.x : hit.uv.x, v = 1 - hit.uv.y;
  const e = tocEntries.find((x) => x.page === page && x.chapter && u >= x.uv[0] && u <= x.uv[2] && v >= x.uv[1] && v <= x.uv[3]);
  return e ? { e, side: isL ? "L" : "R" } : null;
}
function backHit(hit) {
  if (!hit || !hit.uv || hit.object !== book.sheetL || book.spread.left !== "backlink") return false;
  const u = 1 - hit.uv.x, v = 1 - hit.uv.y, r = BACK_LINK_UV;
  return u >= r[0] && u <= r[2] && v >= r[1] && v <= r[3];
}
function isCoverPart(o) { return o === book.frontCover || o === book.backCover || o === book.spine || o === book.blockR.mesh || o === book.blockL.mesh; }

function onMove(ev) {
  if (onInspectMove(ev)) { renderer.domElement.style.cursor = "grabbing"; return; }
  if (state.mode === "inspect") { renderer.domElement.style.cursor = "grab"; return; }
  if (!book || state.busy || !["contents", "chapter", "closed"].includes(state.mode)) { renderer.domElement.style.cursor = ""; return; }
  const hit = pick(ev);
  let cursor = "";
  if (state.mode === "contents") {
    const t = tocHit(hit);
    if (t && enabledChapters.has(t.e.chapter)) {
      book.setHighlight(t.side, t.e.uv); cursor = "pointer"; ensureChapter(t.e.chapter).catch(() => {});
      setTip(`Chapter ${t.e.chapter} · ${t.e.title}`, ev);
    } else { book.setHighlight(null); setTip(null); }
  }
  if (state.mode === "chapter") {
    if (backHit(hit)) { book.setHighlight("L", BACK_LINK_UV); cursor = "pointer"; setTip("Back to the contents", ev); }
    else { book.setHighlight(null); setTip(null); }
  }
  if (!cursor && hit && (state.mode === "closed" || isCoverPart(hit.object))) cursor = "pointer";
  renderer.domElement.style.cursor = cursor || (down ? "grabbing" : "grab");
}
function onDown(ev) {
  down = { x: ev.clientX, y: ev.clientY }; state.lastInput = performance.now();
  if (state.mode === "inspect") {
    insp.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    insp.touched = true;
    if (insp.pointers.size === 1) insp.drag = { x: ev.clientX, y: ev.clientY, t: performance.now() };
    else { insp.drag = null; const [a, b] = [...insp.pointers.values()]; insp.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), dist: insp.dist }; }
    renderer.domElement.setPointerCapture?.(ev.pointerId);
  }
}
function onInspectMove(ev) {
  if (state.mode !== "inspect" || !insp.pointers.has(ev.pointerId)) return false;
  insp.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  if (insp.pinch && insp.pointers.size >= 2) {
    const [a, b] = [...insp.pointers.values()];
    insp.dist = clamp(insp.pinch.dist * insp.pinch.d / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), 0.3, 1.0);
  } else if (insp.drag) {
    const now = performance.now(), dt = Math.max(8, now - insp.drag.t) / 1000;
    const s = 3.2 / renderer.domElement.clientHeight;
    insp.vx = (ev.clientX - insp.drag.x) * s / dt; insp.vy = (ev.clientY - insp.drag.y) * s / dt;
    insp.drag = { x: ev.clientX, y: ev.clientY, t: now };
  }
  return true;
}
function onInspectUp(ev) {
  insp.pointers.delete(ev.pointerId);
  if (insp.pointers.size < 2) insp.pinch = null;
  if (insp.pointers.size === 0) insp.drag = null;
}
function onUp(ev) {
  if (state.mode === "inspect") { onInspectUp(ev); down = null; return; }
  if (!down) return;
  const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y); down = null;
  if (moved > 7 || state.busy || !book) return;
  const hit = pick(ev);
  if (state.mode === "closed") { if (hit) run(() => openBook(true)); return; }
  if (state.mode === "contents") {
    const t = tocHit(hit);
    if (t) { goChapter(t.e.chapter); return; }
  }
  if (state.mode === "chapter" && backHit(hit)) { goContents(); return; }
  if (hit && isCoverPart(hit.object) && (state.mode === "contents" || state.mode === "chapter")) closeBook();
}

const tip = $("tip");
function setTip(text, ev) {
  if (!text || coarse) { tip.classList.remove("show"); return; }
  tip.textContent = text; tip.classList.add("show");
  tip.style.transform = `translate(${ev.clientX + 16}px, ${ev.clientY + 14}px)`;
}
function announce(t) { $("live").textContent = t; }

// ---------------------------------------------------------------- lost graphics context
// phones drop the GPU context when memory runs low or the tab sleeps: try to get it back, else switch to the
// frame-based viewer so the page never sits black
let glLost = false;
renderer.domElement.addEventListener("webglcontextlost", (e) => {
  e.preventDefault(); glLost = true;
  setTimeout(() => { if (glLost && window.__showFallback) { renderer.domElement.remove(); window.__showFallback(); } }, 4000);
});
renderer.domElement.addEventListener("webglcontextrestored", () => { if (glLost) location.reload(); });

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
let dofAmt = 0;
const CAPTURE = params.has("capture") && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);   // offline frame capture for the no-WebGL viewer: the page steps time itself
let frameErrors = 0;
function frame() {
  if (!CAPTURE && !glLost) requestAnimationFrame(frame);   // schedule first: one bad frame must not stop the page
  try { tick(Math.min(clock.getDelta(), 1 / 20)); }
  catch (err) { if (frameErrors++ < 3) console.error(err); }
}
function tick(dt) {
  if (book) {
    if (state.mode === "intro" && intro) stepIntro(dt);
    book.update(dt);
    updateNotes();
    const fp = book.footprint();
    contact.scale.set((fp.x1 - fp.x0) * 1.18, BOOK.H * 1.12, 1);
    contact.position.x = (fp.x0 + fp.x1) / 2;
  }
  if (controls && controls.enabled) { controls.update(); keepInRoom(); }
  if (book) stepInspect(dt);
  if (bokeh) {
    const inspecting = state.mode === "inspect" || state.mode === "lifting" || state.mode === "lowering";
    const idle = inspecting || (performance.now() - state.lastInput > 3500 && !state.busy && controls);
    dofAmt += ((idle ? 1 : 0) - dofAmt) * Math.min(1, dt * (idle ? 0.8 : 6));
    bokeh.uniforms.aperture.value = 0.0035 * dofAmt;
    bokeh.uniforms.focus.value = inspecting ? insp.dist : controls ? camera.position.distanceTo(controls.target) : 0.45;
    if (inspecting) bokeh.uniforms.aperture.value = 0.009 * dofAmt;
    if (CAPTURE) { dofAmt = 1; bokeh.uniforms.aperture.value = inspecting ? 0.009 : 0.0035; }
    bokeh.enabled = dofAmt > 0.01;
  }
  if (finish) finish.uniforms.time.value = performance.now() / 1000;
  if (steam) steam.update(camera, performance.now() / 1000);
  if (composer) composer.render(); else renderer.render(scene, camera);
}

// the bookshelf stands ~0.7 m behind the book: on that side, pull the camera in so it never ends up inside it
const SHELF_Z = -0.58;   // three z (= Blender y 0.58)
function keepInRoom() {
  const p = camera.position, t = controls.target;
  if (p.z < SHELF_Z) {
    const off = p.clone().sub(t);
    const k = (SHELF_Z - t.z) / off.z;
    if (k > 0 && k < 1) { p.copy(t).add(off.multiplyScalar(k)); }
  }
  if (p.y < 0.03) p.y = 0.03;
}

function resize() {
  const w = container.clientWidth, h = container.clientHeight;
  camera.aspect = w / h;
  if (state.mode !== "intro" && state.mode !== "video") camera.fov = baseFov();
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  if (composer) { composer.setSize(w, h); bloom.setSize(w, h); }
  if (finish) finish.uniforms.resolution.value.set(w, h);
}
window.addEventListener("resize", resize);

// ---------------------------------------------------------------- UI wiring + start
function wireUI() {
  const cta = $("cta");
  cta.href = CONFIG.buyUrl; cta.textContent = CONFIG.buyLabel;
  if (CONFIG.openBuyInNewTab) { cta.target = "_blank"; cta.rel = "noopener"; }
  $("skip").onclick = skipIntro;
  $("replayBtn").onclick = () => replayIntro();
  $("contentsBtn").onclick = () => goContents();
  $("closeBtn").onclick = () => closeBook();
  $("openBtn").onclick = () => run(() => openBook(true));
  const el = renderer.domElement;
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("pointercancel", (e) => onInspectUp(e));
  el.addEventListener("wheel", (e) => { if (state.mode === "inspect" && !EMBED) { e.preventDefault(); insp.dist = clamp(insp.dist * (1 + Math.sign(e.deltaY) * 0.08), 0.3, 1.0); } }, { passive: false });
  $("inspectBtn").onclick = () => pickUp();
  $("putBtn").onclick = () => putDown();
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (state.mode === "intro" || state.mode === "video") skipIntro(); else if (state.mode === "chapter") goContents(); else if (state.mode === "inspect") putDown(); } });
  // keyboard / screen-reader chapter list
  const list = $("chapterList");
  for (const e of tocEntries.filter((x) => x.chapter)) {
    const b = document.createElement("button");
    b.textContent = `Chapter ${e.chapter}: ${e.title}`;
    b.disabled = !enabledChapters.has(e.chapter);
    b.onclick = () => { if (state.mode === "contents" || state.mode === "chapter" || state.mode === "closed") goChapter(e.chapter); };
    const li = document.createElement("li"); li.appendChild(b); list.appendChild(li);
  }
}

async function main() {
  try {
    const R = await loadAll();
    buildSet(R);
    buildBook(R);
    buildPost();
    resize();
    wireUI();
    // first frame: the hero shot of the closed book (matches the poster)
    HERO = heroFromBlender(R.setInfo);
    applyHero();
    book.update(0);
    renderer.compile(scene, camera);
    requestAnimationFrame(frame);
    await new Promise((r) => setTimeout(r, 120));
    $("loader").classList.add("done");
    const mode = params.get("intro") || CONFIG.intro.mode;
    if (reducedMotion || mode === "none") { book.coverAngle = 1; setContentsInstant(); applyPose(READ); startInteractive("contents"); }
    else if (mode === "video") startVideoIntro();
    else startRealtimeIntro();
    window.__readyAt = performance.now();
    (HI ? upgradeTextures(R) : Promise.resolve()).then(prefetchChapters);
    window.__book = { book, state, camera, goChapter, goContents, closeBook, skipIntro, replayIntro, renderer, scene, controls: () => controls };
    if (CAPTURE) Object.assign(window.__book, {
      tick, insp, tocEntries, enabledChapters, pickUp, putDown, run, tweenTask, chapterTex, BACK_LINK_UV, READ,
      openBook: () => run(() => openBook(true)),
      flipBlank: (n) => run(async () => { const e = tocEntries.find((x) => x.chapter === n); await book.flipTo(chF(e.pdf), "backlink", "blank", { leaves: leavesFor(book.f, chF(e.pdf)), dur: 0.9, stagger: 0.12 }); state.mode = "chapter"; state.chapter = n; }),
      // what a click at normalised screen point (0..1, 0..1) would do: chapter number, 200 back link, 201 book
      codeAt: (nx, ny) => {
        ndc.set(nx * 2 - 1, -(ny * 2 - 1)); ray.setFromCamera(ndc, camera);
        const hit = ray.intersectObjects(pickables.filter((o) => o.visible), false)[0] || null;
        if (!hit) return 0;
        if (state.mode === "contents") { const t = tocHit(hit); if (t) return enabledChapters.has(t.e.chapter) ? t.e.chapter : 0; }
        if (state.mode === "chapter" && backHit(hit)) return 200;
        if (state.mode === "closed" || isCoverPart(hit.object)) return 201;
        return 0;
      },
    });
  } catch (err) {
    console.error(err);
    window.__failed = true;
    $("pct").textContent = "Could not load the 3D scene.";
    $("loader").classList.add("error");
  }
}
main();
