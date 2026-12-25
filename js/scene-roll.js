/* RollScene: a physical 3D piano roll.
 * Canvas 2D with a real perspective camera. World axes: x = time (notes travel towards -x),
 * y = up, z = lane (larger z is closer to the camera). The playhead sits at x = 0. */
(function () {
  'use strict';

  // ---- Constants -----------------------------------------------------------------------------
  var LANES = 14, LOOP = 128, STEP = 0.5;              // 8 bars of 16 steps; one step = 0.5 units
  var SPAN = LOOP * STEP, HALF = LANES / 2;
  var SPEED = 4.6 * STEP;                              // world units per second
  var X_LEFT = -13, X_RIGHT = 13.5;                    // deck extent on the time axis
  var Z_FAR = -HALF - 0.45, Z_NEAR = HALF + 1.15;
  var DECK = 0.75;                                     // deck thickness
  var INTRO = 1.8, DROP = 0.5;                         // seconds
  var HEATS = 16, FOGS = 8;                            // steps of the colour lookup table
  var TOP = 0, BEVEL = 1, FRONT = 2, SIDE = 3, INK = 4;
  var HIST = 64;                                       // band history, 60 samples per second
  var SHADOW_X = 0.42, SHADOW_Z = 0.5;                 // floor shadow offset per unit of height
  var BG = [22, 28, 33], WARM = [255, 248, 238], NIGHT = [16, 24, 38];
  // bass = wind (teal), chords = stellar (violet), melody = autumn (green), playhead = orange
  var COLORS = [[79, 176, 174], [154, 123, 224], [141, 191, 90], [232, 122, 43]];
  var SHARP = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(v) { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); }
  function outExpo(v) { return v >= 1 ? 1 : v <= 0 ? 0 : 1 - Math.pow(2, -10 * v); }
  function mix(a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }
  function css(c) { return 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')'; }

  // Every colour a block can have, prebuilt so a frame never creates strings.
  function buildShades() {
    var out = [];
    COLORS.forEach(function (base) {
      for (var face = 0; face < 5; face++) {
        for (var h = 0; h < HEATS; h++) {
          var heat = h / (HEATS - 1), c;
          if (face === TOP) c = mix(base, WARM, heat * 0.5);
          else if (face === BEVEL) c = mix(base, WARM, 0.34 + heat * 0.5);
          else if (face === FRONT) c = mix(mix(base, NIGHT, 0.42), base, heat * 0.55);
          else if (face === SIDE) c = mix(mix(base, NIGHT, 0.64), base, heat * 0.35);
          else c = mix(mix(base, NIGHT, 0.36), base, heat * 0.2);
          for (var f = 0; f < FOGS; f++) out.push(css(mix(c, BG, f / (FOGS - 1) * 0.6)));
        }
      }
    });
    return out;
  }

  // ---- Pattern: arranged from the loudness envelopes of the three songs ------------------------
  function buildNotes() {
    var data = window.WAVEFORMS || {}, lanes = [], i;
    for (i = 0; i < LANES; i++) lanes.push([]);

    function peak(song, slice) {                       // synthetic curve if the data is missing
      var p = data[song] && data[song].peaks;
      if (!p || !p.length) return 0.55 + 0.35 * Math.sin(slice * 0.7) * Math.sin(slice * 0.23);
      return clamp(p[Math.floor(slice) % p.length] || 0, 0, 1);
    }
    function mean(song, from, count) {
      for (var s = 0, k = 0; k < count; k++) s += peak(song, from + k);
      return s / count;
    }
    function add(lane, step, len, color, song, slice) {
      var wave = null, n = Math.round(len * 2.6);
      if (len >= 4) {                                  // long clips carry an engraved waveform
        wave = new Float32Array(n);
        for (var k = 0; k < n; k++) wave[k] = 0.04 + 0.27 * Math.pow(peak(song, slice + k), 1.5);
      }
      var x = ((step * STEP - X_LEFT) % SPAN) + X_LEFT;
      lanes[lane].push({
        start: step * STEP, len: len * STEP - 0.12, z: lane - HALF, color: color, wave: wave,
        vel: 0.25 + 0.75 * peak(song, slice), x: x, h: 0, v: 0, lift: 0, heat: 0,
        delay: 0.3 + 0.75 * Math.min(1, Math.abs(x) / 13) + 0.018 * lane, landed: false
      });
    }

    var voicings = [[0, 2, 4], [1, 3, 5], [0, 3, 5], [1, 2, 4]], roots = [2, 0, 1, 2];
    var melody = [0, 3, 6, 8, 10, 12, 14];
    for (var bar = 0; bar < LOOP / 16; bar++) {
      var at = bar * 16, chord = Math.floor(bar / 2) % 4;
      // Chords: louder passages of "stellar" are stabbed, quieter ones are held.
      var loud = mean('stellar', 8 + bar * 12, 12);
      var hits = loud > 0.68 ? [0, 6, 6, 5, 12, 3] : loud > 0.56 ? [0, 9, 10, 5] : [0, 14];
      for (i = 0; i < hits.length; i += 2) {
        for (var v = 0; v < 3; v++) add(3 + voicings[chord][v], at + hits[i], hits[i + 1], 1, 'stellar', 8 + bar * 12 + i * 3 + v);
      }
      // Bass: root notes, with a syncopated push where "wind" is loud.
      var low = mean('wind', 25 + bar * 10, 10);
      add(roots[chord], at, low > 0.5 ? 6 : 10, 0, 'wind', 26 + bar * 10);
      if (low > 0.35) add(roots[chord], at + 11, 2, 0, 'wind', 30 + bar * 10);
      if (low > 0.5) add((roots[chord] + 1) % 3, at + 7, 3, 0, 'wind', 33 + bar * 10);
      add((roots[chord] + 2) % 3, at + 14, 2, 0, 'wind', 34 + bar * 10);
      // Melody: pitch contour is the loudness contour of "autumn".
      var last = -1;
      for (i = 0; i < melody.length; i++) {
        var slice = 14 + bar * 7 + i, p = peak('autumn', slice);
        if (i && p < 0.42) continue;
        var row = clamp(Math.round((p - 0.3) / 0.62 * 4), 0, 4);
        if (row === last) row = row === 4 ? 3 : row + 1;
        last = row;
        add(9 + row, at + melody[i], (i + 1 < melody.length ? melody[i + 1] : 16) - melody[i], 2, 'autumn', slice);
      }
    }
    return lanes;
  }

  // ---- Scene -----------------------------------------------------------------------------------
  function mount(canvas, opts) {
    opts = opts || {};
    var ctx = canvas && canvas.getContext && canvas.getContext('2d', { alpha: false });
    if (!ctx) return { setAudio: function () {}, destroy: function () {} };

    var still = !!opts.reducedMotion;
    var lanes = buildNotes(), shades = buildShades();
    var W = 0, H = 0, dpr = 1, narrow = false, mask = null;
    var time = 0, scroll = 0, intro = 0;
    var raf = 0, lastStamp = 0, onScreen = true, dead = false;

    // Reusable buffers.
    var corners = new Float64Array(16), order = new Array(64), keys = new Float64Array(64);
    var px = 0, py = 0, pz = 1;                        // result of project()
    var rings = [], ringNext = 0, i;
    for (i = 0; i < 28; i++) rings.push({ age: 9, x: 0, z: 0, power: 0, color: 0 });

    // Audio: targets, smoothed values, and a short history that lets levels roll along the lanes.
    var bandIn = new Float32Array(LANES), band = new Float32Array(LANES);
    var hist = new Float32Array(LANES * HIST), histPos = 0, histClock = 0, levelIn = 0, level = 0;

    var pointer = { x: 0, y: 0, tx: 0, ty: 0, cx: 0, cy: 0, on: 0, target: 0, wx: 0, wz: 0 };
    var cam = { x: 0, y: 0, z: 0, rx: 1, rz: 0, ux: 0, uy: 1, uz: 0, fx: 0, fy: 0, fz: -1, f: 1, ox: 0, oy: 0, dist: 30 };

    // ---- Camera ----
    function setCamera() {
      var k = still ? 1 : outExpo(intro / (INTRO + 0.3));
      var yaw = 0.47 + (1 - k) * 0.55 + pointer.x * 0.1 + Math.sin(time * 0.21) * 0.022;
      var pitch = 0.64 + (1 - k) * 0.4 - pointer.y * 0.06 + Math.sin(time * 0.16 + 1) * 0.014;
      var dist = cam.dist = 30 + (1 - k) * 12 - level * 0.8;
      var cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
      cam.fx = -sy * cp; cam.fy = -sp; cam.fz = -cy * cp;
      cam.rx = cy; cam.rz = -sy;
      cam.ux = -sy * sp; cam.uy = cp; cam.uz = -cy * sp;
      var lookX = narrow ? 0.6 : 1;
      cam.x = lookX - cam.fx * dist; cam.y = 0.4 - cam.fy * dist; cam.z = -cam.fz * dist;
      cam.f = narrow ? Math.max(W * 1.5, H * 0.72) : Math.max(W * 0.95, Math.min(W * 1.05, H * 1.38));
      cam.ox = W * (narrow ? 0.52 : 0.8);
      cam.oy = H * (narrow ? 0.25 : 0.475);
    }

    function project(x, y, z) {
      x -= cam.x; y -= cam.y; z -= cam.z;
      pz = Math.max(1, x * cam.fx + y * cam.fy + z * cam.fz);
      var s = cam.f / pz;
      px = cam.ox + (x * cam.rx + z * cam.rz) * s;
      py = cam.oy - (x * cam.ux + y * cam.uy + z * cam.uz) * s;
    }

    // Where the pointer ray meets the block tops, in world units.
    function castPointer() {
      var a = (pointer.cx - cam.ox) / cam.f, b = (cam.oy - pointer.cy) / cam.f;
      var dy = cam.fy + cam.uy * b;
      if (dy > -0.05) { pointer.wx = pointer.wz = 999; return; }
      var t = (0.5 - cam.y) / dy;
      pointer.wx = cam.x + t * (cam.fx + cam.rx * a + cam.ux * b);
      pointer.wz = cam.z + t * (cam.fz + cam.rz * a + cam.uz * b);
    }

    // ---- Simulation ----
    function emitRing(n) {
      var r = rings[ringNext];
      ringNext = (ringNext + 1) % rings.length;
      r.age = 0; r.x = 0; r.z = n.z + 0.5; r.power = n.vel; r.color = n.color;
    }

    function step(dt) {
      time += dt; intro += dt;
      var moved = dt * SPEED * smooth((intro - 0.95) / 0.85), l, i;
      scroll = (scroll + moved) % SPAN;

      var ease = 1 - Math.exp(-dt * 4.5);
      pointer.x += (pointer.tx - pointer.x) * ease;
      pointer.y += (pointer.ty - pointer.y) * ease;
      pointer.on += (pointer.target - pointer.on) * ease;

      // Fast attack, slow release.
      level += (levelIn - level) * (1 - Math.exp(-dt * (levelIn > level ? 18 : 5)));
      for (l = 0; l < LANES; l++) {
        band[l] += (bandIn[l] - band[l]) * (1 - Math.exp(-dt * (bandIn[l] > band[l] ? 24 : 7)));
      }
      for (histClock += dt * 60; histClock >= 1; histClock--) {
        histPos = (histPos + 1) % HIST;
        for (l = 0; l < LANES; l++) hist[l * HIST + histPos] = band[l];
      }
      for (i = 0; i < rings.length; i++) { rings[i].age += dt; rings[i].x -= moved; }

      var sub = Math.ceil(dt / 0.009), sdt = dt / sub;
      for (l = 0; l < LANES; l++) {
        for (i = 0; i < lanes[l].length; i++) moveNote(lanes[l][i], l, dt, sub, sdt);
      }
    }

    function moveNote(n, lane, dt, sub, sdt) {
      var before = n.x;
      var x = n.x = ((n.start - scroll - X_LEFT + n.len + SPAN * 2) % SPAN) + X_LEFT - n.len;
      if (x > X_RIGHT) { n.h = 0.3; n.v = n.heat = n.lift = 0; return; }

      if (!n.landed && intro > n.delay + DROP) { n.landed = true; n.v = -5; }  // squash on landing
      var hit = before > 0 && x <= 0 && before < 2;
      if (hit) { n.v += 5 + 7 * n.vel; n.heat = 1; emitRing(n); }

      // Unplayed notes rest low, sounding notes stand tall, played notes settle in between.
      var playing = x <= 0 && x + n.len > 0;
      var goal = playing ? 0.95 + n.vel * 1.25 : x > 0 ? 0.3 + n.vel * 0.32 : 0.36 + n.vel * 0.5;
      for (var s = 0; s < sub; s++) {
        n.v += ((goal - n.h) * 230 - n.v * 9.5) * sdt;
        n.h += n.v * sdt;
      }
      if (n.h < 0.1) { n.h = 0.1; if (n.v < 0) n.v *= -0.3; }
      var warm = playing ? 0.42 : 0;
      n.heat += (warm - n.heat) * (1 - Math.exp(-dt * (playing ? 5 : 3)));

      // The pointer lifts blocks off the deck; distance is measured to the block, not its centre.
      var dx = pointer.wx - clamp(pointer.wx, x, x + n.len), dz = pointer.wz - n.z - 0.5;
      var near = Math.exp(-(dx * dx + dz * dz) / 5) * pointer.on;
      n.lift += (near * 1.4 - n.lift) * (1 - Math.exp(-dt * 9));
    }

    // ---- Drawing helpers ----
    function trace(a, b, c, d) {
      ctx.beginPath();
      ctx.moveTo(corners[a * 2], corners[a * 2 + 1]); ctx.lineTo(corners[b * 2], corners[b * 2 + 1]);
      ctx.lineTo(corners[c * 2], corners[c * 2 + 1]); ctx.lineTo(corners[d * 2], corners[d * 2 + 1]);
      ctx.closePath();
    }
    function quad(a, b, c, d, style) {
      trace(a, b, c, d);
      ctx.fillStyle = ctx.strokeStyle = style;
      ctx.fill(); ctx.stroke();                        // hairline hides seams between faces
    }
    // Corners 0-3 are the rectangle at height y (from offset 0), 4-7 the one below it.
    function rect(offset, x0, x1, z0, z1, y) {
      for (var k = 0; k < 4; k++) {
        project(k === 1 || k === 2 ? x1 : x0, y, k > 1 ? z1 : z0);
        corners[(offset + k) * 2] = px; corners[(offset + k) * 2 + 1] = py;
      }
    }
    function to(x, y, z) { project(x, y, z); ctx.lineTo(px, py); }
    function line(x0, y0, z0, x1, y1, z1) { project(x0, y0, z0); ctx.moveTo(px, py); to(x1, y1, z1); }
    function shadeBase(color, heat, fog) {
      return (color * 5 * HEATS + Math.round(clamp(heat, 0, 1) * (HEATS - 1))) * FOGS + fog;
    }

    function box(x0, x1, z0, z1, y0, y1, color, heat) {
      project((x0 + x1) / 2, y1, (z0 + z1) / 2);       // more haze with distance
      var fog = Math.round(clamp((pz - cam.dist + 3) / 17, 0, 1) * (FOGS - 1));
      var base = shadeBase(color, heat, fog), row = HEATS * FOGS;
      rect(0, x0, x1, z0, z1, y1);
      rect(4, x0, x1, z0, z1, y0);
      if (cam.x > x1) quad(1, 2, 6, 5, shades[base + SIDE * row]);
      else if (cam.x < x0) quad(0, 3, 7, 4, shades[base + SIDE * row]);
      quad(3, 2, 6, 7, shades[base + FRONT * row]);    // the camera is always on the near side
      quad(0, 1, 2, 3, shades[base + BEVEL * row]);    // bright rim, then the inset top face
      var e = Math.min(0.075, (x1 - x0) * 0.2);
      rect(0, x0 + e, x1 - e, z0 + e, z1 - e, y1);
      quad(0, 1, 2, 3, shades[base + TOP * row]);
      return shades[base + INK * row];
    }

    // Final geometry of a note this frame. Returns false when there is nothing to draw.
    var gx0 = 0, gx1 = 0, gz0 = 0, gz1 = 0, gy0 = 0, gy1 = 0;
    function shape(n, lane) {
      if (n.x > X_RIGHT - 0.3) return false;
      var p = still ? 1 : clamp((intro - n.delay) / DROP, 0, 1);
      if (p <= 0) return false;
      gx0 = Math.max(n.x, X_LEFT + 0.2); gx1 = Math.min(n.x + n.len, X_RIGHT - 0.2);
      if (gx1 - gx0 < 0.06) return false;
      // Rise out of the deck at the right end and sink back into it at the left end.
      var edge = smooth((X_RIGHT - n.x) / 2.5) * smooth((n.x + n.len - X_LEFT) / 3);
      var mid = Math.abs((gx0 + gx1) / 2);
      var ago = Math.min(HIST - 1, Math.floor(mid * 2.6));
      var sound = hist[lane * HIST + (histPos - ago + HIST) % HIST];
      var swell = 0.07 * (1 + Math.sin(time * 1.3 - mid * 0.55 + lane * 0.45));
      var h = Math.max(0.05, (n.h + swell + sound * (2.3 - mid * 0.06)) * edge);
      gz0 = n.z + 0.07; gz1 = n.z + 0.93;
      if (p < 1) {                                     // intro: fall under gravity while growing
        var grow = smooth(p * 1.7), cx = (gx0 + gx1) / 2, cz = (gz0 + gz1) / 2;
        gx0 += (cx - gx0) * (1 - grow); gx1 += (cx - gx1) * (1 - grow);
        gz0 += (cz - gz0) * (1 - grow); gz1 += (cz - gz1) * (1 - grow);
      }
      gy0 = n.lift * edge + 6.5 * (1 - p * p);
      gy1 = gy0 + h;
      return true;
    }

    function drawDeck(x0, x1) {
      rect(0, x0, x1, Z_FAR, Z_NEAR, 0);
      rect(4, x0, x1, Z_FAR, Z_NEAR, -DECK);
      if (cam.x > x1) quad(1, 2, 6, 5, '#232D34');
      quad(3, 2, 6, 7, '#2B3740');
      quad(0, 1, 2, 3, '#212B32');
      for (var l = 0; l < LANES; l++) {                // darker rows, like the sharps of a keyboard
        if (!SHARP[l]) continue;
        rect(0, x0, x1, l - HALF, l - HALF + 1, 0);
        quad(0, 1, 2, 3, '#1B242A');
      }
      ctx.beginPath();
      for (l = 0; l <= LANES; l++) line(x0, 0, l - HALF, x1, 0, l - HALF);
      // Beat lines travel with the notes; bar lines are stronger.
      var beat = 4 * STEP, first = Math.ceil((x0 + scroll) / beat), last = Math.floor((x1 + scroll) / beat), b;
      for (b = first; b <= last; b++) if (b % 4) line(b * beat - scroll, 0, -HALF, b * beat - scroll, 0, HALF);
      ctx.strokeStyle = '#2C373F'; ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath();
      for (b = first; b <= last; b++) if (b % 4 === 0) line(b * beat - scroll, 0, -HALF, b * beat - scroll, 0, Z_NEAR);
      line(x0, 0, Z_NEAR, x1, 0, Z_NEAR); line(x1, 0, Z_NEAR, x1, 0, Z_FAR);
      ctx.strokeStyle = '#4A5A65'; ctx.lineWidth = 1.4; ctx.stroke();
    }

    function drawShadows() {                           // one path, one fill: overlaps stay even
      ctx.beginPath();
      for (var l = 0; l < LANES; l++) {
        for (var i = 0; i < lanes[l].length; i++) {
          if (!shape(lanes[l][i], l)) continue;
          var ax = gy0 * SHADOW_X, az = gy0 * SHADOW_Z, bx = gy1 * SHADOW_X, bz = gy1 * SHADOW_Z;
          line(gx0 + ax, 0, gz0 + az, gx1 + ax, 0, gz0 + az);
          to(gx1 + bx, 0, gz0 + bz); to(gx1 + bx, 0, gz1 + bz);
          to(gx0 + bx, 0, gz1 + bz); to(gx0 + ax, 0, gz1 + az);
          ctx.closePath();
        }
      }
      ctx.fillStyle = 'rgba(10,14,18,0.62)'; ctx.fill();
    }

    function drawRings() {
      for (var i = 0; i < rings.length; i++) {
        var r = rings[i], life = 1.15 + r.power * 0.5, t = r.age / life;
        if (t >= 1) continue;
        var radius = 0.5 + (2 + r.power * 2.4) * (1 - Math.pow(1 - t, 2.4));
        ctx.beginPath();
        for (var a = 0; a < 44; a++) to(r.x + Math.cos(a / 7) * radius, 0, r.z + Math.sin(a / 7) * radius);
        ctx.closePath();                               // 44 points at 1/7 rad: a full turn
        ctx.globalAlpha = (1 - t) * (1 - t);
        ctx.strokeStyle = shades[shadeBase(r.color, 0.5, 0)];
        ctx.lineWidth = 1 + 1.2 * (1 - t); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    function drawNote(n, lane) {
      if (!shape(n, lane)) return;
      var ink = box(gx0, gx1, gz0, gz1, gy0, gy1, n.color, n.heat), k;
      if (n.wave && n.landed) {                        // engraved waveform, cut at the deck ends
        var gap = (n.len - 0.44) / (n.wave.length - 1), mid = (gz0 + gz1) / 2;
        ctx.beginPath();
        for (k = 0; k < n.wave.length; k++) {
          var x = n.x + 0.22 + k * gap;
          if (x > gx0 + 0.15 && x < gx1 - 0.15) line(x, gy1, mid - n.wave[k], x, gy1, mid + n.wave[k]);
        }
        ctx.strokeStyle = ink; ctx.lineWidth = gap * 0.6 * cam.f / pz; ctx.stroke(); ctx.lineWidth = 0.7;
      }
      if (gx0 < 0 && gx1 > 0 && intro > 0.7) {         // the playhead drapes over the block
        ctx.beginPath();
        line(0, gy1, gz0, 0, gy1, gz1); to(0, gy0, gz1);
        ctx.strokeStyle = '#E87A2B'; ctx.lineWidth = narrow ? 2 : 3; ctx.stroke();
        ctx.lineWidth = 0.7;
      }
    }

    // Exact painter's order. Lanes are separated by planes of constant z and the camera is on the
    // near side, so far lanes go first. Inside a lane, blocks are separated by planes of constant
    // x, so the ones furthest from the camera's x go first.
    function drawLane(l) {
      var count = 0, list = lanes[l], i, j;
      for (i = 0; i < list.length; i++) {
        var n = list[i];
        if (n.x > X_RIGHT) continue;
        var key = Math.max(0, n.x - cam.x, cam.x - n.x - n.len);
        for (j = count++; j > 0 && keys[j - 1] < key; j--) { keys[j] = keys[j - 1]; order[j] = order[j - 1]; }
        keys[j] = key; order[j] = n;
      }
      for (i = 0; i < count; i++) drawNote(order[i], l);
    }

    function draw() {
      if (!W || !H) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineJoin = 'round';
      ctx.fillStyle = '#161C21'; ctx.fillRect(0, 0, W, H);

      var open = still ? 1 : outExpo(intro / 1.1);
      if (open > 0.001) {
        var x0 = X_LEFT * open, x1 = X_RIGHT * open;
        ctx.lineWidth = 0.7;
        drawDeck(x0, x1);
        ctx.save();                                    // rings and shadows stay on the deck
        rect(0, x0, x1, Z_FAR, Z_NEAR, 0); trace(0, 1, 2, 3); ctx.clip();
        drawRings(); drawShadows();
        ctx.restore();
        var cut = still ? 1 : smooth((intro - 0.35) / 0.6);  // playhead slides across the deck
        ctx.beginPath();
        line(0, 0, HALF + 0.3, 0, 0, HALF + 0.3 - (LANES + 0.5) * cut);
        ctx.strokeStyle = '#E87A2B'; ctx.lineWidth = narrow ? 2 : 3; ctx.stroke();
        ctx.lineWidth = 0.7;
        for (var l = 0; l < LANES; l++) drawLane(l);
        // Playhead handle: a solid orange slider that ticks on every beat.
        var phase = (scroll / (4 * STEP)) % 1, tick = Math.exp(-phase * 7) * 0.16 + level * 0.25;
        if (cut > 0) box(-0.42, 0.42, HALF + 0.22, HALF + 0.92, 0, (0.5 + tick) * cut, 3, tick);
      }
      ctx.fillStyle = mask; ctx.fillRect(0, 0, W, H);
    }

    // ---- Lifecycle ----
    function resize() {
      var w = canvas.clientWidth, h = canvas.clientHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !h) { W = H = 0; return; }
      W = w; H = h; narrow = W < 800;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      // Quiet zone for the headline: left on wide screens, lower half on narrow ones.
      mask = narrow ? ctx.createLinearGradient(0, H * 0.36, 0, H * 0.52) : ctx.createLinearGradient(W * 0.54, 0, W * 0.66, 0);
      var stops = [0, 0.12, 0.35, 0.65, 1], alpha = [0.86, 0.8, 0.5, 0.16, 0];
      for (var s = 0; s < 5; s++) {
        mask.addColorStop(narrow ? 1 - stops[s] : stops[s], 'rgba(22,28,33,' + alpha[s] + ')');
      }
      setCamera(); draw();
    }

    function frame(now) {
      raf = 0;
      if (dead) return;
      var dt = clamp((now - lastStamp) / 1000, 0, 0.05);
      lastStamp = now;
      if (Math.min(2, window.devicePixelRatio || 1) !== dpr) resize();
      castPointer();
      step(dt); setCamera(); draw();
      raf = requestAnimationFrame(frame);
    }
    function wake() {                                  // start or stop the loop as visibility changes
      var run = !still && !dead && onScreen && !document.hidden;
      if (run && !raf) { lastStamp = performance.now(); raf = requestAnimationFrame(frame); }
      if (!run && raf) { cancelAnimationFrame(raf); raf = 0; }
    }
    function onMove(e) {
      if (e.pointerType === 'touch') return;
      var box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      pointer.cx = e.clientX - box.left; pointer.cy = e.clientY - box.top;
      pointer.tx = clamp(pointer.cx / box.width * 2 - 1, -1, 1);
      pointer.ty = clamp(pointer.cy / box.height * 2 - 1, -1, 1);
      pointer.target = 1;
    }
    function onLeave() { pointer.tx = pointer.ty = pointer.target = 0; }

    var root = document.documentElement;
    if (still) {                                       // run the simulation unseen, then hold one frame
      scroll = 13.2;
      setCamera(); pointer.wx = pointer.wz = 999;
      for (i = 0; i < 420; i++) step(1 / 60);
    }
    resize();
    var sizeWatch = new ResizeObserver(resize), viewWatch = null;
    sizeWatch.observe(canvas);
    if (!still) {
      window.addEventListener('pointermove', onMove, { passive: true });
      root.addEventListener('pointerleave', onLeave);
      document.addEventListener('visibilitychange', wake);
      viewWatch = new IntersectionObserver(function (entries) {
        onScreen = entries[entries.length - 1].isIntersecting; wake();
      });
      viewWatch.observe(canvas);
      wake();
    }

    return {
      setAudio: function (bands, lvl) {
        if (still || dead) return;
        levelIn = clamp(+lvl || 0, 0, 1);
        var size = bands ? bands.length : 0;
        for (var l = 0; l < LANES; l++) {              // lane 0 is the far, low end of the keyboard
          var from = Math.floor(l * size / LANES), to = Math.max(from + 1, Math.floor((l + 1) * size / LANES)), sum = 0;
          for (var b = from; b < to && b < size; b++) sum += bands[b];
          bandIn[l] = clamp(sum / (to - from) || 0, 0, 1);
        }
      },
      destroy: function () {
        dead = true;
        wake();                                        // cancels the pending frame
        sizeWatch.disconnect();
        if (viewWatch) viewWatch.disconnect();
        window.removeEventListener('pointermove', onMove);
        root.removeEventListener('pointerleave', onLeave);
        document.removeEventListener('visibilitychange', wake);
      }
    };
  }

  window.RollScene = { mount: mount };
})();
