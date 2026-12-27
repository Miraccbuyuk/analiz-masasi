// Ses efektleri. Ses dosyası yok, hepsini tarayıcı üretir.
// Her paket beş çalgı tanımlar (yükseliş, vuruş, küçük vuruş, nota, akor);
// olaylar aynı kurguyu seçilen paketin çalgılarıyla çalar.
window.SES = (() => {
  'use strict';

  const EVENTS = {
    enter: 'Oyuncu tanıtımı',
    vs: 'VS çarpışması',
    finale: 'Büyük final ve maç sonu',
    alert: 'Maç sayısı ve son oyun',
    result: 'Yeni sonuç bildirimi',
    champion: 'Şampiyon kutlaması',
    player: 'Oyuncu melodisi',
    tick: 'Geri sayım tik takı',
    gong: 'Maç saati gongu',
  };

  let audio;
  let bus;
  let hall;
  const outs = {};

  /* ---------- Yapı taşları ---------- */
  function fade(out, at, dur, peak, attack = 0.008) {
    const g = audio.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + Math.min(attack, dur * 0.8));
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    g.connect(out);
    return g;
  }
  // cut verilirse ses, alçak geçiren süzgeçle yumuşar.
  function tone(out, at, f, { to = f, dur = 0.4, peak = 0.3, type = 'sine', attack, cut, detune = 0 } = {}) {
    const o = audio.createOscillator();
    o.type = type;
    o.detune.value = detune;
    o.frequency.setValueAtTime(f, at);
    if (to !== f) o.frequency.exponentialRampToValueAtTime(to, at + dur);
    let end = fade(out, at, dur, peak, attack);
    if (cut) {
      const lp = audio.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(cut, at);
      lp.frequency.exponentialRampToValueAtTime(Math.max(120, cut * 0.35), at + dur);
      lp.connect(end);
      end = lp;
    }
    o.connect(end);
    o.start(at);
    o.stop(at + dur + 0.02);
  }
  function hiss(out, at, from, to, dur, peak, attack, q = 1) {
    const buf = audio.createBuffer(1, Math.ceil(audio.sampleRate * dur), audio.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const n = audio.createBufferSource();
    n.buffer = buf;
    const f = audio.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = q;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + dur);
    n.connect(f).connect(fade(out, at, dur, peak, attack));
    n.start(at);
  }
  // Çan ve marimba gibi tınlayan sesler: bir dalga diğerinin perdesini titretir.
  function bell(out, at, f, dur, peak, ratio = 3.5, depth = 2) {
    const mod = audio.createOscillator();
    const amount = audio.createGain();
    const car = audio.createOscillator();
    mod.frequency.value = f * ratio;
    amount.gain.setValueAtTime(f * depth, at);
    amount.gain.exponentialRampToValueAtTime(0.01, at + dur * 0.6);
    car.frequency.value = f;
    mod.connect(amount).connect(car.frequency);
    car.connect(fade(out, at, dur, peak, 0.004));
    [mod, car].forEach((o) => { o.start(at); o.stop(at + dur + 0.02); });
  }

  // Sesi sola (-1) ya da sağa (1) alır; kulaklıkta iki rakip iki yandan gelir.
  function side(out, x) {
    const p = audio.createStereoPanner();
    p.pan.value = x;
    p.connect(out);
    return p;
  }
  const clash = (o, t, p = 1) => {
    [1870, 2710, 3890, 5230].forEach((f, i) => bell(o, t, f, 1.3 - i * 0.22, (0.2 * p) / (1 + i * 0.4), 1.41, 1.2));
    hiss(o, t, 7000, 3800, 0.12, 0.55 * p, 0.002, 0.8);
  };
  // Fragmanlardaki derin, uzayan bakır sesi.
  const braam = (o, t, p = 1) => [55, 82.4, 110, 165].forEach((f) => [-8, 8].forEach((x) => tone(o, t, f, { to: f * 0.96, dur: 1.9, peak: 0.15 * p, type: 'sawtooth', attack: 0.03, cut: 1900, detune: x })));

  /* ---------- Paketler ---------- */
  const PACKS = {
    arena: {
      name: 'Arena',
      about: 'Sinema fragmanı gibi, tok ve sert',
      room: 0.3,
      root: 262,
      rise: (o, t, d) => { hiss(o, t, 250, 3200, d, 0.55, d * 0.92); tone(o, t, 70, { to: 190, dur: d, peak: 0.25, attack: d * 0.9 }); },
      hit: (o, t, p = 1) => {
        tone(o, t, 150, { to: 34, dur: 1.1, peak: p });
        tone(o, t, 75, { to: 40, dur: 0.5, peak: 0.4 * p, type: 'triangle' });
        hiss(o, t, 2400, 180, 0.45, 0.8 * p);
        [1.0, 1.51, 2.27, 3.4].forEach((r) => tone(o, t, 480 * r, { dur: 0.9, peak: 0.05 * p, type: 'triangle' }));
      },
      small: (o, t) => { tone(o, t, 125, { to: 55, dur: 0.24, peak: 0.6 }); hiss(o, t, 1100, 300, 0.12, 0.35); },
      note: (o, t, f, d, p = 1) => [-6, 6].forEach((x) => tone(o, t, f, { dur: d, peak: 0.3 * p, type: 'sawtooth', attack: 0.02, cut: f * 6, detune: x })),
      chord: (o, t, fs, d) => fs.forEach((f) => [-7, 7].forEach((x) => tone(o, t, f, { dur: d, peak: 0.075, type: 'sawtooth', attack: 0.04, cut: 2600, detune: x }))),
      tick: (o, t) => { tone(o, t, 1300, { to: 900, dur: 0.07, peak: 0.45, type: 'triangle' }); hiss(o, t, 3500, 2500, 0.03, 0.3); },
      win: [[0, 1], [0.16, 1], [0.32, 1], [0.48, 1.335]],
      news: [2.25, 3, 4.5],
    },
    epik: {
      name: 'Epik orkestra',
      about: 'Davullar, bakır nefesliler ve büyük salon',
      room: 0.6,
      root: 220,
      rise: (o, t, d) => {
        const n = Math.max(4, Math.round(d / 0.05));
        for (let i = 0; i < n; i++) tone(o, t + (d * i) / n, 92, { to: 70, dur: 0.16, peak: 0.12 + (0.4 * i) / n });
        hiss(o, t, 180, 1400, d, 0.3, d * 0.92);
      },
      hit: (o, t, p = 1) => {
        tone(o, t, 98, { to: 62, dur: 1.5, peak: p });
        tone(o, t, 147, { to: 110, dur: 0.6, peak: 0.35 * p });
        hiss(o, t, 700, 120, 0.35, 0.7 * p);
        hiss(o, t, 6500, 4200, 1.3, 0.2 * p);
      },
      small: (o, t) => { tone(o, t, 110, { to: 74, dur: 0.4, peak: 0.6 }); hiss(o, t, 600, 200, 0.12, 0.35); },
      note: (o, t, f, d, p = 1) => { [-9, 0, 9].forEach((x) => tone(o, t, f, { dur: d + 0.12, peak: 0.2 * p, type: 'sawtooth', attack: 0.045, cut: f * 4.5, detune: x })); tone(o, t, f / 2, { dur: d + 0.12, peak: 0.2 * p, type: 'triangle', attack: 0.05 }); },
      chord: (o, t, fs, d) => fs.forEach((f) => { [-12, 0, 12].forEach((x) => tone(o, t, f, { dur: d + 0.6, peak: 0.05, type: 'sawtooth', attack: 0.16, cut: 1700, detune: x })); }),
      tick: (o, t) => { tone(o, t, 330, { to: 250, dur: 0.12, peak: 0.6 }); hiss(o, t, 1800, 900, 0.04, 0.35); },
      win: [[0, 1], [0.24, 1], [0.36, 1.189], [0.48, 1.498]],
      news: [2, 3, 4],
    },
    neon: {
      name: 'Elektronik',
      about: 'Kulüp havası, derin bas ve synth',
      room: 0.22,
      root: 247,
      rise: (o, t, d) => { [-14, 14].forEach((x) => tone(o, t, 160, { to: 1100, dur: d, peak: 0.13, type: 'sawtooth', attack: d * 0.85, cut: 5000, detune: x })); hiss(o, t, 1200, 7000, d, 0.25, d * 0.92); },
      hit: (o, t, p = 1) => {
        tone(o, t, 190, { to: 41, dur: 0.22, peak: p });
        tone(o, t + 0.03, 46, { to: 40, dur: 1.1, peak: 0.85 * p });
        [0, 0.012, 0.026].forEach((x) => hiss(o, t + x, 1900, 1300, 0.16, 0.5 * p, 0.003, 0.7));
      },
      small: (o, t) => { tone(o, t, 170, { to: 48, dur: 0.18, peak: 0.7 }); hiss(o, t, 8000, 6500, 0.05, 0.3); },
      note: (o, t, f, d, p = 1) => [-13, 0, 13].forEach((x) => tone(o, t, f, { dur: d, peak: 0.23 * p, type: 'sawtooth', attack: 0.004, cut: f * 9, detune: x })),
      chord: (o, t, fs, d) => fs.forEach((f) => [-16, -5, 5, 16].forEach((x) => tone(o, t, f, { dur: d, peak: 0.045, type: 'sawtooth', attack: 0.01, cut: 5200, detune: x }))),
      tick: (o, t) => { hiss(o, t, 9000, 8000, 0.05, 0.6); tone(o, t, 1760, { dur: 0.05, peak: 0.2, type: 'square', cut: 5000 }); },
      win: [[0, 1], [0.12, 1.189], [0.24, 1.498], [0.36, 2], [0.48, 1.782], [0.6, 1.498]],
      news: [2, 2.997, 3.564, 4],
    },
    retro: {
      name: 'Retro oyun',
      about: 'Eski atari salonu sesleri',
      room: 0,
      root: 262,
      rise: (o, t, d) => { const n = Math.max(4, Math.round(d / 0.045)); for (let i = 0; i < n; i++) tone(o, t + (d * i) / n, 180 * 2 ** ((i * 2.2) / n), { dur: 0.05, peak: 0.24, type: 'square' }); },
      hit: (o, t, p = 1) => { tone(o, t, 330, { to: 38, dur: 0.32, peak: 0.45 * p, type: 'square' }); hiss(o, t, 1800, 260, 0.5, 0.9 * p, 0.003, 0.5); },
      small: (o, t) => { tone(o, t, 220, { to: 70, dur: 0.12, peak: 0.35, type: 'square' }); hiss(o, t, 1500, 700, 0.07, 0.45); },
      note: (o, t, f, d, p = 1) => { tone(o, t, f, { dur: d, peak: 0.27 * p, type: 'square' }); tone(o, t, f / 2, { dur: d, peak: 0.25 * p, type: 'triangle' }); },
      // Eski konsollar akoru hızlı hızlı sırayla çalardı.
      chord: (o, t, fs, d) => { const n = Math.floor(d / 0.055); for (let i = 0; i < n; i++) tone(o, t + i * 0.055, fs[i % fs.length], { dur: 0.06, peak: 0.24 * (1 - (0.75 * i) / n), type: 'square' }); },
      tick: (o, t) => tone(o, t, 880, { dur: 0.06, peak: 0.35, type: 'square' }),
      win: [[0, 1], [0.1, 1.26], [0.2, 1.498], [0.3, 2], [0.45, 1.498], [0.55, 2]],
      news: [3.775, 5.04],
    },
    yumusak: {
      name: 'Yumuşak',
      about: 'Marimba ve çanlar, kulağı yormaz',
      room: 0.45,
      root: 262,
      rise: (o, t, d) => { hiss(o, t, 400, 1500, d, 0.2, d * 0.8); tone(o, t, 196, { to: 392, dur: d, peak: 0.16, attack: d * 0.8 }); },
      hit: (o, t, p = 1) => { tone(o, t, 130, { to: 72, dur: 0.8, peak: 0.75 * p }); bell(o, t, 392, 1.3, 0.22 * p); bell(o, t, 587, 1.1, 0.14 * p); },
      small: (o, t) => { tone(o, t, 160, { to: 98, dur: 0.22, peak: 0.45 }); bell(o, t, 294, 0.3, 0.15); },
      note: (o, t, f, d, p = 1) => bell(o, t, f, d + 0.45, 0.42 * p, 4, 1.1),
      chord: (o, t, fs, d) => fs.forEach((f, i) => bell(o, t + i * 0.045, f, d, 0.17)),
      tick: (o, t) => bell(o, t, 1047, 0.14, 0.4, 4, 1),
      win: [[0, 1], [0.15, 1.26], [0.3, 1.498], [0.45, 2]],
      news: [2, 2.52, 2.997],
    },
  };

  /* ---------- Olaylar ---------- */
  const major = (f) => [f / 2, f, f * 1.26, f * 1.498, f * 2];
  const power = (f) => [f / 2, f * 0.749, f, f * 1.498];
  const PLAY = {
    enter: (k, o, t) => { k.rise(o, t, 0.25); k.hit(o, t + 0.25, 0.65); },
    // Çarpışma anı, VS animasyonundaki 0,42 saniyeye denk gelir.
    vs: (k, o, t) => {
      [-0.85, 0.85].forEach((x) => k.rise(side(o, x), t, 0.42));
      k.hit(o, t + 0.42);
      if (k === PACKS.arena || k === PACKS.epik) { clash(o, t + 0.42, 0.55); braam(o, t + 0.44, 0.8); } else k.chord(o, t + 0.42, power(k.root), 0.9);
    },
    finale: (k, o, t) => { [0, 0.18, 0.36].forEach((d) => k.small(o, t + d)); k.hit(o, t + 0.6); k.chord(o, t + 0.6, power(k.root * 1.498), 1.7); },
    alert: (k, o, t) => { k.rise(o, t, 0.44); [0.45, 0.72].forEach((d) => { k.hit(o, t + d, 0.7); k.note(o, t + d, k.root * 1.189, 0.22); k.note(o, t + d, k.root * 1.782, 0.22); }); },
    result: (k, o, t) => k.news.forEach((r, i) => k.note(o, t + i * 0.12, k.root * r, i === k.news.length - 1 ? 0.45 : 0.14, 0.9)),
    champion: (k, o, t) => {
      k.win.forEach(([d, r]) => k.note(o, t + d, k.root * r * 1.498, 0.2));
      const end = t + k.win[k.win.length - 1][0] + 0.34;
      k.hit(o, end, 0.8);
      k.chord(o, end, major(k.root), 2.6);
      [0.5, 0.75].forEach((d) => k.small(o, end + d));
      k.hit(o, end + 1, 0.6);
      [4, 5.04, 5.99, 8].forEach((r, i) => bell(o, end + 0.35 + i * 0.13, k.root * r, 0.8, 0.09));
    },
    tick: (k, o, t) => k.tick(o, t),
    gong: (k, o, t) => { k.hit(o, t, 0.5); [1, 1.5, 2.38, 3.17, 4.25].forEach((r, i) => tone(o, t, 98 * r, { to: 97 * r, dur: 3 - i * 0.4, peak: 0.42 / (i + 1) })); k.chord(o, t, power(k.root), 1.2); },
    // Her oyuncunun melodisi kimliğinden türetilir, paket değişse de ezgi aynı kalır.
    player: (k, o, t, p) => {
      let seed = 7;
      for (const c of p.id + p.name) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
      const pick = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
      const root = 262 * 2 ** (pick(8) / 12);
      let at = t;
      for (let i = 0; i < 5; i++) {
        const len = i === 4 ? 0.45 : [0.11, 0.17][pick(2)];
        k.note(o, at, root * 2 ** ([0, 3, 5, 7, 10, 12, 15][pick(7)] / 12), len + 0.08);
        at += len;
      }
    },
    // Küçük arayüz sesleri bütün paketlerde aynıdır.
    on: (k, o, t) => { bell(o, t, 660, 0.2, 0.3, 4, 1); bell(o, t + 0.1, 990, 0.35, 0.3, 4, 1); },
    pen: (k, o, t) => hiss(o, t, 2600 + Math.random() * 900, 3400, 0.09, 0.14, 0.02),
    erase: (k, o, t) => [0, 0.12, 0.24].forEach((d, i) => hiss(o, t + d, i % 2 ? 1500 : 900, i % 2 ? 900 : 1500, 0.13, 0.35, 0.04)),
  };

  // Paketlerden bağımsız, sadece o olay için seçilebilen sesler.
  const EXTRAS = {
    vs: {
      kilic: { name: 'Kılıç çarpışması', room: 0.4, play: (o, t) => {
        [[-0.9, 0], [0.9, 0.12]].forEach(([x, d]) => hiss(side(o, x), t + d, 900, 5200, 0.3, 0.8, 0.2, 2.5));
        clash(o, t + 0.42, 1.5);
        tone(o, t + 0.42, 120, { to: 40, dur: 0.7, peak: 0.8 });
        hiss(o, t + 0.5, 5200, 7600, 0.7, 0.22, 0.05, 4);
      } },
      fragman: { name: 'Fragman', room: 0.5, play: (o, t) => {
        [-0.8, 0.8].forEach((x) => PACKS.arena.rise(side(o, x), t, 0.42));
        PACKS.arena.hit(o, t + 0.42);
        braam(o, t + 0.42, 1.5);
      } },
      gok: { name: 'Gök gürültüsü', room: 0.55, play: (o, t) => {
        [0, 0.09, 0.2, 0.31].forEach((d, i) => hiss(side(o, i % 2 ? 0.8 : -0.8), t + d, 5200, 2600, 0.07, 0.5, 0.003, 0.6));
        hiss(o, t + 0.42, 3800, 90, 1.7, 1, 0.004, 0.4);
        [0, 0.28, 0.55, 0.9].forEach((d) => tone(o, t + 0.42 + d, 74, { to: 33, dur: 0.75, peak: 0.85 - d * 0.55 }));
      } },
      ring: { name: 'Ring zili', room: 0.35, play: (o, t) => {
        PACKS.arena.small(o, t); PACKS.arena.small(o, t + 0.21);
        [0.42, 0.68, 0.94].forEach((d) => { bell(o, t + d, 932, 1.2, 0.5, 2.76, 1.6); bell(o, t + d, 1865, 0.7, 0.16, 2.76, 1); tone(o, t + d, 140, { to: 70, dur: 0.2, peak: 0.4 }); });
      } },
      kalp: { name: 'Kalp atışı', room: 0.35, play: (o, t) => {
        const beat = (at, p) => [0, 0.14].forEach((d, i) => tone(o, at + d, 82, { to: 44, dur: 0.22, peak: p * (i ? 0.7 : 1) }));
        beat(t, 0.8);
        PACKS.arena.hit(o, t + 0.42, 0.95);
        [98, 147, 156].forEach((f) => tone(o, t + 0.42, f, { dur: 1.6, peak: 0.14, type: 'sawtooth', attack: 0.05, cut: 900 }));
        beat(t + 1.15, 0.75); beat(t + 1.8, 0.5);
      } },
    },
  };

  function setup() {
    audio = new AudioContext();
    bus = audio.createGain();
    bus.gain.value = 0.45;
    bus.connect(audio.createDynamicsCompressor()).connect(audio.destination);
    // Salon yankısı: sönen gürültüden üretilir.
    const len = Math.floor(audio.sampleRate * 1.9);
    const echo = audio.createBuffer(2, len, audio.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = echo.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    hall = audio.createConvolver();
    hall.buffer = echo;
    hall.connect(bus);
  }
  function outFor(id) {
    if (outs[id]) return outs[id];
    const { room } = PACKS[id] || Object.values(EXTRAS).find((x) => x[id])[id];
    const o = audio.createGain();
    o.connect(bus);
    if (room) {
      const send = audio.createGain();
      send.gain.value = room;
      o.connect(send).connect(hall);
    }
    outs[id] = o;
    return o;
  }

  async function play(name, pack, arg) {
    if (!window.AudioContext) return;
    try {
      if (!audio) setup();
      // Tarayıcı, ziyaretçi sayfaya dokunmadan sese izin vermez. Geç kalan ses hiç çalmaz.
      if (audio.state !== 'running') await Promise.race([audio.resume(), new Promise((done) => { setTimeout(done, 200); })]);
      if (audio.state !== 'running') return;
      const at = audio.currentTime + 0.01;
      const extra = EXTRAS[name]?.[pack];
      if (extra) { extra.play(outFor(pack), at); return; }
      const id = PACKS[pack] ? pack : 'arena';
      PLAY[name](PACKS[id], outFor(id), at, arg);
    } catch { /* ses çalınamazsa site sessiz devam eder */ }
  }

  // Bir olay için seçilebilecek sesler: [kimlik, ad]
  const choices = (name) => [...Object.entries(EXTRAS[name] || {}), ...Object.entries(PACKS)].map(([id, x]) => [id, x.name]);
  return { EVENTS, PACKS, choices, play };
})();
