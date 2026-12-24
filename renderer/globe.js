/*
 * The globe from GNOT's films: machines all over a sphere, joined into one network, with small lights of work
 * travelling between them. Plain script, no library. The website and the GNOT app draw it with this same file.
 *
 *   var g = GonkaGlobe(canvas, { n, link, seed, ink, glow, place, speed, tilt })
 *   g.set("idle" | "working")                 "working": an answer is on its way
 *   g.stop()                                  when the canvas goes away
 *
 *   n      how many machines stand on the sphere            link   how close two must be to be joined (0.4 to 0.7)
 *   ink    the colour of machines and links                 glow   the colour of the lights
 *          (each "r,g,b" or "#rrggbb", or a function that returns one: it is read again every second, so a
 *           change of the app's look is followed)
 *   place  function (width, height) -> { cx, cy, R } in pixels: where the globe stands in the canvas
 *
 * "working": the whole network is at work. More lights travel, and a soft wave of light goes over the machines.
 * No single machine is picked out: the answer comes from the network.
 * Drawn about 30 times a second, only while the canvas is on the page and on screen and the tab is visible.
 * It stands still when the computer asks for less motion.
 */
(function () {
  "use strict";
  function rng(seed) { var s = (seed >>> 0) || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  function hash(n) { var x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
  function rgb(c, fallback) {
    c = String(typeof c === "function" ? c() : c || "").trim();
    var m = /^#([0-9a-f]{6})$/i.exec(c);
    if (m) { var v = parseInt(m[1], 16); return (v >> 16) + "," + ((v >> 8) & 255) + "," + (v & 255); }
    m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c);
    if (m) return parseInt(m[1] + m[1], 16) + "," + parseInt(m[2] + m[2], 16) + "," + parseInt(m[3] + m[3], 16);
    m = /(\d+)\D+(\d+)\D+(\d+)/.exec(c);
    return m ? m[1] + "," + m[2] + "," + m[3] : fallback;
  }

  window.GonkaGlobe = function (cv, opt) {
    var o = opt || {};
    var ctx = cv && cv.getContext && cv.getContext("2d");
    if (!ctx) return { set: function () {}, stop: function () {} };
    var n = o.n || 110, reach = o.link || 0.5, speed = o.speed === undefined ? 0.11 : o.speed, tilt = o.tilt === undefined ? 0.36 : o.tilt;
    var still = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    var rand = rng(o.seed || 5), pts = [], links = [], order = [], i, j;

    // the machines: a golden-angle spiral over the sphere, each nudged a little so it does not look ruled
    for (i = 0; i < n; i++) {
      var y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), th = i * 2.39996 + (rand() - 0.5) * 0.5;
      pts.push({ x: Math.cos(th) * r, y: y, z: Math.sin(th) * r, s: 0.75 + rand() * 0.8, lit: rand() < 0.2, ph: rand() * 6.2832, sx: 0, sy: 0, d: 0 });
      order.push(i);
    }
    for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
      var dx = pts[i].x - pts[j].x, dy = pts[i].y - pts[j].y, dz = pts[i].z - pts[j].z;
      if (dx * dx + dy * dy + dz * dz < reach * reach) links.push({ a: i, b: j, k: links.length });
    }

    var S = { w: 0, h: 0, cx: 0, cy: 0, R: 1, raf: 0, drawn: 0, last: 0, t: 0, rot: o.rot || 0.6, mode: "idle", work: 0, run: 0, seen: true, dead: false, empty: false, ink: "255,255,255", glow: "150,214,180", read: -9 };

    function size() {
      var b = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!b.width || !b.height) return false;
      S.w = b.width; S.h = b.height;
      // Giving a canvas its size empties it, even when that is the size it already has. So only when it changed.
      var pw = Math.round(S.w * dpr), ph = Math.round(S.h * dpr);
      if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; S.empty = true; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var p = o.place ? o.place(S.w, S.h) : { cx: S.w / 2, cy: S.h / 2, R: Math.min(S.w, S.h) / 2 * 0.9 };
      S.cx = p.cx; S.cy = p.cy; S.R = Math.max(8, p.R);
      return true;
    }

    function dot(x, y, r, colour, a) { ctx.fillStyle = "rgba(" + colour + "," + a + ")"; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill(); }
    function halo(x, y, r, colour, a) {
      var g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, "rgba(" + colour + "," + a + ")"); g.addColorStop(1, "rgba(" + colour + ",0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
    }

    function draw(dt) {
      var w = S.w, h = S.h, cx = S.cx, cy = S.cy, R = S.R, t = S.t, ink = S.ink, glow = S.glow, q, p, l, a, b, f;
      var k = Math.max(0.5, Math.min(1.3, R / 210));                // small globes get finer marks
      // how much the network is at work, 0 to 1: it rises and falls softly, it does not jump
      S.work += ((S.mode === "working" ? 1 : 0) - S.work) * Math.min(1, dt * 3.2);
      var work = S.work;
      S.rot += dt * speed * (1 + work * 0.9);
      var cr = Math.cos(S.rot), sr = Math.sin(S.rot), ct = Math.cos(tilt), st = Math.sin(tilt);
      for (q = 0; q < n; q++) {
        p = pts[q];
        var x1 = p.x * cr + p.z * sr, z1 = -p.x * sr + p.z * cr, y2 = p.y * ct - z1 * st, z2 = p.y * st + z1 * ct;
        p.sx = cx + x1 * R; p.sy = cy + y2 * R; p.d = z2;             // d: -1 at the back, 1 at the front
      }
      ctx.clearRect(0, 0, w, h); S.empty = false;

      // the sphere itself: a faint body, lit from the upper left, and a rim
      var body = ctx.createRadialGradient(cx - R * 0.34, cy - R * 0.38, R * 0.05, cx, cy, R);
      body.addColorStop(0, "rgba(" + ink + ",0.085)"); body.addColorStop(0.6, "rgba(" + ink + ",0.03)"); body.addColorStop(1, "rgba(" + ink + ",0.012)");
      ctx.fillStyle = body; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = "rgba(" + ink + ",0.16)"; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.stroke();

      // the links, brighter towards the front
      for (q = 0; q < links.length; q++) {
        l = links[q]; a = pts[l.a]; b = pts[l.b]; f = ((a.d + b.d) / 2 + 1) / 2;
        ctx.strokeStyle = "rgba(" + ink + "," + (0.035 + 0.33 * f * f).toFixed(3) + ")";
        ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
      }

      // the lights of work, on links of the side that faces us
      var busy = 0.3 + 0.5 * work;
      for (q = 0; q < links.length; q++) {
        l = links[q]; if (hash(l.k * 7.31) > busy) continue;
        a = pts[l.a]; b = pts[l.b]; if (a.d + b.d < 0.3) continue;
        f = ((a.d + b.d) / 2 + 1) / 2;
        var u = (S.run * (0.3 + hash(l.k) * 0.45) + hash(l.k * 13)) % 1; if (hash(l.k * 3.7) > 0.5) u = 1 - u;
        var px = a.sx + (b.sx - a.sx) * u, py = a.sy + (b.sy - a.sy) * u, fade = Math.sin(u * Math.PI);
        halo(px, py, (7 + 2 * work) * k, glow, (0.55 + 0.2 * work) * fade * f);
        dot(px, py, 1.25 * k, ink, 0.95 * fade * f);
      }

      // the machines, the far ones first
      order.sort(function (m1, m2) { return pts[m1].d - pts[m2].d; });
      for (q = 0; q < n; q++) {
        p = pts[order[q]]; f = (p.d + 1) / 2;
        var pr = (0.85 + 1.75 * f) * p.s * k;
        if (p.lit && p.d > -0.1) halo(p.sx, p.sy, pr * 5.5, glow, (0.2 + 0.12 * Math.sin(t * 1.5 + p.ph)) * f);
        // at work: a wave of light goes over the machines, all round the globe
        if (work > 0.02 && p.d > -0.25) {
          var wave = Math.sin(t * 3.1 - (p.sx - cx) / R * 2.6 - (p.sy - cy) / R * 1.4 + p.ph * 0.35);
          if (wave > 0.2) halo(p.sx, p.sy, pr * (5 + 3 * wave), glow, 0.46 * (wave - 0.2) * f * work);
        }
        dot(p.sx, p.sy, pr, ink, 0.16 + 0.84 * f * f);
      }
    }

    function frame(now) {
      S.raf = 0;
      if (S.dead) return;
      if (!cv.isConnected) { stop(); return; }                      // the page took the canvas away
      if (document.hidden || !S.seen) return;                       // started again when it is back
      if (!still && now - S.drawn < 30) { S.raf = requestAnimationFrame(frame); return; }
      var dt = Math.min(0.06, (now - (S.last || now)) / 1000); S.last = now; S.drawn = now; S.t += dt; S.run += dt * (1 + S.work * 1.5);
      if (S.t - S.read > 1) { S.read = S.t; S.ink = rgb(o.ink, "255,255,255"); S.glow = rgb(o.glow, "150,214,180"); }
      if (!S.w && !size()) { S.raf = requestAnimationFrame(frame); return; }
      draw(still ? 0 : dt);
      if (!still) S.raf = requestAnimationFrame(frame);
    }
    function go() { if (!S.raf && !S.dead) { S.last = 0; S.raf = requestAnimationFrame(frame); } }
    // The window or the canvas changed its size. A phone says so again and again while its browser bars come and go
    // under a moving finger. When the canvas was emptied it is drawn again at once, so it never shows empty.
    function onSize() { if (!size()) return; if (S.empty && S.drawn) draw(0); go(); }
    function onShow() { if (!document.hidden) go(); }
    function stop() {
      S.dead = true;
      if (S.raf) cancelAnimationFrame(S.raf);
      window.removeEventListener("resize", onSize); document.removeEventListener("visibilitychange", onShow);
      if (ro) ro.disconnect(); if (io) io.disconnect();
    }

    var ro = null, io = null;
    window.addEventListener("resize", onSize); document.addEventListener("visibilitychange", onShow);
    if (window.ResizeObserver) { ro = new ResizeObserver(onSize); ro.observe(cv); }
    if (window.IntersectionObserver) { io = new IntersectionObserver(function (es) { S.seen = es[es.length - 1].isIntersecting; if (S.seen) go(); }); io.observe(cv); }
    size(); go();

    return {
      set: function (mode) {
        mode = mode === "working" ? "working" : "idle";
        if (mode === S.mode) return;
        S.mode = mode;
        if (still) S.work = mode === "working" ? 1 : 0;    // no motion asked for: the state shows at once
        go();
      },
      stop: stop,
    };
  };
})();
