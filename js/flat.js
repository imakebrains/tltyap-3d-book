/* No-WebGL viewer (Drew 12-11: "the whole point is it's supposed to be interactive").
   Same book, same room, same buttons, driven by frames pre-rendered from the real scene (assets/flat, made with ?capture):
   drag to look around (360 on the desk), click a chapter on the contents, Back to contents, Close / Open,
   Pick up (drag to turn it) / Put down. Plain 2D canvas, so it runs on any computer and any browser. */
(function () {
  "use strict";
  var BASE = "assets/flat/";
  var $ = function (id) { return document.getElementById(id); };
  var meta, cache = {}, waiting = {};
  var stage = $("stage"), cv = document.createElement("canvas"), ctx = cv.getContext("2d");
  // inside another site's page, vertical swipes scroll that page (only sideways drags turn the view)
  var EMBED = window.self !== window.top || /[?&]embed/.test(location.search);
  cv.setAttribute("aria-hidden", "true"); cv.style.display = "block"; cv.style.touchAction = EMBED ? "pan-y" : "none";
  stage.appendChild(cv);

  // ------------------------------------------------------------ state
  var S = { mode: "loading", az: 0, vel: 0, ch: null, idx: 0, ivel: 0, touched: false, busy: false, hover: 0, dirty: true };
  var view = null;            // what to draw: { a: path, b: path|null, k: 0..1 } or an overlay fade
  var CFG = { buyUrl: "https://theyliedtoyou.com", buyLabel: "Get your copy", openBuyInNewTab: true, chapters: "all" };   // replaced by config.js

  // ------------------------------------------------------------ images
  function load(p) {
    if (cache[p]) return Promise.resolve(cache[p]);
    if (waiting[p]) return waiting[p];
    waiting[p] = new Promise(function (res) {
      var im = new Image(); im.decoding = "async";
      im.onload = function () { cache[p] = im; delete waiting[p]; S.dirty = true; res(im); };
      im.onerror = function () { delete waiting[p]; res(null); };
      im.src = BASE + p;
    });
    return waiting[p];
  }
  function loadAll(list, n) {   // n at a time, in order
    var i = 0; n = n || 6;
    return new Promise(function (res) {
      var live = 0;
      (function next() {
        if (i >= list.length && live === 0) return res();
        while (live < n && i < list.length) { live++; load(list[i++]).then(function () { live--; next(); }); }
      })();
    });
  }
  var pad = function (i) { return ("00" + i).slice(-3); };
  var wrap = function (i) { return ((i % 72) + 72) % 72; };
  function orbitName() { return S.mode === "closed" ? "k" : S.mode === "chapter" ? "ch/" + ("0" + S.ch).slice(-2) : "c"; }
  function orbitPath(name, k) { return name + "/" + pad(wrap(k)) + ".webp"; }
  function tPath(name, i) { return "t/" + name + "/" + pad(i) + ".webp"; }
  function tList(name) { var a = []; for (var i = 0; i < meta.sets["t/" + name]; i++) a.push(tPath(name, i)); return a; }
  function orbitList(name) { return meta.sets[name].map(function (k) { return orbitPath(name, k); }); }
  function nearOrder(name) {   // frame 0 first, then outwards both ways
    var ks = meta.sets[name].slice().sort(function (a, b) { var da = Math.min(a, 72 - a), db = Math.min(b, 72 - b); return da - db; });
    return ks.map(function (k) { return orbitPath(name, k); });
  }
  // nearest loaded frame of an orbit set (so a fast drag never shows a hole while frames stream in)
  function loadedNear(name, k) {
    for (var d = 0; d < 40; d++) {
      var p1 = orbitPath(name, k + d); if (cache[p1] && inSet(name, k + d)) return p1;
      var p2 = orbitPath(name, k - d); if (cache[p2] && inSet(name, k - d)) return p2;
    }
    return null;
  }
  var NI = 144;
  function iPath(k) { return "i/" + pad(((k % NI) + NI) % NI) + ".webp"; }
  function iNear(k) { for (var d = 0; d < 72; d++) { if (cache[iPath(k + d)]) return iPath(k + d); if (cache[iPath(k - d)]) return iPath(k - d); } return null; }
  function inSet(name, k) { return meta.sets[name].indexOf(wrap(k)) >= 0; }

  // ------------------------------------------------------------ drawing
  var fit = { s: 1, ox: 0, oy: 0 };
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var W = stage.clientWidth || innerWidth, H = stage.clientHeight || innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cv.style.width = W + "px"; cv.style.height = H + "px";
    var w = meta ? meta.w : 1600, h = meta ? meta.h : 900;
    var s = Math.max(W / w, H / h);
    if (W / H < 1.3) s = Math.min(s, W / (w * 0.74));        // narrow screens: keep the whole book in view
    fit = { s: s, ox: (W - w * s) / 2, oy: (H - h * s) / 2, dpr: dpr, W: W, H: H };
    S.dirty = true;
  }
  function drawImg(im, alpha) {
    if (!im) return;
    ctx.globalAlpha = alpha;
    ctx.drawImage(im, fit.ox * fit.dpr, fit.oy * fit.dpr, meta.w * fit.s * fit.dpr, meta.h * fit.s * fit.dpr);
    ctx.globalAlpha = 1;
  }
  var maskCv = document.createElement("canvas"); maskCv.width = 160; maskCv.height = 90;
  var maskCtx = maskCv.getContext("2d"), maskKey = "";
  function decodeHit(rle) {
    if (rle._u8) return rle._u8;
    var u = new Uint8Array(160 * 90), o = 0;
    for (var i = 0; i < rle.length; i += 2) { u.fill(rle[i] > 255 ? 255 : rle[i], o, o + rle[i + 1]); o += rle[i + 1]; }
    rle._u8 = u; return u;
  }
  function hitFor(name, k) { var h = meta.hit[name]; return h && h[wrap(k)] ? decodeHit(h[wrap(k)]) : null; }
  // the orbit frame actually on screen (while frames stream in it can be a neighbour of the target): clicks and the
  // hover glow must use that frame's click map, not the target's
  function shownK() {
    var name = orbitName();
    if (!view || !view.a || view.b || view.a.indexOf(name + "/") !== 0) return null;
    return parseInt(view.a.slice(name.length + 1, name.length + 4), 10);
  }
  function drawHover() {
    if (!S.hover || S.busy || !(S.mode === "contents" || S.mode === "chapter")) return;
    var name = orbitName(), k = shownK(), map = k === null ? null : hitFor(name, k);
    if (!map) return;
    var key = name + k + ":" + S.hover;
    if (key !== maskKey) {
      maskKey = key;
      var img = maskCtx.createImageData(160, 90);
      for (var i = 0; i < map.length; i++) if (map[i] === S.hover) { img.data[i * 4] = 255; img.data[i * 4 + 1] = 205; img.data[i * 4 + 2] = 130; img.data[i * 4 + 3] = 120; }
      maskCtx.putImageData(img, 0, 0);
    }
    ctx.save(); ctx.globalCompositeOperation = "soft-light"; ctx.filter = "blur(" + Math.round(4 * fit.s * fit.dpr) + "px)";
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(maskCv, fit.ox * fit.dpr, fit.oy * fit.dpr, meta.w * fit.s * fit.dpr, meta.h * fit.s * fit.dpr);
    ctx.restore();
  }
  function render() {
    if (!meta || !view) return;
    ctx.fillStyle = "#0c0806"; ctx.fillRect(0, 0, cv.width, cv.height);
    drawImg(cache[view.a], 1);
    if (view.b && view.k > 0.001) drawImg(cache[view.b], view.k);
    if (view.over && view.ok > 0.001) drawImg(cache[view.over], view.ok);
    drawHover();
  }
  function orbitView() {
    var name, f;
    if (S.mode === "inspect") {   // 144 steps of 2.5 degrees, blended: reads as a smooth turn
      f = Math.floor(S.idx); var k = S.idx - f, pa = iPath(f), pb = iPath(f + 1);
      view = { a: cache[pa] ? pa : (iNear(f) || view.a), b: cache[pa] && cache[pb] ? pb : null, k: k }; return;
    }
    name = orbitName();           // the desk orbit snaps to the nearest sharp frame (5 degree steps), no ghosting
    view = { a: loadedNear(name, Math.round(S.az)) || (view && view.a), b: null, k: 0 };
  }

  // ------------------------------------------------------------ animation helpers
  var ease = function (k) { return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
  function tween(dur, fn) {
    return new Promise(function (res) {
      var t0 = performance.now();
      (function step() { var k = Math.min(1, (performance.now() - t0) / (dur * 1000)); fn(k); S.dirty = true; if (k < 1) requestAnimationFrame(step); else res(); })();
    });
  }
  function azHome() {   // back to the front view the transitions were filmed from
    var from = S.az, to = Math.round(from / 72) * 72; S.vel = 0;
    if (S.mode === "chapter") to = 0;
    if (Math.abs(to - from) < 0.05) { S.az = 0; return Promise.resolve(); }
    var dur = Math.min(0.9, 0.25 + Math.abs(to - from) * 0.02);
    return tween(dur, function (k) { S.az = from + (to - from) * ease(k); orbitView(); }).then(function () { S.az = 0; });
  }
  function play(name, opts) {
    opts = opts || {};
    var list = tList(name);
    return loadAll(list, 8).then(function () {
      return new Promise(function (res) {
        var t0 = performance.now(), n = list.length;
        (function step() {
          var i = Math.min(n - 1, Math.floor((performance.now() - t0) / (1000 / 30)));
          view = { a: list[i], b: null, k: 0 };
          if (opts.fadeOut) { var fk = 1 - i / opts.fadeOut.frames; if (fk > 0) { view.over = opts.fadeOut.path; view.ok = ease(fk); } }
          S.dirty = true;
          if (i < n - 1) requestAnimationFrame(step); else res();
        })();
      });
    });
  }
  function crossfade(fromPath, toPath, dur) {
    return load(toPath).then(function () { return tween(dur, function (k) { view = { a: fromPath, b: toPath, k: ease(k) }; }); });
  }
  function run(fn) {
    if (S.busy) return; S.busy = true; S.hover = 0; setTip(null); updateButtons();
    Promise.resolve().then(fn).catch(function (e) { console.error(e); }).then(function () { S.busy = false; updateButtons(); orbitView(); S.dirty = true; });
  }

  // ------------------------------------------------------------ actions (mirror the 3D page)
  function chPath(n, k) { return orbitPath("ch/" + ("0" + n).slice(-2), k || 0); }
  function goChapter(n) {
    if (meta.enabled.indexOf(n) < 0) return;
    if (S.mode === "chapter" && S.ch === n) return;
    run(function () {
      var p = Promise.resolve();
      if (S.mode === "closed") p = p.then(azHome).then(function () { return play("open"); }).then(function () { S.mode = "contents"; });
      else if (S.mode === "chapter") p = p.then(azHome).then(function () { return play("ch2c", { fadeOut: { path: chPath(S.ch), frames: 10 } }); });
      else p = p.then(azHome);
      return p.then(function () { load(chPath(n)); return play("c2ch"); })
        .then(function () { var last = tList("c2ch").pop(); return crossfade(last, chPath(n), 0.45); })
        .then(function () { S.mode = "chapter"; S.ch = n; S.az = 0; announce("Chapter " + n + ": " + title(n) + ". First page."); prefetchChapter(n); });
    });
  }
  function goContents() {
    if (S.mode !== "chapter") return;
    run(function () {
      return azHome().then(function () { return play("ch2c", { fadeOut: { path: chPath(S.ch), frames: 10 } }); })
        .then(function () { S.mode = "contents"; S.ch = null; S.az = 0; announce("Contents"); });
    });
  }
  function toContentsStill() {   // a chapter spread fades to the contents spread before the book closes
    if (S.mode !== "chapter") return Promise.resolve();
    return azHome().then(function () { return crossfade(chPath(S.ch), orbitPath("c", 0), 0.35); }).then(function () { S.mode = "contents"; S.ch = null; });
  }
  function closeBook() {
    wantClosed();
    run(function () {
      return toContentsStill().then(azHome).then(function () { return play("close"); })
        .then(function () { S.mode = "closed"; S.az = 0; announce("Book closed"); });
    });
  }
  function openBook() {
    run(function () {
      return azHome().then(function () { return play("open"); }).then(function () { S.mode = "contents"; S.az = 0; announce("Contents"); });
    });
  }
  function pickUp() {
    wantClosed(); wantHeld();
    run(function () {
      var p = Promise.resolve();
      if (S.mode === "chapter" || S.mode === "contents") p = toContentsStill().then(azHome).then(function () { return play("close"); }).then(function () { S.mode = "closed"; });
      return p.then(azHome).then(function () { return play("lift"); })
        .then(function () { return crossfade(tList("lift").pop(), iPath(0), 0.3); })
        .then(function () { S.mode = "inspect"; S.idx = 0; S.ivel = 0; S.touched = false; announce("Holding the book. Drag to turn it."); });
    });
  }
  function putDown() {
    if (S.mode !== "inspect") return;
    run(function () {
      var from = S.idx, to = Math.round(from / NI) * NI; S.ivel = 0;
      return tween(Math.min(1, 0.3 + Math.abs(to - from) * 0.015), function (k) { S.idx = from + (to - from) * ease(k); orbitView(); })
        .then(function () { S.idx = 0; return crossfade(iPath(0), tList("lower")[0], 0.25); })
        .then(function () { return play("lower"); })
        .then(function () { S.mode = "closed"; S.az = 0; announce("Book back on the desk"); });
    });
  }
  function title(n) { for (var i = 0; i < meta.chapters.length; i++) if (meta.chapters[i].n === n) return meta.chapters[i].title; return ""; }
  function prefetchChapter(n) { loadAll(orbitList("ch/" + ("0" + n).slice(-2)), 4); }
  function iList() { var a = []; for (var i = 0; i < NI; i++) a.push(iPath(i)); return a; }
  // the closed-book orbit and the held-book turntable only load once someone goes there
  var closedSet = false, heldSet = false;
  function wantClosed() { if (closedSet) return; closedSet = true; loadAll(tList("open").concat(nearOrder("k"), tList("lift"), tList("lower")), 6); }
  function wantHeld() { if (heldSet) return; heldSet = true; loadAll(iList(), 6); }

  // ------------------------------------------------------------ input
  var down = null, tip = $("tip"), coarse = matchMedia("(pointer: coarse)").matches;
  function frameXY(ev) {
    var r = cv.getBoundingClientRect();
    return { x: (ev.clientX - r.left - fit.ox) / (meta.w * fit.s), y: (ev.clientY - r.top - fit.oy) / (meta.h * fit.s) };
  }
  function codeAt(ev) {
    if (S.mode === "inspect") return 0;
    var f = frameXY(ev); if (f.x < 0 || f.y < 0 || f.x >= 1 || f.y >= 1) return 0;
    var k = shownK(), map = k === null ? null : hitFor(orbitName(), k); if (!map) return 0;
    var cx = Math.floor(f.x * 160), cy = Math.floor(f.y * 90), c = map[cy * 160 + cx];
    if (S.mode === "chapter" && c !== 200) {      // the Back to contents link is small: forgive a near miss
      for (var dy = -3; dy <= 3; dy++) for (var dx = -2; dx <= 2; dx++) {
        var yy = cy + dy, xx = cx + dx; if (yy >= 0 && yy < 90 && xx >= 0 && xx < 160 && map[yy * 160 + xx] === 200) return 200;
      }
    }
    return c;
  }
  function setTip(text, ev) {
    if (!text || coarse) { tip.classList.remove("show"); return; }
    tip.textContent = text; tip.classList.add("show");
    tip.style.transform = "translate(" + (ev.clientX + 16) + "px, " + (ev.clientY + 14) + "px)";
  }
  function announce(t) { $("live").textContent = t; }
  var radPerPx = function () { return 2 * Math.PI * 0.55 / fit.H; };     // same feel as the 3D page's orbit
  var STEP = 5 * Math.PI / 180, ISTEP = function () { return 2 * Math.PI / NI; };
  cv.addEventListener("pointerdown", function (ev) {
    down = { x: ev.clientX, y: ev.clientY, lx: ev.clientX, t: performance.now(), moved: 0 };
    S.vel = 0; S.ivel = 0; if (S.mode === "inspect") S.touched = true;
    cv.setPointerCapture && cv.setPointerCapture(ev.pointerId);
  });
  cv.addEventListener("pointermove", function (ev) {
    if (!meta || S.mode === "loading") return;
    if (down) {
      var dx = ev.clientX - down.lx, now = performance.now(), dt = Math.max(8, now - down.t) / 1000;
      down.moved = Math.max(down.moved, Math.hypot(ev.clientX - down.x, ev.clientY - (down.y || 0)));
      down.lx = ev.clientX; down.t = now;
      if (S.busy) return;
      if (S.mode === "inspect") { var d = dx * 3.2 / fit.H / ISTEP(); S.idx += d; S.ivel = d / dt; }
      else { var a = -dx * radPerPx() / STEP; S.az = clampAz(S.az + a); S.vel = a / dt; }
      S.hover = 0; setTip(null); orbitView(); S.dirty = true;
      cv.style.cursor = "grabbing"; return;
    }
    if (S.busy) { cv.style.cursor = ""; return; }
    if (S.mode === "inspect") { cv.style.cursor = "grab"; return; }
    var c = codeAt(ev), cur = "grab";
    if (S.mode === "contents" && c > 0 && c < 200) { S.hover = c; cur = "pointer"; setTip("Chapter " + c + " · " + title(c), ev); }
    else if (S.mode === "chapter" && c === 200) { S.hover = 200; cur = "pointer"; setTip("Back to the contents", ev); }
    else { S.hover = 0; setTip(null); if (c === 201) cur = "pointer"; }
    S.dirty = true; cv.style.cursor = cur;
  });
  function up(ev) {
    if (!down) return;
    var moved = down.moved; down = null; cv.style.cursor = "grab";
    if (moved > 7 || S.busy || S.mode === "inspect") return;
    var c = codeAt(ev);
    if (S.mode === "closed") { if (c) openBook(); return; }
    if (S.mode === "contents" && c > 0 && c < 200) { goChapter(c); return; }
    if (S.mode === "chapter" && c === 200) { goContents(); return; }
    if (c === 201 && (S.mode === "contents" || S.mode === "chapter")) closeBook();
  }
  cv.addEventListener("pointerup", up);
  cv.addEventListener("pointercancel", function () { down = null; });
  cv.addEventListener("pointerleave", function () { if (!down) { S.hover = 0; setTip(null); S.dirty = true; } });
  function clampAz(a) { return S.mode === "chapter" ? Math.max(-6, Math.min(6, a)) : a; }

  // ------------------------------------------------------------ buttons (the same ones as the 3D page)
  function updateButtons() {
    var m = S.mode, b = S.busy;
    $("contentsBtn").hidden = b || m !== "chapter";
    $("closeBtn").hidden = b || !(m === "contents" || m === "chapter");
    $("openBtn").hidden = b || m !== "closed";
    $("inspectBtn").hidden = b || ["closed", "contents", "chapter"].indexOf(m) < 0;
    $("putBtn").hidden = b || m !== "inspect";
    $("replayBtn").hidden = true; $("skip").hidden = true;
  }
  function wire() {
    var cta = $("cta"); cta.href = CFG.buyUrl; cta.textContent = CFG.buyLabel;
    if (CFG.openBuyInNewTab) { cta.target = "_blank"; cta.rel = "noopener"; } else if (EMBED) cta.target = "_top";
    $("contentsBtn").onclick = goContents;
    $("closeBtn").onclick = closeBook;
    $("openBtn").onclick = openBook;
    $("inspectBtn").onclick = pickUp;
    $("putBtn").onclick = putDown;
    addEventListener("keydown", function (e) { if (e.key === "Escape") { if (S.mode === "chapter") goContents(); else if (S.mode === "inspect") putDown(); } });
    var list = $("chapterList");
    meta.chapters.forEach(function (c) {
      var bt = document.createElement("button"); bt.textContent = "Chapter " + c.n + ": " + c.title;
      bt.disabled = meta.enabled.indexOf(c.n) < 0;
      bt.onclick = function () { if (["contents", "chapter", "closed"].indexOf(S.mode) >= 0) goChapter(c.n); };
      var li = document.createElement("li"); li.appendChild(bt); list.appendChild(li);
    });
    addEventListener("resize", resize);
  }

  // ------------------------------------------------------------ loop
  var last = performance.now();
  function loop(now) {
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!S.busy && !down && meta && S.mode !== "loading") {
      if (S.mode === "inspect") {
        if (!S.touched) S.ivel = 0.35 / ISTEP();          // the same gentle turntable as the 3D page until touched
        else S.ivel *= Math.pow(0.04, dt);
        if (Math.abs(S.ivel) > 0.01) { S.idx += S.ivel * dt; orbitView(); S.dirty = true; }
      } else if (Math.abs(S.vel) > 0.01) {
        S.az = clampAz(S.az + S.vel * dt); S.vel *= Math.pow(0.02, dt); orbitView(); S.dirty = true;
      }
    }
    if (S.dirty) { S.dirty = false; render(); }
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ start
  window.__flat = S;
  // settings come from the same config.js as the 3D page (buy link, label, which chapters open)
  import(new URL("config.js", document.baseURI).href).then(function (mod) { var c = mod.default || {}; for (var k in c) CFG[k] = c[k]; }).catch(function () {})
  .then(function () { return fetch(BASE + "meta.json"); })
  .then(function (r) { if (!r.ok) throw new Error("meta " + r.status); return r.json(); }).then(function (m) {
    meta = m; if (typeof meta.sets.i === "number") NI = meta.sets.i;
    if (Array.isArray(CFG.chapters)) meta.enabled = meta.enabled.filter(function (n) { return CFG.chapters.indexOf(n) >= 0; });
    resize(); wire();
    var bar = $("bar"), pct = $("pct");
    var first = nearOrder("c").slice(0, 9);   // the front view and its neighbours, then go
    var got = 0;
    return Promise.all(first.map(function (p) { return load(p).then(function () { got++; if (bar) bar.style.transform = "scaleX(" + got / first.length + ")"; if (pct) pct.textContent = Math.round(got / first.length * 100) + "%"; }); }));
  }).then(function () {
    if (!cache[orbitPath("c", 0)]) throw new Error("first frames did not load");
    S.mode = "contents"; S.az = 0; orbitView(); S.dirty = true; updateButtons();
    var l = $("loader"); if (l) l.classList.add("done");
    $("ui").classList.add("live");
    var h = $("hint"); if (h) { h.textContent = coarse ? "Drag to look around · tap a chapter" : "Drag to look around · click a chapter"; h.classList.add("show"); setTimeout(function () { h.classList.remove("show"); }, 7000); }
    requestAnimationFrame(loop);
    // stream in what the open book needs, most likely next first; the closed and held sets wait until wanted
    var rest = nearOrder("c").slice(9);
    var chFronts = meta.enabled.map(function (n) { return chPath(n); });
    return loadAll(rest, 6).then(function () { return loadAll(tList("c2ch").concat(tList("ch2c"), chFronts, tList("close")), 6); });
  }).catch(function (e) {
    console.error(e);
    window.__failed = true;
    var p = $("pct"); if (p) { p.style.textTransform = "none"; p.textContent = "Could not load the book. Check the connection and reload."; }
  });
})();
