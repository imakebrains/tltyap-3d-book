// The library around the desk: real geometry (round 2). Shelves, walls, floor, rug, reading chair, lamp and the tall
// paned windows are one mesh from Blender (room_static.glb); every shelf book is one instance of a 4-face box drawn with
// a generated spine atlas. Light is a Cycles bake of irradiance (sun through the real window, bounce, contact shadows),
// stored as (E/k)^(1/3) in 8-bit lightmaps; albedo (wood, floor boards, spines) stays sharp on top. Fog gives the haze.
// (The first version, a box-projected 360 panorama, is kept in room_pano_v1.js.)
import * as THREE from "three";

const B2T = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);   // Blender -> three

const COMMON_FRAG = /* glsl */`
  uniform sampler2D lm; uniform float lmK; uniform vec3 color; uniform vec3 emissive;
  vec3 irr(vec2 uv) { vec3 v = texture2D(lm, uv).rgb; return lmK * v * v * v; }
`;
function shaderMat({ vertex, fragment, uniforms, defines = {} }) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, uniforms]),
    vertexShader: vertex, fragmentShader: fragment, fog: true, defines,
  });
}

// ---------------------------------------------------------------- static room
const STATIC_VS = /* glsl */`
  attribute vec2 uv1;
  varying vec2 vUv; varying vec2 vLm;
  #include <fog_pars_vertex>
  void main() {
    vUv = vec2(uv.x, 1.0 - uv.y);          // back to Blender metres (glTF flips v)
    vLm = uv1;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const STATIC_FS = /* glsl */`
  ${COMMON_FRAG}
  uniform sampler2D map; uniform vec4 mapXf;      // uv = (metres - mapXf.xy) * mapXf.zw
  varying vec2 vUv; varying vec2 vLm;
  #include <fog_pars_fragment>
  void main() {
    vec3 a = color;
    #ifdef USE_ALBEDO
      a *= texture2D(map, (vUv - mapXf.xy) * mapXf.zw).rgb;
    #endif
    gl_FragColor = vec4(a * irr(vLm) + emissive, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

// ---------------------------------------------------------------- instanced books
const BOOKS_VS = /* glsl */`
  attribute vec2 fst; attribute float fid; attribute vec2 iData;
  uniform float nc; uniform vec4 cells[4];
  varying vec2 vLm; varying vec2 vAt; varying float vFid;
  #include <fog_pars_vertex>
  void main() {
    int f = int(fid + 0.5);
    vec4 r = f == 0 ? cells[0] : f == 1 ? cells[1] : f == 2 ? cells[2] : cells[3];
    float cell = iData.y;
    vec2 cc = vec2(mod(cell, nc), floor(cell / nc));
    vLm = (cc + r.xy + fst * (r.zw - r.xy)) / nc;
    float d = iData.x;
    vec2 dc = vec2(mod(d, 16.0), floor(d / 16.0));
    vec2 l;
    if (f == 0) l = vec2(0.03 + fst.x * 0.69, 0.995 - fst.y * 0.99);        // spine art (top of the design = head)
    else if (f == 1) l = vec2(0.94 + fst.x * 0.04, 0.2 + fst.y * 0.6);        // top: the page block
    else l = vec2(0.78 + fst.x * 0.12, 0.98 - fst.y * 0.96);                 // sides: the cover cloth
    vAt = (dc + l) / vec2(16.0, 4.0);
    vFid = fid;
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const BOOKS_FS = /* glsl */`
  ${COMMON_FRAG}
  uniform sampler2D atlas;
  varying vec2 vLm; varying vec2 vAt; varying float vFid;
  #include <fog_pars_fragment>
  void main() {
    vec3 a = texture2D(atlas, vAt).rgb;
    gl_FragColor = vec4(a * irr(vLm), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

function bookGeometry() {
  // unit book in Blender-local axes: x across the spine, y depth (-y = spine), z up from the shelf (0..1)
  const F = [
    [[-.5, -.5, 0], [.5, -.5, 0], [.5, -.5, 1], [-.5, -.5, 1], (p) => [p[0] + .5, p[2]]],
    [[-.5, -.5, 1], [.5, -.5, 1], [.5, .5, 1], [-.5, .5, 1], (p) => [p[0] + .5, p[1] + .5]],
    [[.5, -.5, 0], [.5, .5, 0], [.5, .5, 1], [.5, -.5, 1], (p) => [p[1] + .5, p[2]]],
    [[-.5, -.5, 0], [-.5, .5, 0], [-.5, .5, 1], [-.5, -.5, 1], (p) => [p[1] + .5, p[2]]],
  ];
  const pos = [], fst = [], fid = [], idx = [];
  F.forEach((f, k) => {
    const base = pos.length / 3;
    for (let j = 0; j < 4; j++) { pos.push(...f[j]); fst.push(...f[4](f[j])); fid.push(k); }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("fst", new THREE.Float32BufferAttribute(fst, 2));
  g.setAttribute("fid", new THREE.Float32BufferAttribute(fid, 1));
  g.setIndex(idx);
  return g;
}

// sky seen through the windows: warm bright day with soft dark tree shapes (bloom does the rest)
function skyTexture() {
  const c = document.createElement("canvas"); c.width = 512; c.height = 256;
  const g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, "#fff6e6"); gr.addColorStop(0.55, "#fbe7c8"); gr.addColorStop(1, "#d9c49a");
  g.fillStyle = gr; g.fillRect(0, 0, 512, 256);
  g.filter = "blur(10px)";
  let s = 7; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 70; i++) {
    const x = rnd() * 512, y = 150 + rnd() * 120, r = 20 + rnd() * 50;
    g.fillStyle = `rgba(${70 + rnd() * 40},${78 + rnd() * 40},${44 + rnd() * 30},${0.35 + rnd() * 0.35})`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeLibrary({ glb, books, atlas, lmStatic, lmBooks, maps, info }) {
  const grp = new THREE.Group(); grp.name = "library";
  const L = info.lightmaps;
  for (const t of [lmStatic, lmBooks]) { t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }
  lmStatic.flipY = false; lmBooks.flipY = true;
  lmStatic.needsUpdate = lmBooks.needsUpdate = true;

  // ---- static: one material per kind
  const lin = (r, g, b) => new THREE.Color(r, g, b);
  const KIND = {
    floor:   { map: maps.floor, xf: [0, 0, 1 / 2.2, 1 / 2.2], color: lin(0.85, 0.8, 0.75) },
    shelf:   { map: maps.walnut, xf: [0, 0, 1 / 1.1, 1 / 1.1], color: lin(0.42, 0.357, 0.315) },
    frame:   { map: maps.walnut, xf: [0, 0, 1 / 1.1, 1 / 1.1], color: lin(0.3, 0.255, 0.225) },
    leather: { map: maps.leather, xf: [0, 0, 1 / 0.45, 1 / 0.45], color: lin(0.32, 0.13, 0.07) },
    rug:     { map: maps.rug, xf: [0.1 - 1.5, -1.75 - 2.1, 1 / 3.0, 1 / 4.2], color: lin(1, 1, 1) },
    globe:   { map: maps.globe, xf: [0, 0, 1 / 0.44, 1 / 0.44], color: lin(0.55, 0.5, 0.42) },
    wall:    { color: lin(0.16, 0.115, 0.08) },
    ceil:    { color: lin(0.12, 0.09, 0.065) },
    brass:   { color: lin(0.5, 0.36, 0.16) },
    // round 4: lamp shades are closed fabric walls (outer + inner surface + rims). The outer face glows softly as if
    // the bulb shone through the linen; the inner face is lit hot by the bulb; the bulb itself blooms.
    shade:    { color: lin(0.55, 0.42, 0.28), emissive: lin(1.0, 0.62, 0.32).multiplyScalar(0.42) },
    shade_in: { color: lin(0.7, 0.55, 0.36), emissive: lin(1.0, 0.66, 0.36).multiplyScalar(1.6) },
    bulb:     { color: lin(0.2, 0.18, 0.15), emissive: lin(1.0, 0.8, 0.55).multiplyScalar(4.0) },
  };
  const mats = {};
  const matFor = (name) => {
    const kind = (name || "").replace(/^rm_/, "").replace(/\.\d+$/, "");
    if (mats[kind]) return mats[kind];
    const k = KIND[kind] || { color: lin(0.2, 0.15, 0.1) };
    if (k.map) { k.map.wrapS = k.map.wrapT = THREE.RepeatWrapping; k.map.colorSpace = THREE.SRGBColorSpace; k.map.flipY = false; k.map.needsUpdate = true; }
    const m = shaderMat({
      vertex: STATIC_VS, fragment: STATIC_FS, defines: k.map ? { USE_ALBEDO: "" } : {},
      uniforms: { lm: { value: lmStatic }, lmK: { value: L.room_static.k }, color: { value: k.color },
        emissive: { value: k.emissive || new THREE.Color(0, 0, 0) }, map: { value: k.map || null },
        mapXf: { value: new THREE.Vector4(...(k.xf || [0, 0, 1, 1])) } },
    });
    if (k.map && kind === "rug") k.map.wrapS = k.map.wrapT = THREE.ClampToEdgeWrapping;
    return (mats[kind] = m);
  };
  glb.scene.traverse((o) => {
    if (!o.isMesh) return;
    o.material = Array.isArray(o.material) ? o.material.map((m) => matFor(m.name)) : matFor(o.material.name);
    o.castShadow = o.receiveShadow = false;
    o.renderOrder = -5;
  });
  grp.add(glb.scene);

  // ---- books: instances
  const n = books.length / 10;
  const geo = bookGeometry();
  const iData = new Float32Array(n * 2);
  const mb = new THREE.Matrix4(), mt = new THREE.Matrix4(), rz = new THREE.Matrix4(), ry = new THREE.Matrix4(), sc = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const [cx, cy, cz, w, d, h, yaw, lean, des, cell] = books.subarray(i * 10, i * 10 + 10);
    iData[i * 2] = des; iData[i * 2 + 1] = cell;
  }
  geo.setAttribute("iData", new THREE.InstancedBufferAttribute(iData, 2));
  atlas.colorSpace = THREE.SRGBColorSpace; atlas.flipY = false; atlas.anisotropy = 8; atlas.needsUpdate = true;
  const cells = ["spine", "top", "sxp", "sxn"].map((k) => new THREE.Vector4(...info.cell[k]));
  const bmat = shaderMat({
    vertex: BOOKS_VS, fragment: BOOKS_FS,
    uniforms: { lm: { value: lmBooks }, lmK: { value: L.room_books.k }, color: { value: new THREE.Color(1, 1, 1) },
      emissive: { value: new THREE.Color(0, 0, 0) }, atlas: { value: atlas }, nc: { value: info.nc }, cells: { value: cells } },
  });
  bmat.side = THREE.DoubleSide;
  const im = new THREE.InstancedMesh(geo, bmat, n);
  for (let i = 0; i < n; i++) {
    const [cx, cy, cz, w, d, h, yaw, lean] = books.subarray(i * 10, i * 10 + 8);
    mt.makeTranslation(cx, cy, cz); rz.makeRotationZ(yaw); ry.makeRotationY(lean); sc.makeScale(w, d, h);
    mb.copy(B2T).multiply(mt).multiply(rz).multiply(ry).multiply(sc);
    im.setMatrixAt(i, mb);
  }
  im.instanceMatrix.needsUpdate = true;
  im.computeBoundingSphere();
  im.frustumCulled = false;
  im.renderOrder = -5;
  grp.add(im);

  // ---- the day outside the windows
  const [X0, X1, Y0, Y1, Z0, Z1] = info.room;
  const [wz0, wz1] = info.win_z;
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(Y1 - Y0 + 3, (wz1 - wz0) * 2.2),
    new THREE.MeshBasicMaterial({ map: skyTexture(), color: new THREE.Color(2.6, 2.4, 2.1), fog: false }));
  sky.rotation.y = Math.PI / 2;                       // faces +x (into the room)
  sky.position.set(X0 - 1.2, (wz0 + wz1) / 2, -(Y0 + Y1) / 2);
  grp.add(sky);
  return grp;
}
