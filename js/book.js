// Procedural paperback: back cover, hinged front cover, rounded spine, two page blocks that re-split as the
// reader moves through the book, curved top pages, and a pool of leaves that flip with a natural curl.
// Book-local frame: spine hinge along Z at x = 0, pages to +x when closed, Y up, head of the book at -Z.
import * as THREE from "three";

const W = 0.152, H = 0.229, T = 0.025;          // 6 x 9 in paperback, 384 PDF pages
const C = 0.00075;                             // cover card thickness
const TB = T - 2 * C;                          // page block
const GAP = 0.0006;                            // round 4: air between the page block and the covers (a cover never touches paper)
const INSET = 0.0012;                          // block sits a hair inside the cover at head, tail and fore-edge
const PW = W - INSET, PH = H - 2 * INSET;      // page size
const NSEG = 56;                               // segments across a page (curvature)
const NZ = 8;                                  // rows down a page (corner curl)
const LEAVES = 9;                              // leaf pool
const TOTAL_LEAVES = 192;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (t) => t * t * (3 - 2 * t);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// ------------------------------------------------------------------ textures made at runtime (nothing readable)
function paperFibre(size = 512) {
  const c = document.createElement("canvas"); c.width = c.height = size;
  const g = c.getContext("2d"); const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const n = 200 + Math.random() * 40;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = n; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.globalAlpha = 0.07; g.strokeStyle = "#000";
  for (let i = 0; i < 900; i++) {                 // fibres
    const x = Math.random() * size, y = Math.random() * size, a = Math.random() * Math.PI, l = 4 + Math.random() * 14;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.lineWidth = 0.6; g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 4.5);
  return t;
}

// a page of soft grey bands where text would be: looks like a printed page from a distance, unreadable up close
function blurredPage(seed, { lines = true, w = 512, h = 768, folio = true } = {}) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = "#fbfaf6"; g.fillRect(0, 0, w, h);
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  if (lines) {
    g.filter = "blur(2.6px)";
    g.fillStyle = "rgba(40,36,32,0.34)";
    const top = h * 0.1, bottom = h * 0.9, lh = h * 0.0235, left = w * 0.14, right = w * 0.86;
    let y = top;
    while (y < bottom) {
      const para = rnd() < 0.12;
      const x0 = para ? left + w * 0.04 : left;
      const x1 = rnd() < 0.1 ? left + (right - left) * (0.3 + rnd() * 0.5) : right;
      g.fillRect(x0, y, x1 - x0, lh * 0.36);
      y += lh * (rnd() < 0.05 ? 2 : 1);
    }
    if (folio) g.fillRect(w * 0.48, h * 0.94, w * 0.04, lh * 0.3);
    g.filter = "none";
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// the blank left page of a chapter spread, with a small printed "Back to Contents" link in the middle
export const BACK_LINK_UV = [0.22, 0.455, 0.78, 0.545];     // x0, y0 (top origin), x1, y1 on the page
function backPage(w = 1024, h = 1536) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = "#fbfaf6"; g.fillRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2;
  g.fillStyle = "#3b332b"; g.textAlign = "center"; g.textBaseline = "middle";
  g.font = `600 ${Math.round(w * 0.04)}px "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;
  const label = "BACK TO CONTENTS";
  if ("letterSpacing" in g) g.letterSpacing = `${Math.round(w * 0.012)}px`;
  g.fillText(label, cx, cy);
  // thin rules with a small diamond, like the book's chapter ornaments
  g.strokeStyle = "rgba(59,51,43,0.75)"; g.lineWidth = Math.max(1.5, w * 0.0018);
  const rw = w * 0.13, gap = w * 0.03, ry = cy - h * 0.034;
  g.beginPath(); g.moveTo(cx - gap - rw, ry); g.lineTo(cx - gap, ry); g.moveTo(cx + gap, ry); g.lineTo(cx + gap + rw, ry); g.stroke();
  g.save(); g.translate(cx, ry); g.rotate(Math.PI / 4); const d = w * 0.009; g.fillRect(-d / 2, -d / 2, d, d); g.restore();
  g.font = `italic ${Math.round(w * 0.027)}px "Palatino Linotype", Palatino, Georgia, serif`;
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  g.fillStyle = "rgba(59,51,43,0.7)";
  g.fillText("choose another chapter", cx, cy + h * 0.033);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function leafLines(size = 4096) {
  // page-edge texture: ~190 leaves across the block, with slight unevenness
  const c = document.createElement("canvas"); c.width = 128; c.height = size;
  const g = c.getContext("2d");
  g.fillStyle = "#efe9dc"; g.fillRect(0, 0, 128, size);
  const n = 190, step = size / n;
  for (let i = 0; i < n; i++) {
    const y = i * step + (Math.random() - 0.5) * step * 0.3;
    g.fillStyle = `rgba(90,78,62,${0.10 + Math.random() * 0.16})`;
    g.fillRect(0, y, 128, step * (0.18 + Math.random() * 0.2));
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

// ------------------------------------------------------------------ the book
// Round 2 geometry: ONE cross-section is solved every frame in the book frame (x across, y up from the desk):
//   spine  : a rolled strip from the back-cover hinge B to the front-cover hinge F, tipping over as you read on;
//   covers : bendable strips from B and F (they curl down to the desk, the thin side springs up, the front cover
//            swings over and bends while it opens);
//   pages  : both top pages start at the SAME gutter point G on the inside of the spine, rise out of the gutter,
//            crest about a third out and slope to a lifted fore-edge (Drew's photo of the real paperback, 12-11);
//   blocks : the solid between the cover/spine inside and the top page, with head, tail and fore-edge faces whose
//            leaf lines follow the curve. Top, block and spine all share G and the hinge points, so there is no gap
//            to see through from any side.
// Each half (pages + block) is written in its own "outward" frame (x' from G away from the gutter) inside a group
// placed at G; the left group is mirrored (scale.x = -1).
const SP = 16;            // spine segments
const CN = 40;            // cover segments
const FINE = 180;         // fine samples of a top page before it is resampled to NSEG equal arcs
const sstep = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

export class Book {
  constructor({ textures, renderer, tocEntries, chapterTextures }) {
    this.group = new THREE.Group();
    this.tex = textures;                        // {front, back, spine, toc1, toc2}
    this.chTex = chapterTextures;               // Map chapter -> texture (lazy)
    this.toc = tocEntries;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
    for (const k of ["front", "back", "spine", "toc1", "toc2"]) if (this.tex[k]) { this.tex[k].anisotropy = this.maxAniso; this.tex[k].minFilter = THREE.LinearMipmapLinearFilter; }

    // state
    this.coverAngle = 0;                        // 0 closed .. 1 open
    this.f = 0;                                 // fraction of leaves on the left
    this.tasks = [];
    this.busy = false;
    this.lift = 1;                              // how much the thin side springs up (animated on open)

    this.fibre = paperFibre();
    this.blankTex = blurredPage(1, { lines: false });
    this.backTex = backPage();
    this.lineTex = [0, 1, 2, 3].map((i) => blurredPage(i + 3));
    const edge = leafLines();

    // ---- materials
    const card = new THREE.MeshStandardMaterial({ color: 0xe9e1d0, roughness: 0.85 });
    const cardEdge = new THREE.MeshStandardMaterial({ color: 0x2a1d17, roughness: 0.7, side: THREE.DoubleSide });
    // soft-touch matte laminate, as in the Cycles book (brand_still.py): no clear coat, roughness 0.50..0.62 driven by
    // a fingerprint/smudge map, low specular; a fine paper-grain normal so the light breaks up like the real print
    const tiled = (t, rx, ry) => { if (!t) return null; const c = t.clone(); c.wrapS = c.wrapT = THREE.RepeatWrapping; c.repeat.set(rx, ry); c.colorSpace = THREE.NoColorSpace; c.anisotropy = this.maxAniso; c.needsUpdate = true; return c; };
    this.coverRough = tiled(this.tex.coverR, 1, 1);
    this.coverNormal = tiled(this.tex.paperN, 5, 7.5);
    this.paperNormal = tiled(this.tex.paperN, 2.5, 3.75);
    const coverMat = (map) => new THREE.MeshPhysicalMaterial({
      map, roughness: 0.62, metalness: 0, specularIntensity: 0.45,
      sheen: 0.18, sheenRoughness: 0.7, sheenColor: new THREE.Color(0x5a4636),
      roughnessMap: this.coverRough || this.fibre,
      normalMap: this.coverNormal, normalScale: new THREE.Vector2(0.08, 0.08),
    });
    this.matFront = coverMat(this.tex.front);
    this.matBack = coverMat(this.tex.back);
    this.matSpine = coverMat(this.tex.spine);
    this.matSpine.side = THREE.DoubleSide;
    for (const mm of [this.matFront, this.matBack, card, cardEdge]) mm.shadowSide = THREE.BackSide;
    this.matEdge = new THREE.MeshStandardMaterial({ map: edge, roughness: 0.92, color: 0xf3eee4 });
    this.matEdge.side = THREE.DoubleSide; this.matEdge.shadowSide = THREE.BackSide;
    const pageMat = (map, flip = false) => {
      const m = this.paperNormal
        ? new THREE.MeshStandardMaterial({ map, roughness: 0.9, normalMap: this.paperNormal, normalScale: new THREE.Vector2(0.22, 0.22), color: 0xfffaf0 })
        : new THREE.MeshStandardMaterial({ map, roughness: 0.88, bumpMap: this.fibre, bumpScale: 0.04, color: 0xfffcf4 });
      m.userData.flip = flip;
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
        {
          float gu = ${flip ? "1.0 - vMapUv.x" : "vMapUv.x"};          // 0 at the gutter
          diffuseColor.rgb *= mix(0.5, 1.0, smoothstep(0.0, 0.16, gu)) * mix(0.9, 1.0, smoothstep(0.0, 0.03, 1.0 - gu));
        }`);
      };
      const pb = m.onBeforeCompile;
      m.onBeforeCompile = (sh, r) => {
        pb(sh, r);
        // round 3: paper in the window sun keeps its print readable: roll off the hot highlights on the page only
        sh.fragmentShader = sh.fragmentShader.replace("#include <opaque_fragment>", `{
          // compress the LIGHT (radiance / albedo), not the pixel, so ink and paper keep their contrast in a sun stripe
          float l = max(max(outgoingLight.r, outgoingLight.g), outgoingLight.b);
          float al = max(max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b), 0.04);
          float E = l / al;
          const float t = 0.5;
          if (E > t) { float Ec = t + (E - t) / (1.0 + (E - t) * 1.4); outgoingLight *= Ec / E; }
        }
        #include <opaque_fragment>`);
      };
      m.customProgramCacheKey = () => "page" + (flip ? 1 : 0);
      return m;
    };
    this.pageMat = pageMat;

    // ---- covers: one strip each (outer art, inner card, edges), rebuilt every frame
    this.frontCover = this._makeCover(this.matFront, card, cardEdge, false);
    this.backCover = this._makeCover(this.matBack, card, cardEdge, true);

    // ---- spine strip (rebuilt every frame from the two hinge points)
    this.spineGeo = new THREE.BufferGeometry();
    this.spineSeg = SP;
    this.spineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((SP + 1) * 2 * 3), 3));
    const suv = new Float32Array((SP + 1) * 2 * 2), sidx = [];
    for (let i = 0; i <= SP; i++) {
      suv.set([i / SP, 0, i / SP, 1], i * 4);           // u across the spine (back -> front), v tail (0) -> head (1)
      if (i < SP) { const a = i * 2; sidx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    this.spineGeo.setAttribute("uv", new THREE.BufferAttribute(suv, 2));
    this.spineGeo.setIndex(sidx);
    this.spine = new THREE.Mesh(this.spineGeo, this.matSpine);

    // ---- halves: page block + top sheet, in the outward frame
    this.right = new THREE.Group();
    this.left = new THREE.Group(); this.left.scale.x = -1;
    this.blockR = this._makeBlock(); this.blockL = this._makeBlock();
    this.sheetR = this._makeSheet(this.blankTex, false);
    this.sheetL = this._makeSheet(this.blankTex, true);
    this.right.add(this.blockR.mesh, this.sheetR);
    this.left.add(this.blockL.mesh, this.sheetL);

    // ---- leaf pool: front + back meshes share one geometry (built in the book frame)
    this.leaves = [];
    for (let i = 0; i < LEAVES; i++) {
      const geo = this._sheetGeometry();
      const front = new THREE.Mesh(geo, pageMat(this.lineTex[0])); front.material.side = THREE.FrontSide;
      const back = new THREE.Mesh(geo, pageMat(this.lineTex[1], true)); back.material.side = THREE.BackSide;
      back.material.map = this._flipped(this.lineTex[1]);
      const g = new THREE.Group(); g.add(front, back); g.visible = false;
      this.leaves.push({ g, geo, front, back, busy: false, var: 0.85 + Math.random() * 0.3 });
      this.group.add(g);
    }

    // round 4 (Drew 17/18_spine_gap_inside): paper fills the rolled spine. Head + tail caps per half cover the hollow
    // between the spine's inner curve and the page block's first column, so the ends read as solid stacked paper.
    this.capR = this._makeSpineCap(); this.capL = this._makeSpineCap();
    this.group.add(this.right, this.left, this.spine, this.frontCover, this.backCover, this.capR, this.capL);
    this.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.spine.castShadow = false;

    this.spread = { left: "blank", right: "blank" };
    this.hl = { rect: new THREE.Vector4(0, 0, 0, 0), amt: { value: 0 }, target: 0, side: null };
    this._installHighlight(this.sheetL.material, "L");
    this._installHighlight(this.sheetR.material, "R");
    this.update(0);
  }

  _makeSpineCap() {
    const MAXV = 64;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAXV * 2 * 3), 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(MAXV * 2 * 2), 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(MAXV * 2 * 3), 1));
    const m = new THREE.Mesh(geo, this.matEdge);
    m.frustumCulled = false; m.userData.max = MAXV;
    return m;
  }
  // poly: [x, y] in the book frame (simple polygon); vfor(y) -> texture v (paper layers)
  _writeSpineCap(mesh, poly) {
    const geo = mesh.geometry, pos = geo.attributes.position, uv = geo.attributes.uv, idx = geo.index;
    const pts = [];
    for (const p of poly) { const q = pts[pts.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) pts.push(p); }
    if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6) pts.pop();
    if (pts.length < 3 || pts.length > mesh.userData.max) { mesh.visible = false; return; }
    const tris = THREE.ShapeUtils.triangulateShape(pts.map(([x, y]) => new THREE.Vector2(x, y)), []);
    const n = pts.length, ia = idx.array;
    let ylo = Infinity, yhi = -Infinity; for (const [, y] of pts) { ylo = Math.min(ylo, y); yhi = Math.max(yhi, y); }
    for (let i = 0; i < n; i++) {
      const [x, y] = pts[i], v = Math.max(0.002, (y - ylo) / TB);
      pos.setXYZ(i, x, y, -PH / 2); pos.setXYZ(n + i, x, y, PH / 2);
      uv.setXY(i, 0.0, v); uv.setXY(n + i, 0.0, v);
    }
    let k = 0;
    for (const [a, b, c] of tris) { ia[k++] = a; ia[k++] = b; ia[k++] = c; ia[k++] = n + a; ia[k++] = n + c; ia[k++] = n + b; }
    idx.needsUpdate = true; geo.setDrawRange(0, k);
    pos.needsUpdate = true; uv.needsUpdate = true;
    geo.computeVertexNormals();
    mesh.visible = true;
  }

  _flipped(tex) {
    const t = tex.clone(); t.repeat.x = -1; t.offset.x = 1; t.needsUpdate = true; return t;
  }

  // ------------------------------------------------------------------ geometry builders
  _sheetGeometry() {
    const geo = new THREE.BufferGeometry();
    const R = NZ + 1, n = (NSEG + 1) * R;
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const uv = new Float32Array(n * 2), idx = [];
    for (let i = 0; i <= NSEG; i++) {
      for (let j = 0; j <= NZ; j++) {
        uv.set([i / NSEG, 1 - j / NZ], (i * R + j) * 2);   // u = arc length from the gutter, v = 1 at the head (-z)
        if (i < NSEG && j < NZ) { const a = i * R + j, c = a + R; idx.push(a, a + 1, c, a + 1, c + 1, c); }
      }
    }
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    return geo;
  }

  _makeSheet(tex, left) {
    const geo = this._sheetGeometry();
    const m = new THREE.Mesh(geo, this.pageMat(left ? this._flipped(tex) : tex, left));
    m.userData.left = left;
    return m;
  }

  // cover strip: CN+1 stations along the cover, each with an outer and an inner point; groups: outer, inner, edges
  _makeCover(matOuter, matInner, matEdge, isBack) {
    const N = CN + 1;
    const nv = N * 2 /*outer*/ + N * 2 /*inner*/ + N * 2 /*head edge*/ + N * 2 /*tail edge*/ + 4 /*fore*/;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(nv * 3), 3));
    const uv = new Float32Array(nv * 2);
    for (let i = 0; i < N; i++) {
      const u = isBack ? 1 - i / CN : i / CN;       // the art's spine edge sits at the hinge (back art: spine on its right)
      uv.set([u, 0, u, 1], i * 4);                   // outer: v tail (0, +z) .. head (1, -z)
      uv.set([i / CN, 0, i / CN, 1], N * 4 + i * 4);
    }
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    const io = [], ii = [], ie = [];
    for (let i = 0; i < CN; i++) {
      const o = i * 2; io.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
      const n = N * 2 + i * 2; ii.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
      const h = N * 4 + i * 2; ie.push(h, h + 1, h + 2, h + 1, h + 3, h + 2);
      const t = N * 6 + i * 2; ie.push(t, t + 2, t + 1, t + 1, t + 2, t + 3);
    }
    const f = N * 8; ie.push(f, f + 1, f + 2, f + 1, f + 3, f + 2);
    geo.setIndex([...io, ...ii, ...ie]);
    geo.addGroup(0, io.length, 0); geo.addGroup(io.length, ii.length, 1); geo.addGroup(io.length + ii.length, ie.length, 2);
    const mesh = new THREE.Mesh(geo, [matOuter, matInner, matEdge]);
    mesh.userData.isBack = isBack;
    return mesh;
  }

  // outer[i], inner[i]: [x, y] in the book frame. Faces are wound so the outer side faces away from the pages.
  _writeCover(mesh, outer, inner) {
    const geo = mesh.geometry, pos = geo.attributes.position, N = CN + 1, z0 = H / 2, z1 = -H / 2;
    for (let i = 0; i < N; i++) {
      const [ox, oy] = outer[i], [ix, iy] = inner[i];
      pos.setXYZ(i * 2, ox, oy, z0); pos.setXYZ(i * 2 + 1, ox, oy, z1);
      pos.setXYZ(N * 2 + i * 2, ix, iy, z0); pos.setXYZ(N * 2 + i * 2 + 1, ix, iy, z1);
      pos.setXYZ(N * 4 + i * 2, ox, oy, z1); pos.setXYZ(N * 4 + i * 2 + 1, ix, iy, z1);
      pos.setXYZ(N * 6 + i * 2, ox, oy, z0); pos.setXYZ(N * 6 + i * 2 + 1, ix, iy, z0);
    }
    const [ex, ey] = outer[CN], [jx, jy] = inner[CN], f = N * 8;
    pos.setXYZ(f, ex, ey, z0); pos.setXYZ(f + 1, ex, ey, z1); pos.setXYZ(f + 2, jx, jy, z0); pos.setXYZ(f + 3, jx, jy, z1);
    // winding: triangle (o, o+2, o+1) of the outer strip faces the LEFT normal of the curve (z0 > z1)
    const tx = outer[1][0] - outer[0][0], ty = outer[1][1] - outer[0][1];
    const nx = -ty, ny = tx;
    const ax = outer[0][0] - inner[0][0], ay = outer[0][1] - inner[0][1];   // points away from the pages
    const needFlip = nx * ax + ny * ay < 0;
    if (needFlip !== !!mesh.userData.flipped) {
      const idx = geo.index.array;
      for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; }
      geo.index.needsUpdate = true;
      mesh.userData.flipped = needFlip;
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals(); geo.computeBoundingSphere();
  }

  _makeBlock() {
    // head cap, tail cap (strips between bottom and top), fore-edge, top (just under the sheet)
    const geo = new THREE.BufferGeometry();
    const N = NSEG + 1;
    const verts = N * 2 * 3 + 4;
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(verts * 2), 2));
    const idx = [];
    for (let i = 0; i < NSEG; i++) {
      const h = i * 2; idx.push(h, h + 2, h + 1, h + 1, h + 2, h + 3);              // head (-z)
      const t = N * 2 + i * 2; idx.push(t, t + 1, t + 2, t + 1, t + 3, t + 2);      // tail (+z)
      const p = N * 4 + i * 2; idx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);      // top
    }
    const f = N * 6; idx.push(f, f + 2, f + 1, f + 1, f + 2, f + 3);               // fore-edge
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, this.matEdge);
    return { mesh, geo };
  }

  // top[i] = [x', y], bot[i] = [x', y] (outward frame), t = block thickness
  _writeBlock(blk, top, bot, t) {
    const geo = blk.geo, pos = geo.attributes.position, uv = geo.attributes.uv, N = NSEG + 1;
    const z0 = -PH / 2, z1 = PH / 2, vk = Math.max(0.002, t / TB);
    for (let i = 0; i < N; i++) {
      const [x, y] = top[i], [bx, by] = bot[i], u = i / NSEG;
      pos.setXYZ(i * 2, bx, by, z0); pos.setXYZ(i * 2 + 1, x, y - 0.0002, z0);
      uv.setXY(i * 2, u, 0); uv.setXY(i * 2 + 1, u, vk);
      pos.setXYZ(N * 2 + i * 2, bx, by, z1); pos.setXYZ(N * 2 + i * 2 + 1, x, y - 0.0002, z1);
      uv.setXY(N * 2 + i * 2, u, 0); uv.setXY(N * 2 + i * 2 + 1, u, vk);
      pos.setXYZ(N * 4 + i * 2, x, y - 0.0003, z0); pos.setXYZ(N * 4 + i * 2 + 1, x, y - 0.0003, z1);
      uv.setXY(N * 4 + i * 2, u, vk); uv.setXY(N * 4 + i * 2 + 1, u, vk);
    }
    const [ex, ey] = top[NSEG], [fx, fy] = bot[NSEG], f = N * 6;
    pos.setXYZ(f, fx, fy, z0); pos.setXYZ(f + 1, fx, fy, z1); pos.setXYZ(f + 2, ex, ey - 0.0002, z0); pos.setXYZ(f + 3, ex, ey - 0.0002, z1);
    uv.setXY(f, 0, 0); uv.setXY(f + 1, 1, 0); uv.setXY(f + 2, 0, vk); uv.setXY(f + 3, 1, vk);
    pos.needsUpdate = true; uv.needsUpdate = true;
    geo.computeVertexNormals(); geo.computeBoundingSphere();
    blk.mesh.visible = t > 0.0003;
  }

  // pts: NSEG+1 [x, y] (equal arcs). lift: offset off the page below. curl: how much the outer corners lift.
  _writeSheet(geo, pts, lift, curl = 0) {
    const pos = geo.attributes.position, R = NZ + 1;
    for (let i = 0; i <= NSEG; i++) {
      const [x, y] = pts[i];
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(NSEG, i + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      let nx = -ty, ny = tx; if (ny < 0) { nx = -nx; ny = -ny; }        // the side that faces up
      const u = i / NSEG;
      for (let j = 0; j <= NZ; j++) {
        const w = Math.abs(2 * j / NZ - 1);
        const up = (typeof lift === "number" ? lift : lift[i]) + curl * Math.pow(u, 4) * Math.pow(w, 3);
        pos.setXYZ(i * R + j, x + nx * up, y + ny * up, -PH / 2 + PH * j / NZ);
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  }

  // ------------------------------------------------------------------ cross-section pieces
  // a resting cover from hinge P going out in direction sgn (+1 right, -1 left): it leaves the hinge level, eases down
  // to the desk (zero slope at touch-down) and lies flat; the thin side's cover springs up at the far end.
  _restCover(P, sgn, spring) {
    const h = Math.max(0, P[1]);
    const Lr = Math.max(0.04, 4.6 * h);
    const out = [[P[0], P[1]]];
    const STEP = W / 400;
    let x = 0, len = 0, py = P[1], acc = [[0, P[1]]];
    while (len < W && x < W * 1.2) {
      x += STEP * 0.98;
      const y = h * (1 - sstep(x / Lr)) + spring * W * 0.12 * Math.pow(x / W, 2.4) + (P[1] < 0 ? P[1] : 0);
      len += Math.hypot(STEP * 0.98, y - py); py = y;
      acc.push([x, y, len]);
    }
    // CN equal arcs
    let k = 1;
    for (let i = 1; i <= CN; i++) {
      const s = W * i / CN;
      while (k < acc.length - 1 && acc[k][2] < s) k++;
      const [x1, y1, l1] = acc[k], [x0, y0, l0] = k > 1 ? acc[k - 1] : [0, P[1], 0];
      const q = clamp((s - l0) / Math.max(1e-6, l1 - l0), 0, 1);
      out.push([P[0] + sgn * (x0 + (x1 - x0) * q), y0 + (y1 - y0) * q]);
    }
    return out;
  }
  // inner surface of a cover: offset C toward the pages (pagesUp: the pages lie on the +normal side of (+x tangent))
  _inner(outer, towardPages) {
    return outer.map((p, i) => {
      const a = outer[Math.max(0, i - 1)], b = outer[Math.min(outer.length - 1, i + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      let nx = -ty, ny = tx;                                         // left normal
      if (nx * towardPages[0] + ny * towardPages[1] < 0) { nx = -nx; ny = -ny; }
      return [p[0] + nx * C, p[1] + ny * C];
    });
  }

  // one half in its outward frame: bottom polyline (spine inside from G to the hinge, then cover inside),
  // top page rising out of G. Returns {top, bot} with NSEG+1 points each (top = equal arcs).
  _half(G, sgn, spineIn, coverIn, t, open, thin, coverEnd) {
    const toL = ([x, y]) => [sgn * (x - G[0]), y];
    const poly = [[0, G[1]], ...spineIn.map(toL), ...coverIn.map(toL)];
    for (let i = 1; i < poly.length; i++) if (poly[i][0] < poly[i - 1][0]) poly[i][0] = poly[i - 1][0];
    let seg = 1;
    const bAt = (x) => {                                              // bottom height at x' (monotone search)
      if (x <= poly[0][0]) return poly[0][1];
      while (seg < poly.length - 1 && poly[seg][0] < x) seg++;
      while (seg > 1 && poly[seg - 1][0] > x) seg--;
      const [x0, y0] = poly[seg - 1], [x1, y1] = poly[seg];
      return x1 - x0 < 1e-7 ? y1 : y0 + (y1 - y0) * clamp((x - x0) / (x1 - x0), 0, 1);
    };
    const xe = Math.max(0.05, sgn * (coverEnd[0] - G[0]) - INSET);
    const crest = open * (0.0012 + 0.2 * t) * (1 + 0.3 * thin * (t > 0.004 ? 1 : 0));
    const Yc = bAt(xe * 0.3) + t + crest;
    const rho = 0.012 + 1.7 * Math.abs(Yc - G[1]);
    const fine = [];
    let len = 0, px = 0, py = G[1];
    seg = 1;
    for (let k = 0; k <= FINE; k++) {
      const x = xe * Math.pow(k / FINE, 1.35);
      const u = x / xe;
      const hump = (u / 0.32) * Math.exp(1 - u / 0.32);
      const Y = bAt(x) + t + crest * hump;
      const r = 1 - Math.pow(1 - Math.min(1, x / rho), 2.0);
      let y = G[1] + (Y - G[1]) * r;
      y = Math.max(y, bAt(x) + 0.00025 * Math.min(1, x / 0.004));
      if (k) len += Math.hypot(x - px, y - py);
      fine.push([x, y, len]); px = x; py = y;
    }
    const top = [[0, G[1]]], bot = [[0, G[1]]];
    let k = 1;
    seg = 1;
    for (let i = 1; i <= NSEG; i++) {
      const s = len * i / NSEG;
      while (k < fine.length - 1 && fine[k][2] < s) k++;
      const [x1, y1, l1] = fine[k], [x0, y0, l0] = fine[k - 1];
      const q = clamp((s - l0) / Math.max(1e-7, l1 - l0), 0, 1);
      const x = x0 + (x1 - x0) * q;
      top.push([x, y0 + (y1 - y0) * q]);
      bot.push([x, bAt(x)]);
    }
    return { top, bot, len };
  }

  // ------------------------------------------------------------------ per-frame layout
  // coverAngle: 0 closed .. 1 open (the front cover's swing). f: share of the leaves on the left.
  update(dt) {
    for (const t of this.tasks) t.step(dt);
    this.tasks = this.tasks.filter((t) => !t.done);
    // nothing moved since the last rebuild: keep the geometry as it is (saves CPU, battery and GC stutter at rest)
    const anyBusy = this.leaves.some((l) => l.busy);
    const key = this.coverAngle + "|" + this.f + "|" + this.lift;
    if (!anyBusy && key === this._shapeKey) { this.hl.amt.value += (this.hl.target - this.hl.amt.value) * Math.min(1, dt * 12); return; }
    this._shapeKey = anyBusy ? null : key;

    const a = this.coverAngle;
    const open = smooth(clamp(a, 0, 1));
    const f = this.f;
    const TBV = TB - GAP;                         // the block is a hair thinner than the cover gap: no cover/paper contact
    const tr = TBV * (1 - f), tl = TBV * f;

    // the spine tips over as the reader moves through the book: upright when closed, already leaning near the front
    // (the thick side pulls it down so the gutter opens), flat under the gutter mid-book
    const h = f <= 0.5 ? 0.5 * (1 - Math.pow(1 - 2 * f, 5)) : 1 - 0.5 * (1 - Math.pow(2 * f - 1, 5));
    const psi = Math.PI * h * open;
    const By = Math.max(0, -T * Math.cos(psi));
    const B = [0, By], F = [-T * Math.sin(psi), By + T * Math.cos(psi)];
    this.B = new THREE.Vector2(...B); this.F = new THREE.Vector2(...F);
    const away = [-Math.cos(psi), -Math.sin(psi)], inward = [Math.cos(psi), Math.sin(psi)];
    const bulge = 0.0032;
    const spineAt = (u) => {
      const s = Math.sin(Math.PI * u) * bulge;
      return [F[0] + (B[0] - F[0]) * u + away[0] * s, Math.max(0, F[1] + (B[1] - F[1]) * u + away[1] * s)];
    };
    const spineIn = (u) => { const p = spineAt(u); return [p[0] + inward[0] * C, Math.max(C * 0.6, p[1] + inward[1] * C)]; };
    const uG = clamp(f, 0.04, 0.96);
    const G = spineIn(uG);
    this.G = G;

    // covers at rest; the thinner half springs up off the desk (it wants to close)
    const thinR = 1 - tr / TBV, thinL = 1 - tl / TBV;
    const sigR = 0.085 * Math.pow(thinR, 3) * this.lift * open;
    const sigL = 0.085 * Math.pow(thinL, 3) * this.lift;
    const backOut = this._restCover(B, +1, sigR);
    const frontRest = this._restCover(F, -1, sigL);
    const backIn = this._inner(backOut, [0, 1]);
    const spR = [], spL = [];
    for (let k = 1; k <= 8; k++) { spR.push(spineIn(uG + (1 - uG) * k / 8)); spL.push(spineIn(uG - uG * k / 8)); }
    const R = this._half(G, +1, spR, backIn, tr, open, thinR, backOut[CN]);
    // round 4: the swinging front cover never dips into the right page block (Pick up / close used to cut into it):
    // its inner face stays CLR above the right top page (+ the page's curl) wherever it passes over it
    const CLR = 0.0004;
    const rTop = R.top.map(([x, y]) => [G[0] + x, y]);
    const floorAt = (x) => {
      if (x <= rTop[0][0] || x >= rTop[NSEG][0]) return -1;
      let lo = 0, hi = NSEG;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (rTop[m][0] < x) lo = m; else hi = m; }
      const [x0, y0] = rTop[lo], [x1, y1] = rTop[hi];
      const u = (x - G[0]) / Math.max(1e-6, rTop[NSEG][0] - G[0]);
      return y0 + (y1 - y0) * clamp((x - x0) / Math.max(1e-7, x1 - x0), 0, 1) + 0.00008 + (open * (0.001 + 0.004 * thinR)) * Math.pow(u, 4) + C + CLR;
    };
    // spine inside polylines from G to each hinge (the left side needs only the cover's REST shape)
    const frontRestIn = this._inner(frontRest, [0, 1]);
    const L = this._half(G, -1, spL, frontRestIn, tl, 1, thinL, frontRest[CN]);
    // Drew 12-13: the cover is always the outermost layer. While it swings, each part of it stays on the far side of
    // every turning leaf (angle >= the leaf's at the same distance from the spine), so a page can never show through it
    let leafMax = null;
    if (a < 0.999 && this.leaves.some((l) => l.busy)) {
      const wR = R.top.map(([x, y]) => [G[0] + x, y]), wL = L.top.map(([x, y]) => [G[0] - x, y]);
      const angOf = (w) => { const out = []; for (let i = 0; i < NSEG; i++) out.push(Math.atan2(w[i + 1][1] - w[i][1], w[i + 1][0] - w[i][0])); return out; };
      const aR = angOf(wR), aL = angOf(wL).map((x) => (x < 0 ? x + 2 * Math.PI : x));
      leafMax = new Float64Array(NSEG).fill(-1e9);
      for (const lf of this.leaves) {
        if (!lf.busy) continue;
        const lag = 0.26 * lf.var;
        for (let i = 0; i < NSEG; i++) {
          const k = easeInOut(clamp(lf.p * (1 + lag) - lag * Math.pow((i + 0.5) / NSEG, 1.5), 0, 1));
          leafMax[i] = Math.max(leafMax[i], aR[i] + (aL[i] - aR[i]) * k);
        }
      }
    }
    // the front cover swings over the spine, bending as it goes (its far end trails), and settles into its rest shape
    let frontOut = frontRest;
    if (a < 0.999) {
      const segLen = W / CN;
      const angR = [];
      for (let i = 0; i < CN; i++) {
        let an = Math.atan2(frontRest[i + 1][1] - frontRest[i][1], frontRest[i + 1][0] - frontRest[i][0]);
        if (an < 0) an += 2 * Math.PI;
        angR.push(an);
      }
      const th = angR[0] * sstep(a / 0.9);
      const lag = 0.55 * Math.sin(Math.PI * clamp(a, 0, 1));
      const w = sstep((a - 0.78) / 0.22);
      frontOut = [[F[0], F[1]]];
      for (let i = 0; i < CN; i++) {
        const s = (i + 0.5) / CN;
        let an = (th - lag * Math.pow(s, 1.6)) * (1 - w) + angR[i] * w;
        if (leafMax) an = Math.max(an, leafMax[Math.min(NSEG - 1, Math.floor(s * NSEG))] + 0.035);
        const [x, y] = frontOut[i];
        let nx = x + Math.cos(an) * segLen, ny = Math.max(0, y + Math.sin(an) * segLen);
        const fl = floorAt(nx);
        if (ny < fl) {                    // keep the segment length, turn it up just enough to clear the pages
          const s2 = clamp((fl - y) / segLen, -1, 1), c2 = Math.sqrt(1 - s2 * s2);
          nx = x + Math.sign(Math.cos(an) || 1) * c2 * segLen; ny = Math.max(fl, y + s2 * segLen);
        }
        frontOut.push([nx, ny]);
      }
    }
    const frontIn = this._inner(frontOut, a > 0.5 ? [0, 1] : [inward[0], -1]);
    this._writeCover(this.backCover, backOut, backIn);
    this._writeCover(this.frontCover, frontOut, frontIn);

    // closed / opening: the right page lies flat under the cover
    this.right.position.set(G[0], 0, 0); this.left.position.set(G[0], 0, 0);
    const curlR = open * (0.001 + 0.004 * thinR), curlL = 0.001 + 0.004 * thinL;
    this._writeSheet(this.sheetR.geometry, R.top, 0.00008, curlR);
    this._writeBlock(this.blockR, R.top, R.bot, tr);
    this._writeSheet(this.sheetL.geometry, L.top, 0.00008, curlL);
    this._writeBlock(this.blockL, L.top, L.bot, tl);
    this.sheetL.visible = a > 0.98 && tl > 0.00005;
    this.blockL.mesh.visible = a > 0.98 && tl > 0.0003;
    this._rightTop = R.top; this._leftTop = L.top;
    // spine caps: G -> the spine's real inner curve (it bulges away from the pages) -> the cover's inner face -> the
    // block's first column bottom (bot[1]); the block's own head/tail caps take over from there
    const capPoly = (sgn, us, coverIn, bot) => {
      const x1 = G[0] + sgn * bot[1][0], poly = [[G[0], G[1]]];
      for (const u of us) poly.push(spineIn(u));
      for (const p of coverIn) { if (sgn * (p[0] - x1) >= 0) break; if (sgn * (p[0] - G[0]) > -0.02) poly.push(p); }
      poly.push([x1, bot[1][1]]);
      return poly;
    };
    const usR = [], usL = [];
    for (let k = 1; k <= 10; k++) { usR.push(uG + (1 - uG) * k / 10); usL.push(uG - uG * k / 10); }
    if (this.blockR.mesh.visible) this._writeSpineCap(this.capR, capPoly(+1, usR, backIn, R.bot)); else this.capR.visible = false;
    if (this.blockL.mesh.visible) this._writeSpineCap(this.capL, capPoly(-1, usL, frontRestIn, L.bot)); else this.capL.visible = false;

    // leaves, in the book frame: interpolate segment directions between the two top pages (both start at G)
    if (this.leaves.some((l) => l.busy)) {
      const wR = R.top.map(([x, y]) => [G[0] + x, y]), wL = L.top.map(([x, y]) => [G[0] - x, y]);
      const ang = (w) => { const out = []; for (let i = 0; i < NSEG; i++) out.push(Math.atan2(w[i + 1][1] - w[i][1], w[i + 1][0] - w[i][0])); return out; };
      const aR = ang(wR), aL = ang(wL).map((x) => (x < 0 ? x + 2 * Math.PI : x));
      const ddR = R.len / NSEG, ddL = L.len / NSEG;
      for (const lf of this.leaves) {
        if (!lf.busy) { lf.g.visible = false; continue; }
        lf.g.visible = true;
        const p = lf.p, lag = 0.26 * lf.var;
        const ek = (u) => easeInOut(clamp(p * (1 + lag) - lag * Math.pow(u, 1.5), 0, 1));
        const pts = [[G[0], G[1]]];
        for (let i = 0; i < NSEG; i++) {
          const k = ek((i + 0.5) / NSEG), an = aR[i] + (aL[i] - aR[i]) * k, dd = ddR + (ddL - ddR) * k;
          const [x, y] = pts[i]; pts.push([x + Math.cos(an) * dd, y + Math.sin(an) * dd]);
        }
        const air = Math.sin(Math.PI * p);
        // round 4 (flicker on chapter jumps): a leaf's height in the stack depends on which pile each part of it is
        // over. On the right the first leaf to go is the top one; on the left the last leaf to land is the top one.
        // The lift follows each segment's own progress, so two leaves never swap order where they overlap.
        const nB = lf.n, iL = lf.idx;
        const lifts = [];
        for (let i = 0; i <= NSEG; i++) {
          const k = ek(Math.min(1, i / NSEG));
          lifts.push(0.00016 + 0.00012 * ((nB - 1 - iL) * (1 - k) + iL * k));
        }
        this._writeSheet(lf.geo, pts, lifts, curlR * (1 - p) + curlL * p + 0.004 * air * lf.var);
      }
    } else for (const lf of this.leaves) lf.g.visible = false;

    // spine: rolled strip from B to F, bulging away from the pages
    const sp = this.spineGeo.attributes.position;
    for (let i = 0; i <= this.spineSeg; i++) {
      const [x, y] = spineAt(1 - i / this.spineSeg);
      sp.setXYZ(i * 2, x, y, PH / 2 + INSET); sp.setXYZ(i * 2 + 1, x, y, -PH / 2 - INSET);
    }
    sp.needsUpdate = true; this.spineGeo.computeVertexNormals(); this.spineGeo.computeBoundingSphere();
    this._frontOut = frontOut; this._backOut = backOut;

    this.hl.amt.value += (this.hl.target - this.hl.amt.value) * Math.min(1, dt * 12);
  }

  // ------------------------------------------------------------------ page content
  texFor(key) {
    if (key === "blank") return this.blankTex;
    if (key === "backlink") return this.backTex;
    if (key.startsWith("lines")) return this.lineTex[parseInt(key.slice(5)) % this.lineTex.length];
    if (key === "toc1") return this.tex.toc1;
    if (key === "toc2") return this.tex.toc2;
    if (key.startsWith("ch")) return this.chTex.get(parseInt(key.slice(2))) || this.blankTex;
    return this.blankTex;
  }
  _setSheet(sheet, key) {
    const t = this.texFor(key);
    sheet.material.map = sheet.userData.left ? this._flippedCached(t) : t;
    sheet.material.needsUpdate = true;
  }
  _flippedCached(t) {
    if (!t.userData.flipped) t.userData.flipped = this._flipped(t);
    return t.userData.flipped;
  }
  setSpread(left, right) {
    this.spread.left = left; this.spread.right = right;
    this._setSheet(this.sheetL, left); this._setSheet(this.sheetR, right);
  }

  // ------------------------------------------------------------------ animations
  _tween(dur, fn, ease = easeInOut) {
    return new Promise((res) => {
      let t = 0;
      const task = { done: false, step: (dt) => { t += dt; const k = clamp(t / dur, 0, 1); fn(ease(k), k); if (k >= 1) { task.done = true; res(); } } };
      this.tasks.push(task);
    });
  }

  // the cover falls open, touches down, springs back up a little and settles (paperbacks want to close)
  async openCover(dur = 2.4) {
    const a0 = this.coverAngle;
    await this._tween(dur, (e, k) => {
      this.coverAngle = a0 + (1 - a0) * e;
      if (k < 0.78) this.lift = 1 - smooth(k / 0.78);
      else { const q = (k - 0.78) / 0.22; this.lift = q * (1 + 0.28 * Math.sin(Math.PI * q)); }
    }, (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2));
    this.lift = 1;
  }
  async closeCover(dur = 1.6) {
    const a0 = this.coverAngle;
    await this._tween(dur, (e) => { this.coverAngle = a0 * (1 - e); });
  }

  // flip n leaves from the current spread to (left, right) ending with fraction f1
  async flipTo(f1, left, right, { leaves = 6, dur = 0.95, stagger = 0.16, firstFront = null, lastBack = null } = {}) {
    const f0 = this.f;
    const forward = f1 >= f0;
    const n = Math.max(1, Math.min(LEAVES, leaves));
    const cur = { ...this.spread };
    // what sits under the waiting leaves: the destination page on the side the leaves leave from
    if (forward) this._setSheet(this.sheetR, right); else this._setSheet(this.sheetL, left);
    const total = dur + stagger * (n - 1);
    const fTask = this._tween(total, (e) => { this.f = f0 + (f1 - f0) * e; }, (t) => t);
    const ps = [];
    for (let i = 0; i < n; i++) {
      const lf = this.leaves[i];
      lf.busy = true; lf.order = n - i; lf.p = forward ? 0 : 1;
      lf.n = n; lf.idx = forward ? i : n - 1 - i;     // idx = position in the LEFT pile once landed (0 = bottom)
      // faces: forward -> front shows the page being turned (old right), back shows the new left page
      let fKey = `lines${i}`, bKey = `lines${i + 1}`;
      if (forward) { if (i === 0) fKey = firstFront || cur.right; if (i === n - 1) bKey = lastBack || left; }
      else { if (i === 0) bKey = cur.left; if (i === n - 1) fKey = right; }
      lf.front.material.map = this.texFor(fKey); lf.front.material.needsUpdate = true;
      lf.back.material.map = this._flippedCached(this.texFor(bKey)); lf.back.material.needsUpdate = true;
      ps.push(new Promise((res) => {
        let t = -i * stagger;
        const task = { done: false, step: (dt) => {
          t += dt; const k = clamp(t / dur, 0, 1);
          lf.p = forward ? k : 1 - k;
          if (k >= 1) {
            task.done = true; lf.busy = false;
            // the landed leaf becomes the visible top page on its new side
            if (forward) this._setSheet(this.sheetL, i === n - 1 ? left : bKey);
            else this._setSheet(this.sheetR, i === n - 1 ? right : fKey);
            res();
          }
        } };
        this.tasks.push(task);
      }));
    }
    await Promise.all([fTask, ...ps]);
    this.spread.left = left; this.spread.right = right;
    this._setSheet(this.sheetL, left); this._setSheet(this.sheetR, right);
  }

  // ------------------------------------------------------------------ hover highlight on contents lines
  _installHighlight(mat, side) {
    const hl = this.hl;
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      prev.call(mat, sh, r);
      sh.uniforms.hlRect = { value: hl.rect }; sh.uniforms.hlAmt = hl.amt;
      sh.uniforms.hlSide = { get value() { return hl.side === side ? 1 : 0; } };
      sh.uniforms.hlColor = { value: new THREE.Color(0xd9a441) };
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform vec4 hlRect; uniform float hlAmt; uniform float hlSide; uniform vec3 hlColor;")
        .replace("#include <map_fragment>", `#include <map_fragment>
        {
          vec2 q = vec2(vMapUv.x, 1.0 - vMapUv.y);
          float inR = step(hlRect.x, q.x) * step(q.x, hlRect.z) * step(hlRect.y, q.y) * step(q.y, hlRect.w);
          float k = inR * hlAmt * hlSide;
          float ink = 1.0 - smoothstep(0.25, 0.75, dot(diffuseColor.rgb, vec3(0.333)));
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * vec3(1.0, 0.93, 0.80), hlColor * 0.55, ink), k);
          float ul = smoothstep(0.0025, 0.0, abs(q.y - hlRect.w + 0.004)) * step(hlRect.x + 0.02, q.x) * step(q.x, hlRect.z - 0.02);
          diffuseColor.rgb = mix(diffuseColor.rgb, hlColor * 0.8, ul * hlAmt * hlSide * 0.9);
        }`);
    };
    mat.customProgramCacheKey = () => "hl" + side + (mat.userData.flip ? 1 : 0);
  }
  setHighlight(side, uvRect) {
    if (!side) { this.hl.target = 0; return; }
    if (this.hl.side !== side || this.hl.rect.x !== uvRect[0] || this.hl.rect.y !== uvRect[1]) this.hl.amt.value = 0;
    this.hl.side = side; this.hl.rect.set(...uvRect); this.hl.target = 1;
  }


  // book-local footprint for the contact shadow
  footprint() {
    const xs = [...(this._frontOut || []), ...(this._backOut || [])].filter((p) => p[1] < 0.004).map((p) => p[0]);
    return xs.length ? { x0: Math.min(0, ...xs), x1: Math.max(W, ...xs) } : { x0: 0, x1: W };
  }
}

export const BOOK = { W, H, T, C, TB, PW, PH, TOTAL_LEAVES };
