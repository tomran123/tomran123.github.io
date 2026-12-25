/* PortraitScene, the hero background: "particle portrait".
 * About 13,000 dots stream in from the left as three stacked song waveforms and
 * assemble into a halftone portrait. All per-dot motion lives in the vertex
 * shader; the CPU only eases a handful of uniforms each frame.
 * The canvas must get its size from CSS (e.g. position:absolute; inset:0). */
(function () {
  'use strict';

  const DOTS = 13000, BANDS = 32;
  const SAMPLE = 512;            // the portrait is read back at this resolution
  const INTRO = 1.8, SWEEP = 8;  // seconds: assembly, one playhead pass
  const NARROW = 800;            // CSS px; below this the headline is in the lower half
  const SONGS = ['autumn', 'stellar', 'wind'];
  const hex = (n) => [n >> 16, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const BG = hex(0x161c21), GRID = hex(0x2c373f), ORANGE = hex(0xe87a2b);
  const LANES = [hex(0x8dbf5a), hex(0x9a7be0), hex(0x4fb0ae)];
  // Tone ramps, dark to light: cool for hair, blazer and shirt, warm for skin.
  const COOL = [[0, hex(0x3a606c)], [0.22, hex(0x4f9298)], [0.55, hex(0x93adb4)], [1, hex(0xe9eef0)]];
  const WARM = [[0, hex(0x8a5238)], [0.35, hex(0xc9723e)], [0.7, hex(0xecb286)], [1, hex(0xfaeee0)]];
  // Dot attributes: name, floats, float offset.
  const ATTRS = [['aHome', 2, 0], ['aWave', 2, 2], ['aMeta', 4, 4], ['aColor', 3, 8], ['aPeaks', 3, 11]];
  const STRIDE = 14;
  const SCALARS = [['song', 'uSong'], ['time', 'uTime'], ['intro', 'uIntro'], ['live', 'uLive'], ['level', 'uLevel']];

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const step = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  function ramp(stops, v) {
    let i = 1;
    while (i < stops.length - 1 && v > stops[i][0]) i++;
    const [a, from] = stops[i - 1], [b, to] = stops[i];
    return mix3(from, to, clamp((v - a) / (b - a), 0, 1));
  }

  /* ---------- shaders ---------- */
  // Strength of the drawing at a point: 1 on the stage, 0.2 behind the headline.
  const ZONE = `
    uniform vec3 uZone; // axis (0 = x, 1 = y), dim edge, full edge
    float zone(vec2 p) {
      float k = clamp((mix(p.x, p.y, uZone.x) - uZone.y) / (uZone.z - uZone.y), 0.0, 1.0);
      return mix(0.2, 1.0, k * k * (3.0 - 2.0 * k));
    }`;
  const TO_CLIP = 'vec4(pos / uRes * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0)';
  const vec3 = (c) => `vec3(${c.map((v) => v.toFixed(4)).join(',')})`;

  const DOT_VS = `
    precision highp float;
    attribute vec2 aHome;   // place in the portrait square, 0..1
    attribute vec2 aWave;   // place in the waveform block, 0..1
    attribute vec4 aMeta;   // dot diameter in cells, depth, lane, random
    attribute vec3 aColor;
    attribute vec3 aPeaks;  // loudness of each song at this column
    uniform vec2 uRes, uSway;
    uniform vec3 uPointer;  // x, y, strength
    uniform vec4 uBox;      // portrait x, y, size; cell size in px
    uniform vec4 uWaveBox;
    uniform float uDpr, uTime, uIntro, uLive, uLevel, uHead, uSong, uBands[${BANDS}];
    varying vec4 vColor;
    varying float vSize;
    ${ZONE}
    void main() {
      float cell = uBox.w, lane = aMeta.z, seed = aMeta.w;
      // Portrait position, with depth parallax: the face moves more than the shoulders.
      vec2 pos = uBox.xy + aHome * uBox.z + uSway * aMeta.y * cell * uLive;

      // Equalizer: each slice of rows follows one band, lows at the bottom. The
      // push grows toward the silhouette so the face itself stays readable.
      float slot = clamp(floor((1.0 - aHome.y) * ${BANDS}.0), 0.0, ${BANDS - 1}.0);
      float band = uBands[int(slot)], side = aHome.x - 0.5;
      pos.x += band * uBox.z * (side * abs(side) * 0.62 + (mod(slot, 2.0) - 0.5) * 0.014);

      // Playhead: a soft lead-in, then a trail that lifts as high as the song is loud.
      float d = (uHead - pos.x) / uBox.z;
      float hit = (d > 0.0 ? exp(-d * d * 420.0) : exp(-d * d * 2600.0)) * uLive;
      float peak = uSong < 0.5 ? aPeaks.x : (uSong < 1.5 ? aPeaks.y : aPeaks.z);
      pos.y -= hit * (0.2 + 1.0 * peak) * cell;

      // A slow diagonal shimmer in dot size, plus the music.
      float shimmer = 0.03 * sin(aHome.x * 9.0 + aHome.y * 6.0 - uTime * 1.1);
      float size = aMeta.x * (1.0 + uLive * (shimmer + 0.1 * uLevel + 0.1 * band) + 0.14 * hit);

      // Intro: the waveforms slide in from the left, their right end peels off first.
      float rest = pow(1.0 - clamp((uIntro - lane * 0.06) / 0.85, 0.0, 1.0), 3.0);
      vec2 from = uWaveBox.xy + aWave * uWaveBox.zw - vec2(rest * uRes.x * 1.08, 0.0);
      float p = clamp((uIntro - 0.55 - 0.42 * (1.0 - aHome.x) - 0.08 * seed) / 0.75, 0.0, 1.0);
      float e = p * p * p * (p * (p * 6.0 - 15.0) + 10.0);
      pos = mix(from, pos, e);
      pos.y += sin(p * 3.14159) * (seed - 0.5) * uBox.z * 0.16;

      // Pointer: dots spread apart and thin out around it, without tearing a hole.
      vec2 away = pos - uPointer.xy;
      float near = max(0.0, 1.0 - length(away) / (uBox.z * 0.16));
      near *= near * uPointer.z;
      pos += away * near * 0.4;

      vec3 laneColor = lane < 0.5 ? ${vec3(LANES[0])} : (lane < 1.5 ? ${vec3(LANES[1])} : ${vec3(LANES[2])});
      vec3 color = mix(laneColor, aColor, smoothstep(0.35, 1.0, e));
      color = mix(color, ${vec3(ORANGE)}, hit * 0.36);
      float alpha = zone(pos);
      vColor = vec4(color * alpha, alpha);
      vSize = mix(0.62, min(size, 0.89), e) * (1.0 - 0.22 * near) * cell * uDpr;
      gl_PointSize = vSize + 1.5;
      gl_Position = ${TO_CLIP};
    }`;

  const DOT_FS = `
    precision mediump float;
    varying vec4 vColor;
    varying float vSize;
    void main() {
      float r = length(gl_PointCoord - 0.5) * (vSize + 1.5);
      gl_FragColor = vColor * clamp(vSize * 0.5 - r + 0.5, 0.0, 1.0);
    }`;

  // Flat rectangles: the grid and the playhead.
  const FLAT_VS = `
    precision highp float;
    attribute vec2 aPos;
    uniform vec2 uRes;
    uniform float uShift;
    varying vec2 vPos;
    void main() {
      vec2 pos = aPos + vec2(uShift, 0.0);
      vPos = pos;
      gl_Position = ${TO_CLIP};
    }`;

  const FLAT_FS = `
    precision mediump float;
    varying vec2 vPos;
    uniform vec4 uColor;
    uniform float uReveal; // x up to which the lines are drawn in
    ${ZONE}
    void main() { gl_FragColor = vPos.x > uReveal ? vec4(0.0) : uColor * zone(vPos); }`;

  function makeProgram(gl, vs, fs) {
    const program = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    const u = {};
    for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
      const name = gl.getActiveUniform(program, i).name.replace('[0]', '');
      u[name] = gl.getUniformLocation(program, name);
    }
    return { program, u, attr: (name) => gl.getAttribLocation(program, name) };
  }

  /* ---------- portrait and waveform data ---------- */
  // Reads the image into summed-area tables, so any box average costs four lookups.
  function boxSampler(img) {
    const c = document.createElement('canvas');
    c.width = c.height = SAMPLE;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, SAMPLE, SAMPLE);
    const px = g.getImageData(0, 0, SAMPLE, SAMPLE).data; // throws on a tainted canvas
    const w = SAMPLE + 1, sums = [0, 1, 2, 3].map(() => new Float64Array(w * w));
    sums.forEach((sum, ch) => {
      for (let y = 1; y < w; y++) {
        for (let x = 1, row = 0; x < w; x++) {
          const i = ((y - 1) * SAMPLE + x - 1) * 4, a = px[i + 3] / 255;
          row += ch < 3 ? px[i + ch] / 255 * a : a;
          sum[y * w + x] = sum[(y - 1) * w + x] + row;
        }
      }
    });
    const at = (t) => clamp(Math.round(t * SAMPLE), 0, SAMPLE);
    function total(sum, u, v, r) {
      const x0 = at(u - r), x1 = at(u + r), y0 = at(v - r) * w, y1 = at(v + r) * w;
      return sum[y1 + x1] - sum[y0 + x1] - sum[y1 + x0] + sum[y0 + x0];
    }
    return {
      alpha: (u, v, r) => total(sums[3], u, v, r)
        / Math.max(1, (at(u + r) - at(u - r)) * (at(v + r) - at(v - r))),
      color: (u, v, r) => {
        const a = total(sums[3], u, v, r) || 1;
        return [0, 1, 2].map((ch) => total(sums[ch], u, v, r) / a);
      }
    };
  }

  const luma = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

  // Halftone on a hexagonal screen -> { cell, dots: [{u, v, size, depth, color}] }.
  function portraitDots(img) {
    const { alpha, color: pick } = boxSampler(img);
    const cell = Math.sqrt(alpha(0.5, 0.5, 0.5) / (DOTS * 0.866)), dots = [];
    for (let v = cell / 2, row = 0; v < 1; v += cell * 0.866, row++) {
      for (let u = row % 2 ? cell : cell / 2; u < 1; u += cell) {
        if (alpha(u, v, cell / 2) < 0.5) continue;
        const c = pick(u, v, cell / 2), raw = luma(c);
        // A little local contrast keeps eyes, nose and lips crisp at this dot pitch.
        const lum = clamp(raw + 0.35 * (raw - luma(pick(u, v, 0.03))), 0, 1);
        const skin = step(0.05, 0.16, c[0] - c[2]);
        let size = lerp(0.36 + 0.68 * Math.pow(lum, 0.9), 0.34 + 0.6 * step(0.05, 0.98, lum), skin);
        let color = mix3(ramp(COOL, lum), ramp(WARM, step(0.15, 0.97, lum)), skin);
        // Lips are red rather than dark, so keep their dots from shrinking too far.
        size = lerp(size, Math.max(size, 0.76), step(0.2, 0.32, c[0] - c[1]) * step(0.3, 0.45, raw));

        // Rim: orange on the right edge, teal on the left. It also covers the pale
        // fringe that the cutout has around the hair.
        const r = cell * 2.2;
        const lit = u > 0.46 && alpha(u - r, v, cell) + 0.35 * alpha(u, v + r, cell)
          > alpha(u + r, v, cell) + 0.35 * alpha(u, v - r, cell) + 0.1;
        let edge = v < 0.97 ? 1 - step(0.72, 0.98, alpha(u, v, cell * 1.6)) : 0;
        if (v < 0.36 && lum > 0.3 && alpha(u, v, 0.035) < 0.97) edge = Math.max(edge, 1 - skin);
        color = mix3(color, lit ? ORANGE : LANES[2], edge);
        size = lerp(size, lit ? 0.86 : 0.6, edge);

        // Dissolve toward the image borders so the shoulders have no hard cut.
        size *= step(0, 0.1, u) * step(0, 0.1, 1 - u) * lerp(0.2, 1, step(0, 0.16, 1 - v));
        const fx = (u - 0.49) / 0.3, fy = (v - 0.46) / 0.36;
        if (size > 0.08) dots.push({ u, v, size, depth: 0.35 + Math.exp(-fx * fx - fy * fy), color });
      }
    }
    return { cell, dots };
  }

  // Real loudness of song i at 0..1 (a flat line if the data is missing).
  function loudness(i, t) {
    const song = (window.WAVEFORMS || {})[SONGS[i]], peaks = (song && song.peaks) || [];
    return peaks.length ? peaks[Math.round(clamp(t, 0, 1) * (peaks.length - 1))] : 0.5;
  }

  // n dots spread over 240 bars of song `lane`, more dots in louder bars.
  function waveSlots(lane, n) {
    const bars = Array.from({ length: 240 }, (_, b) => loudness(lane, b / 239) + 0.05), slots = [];
    const total = bars.reduce((a, b) => a + b);
    let sum = 0;
    bars.forEach((p, b) => {
      sum += p;
      const count = Math.round(sum / total * n) - slots.length;
      for (let k = 0; k < count; k++) {
        const y = count > 1 ? (k / (count - 1) - 0.5) * Math.min(p, 1) * 0.9 : 0;
        slots.push([(b + 0.5) / 240, (lane + 0.5 + y) / 3]);
      }
    });
    return slots;
  }

  // Without a portrait the three waveforms themselves become the resting picture.
  function waveformDots() {
    const dots = LANES.map((color, lane) => waveSlots(lane, 2600).map(([x, y]) => (
      { u: 0.06 + x * 0.88, v: 0.12 + y * 0.72, size: 0.62, depth: 0.6, color })));
    return { cell: 1 / 130, dots: [].concat(...dots) };
  }

  // Pair every dot with a waveform slot in matching order, so the flight reads as
  // one flowing sheet: upper third from song 1, middle from song 2, lower from song 3.
  function packDots(dots) {
    const out = new Float32Array(dots.length * STRIDE), n = dots.length;
    const byRow = dots.slice().sort((a, b) => a.v - b.v);
    let o = 0;
    for (let lane = 0; lane < 3; lane++) {
      const part = byRow.slice(Math.round(lane * n / 3), Math.round((lane + 1) * n / 3));
      const slots = waveSlots(lane, part.length);
      part.sort((a, b) => a.u - b.u).forEach((d, i) => {
        out.set([d.u, d.v, slots[i][0], slots[i][1], d.size, d.depth, lane, Math.random()], o);
        out.set(d.color, o + 8);
        out.set([loudness(0, d.u), loudness(1, d.u), loudness(2, d.u)], o + 11);
        o += STRIDE;
      });
    }
    return out;
  }

  /* ---------- layout, in CSS px ---------- */
  function layout(w, h) {
    const narrow = w < NARROW, bottom = narrow ? Math.round(h * 0.49) : h;
    const size = narrow ? Math.min(h * 0.44, w * 1.02) : Math.min(h * 0.9, w * 0.58);
    const L = {
      size, bottom, x: w * (narrow ? 0.5 : 0.765) - size / 2, y: bottom - size,
      top: Math.round(h * (narrow ? 0.05 : 0.09)),   // ruler line
      wave: narrow ? [0, h * 0.08, w, h * 0.38] : [0, h * 0.18, w, h * 0.66],
      zone: narrow ? [1, h * 0.53, h * 0.47] : [0, w * 0.54, w * 0.65],
      from: narrow ? 0 : w * 0.5,                    // where the playhead starts
      grid: []                                       // [x, y, w, h] rectangles
    };
    const beat = narrow ? w / 12 : w / 32, lane = Math.max(44, h / 14);
    for (let i = 1; i * beat < w; i++) {
      const up = i % 4 ? 4 : 10;
      L.grid.push([Math.round(i * beat), L.top - up, 1, i % 4 ? up : bottom - L.top + up]);
    }
    for (let y = L.top; y < bottom; y += lane) L.grid.push([0, Math.round(y), w, 1]);
    return L;
  }

  const pushRect = (out, [x, y, w, h]) =>
    out.push(x, y, x + w, y, x, y + h, x, y + h, x + w, y, x + w, y + h);

  /* ---------- 2D fallback: one still picture ---------- */
  function draw2D(g, w, h, dpr, model) {
    const L = layout(w, h), css = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`;
    const strength = (x, y) =>
      lerp(0.2, 1, step(0, 1, ((L.zone[0] ? y : x) - L.zone[1]) / (L.zone[2] - L.zone[1])));
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = 1;
    g.fillStyle = css(BG);
    g.fillRect(0, 0, w, h);
    for (const d of model ? model.dots : []) {
      const x = L.x + d.u * L.size, y = L.y + d.v * L.size;
      g.globalAlpha = strength(x, y);
      g.fillStyle = css(d.color);
      g.beginPath();
      g.arc(x, y, d.size * model.cell * L.size / 2, 0, 6.2832);
      g.fill();
    }
  }

  /* ---------- WebGL renderer ---------- */
  function createRenderer(gl) {
    const dot = makeProgram(gl, DOT_VS, DOT_FS), flat = makeProgram(gl, FLAT_VS, FLAT_FS);
    if (!dot || !flat) return null;
    const u = dot.u, f = flat.u, dotBuffer = gl.createBuffer(), flatBuffer = gl.createBuffer();
    const attrs = ATTRS.map(([name, n, at]) => [dot.attr(name), n, at * 4]), flatPos = flat.attr('aPos');
    let dotCount = 0, gridCount = 0, headCount = 0, cell = 0, W = 1, L = null;
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(BG[0], BG[1], BG[2], 1);

    function flatPass(first, count, color, a, shift, reveal) {
      gl.uniform4f(f.uColor, color[0] * a, color[1] * a, color[2] * a, a);
      gl.uniform1f(f.uShift, shift);
      gl.uniform1f(f.uReveal, reveal);
      gl.drawArrays(gl.TRIANGLES, first, count);
    }

    return {
      setDots(model) {
        dotCount = model.dots.length;
        cell = model.cell;
        gl.bindBuffer(gl.ARRAY_BUFFER, dotBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, packDots(model.dots), gl.STATIC_DRAW);
      },
      resize(w, h, dpr) {
        const v = [];
        W = w; L = layout(w, h);
        L.grid.forEach((r) => pushRect(v, r));
        gridCount = v.length / 2;
        pushRect(v, [-0.75, L.top, 1.5, L.bottom - L.top]);   // playhead line
        v.push(-7, L.top - 10, 7, L.top - 10, 0, L.top + 1);  // and its handle
        headCount = v.length / 2 - gridCount;
        gl.bindBuffer(gl.ARRAY_BUFFER, flatBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        for (const p of [flat, dot]) {
          gl.useProgram(p.program);
          gl.uniform2f(p.u.uRes, w, h);
          gl.uniform3fv(p.u.uZone, L.zone);
        }
        gl.uniform4fv(u.uWaveBox, L.wave);
        gl.uniform1f(u.uDpr, dpr);
      },
      draw(s) {
        // A pass runs beyond the right edge so that the trail can die out.
        const head = L.from + s.sweep * (L.x + L.size * 1.25 - L.from);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(flat.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, flatBuffer);
        for (const a of attrs) gl.disableVertexAttribArray(a[0]);
        gl.enableVertexAttribArray(flatPos);
        gl.vertexAttribPointer(flatPos, 2, gl.FLOAT, false, 0, 0);
        flatPass(0, gridCount, GRID, 1, 0, step(-0.9, 0.9, s.intro) * 2 * W - W + 1);
        // Drawn under the dots, so the line never cuts through the face.
        if (s.live > 0) flatPass(gridCount, headCount, ORANGE, s.live * Math.min(1, s.sweep * 12), head, W + 20);
        if (!dotCount) return;

        gl.useProgram(dot.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, dotBuffer);
        for (const a of attrs) {
          gl.enableVertexAttribArray(a[0]);
          gl.vertexAttribPointer(a[0], a[1], gl.FLOAT, false, STRIDE * 4, a[2]);
        }
        gl.uniform4f(u.uBox, L.x, L.y, L.size, cell * L.size);
        gl.uniform3f(u.uPointer, s.px, s.py, s.push);
        gl.uniform2f(u.uSway, s.swayX, s.swayY);
        for (let i = 0; i < SCALARS.length; i++) gl.uniform1f(u[SCALARS[i][1]], s[SCALARS[i][0]]);
        gl.uniform1f(u.uHead, head);
        gl.uniform1fv(u.uBands, s.bands);
        gl.drawArrays(gl.POINTS, 0, dotCount);
      },
      destroy() {
        [dotBuffer, flatBuffer].forEach((b) => gl.deleteBuffer(b));
        [dot, flat].forEach((p) => gl.deleteProgram(p.program));
      }
    };
  }

  /* ---------- mount ---------- */
  function mount(canvas, opts) {
    const { portraitUrl = '', reducedMotion = false } = opts || {};
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
    const ctx2d = gl ? null : canvas.getContext('2d');
    const animated = !!gl && !reducedMotion;
    const target = new Float32Array(BANDS);
    const s = { // everything the shader needs, already eased
      time: 0, intro: animated ? 0 : 99, live: 0, sweep: 0, song: 0, level: 0,
      px: 0, py: 0, push: 0, swayX: 0, swayY: 0, bands: new Float32Array(BANDS)
    };
    let renderer = gl && createRenderer(gl), model = null, targetLevel = 0;
    let w = 0, h = 0, dpr = 1, alive = true, onScreen = true, raf = 0, last = 0;
    let mouseX = 0, mouseY = 0, mouseIn = false, pushSpeed = 0;

    function render() {
      if (!w || !h) return;
      if (renderer) renderer.draw(s);
      else if (ctx2d) draw2D(ctx2d, w, h, dpr, model);
    }

    // Advance all eased values by dt seconds.
    function update(dt) {
      if (!model) return; // the intro waits for the dots
      s.time += dt;
      s.intro += dt;
      s.live = step(INTRO - 0.2, INTRO + 0.8, s.intro);
      if (s.intro > INTRO) s.sweep += dt / SWEEP;
      if (s.sweep >= 1) { s.sweep -= 1; s.song = (s.song + 1) % 3; }

      // Audio: fast attack, slow release.
      const up = 1 - Math.exp(-dt * 22), down = 1 - Math.exp(-dt * 6);
      for (let i = 0; i < BANDS; i++) {
        s.bands[i] += (target[i] - s.bands[i]) * (target[i] > s.bands[i] ? up : down);
      }
      s.level += (targetLevel - s.level) * (targetLevel > s.level ? up : down);

      // Pointer: the strength is a slightly underdamped spring, so dots settle softly.
      let nx = 0, ny = 0;
      if (mouseIn) {
        const rect = canvas.getBoundingClientRect();
        const x = mouseX - rect.left, y = mouseY - rect.top;
        const k = s.push < 0.02 ? 1 : 1 - Math.exp(-dt * 12); // start where the pointer is
        s.px += (x - s.px) * k;
        s.py += (y - s.py) * k;
        nx = clamp(x / w * 2 - 1, -1, 1);
        ny = clamp(y / h * 2 - 1, -1, 1);
      }
      pushSpeed += (((mouseIn ? 1 : 0) - s.push) * 70 - pushSpeed * 9) * dt;
      s.push += pushSpeed * dt;
      const k = 1 - Math.exp(-dt * 3);
      s.swayX += (nx * 1.6 + Math.sin(s.time * 0.55) * 0.9 - s.swayX) * k;
      s.swayY += (ny * 1.1 + Math.sin(s.time * 0.41 + 1) * 0.5 - s.swayY) * k;
    }

    function frame(now) {
      raf = requestAnimationFrame(frame);
      update(clamp((now - last) / 1000, 0, 0.05)); // no jump after a pause
      last = now;
      render();
    }

    function schedule() {
      const run = alive && animated && !!renderer && onScreen && !document.hidden;
      if (run && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
      if (!run && raf) { cancelAnimationFrame(raf); raf = 0; }
    }

    function resize() {
      w = canvas.clientWidth; h = canvas.clientHeight;
      if (!w || !h) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      if (renderer) renderer.resize(w, h, dpr);
      render();
    }

    function setModel(next) {
      model = next;
      if (renderer) renderer.setDots(model);
      render();
    }

    // [target, event, handler], so that destroy() can remove exactly what was added.
    const listeners = [
      [document, 'visibilitychange', schedule],
      [canvas, 'webglcontextlost', (e) => { e.preventDefault(); renderer = null; schedule(); }],
      [canvas, 'webglcontextrestored', () => {
        renderer = createRenderer(gl);
        if (renderer && model) renderer.setDots(model);
        resize();
        schedule();
      }]
    ];
    if (animated) listeners.push(
      [window, 'pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        mouseX = e.clientX; mouseY = e.clientY; mouseIn = true;
      }],
      [window, 'pointerout', (e) => { if (!e.relatedTarget) mouseIn = false; }],
      [window, 'blur', () => { mouseIn = false; }]
    );
    listeners.forEach(([t, name, fn]) => t.addEventListener(name, fn, { passive: true }));

    const resizeObserver = new ResizeObserver(resize);
    const viewObserver = new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      schedule();
    });
    resizeObserver.observe(canvas);
    viewObserver.observe(canvas);

    const img = new Image();
    img.onerror = () => setModel(waveformDots());
    img.onload = () => {
      let next = null;
      try { next = portraitDots(img); } catch (err) { /* unreadable pixels */ }
      setModel(next && next.dots.length ? next : waveformDots());
    };
    if (portraitUrl) img.src = portraitUrl; else img.onerror();
    resize();
    schedule();

    return {
      setAudio(bands, level) {
        for (let i = 0; i < BANDS; i++) target[i] = clamp((bands && bands[i]) || 0, 0, 1);
        targetLevel = clamp(level || 0, 0, 1);
      },
      destroy() {
        if (!alive) return;
        alive = false;
        schedule();
        img.onload = img.onerror = null;
        resizeObserver.disconnect();
        viewObserver.disconnect();
        listeners.forEach(([t, name, fn]) => t.removeEventListener(name, fn));
        if (renderer) renderer.destroy();
        renderer = null;
      }
    };
  }

  window.PortraitScene = { mount };
})();
