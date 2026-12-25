/* Homepage behaviour: audio engine, hero name, college arrangement,
   coursework sequencer, song waveforms, scroll effects, media viewer. */
(() => {
    'use strict';

    const $ = (s, el = document) => el.querySelector(s);
    const $$ = (s, el = document) => [...el.querySelectorAll(s)];
    const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const WAVES = window.WAVEFORMS || {};

    /* ---------- Audio engine ---------- */

    const SONGS = {
        autumn: { title: 'Autumn Serenade of Love', src: 'images/web/autumn.m4a', cover: 'images/web/autumn.webp' },
        stellar: { title: 'Stellar Reverie', src: 'images/web/stellar.m4a', cover: 'images/web/stellar.webp' },
        wind: { title: 'Whispers of the Wind', src: 'images/web/wind.m4a', cover: 'images/web/wind.webp' }
    };
    const audio = new Audio();
    audio.preload = 'none';
    const bands = new Float32Array(32);
    let level = 0, song = null, ctx = null, analyser = null, freq = null;

    // The context may only start after a click, so it is created on demand.
    function engine() {
        if (!ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            ctx = new AC();
            analyser = ctx.createAnalyser();
            analyser.fftSize = 2048;
            analyser.smoothingTimeConstant = 0.78;
            analyser.connect(ctx.destination);
            freq = new Uint8Array(analyser.frequencyBinCount);
            // Opened from disk, browsers mute routed media, so leave it unrouted.
            if (location.protocol !== 'file:') ctx.createMediaElementSource(audio).connect(analyser);
        }
        if (ctx.state === 'suspended') ctx.resume();
        return ctx;
    }

    function readBands() {
        const live = analyser && (!audio.paused || seq.on);
        if (live) analyser.getByteFrequencyData(freq);
        let sum = 0;
        for (let i = 0; i < 32; i++) {
            let v = 0;
            if (live) {
                // Log-spaced bins, roughly 40 Hz to 12 kHz
                const a = Math.floor(2 * Math.pow(280, i / 32));
                const b = Math.max(a + 1, Math.floor(2 * Math.pow(280, (i + 1) / 32)));
                for (let k = a; k < b; k++) v += freq[k];
                v = Math.pow(v / (b - a) / 255, 1.5);
            }
            bands[i] = v;
            sum += v;
        }
        level = clamp(sum / 32 * 1.8);
    }

    const player = $('#player');
    function seekTo(time) {
        if (audio.readyState > 0) audio.currentTime = time;
        else audio.addEventListener('loadedmetadata', () => { audio.currentTime = time; }, { once: true });
    }
    function play(id, at) {
        engine();
        seq.stop();
        if (song !== id) {
            song = id;
            audio.src = SONGS[id].src;
            $('#player-title').textContent = SONGS[id].title;
            $('#player-cover').src = SONGS[id].cover;
        }
        if (at != null) seekTo(at);
        player.hidden = false;
        $$('video').forEach(v => v.pause());
        audio.play().catch(err => {
            if (err.name !== 'AbortError') $('#player-time').textContent = 'This song could not be played';
        });
    }
    const toggle = id => (song === id && !audio.paused ? audio.pause() : play(id));

    function syncPlay() {
        const on = !audio.paused;
        $$('[data-play]').forEach(b => {
            const mine = on && b.dataset.play === song;
            b.classList.toggle('is-playing', mine);
            const verb = mine ? 'Pause ' : 'Play ', t = SONGS[b.dataset.play].title;
            const text = $('span', b);
            if (text) text.textContent = verb + t; else b.setAttribute('aria-label', verb + t);
        });
        const btn = $('#player-toggle');
        btn.classList.toggle('is-playing', on);
        btn.setAttribute('aria-label', on ? 'Pause' : 'Play');
        drawWaves();
    }
    ['play', 'pause', 'ended'].forEach(e => audio.addEventListener(e, syncPlay));
    $$('[data-play]').forEach(b => b.addEventListener('click', () => toggle(b.dataset.play)));
    $('#player-toggle').addEventListener('click', () => song && toggle(song));
    $('#player-close').addEventListener('click', () => { audio.pause(); player.hidden = true; });
    document.addEventListener('play', e => {
        if (e.target.tagName === 'VIDEO') { audio.pause(); seq.stop(); }
    }, true);

    const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

    /* ---------- Canvas helpers and waveforms ---------- */

    function fit(cv) {
        const r = Math.min(2, devicePixelRatio || 1), w = cv.clientWidth, h = cv.clientHeight;
        if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) {
            cv.width = Math.round(w * r);
            cv.height = Math.round(h * r);
        }
        const g = cv.getContext('2d');
        g.setTransform(r, 0, 0, r, 0, 0);
        g.clearRect(0, 0, w, h);
        return [g, w, h];
    }

    const waves = $$('.wave').map(cv => ({
        cv, id: cv.dataset.wave, grow: reduced.matches ? 1 : 0, hover: -1, seen: false,
        color: getComputedStyle(cv).getPropertyValue('--c').trim() || '#E87A2B'
    }));

    function drawWave(w) {
        const data = WAVES[w.id];
        if (!data) return;
        const [g, W, H] = fit(w.cv);
        const n = Math.max(24, Math.min(data.peaks.length, Math.floor(W / 5))), step = W / n;
        const mine = song === w.id, pos = mine ? audio.currentTime / data.dur : 0;
        for (let i = 0; i < n; i++) {
            const t = i / n;
            // Bars rise from left to right the first time they are seen
            const k = clamp(w.grow * 2.2 - t * 1.2), e = 1 - Math.pow(1 - k, 3);
            let v = data.peaks[Math.floor(t * data.peaks.length)];
            if (mine && !audio.paused) v = clamp(v + bands[i % 32] * 0.3 * Math.exp(-Math.abs(t - pos) * 14));
            const h = Math.max(2, v * H * 0.96 * e);
            g.fillStyle = mine && t <= pos ? w.color : t <= w.hover ? '#B9C6CE' : '#56666F';
            g.fillRect(i * step, (H - h) / 2, Math.max(1.5, step - 2), h);
        }
        if (mine) { g.fillStyle = '#E9EEF0'; g.fillRect(pos * W - 1, 0, 2, H); }
        w.cv.setAttribute('aria-valuenow', Math.round(pos * data.dur));
        w.cv.setAttribute('aria-valuetext', `${mmss(pos * data.dur)} of ${mmss(data.dur)}`);
    }
    const drawWaves = () => waves.forEach(drawWave);

    waves.forEach(w => {
        const data = WAVES[w.id];
        if (!data) return;
        w.cv.setAttribute('aria-valuemin', 0);
        w.cv.setAttribute('aria-valuemax', Math.round(data.dur));
        const at = e => clamp((e.clientX - w.cv.getBoundingClientRect().left) / w.cv.clientWidth);
        w.cv.addEventListener('click', e => play(w.id, at(e) * data.dur));
        w.cv.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { w.hover = at(e); drawWave(w); } });
        w.cv.addEventListener('pointerleave', () => { w.hover = -1; drawWave(w); });
        w.cv.addEventListener('keydown', e => {
            const now = song === w.id ? audio.currentTime : 0;
            if (e.key === 'ArrowRight') play(w.id, Math.min(data.dur - 1, now + 5));
            else if (e.key === 'ArrowLeft') play(w.id, Math.max(0, now - 5));
            else if (e.key === 'Enter' || e.key === ' ') toggle(w.id);
            else return;
            e.preventDefault();
        });
    });

    function drawPlayer() {
        $('#player-time').textContent = `${mmss(audio.currentTime)} / ${mmss(WAVES[song] ? WAVES[song].dur : 0)}`;
        const [g, W, H] = fit($('#player-bars')), n = 24, s = W / n;
        g.fillStyle = '#E87A2B';
        for (let i = 0; i < n; i++) {
            const h = Math.max(2, bands[i + 2] * H);
            g.fillRect(i * s, H - h, s - 2, h);
        }
    }

    /* ---------- Hero ---------- */

    const letters = [];
    $$('.name-line').forEach(line => {
        const text = line.textContent;
        line.textContent = '';
        [...text].forEach(ch => {
            const i = document.createElement('i');
            i.textContent = ch;
            line.append(i);
            letters.push({ el: i, v: 0 });
        });
    });
    const began = performance.now() / 1000;
    let pointerX = -1;
    addEventListener('pointermove', e => { if (e.pointerType === 'mouse') pointerX = e.clientX / innerWidth; }, { passive: true });

    // Each letter is one equalizer band: width breathes at rest, height follows the music.
    function drawName(t) {
        letters.forEach((l, i) => {
            const target = clamp(bands[Math.floor(i * 2.6) + 1] * 1.3);
            l.v += (target - l.v) * (target > l.v ? 0.45 : 0.12);
            const near = pointerX < 0 ? 0 : Math.exp(-Math.pow((pointerX - 0.06 - (i % 7) * 0.07) * 9, 2));
            const wd = 84 + Math.sin(t * 1.1 + i * 0.9) * 13 + near * 20;
            l.el.style.fontVariationSettings = `"wdth" ${wd.toFixed(1)}, "wght" ${(800 - l.v * 120).toFixed(0)}`;
            // Letters stand up one after another when the page opens
            const k = clamp((t - began - 0.15 - i * 0.06) / 0.8), rise = 1 - Math.pow(1 - k, 4);
            l.el.style.transform = `scaleY(${(Math.max(0.01, rise) * (1 + l.v * 0.16)).toFixed(3)})`;
        });
    }

    // Both scenes share one interface and pause themselves when off screen.
    const scenes = [[window.PortraitScene, '#hero-canvas'], [window.RollScene, '#roll-canvas']].map(([scene, sel]) => {
        try {
            return scene && scene.mount($(sel), { portraitUrl: 'images/web/portrait.webp', reducedMotion: reduced.matches });
        } catch (err) { console.warn('Animation unavailable:', sel, err); }
    }).filter(Boolean);

    // Typed hobbies
    const swap = $('#swap'), likes = ['travelling', 'singing', 'listening to music'];
    if (!reduced.matches) {
        let k = 0, n = likes[0].length, dir = -1;
        const tick = () => {
            n += dir;
            swap.textContent = likes[k].slice(0, n) || '\u200b';
            let wait = dir > 0 ? 75 : 38;
            if (n <= 0) { dir = 1; k = (k + 1) % likes.length; wait = 260; }
            else if (dir > 0 && n >= likes[k].length) { dir = -1; wait = 1900; }
            setTimeout(tick, wait);
        };
        setTimeout(tick, 2200);
    } else swap.textContent = likes.join(', ');

    /* ---------- College arrangement ---------- */

    const arr = $('#arr'), uni = $('.uni'), track = $('#arr-track');
    const MW = 78, HEAD = 0.36, LANE0 = 34;
    const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    // Months counted from August 2024
    const month = s => { const [y, m] = s.split('-').map(Number); return (y - 2024) * 12 + m - 8; };
    const TOTAL = month('2028-01') + 1;
    const today = new Date();
    const NOW = clamp((today.getFullYear() - 2024) * 12 + today.getMonth() - 7 + today.getDate() / 31, month('2026-10') + 1, TOTAL);

    const takes = $$('.take').map((el, i) => {
        const d = el.dataset, from = month(d.from), to = d.to === 'now' ? NOW : month(d.to) + 1;
        const mini = document.createElement('span');
        mini.className = 'span';
        mini.setAttribute('aria-hidden', 'true');
        mini.style.setProperty('--l', from / TOTAL * 100 + '%');
        mini.style.setProperty('--w', (to - from) / TOTAL * 100 + '%');
        mini.append(document.createElement('i'));
        el.append(mini);
        return { el, i, from, to, at: month(d.at) + 0.5, lane: +d.lane };
    });
    uni.style.setProperty('--n', takes.length);
    track.style.setProperty('--months', TOTAL);
    arr.style.setProperty('--mw', MW + 'px');
    arr.style.setProperty('--hx', HEAD * 100 + '%');

    const add = (cls, css, text) => {
        const e = document.createElement('span');
        e.className = cls;
        e.style.cssText = css;
        if (text) e.textContent = text;
        track.append(e);
    };
    for (let m = 0; m < TOTAL; m++) {
        const jan = (m + 7) % 12 === 0;
        add('arr-tick' + (jan || !m ? ' year' : ''), `left:${m * MW}px`, jan || !m ? `${NAMES[(m + 7) % 12]} ${2024 + Math.floor((m + 7) / 12)}` : NAMES[(m + 7) % 12]);
    }
    for (let r = 0; r < 5; r++) add('arr-row', `top:calc(${LANE0}px + var(--lane) * ${r})`);
    add('arr-future', `left:${NOW * MW}px`);

    const peaks = (WAVES.stellar || { peaks: [] }).peaks;
    takes.forEach(t => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'clip';
        b.dataset.color = t.el.dataset.color;
        b.style.cssText = `left:${t.from * MW + 1}px;width:${(t.to - t.from) * MW - 3}px;top:calc(${LANE0 + 4}px + var(--lane) * ${t.lane - 1})`;
        const label = document.createElement('b');
        label.textContent = t.el.dataset.clip;
        b.append(label);
        // Note pattern inside the clip, taken from a real song envelope
        const n = Math.round((t.to - t.from) * 9);
        let bars = '';
        for (let i = 0; i < n; i++) {
            const h = 3 + (peaks[(i * 3 + t.i * 31) % (peaks.length || 1)] || 0.4) * 17;
            bars += `<rect x="${i * 4}" y="${(20 - h).toFixed(1)}" width="2.6" height="${h.toFixed(1)}"/>`;
        }
        b.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 ${n * 4} 20" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`);
        b.addEventListener('click', () => {
            const top = arr.getBoundingClientRect().top + scrollY;
            scrollTo({ top: top + (t.i + 0.4) / takes.length * (arr.offsetHeight - innerHeight), behavior: reduced.matches ? 'auto' : 'smooth' });
        });
        track.append(b);
        t.clip = b;
    });

    const wide = matchMedia('(min-width: 900px) and (min-height: 600px)');
    let pinned = false, shown = -1, head = takes[0].at;
    function layout() {
        pinned = wide.matches && !reduced.matches;
        uni.classList.toggle('pinned', pinned);
        shown = -1;
    }
    wide.addEventListener('change', layout);
    reduced.addEventListener('change', () => location.reload());
    layout();

    function select(i) {
        if (i === shown) return;
        shown = i;
        takes.forEach(t => {
            t.el.classList.toggle('sel', t.i === i);
            t.el.classList.toggle('gone', t.i < i);
            t.clip.classList.toggle('sel', t.i === i);
        });
    }

    function drawArr() {
        if (!pinned) return;
        const r = arr.getBoundingClientRect();
        if (r.top > innerHeight || r.bottom < 0) return;
        const n = takes.length, p = clamp(-r.top / (r.height - innerHeight)) * n;
        const i = Math.min(n - 1, Math.floor(p)), f = p - i;
        // Rest on each clip, then glide to the next one
        const next = takes[Math.min(n - 1, i + 1)], g = clamp((f - 0.55) / 0.45), e = g * g * (3 - 2 * g);
        const goal = i === n - 1 ? takes[i].at + f * 1.2 : takes[i].at + (next.at - takes[i].at) * e;
        head += (goal - head) * 0.16;
        if (Math.abs(goal - head) < 0.002) head = goal;
        const view = track.parentElement.clientWidth;
        track.style.transform = `translate3d(${(view * HEAD - head * MW).toFixed(1)}px,0,0)`;
        const m = Math.floor(head) + 7;
        $('#arr-date').textContent = `${NAMES[m % 12]} ${2024 + Math.floor(m / 12)}`;
        takes.forEach(t => t.clip.classList.toggle('on', head >= t.from && head <= t.to));
        select(e > 0.5 ? next.i : i);
    }

    /* ---------- Coursework sequencer ---------- */

    const COURSES = [
        ['Operating Systems', 'sys', 'kick', 'x...x...x...x.x.'],
        ['Computer Architecture', 'sys', 'snare', '....x.......x...'],
        ['Cloud Computing', 'sys', 'hat', 'x.x.x.x.x.x.x.xx'],
        ['Software Engineering', 'sys', 'rim', '...x......x..x..'],
        ['Probability', 'math', 220, 'x.......x.......'],
        ['Linear Algebra', 'math', 261.63, 'x.....x.........'],
        ['Mathematical Statistics', 'math', 329.63, '..x.....x.....x.'],
        ['Differential Equations', 'math', 392, '....x.......x...'],
        ['Data Structures', 'lead', 523.25, '......x...x.....'],
        ['Algorithms', 'lead', 659.25, '..x..x......x..x'],
        ['Machine Learning', 'lead', 110, 'x..x..x...x..x..']
    ];
    const grid = COURSES.map(c => [...c[3]].map(x => x === 'x'));

    let noiseBuf = null;
    function voice(kind, at) {
        const out = ctx.createGain();
        out.connect(analyser);
        const env = (peak, len) => {
            out.gain.setValueAtTime(peak, at);
            out.gain.exponentialRampToValueAtTime(0.0001, at + len);
        };
        if (kind === 'snare' || kind === 'hat' || kind === 'rim') {
            if (!noiseBuf) {
                noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate);
                const d = noiseBuf.getChannelData(0);
                for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
            }
            const s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
            s.buffer = noiseBuf;
            f.type = kind === 'hat' ? 'highpass' : 'bandpass';
            f.frequency.value = kind === 'hat' ? 8000 : kind === 'rim' ? 2600 : 1700;
            const len = kind === 'snare' ? 0.17 : 0.05;
            env(kind === 'hat' ? 0.09 : 0.3, len);
            s.connect(f).connect(out);
            s.start(at);
            s.stop(at + len + 0.02);
            return;
        }
        const o = ctx.createOscillator(), drum = kind === 'kick', bass = kind === 110;
        const len = drum ? 0.24 : bass ? 0.32 : 0.55;
        o.type = drum ? 'sine' : 'triangle';
        o.frequency.setValueAtTime(drum ? 140 : kind, at);
        if (drum) o.frequency.exponentialRampToValueAtTime(44, at + 0.13);
        env(drum ? 0.6 : bass ? 0.34 : 0.13, len);
        o.connect(out);
        o.start(at);
        o.stop(at + len + 0.02);
    }

    const seq = {
        on: false, step: 0, next: 0, timer: 0, queue: [], shown: -1,
        width: () => (innerWidth <= 640 ? 8 : 16),
        start() {
            if (!engine()) return;
            audio.pause();
            player.hidden = true;
            $$('video').forEach(v => v.pause());
            this.on = true;
            this.step = 0;
            this.queue = [];
            this.next = ctx.currentTime + 0.08;
            this.timer = setInterval(() => this.fill(), 30);
            this.label();
        },
        stop() {
            if (!this.on) return;
            this.on = false;
            clearInterval(this.timer);
            this.mark(-1);
            this.label();
        },
        label() {
            const b = $('#seq-play');
            b.classList.toggle('is-playing', this.on);
            b.setAttribute('aria-pressed', this.on);
            $('span', b).textContent = this.on ? 'Stop pattern' : 'Play pattern';
        },
        // Schedule slightly ahead so timing does not depend on the page
        fill() {
            if (this.next < ctx.currentTime - 0.3) this.next = ctx.currentTime + 0.05;
            while (this.next < ctx.currentTime + 0.12) {
                const s = this.step % this.width();
                grid.forEach((row, i) => { if (row[s]) voice(COURSES[i][2], this.next); });
                this.queue.push([this.next, s]);
                this.next += 60 / 108 / 4;
                this.step = s + 1;
            }
        },
        draw() {
            if (!this.on) return;
            while (this.queue.length && this.queue[0][0] <= ctx.currentTime) this.mark(this.queue.shift()[1]);
        },
        mark(s) {
            rows.forEach((r, i) => {
                if (this.shown >= 0) r.steps[this.shown].classList.remove('now');
                if (s >= 0) r.steps[s].classList.add('now');
                r.name.classList.toggle('hit', s >= 0 && grid[i][s]);
            });
            this.shown = s;
        }
    };

    const rack = $('#rack');
    const rows = COURSES.map(([title, group, sound], i) => {
        const row = document.createElement('div');
        row.className = 'rack-row';
        row.dataset.g = group;
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', title);
        const name = document.createElement('button');
        name.type = 'button';
        name.className = 'rack-name';
        name.textContent = title;
        name.title = 'Hear this course';
        name.addEventListener('click', () => { if (engine()) voice(sound, ctx.currentTime + 0.01); });
        const box = document.createElement('div');
        box.className = 'steps';
        const steps = grid[i].map((v, s) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'step';
            b.tabIndex = s ? -1 : 0;
            b.setAttribute('aria-pressed', v);
            b.setAttribute('aria-label', `Step ${s + 1}`);
            b.addEventListener('click', () => {
                grid[i][s] = !grid[i][s];
                b.setAttribute('aria-pressed', grid[i][s]);
                if (grid[i][s] && !seq.on && engine()) voice(sound, ctx.currentTime + 0.01);
            });
            box.append(b);
            return b;
        });
        row.append(name, box);
        rack.append(row);
        return { name, steps };
    });
    // Arrow keys move around the step grid, so Tab does not have to visit every step
    rack.addEventListener('keydown', e => {
        const r = rows.findIndex(x => x.steps.includes(e.target));
        if (r < 0) return;
        const s = rows[r].steps.indexOf(e.target), w = seq.width();
        const to = { ArrowRight: [r, (s + 1) % w], ArrowLeft: [r, (s + w - 1) % w], ArrowDown: [(r + 1) % rows.length, s], ArrowUp: [(r + rows.length - 1) % rows.length, s] }[e.key];
        if (!to) return;
        e.preventDefault();
        rows[to[0]].steps[to[1]].focus();
    });
    const setGrid = fn => grid.forEach((row, i) => row.forEach((_, s) => {
        row[s] = fn(i, s);
        rows[i].steps[s].setAttribute('aria-pressed', row[s]);
    }));
    $('#seq-play').addEventListener('click', () => (seq.on ? seq.stop() : seq.start()));
    $('#seq-clear').addEventListener('click', () => setGrid(() => false));
    $('#seq-shuffle').addEventListener('click', () => {
        const odds = [0, 0, 0.55, 0.14, 0.14, 0.14, 0.14, 0.14, 0.14, 0.2, 0.32];
        setGrid((i, s) => (i === 0 ? s % 4 === 0 || Math.random() < 0.1 : i === 1 ? s % 8 === 4 : Math.random() < odds[i]));
    });

    /* ---------- Scroll effects ---------- */

    const bar = $('#bar'), stage = $('.stage');
    const links = $$('.bar-links a[href^="#"]'), targets = links.map(a => $(a.getAttribute('href')));
    function onScroll() {
        const y = scrollY, max = document.documentElement.scrollHeight - innerHeight;
        bar.classList.toggle('solid', y > 40);
        bar.style.setProperty('--sp', max > 0 ? clamp(y / max).toFixed(4) : 0);
        let cur = -1;
        targets.forEach((t, i) => { if (t.getBoundingClientRect().top < innerHeight * 0.4) cur = i; });
        links.forEach((a, i) => {
            a.classList.toggle('on', i === cur);
            if (i === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
        });
        if (!reduced.matches) {
            const top = stage.getBoundingClientRect().top, h = innerHeight;
            const p = clamp((h * 0.75 - top) / (h * 0.95));
            stage.style.setProperty('--p', (1 - Math.pow(1 - p, 2)).toFixed(4));
            stage.style.setProperty('--t', clamp((h * 0.1 - top) / (h * 0.35)).toFixed(4));
        }
    }
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', () => { onScroll(); drawWaves(); });

    const seen = new IntersectionObserver(list => list.forEach(e => {
        if (!e.isIntersecting) return;
        e.target.classList.add('in');
        const w = waves.find(x => x.cv === e.target);
        if (w) w.seen = true;
        seen.unobserve(e.target);
    }), { threshold: 0.2 });
    // A fully clipped element never intersects, so watch its box through the parent
    $$('[data-wipe]').forEach(h => {
        const io = new IntersectionObserver(l => { if (l[0].isIntersecting) { h.classList.add('in'); io.disconnect(); } }, { threshold: 0.1, rootMargin: '0px 0px -12% 0px' });
        io.observe(h.parentElement);
    });
    const shots = $('.shots');
    new IntersectionObserver((l, io) => { if (l[0].isIntersecting) { $$('.shot').forEach(s => s.classList.add('in')); io.disconnect(); } }, { threshold: 0.08 }).observe(shots);
    waves.forEach(w => seen.observe(w.cv));

    const toggleMenu = open => {
        bar.classList.toggle('open', open);
        $('.bar-toggle').setAttribute('aria-expanded', open);
    };
    $('.bar-toggle').addEventListener('click', () => toggleMenu(!bar.classList.contains('open')));
    $$('.bar-links a').forEach(a => a.addEventListener('click', () => toggleMenu(false)));
    addEventListener('keydown', e => { if (e.key === 'Escape') toggleMenu(false); });

    /* ---------- Media viewer and contact ---------- */

    const box = $('#box'), body = $('#box-body');
    function openBox(node) { body.replaceChildren(node); box.showModal(); }
    $$('.shot').forEach(s => s.addEventListener('click', () => {
        const im = new Image();
        im.src = s.dataset.full;
        im.alt = $('img', s).alt;
        openBox(im);
    }));
    $('#stage-open').addEventListener('click', () => {
        const v = document.createElement('video');
        v.src = 'images/firstclass.mp4';
        v.controls = true;
        v.playsInline = true;
        v.setAttribute('aria-label', 'Performance of First Class at Capperland');
        audio.pause();
        openBox(v);
        v.play().catch(() => { /* the visitor can press play */ });
    });
    $('#box-close').addEventListener('click', () => box.close());
    box.addEventListener('click', e => { if (e.target === box) box.close(); });
    box.addEventListener('close', () => { if (!box.open) body.replaceChildren(); });

    // GitHub Pages cannot run a mail script, so hand the message to the visitor's email app
    $('#contact-form').addEventListener('submit', e => {
        e.preventDefault();
        const f = new FormData(e.target);
        location.href = `mailto:rancunzhou123@gmail.com?subject=${encodeURIComponent(f.get('subject'))}&body=${encodeURIComponent(`${f.get('message')}\n\n${f.get('name')}`)}`;
    });

    /* ---------- One frame loop for everything ---------- */

    let last = 0;
    function frame(ms) {
        const t = ms / 1000, dt = Math.min(0.05, t - last);
        last = t;
        readBands();
        scenes.forEach(s => s.setAudio(bands, level));
        if (!reduced.matches && scrollY < innerHeight) drawName(t);
        drawArr();
        seq.draw();
        waves.forEach(w => {
            const growing = w.seen && w.grow < 1;
            if (growing) w.grow = Math.min(1, w.grow + dt / 1.3);
            if (growing || (song === w.id && !audio.paused)) drawWave(w);
        });
        if (song && !player.hidden && !audio.error) drawPlayer();
        requestAnimationFrame(frame);
    }
    onScroll();
    drawWaves();
    requestAnimationFrame(frame);
})();
