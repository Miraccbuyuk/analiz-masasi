(() => {
  'use strict';

  // Supabase bağlantısı. Bu anahtar herkese açık olmak üzere tasarlanmıştır;
  // yazma iznini veritabanındaki kurallar yalnızca moderatör hesabına verir.
  const SUPABASE_URL = 'https://kselkeqjvvlmwthshxze.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_30kKCBnQbJWpMfmnj4zQ8w_ZhYC1PVR';

  const SESSION_KEY = 'analiz_masasi_session';
  const COLORS = ['#c8aa6e', '#4fc9bd', '#7ba9f5', '#ee86b7', '#a78bfa', '#5bcb99', '#f59a55', '#f27c7c'];
  const METHODS = ['', 'İlk Kan', '100 Minyon', 'İlk Kule', 'Hükmen'];
  const DAY = 864e5;

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

  let state;
  let offline = false; // veritabanı okunamadı
  let dirty = false;
  let saving = null;
  let filter = 'all';
  let playerFilter = 'all';
  let adminFilter = 'pending';

  /* ---------- Şampiyon görselleri ---------- */
  const DD = 'https://ddragon.leagueoflegends.com/cdn/';
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const champs = new Map();
  (window.CHAMPIONS || []).forEach(([id, name]) => {
    champs.set(slug(id), id);
    champs.set(slug(name), id);
  });
  function champImg(name, kind) {
    const id = champs.get(slug(name));
    if (!id) return '';
    const src = kind === 'icon' ? `${DD}${window.CHAMPION_VERSION}/img/champion/${id}.png` : `${DD}img/champion/${kind}/${id}_0.jpg`;
    return `<img src="${src}" alt="" ${kind === 'splash' || kind === 'centered' ? '' : 'loading="lazy"'} />`;
  }
  // Görsel yüklenemezse alttaki renk ve baş harfler görünsün.
  document.addEventListener('error', (e) => e.target.tagName === 'IMG' && e.target.remove(), true);

  function avatar(p, champ) {
    const initials = p.name.trim().slice(0, 2).toLocaleUpperCase('tr');
    return `<span class="avatar" style="--c:${p.color}" aria-hidden="true">${esc(initials)}${champImg(champ || p.main, 'icon')}</span>`;
  }

  /* ---------- Tarih ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const toLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const time = (m) => (m.date ? new Date(m.date).getTime() : NaN);
  const fmt = (m, opts) => new Date(m.date).toLocaleString('tr-TR', opts);
  const shiftDays = (date, days) => {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return toLocal(d);
  };

  /* ---------- Veri ---------- */
  const DEFAULTS = {
    title: 'ANALİZ MASASI',
    season: 'Sezon 1',
    subtitle: 'İlk kan, 100 minyon ya da ilk kule. Bahane yok.',
    rules: 'Maçlar Howling Abyss haritasında 1v1 oynanır. İlk kanı alan, 100 minyona ulaşan ya da ilk kuleyi yıkan oyunu kazanır.',
  };

  // Dışarıdan gelen her veri (veritabanı, dosya, tarayıcı kaydı) buradan geçer.
  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.players)) throw new Error('Geçersiz veri');
    const d = DEFAULTS;
    const s = raw.settings || {};
    const settings = {
      title: String(s.title || d.title),
      season: String(s.season ?? d.season),
      subtitle: String(s.subtitle ?? d.subtitle),
      rules: String(s.rules ?? d.rules),
      winPoints: num(s.winPoints, 3),
      lossPoints: num(s.lossPoints, 0),
      featuredId: String(s.featuredId || ''),
    };
    const players = raw.players.filter(Boolean).map((p, i) => ({
      id: String(p.id || uid('p')),
      name: String(p.name || 'Oyuncu'),
      riotId: String(p.riotId || ''),
      main: String(p.main || ''),
      tagline: String(p.tagline || ''),
      color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : COLORS[i % COLORS.length],
      bonusPoints: num(p.bonusPoints),
      bonusWins: num(p.bonusWins),
      bonusLosses: num(p.bonusLosses),
    }));
    const ids = new Set(players.map((p) => p.id));
    const score = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v)));
    const matches = (Array.isArray(raw.matches) ? raw.matches : [])
      .filter((m) => m && ids.has(m.p1Id) && ids.has(m.p2Id) && m.p1Id !== m.p2Id)
      .map((m) => ({
        id: String(m.id || uid('m')),
        round: Math.max(1, Math.floor(num(m.round, 1))),
        p1Id: m.p1Id,
        p2Id: m.p2Id,
        winnerId: m.winnerId === m.p1Id || m.winnerId === m.p2Id ? m.winnerId : null,
        p1Score: score(m.p1Score),
        p2Score: score(m.p2Score),
        method: String(m.method || ''),
        p1Champ: String(m.p1Champ || ''),
        p2Champ: String(m.p2Champ || ''),
        date: m.date && !Number.isNaN(new Date(m.date).getTime()) ? String(m.date) : '',
      }));
    return { updatedAt: num(raw.updatedAt), settings, players, matches };
  }

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch { /* depolama kapalı */ } },
  };
  const tryParse = (text) => { try { return text ? normalize(JSON.parse(text)) : null; } catch { return null; } };

  /* ---------- Veritabanı ---------- */
  async function api(path, { token, ...opts } = {}) {
    const res = await fetch(SUPABASE_URL + path, {
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      ...opts,
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...opts.headers },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error('Supabase hatası'), { status: res.status, code: body?.error_code || body?.code });
    return body;
  }

  const getSession = () => { try { return JSON.parse(store.get(SESSION_KEY)); } catch { return null; } };
  function setSession(d) {
    store.set(SESSION_KEY, JSON.stringify({ token: d.access_token, refresh: d.refresh_token, until: Date.now() + (d.expires_in - 60) * 1000 }));
    return d.access_token;
  }
  // Supabase hesapları e-posta ister; kullanıcı adı arka planda bu uydurma adrese çevrilir.
  const toEmail = (user) => (user.includes('@') ? user : `${user}@analizmasasi.local`).toLowerCase();
  const signIn = async (user, password) =>
    setSession(await api('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email: toEmail(user), password }) }));
  async function getToken() {
    const s = getSession();
    if (!s) throw Object.assign(new Error('Oturum yok'), { status: 401 });
    if (Date.now() < s.until) return s.token;
    try {
      return setSession(await api('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: s.refresh }) }));
    } catch (e) {
      if (e.status >= 400 && e.status < 500 && e.status !== 429) { store.del(SESSION_KEY); e.status = 401; }
      throw e;
    }
  }

  // Güncel durumu alır; değiştiyse true döner.
  async function pull() {
    const rows = await api('/rest/v1/turnuva?id=eq.1&select=data');
    if (!rows.length) throw new Error('Kayıt satırı yok');
    if (dirty) return false; // istek sürerken moderatör değişiklik yaptı
    const was = offline;
    offline = false;
    const data = rows[0].data;
    const next = normalize(Array.isArray(data?.players) ? data : { players: [] });
    if (state && JSON.stringify(next) === JSON.stringify(state)) return was;
    state = next;
    return true;
  }

  function setStatus(text, failed) {
    $('saveStatus').textContent = text;
    $('saveStatus').classList.toggle('error', Boolean(failed));
    $('retryBtn').hidden = !failed;
  }

  // Kayıtlar sırayla gider; gönderim sürerken gelen değişiklikler bir sonrakine kalır.
  function save() {
    state.updatedAt = Date.now();
    dirty = true;
    saving ||= flush().finally(() => { saving = null; });
    return saving;
  }
  async function flush() {
    setStatus('Kaydediliyor...');
    try {
      while (dirty) {
        const token = await getToken();
        const body = JSON.stringify({ data: state });
        dirty = false;
        try {
          const rows = await api('/rest/v1/turnuva?id=eq.1&select=id', { method: 'PATCH', token, body, headers: { Prefer: 'return=representation' } });
          if (!rows.length) throw Object.assign(new Error('İzin yok'), { status: 403 });
        } catch (e) { dirty = true; throw e; }
      }
      setStatus('Kaydedildi. Siteyi açan herkes görüyor.');
      return true;
    } catch (e) {
      const why = e.status === 401 ? 'Oturumun kapandı, tekrar giriş yap.'
        : e.status === 403 ? 'Bu hesabın değiştirme izni yok. Çıkış yapıp moderatör hesabıyla gir.'
          : 'Kaydedilemedi, internetini kontrol et.';
      setStatus(why, true);
      toast(why);
      if (e.status === 401) openLogin();
      return false;
    }
  }

  const player = (id) => state.players.find((p) => p.id === id);
  const byTime = (a, b) => a.round - b.round || (time(a) || Infinity) - (time(b) || Infinity) || 0;
  const pending = () => state.matches.filter((m) => !m.winnerId).sort(byTime);
  const finished = () => state.matches.filter((m) => m.winnerId).sort(byTime).reverse();

  function table() {
    const rows = new Map(state.players.map((p) => [p.id, { p, mw: 0, ml: 0, form: [] }]));
    [...state.matches].sort(byTime).forEach((m) => {
      if (!m.winnerId) return;
      const w = rows.get(m.winnerId);
      const l = rows.get(m.winnerId === m.p1Id ? m.p2Id : m.p1Id);
      w.mw += 1; w.form.push('G');
      l.ml += 1; l.form.push('M');
    });
    const { winPoints, lossPoints } = state.settings;
    return [...rows.values()]
      .map((r) => ({
        ...r,
        wins: r.mw + r.p.bonusWins,
        losses: r.ml + r.p.bonusLosses,
        matchPoints: r.mw * winPoints + r.ml * lossPoints,
        points: r.mw * winPoints + r.ml * lossPoints + r.p.bonusPoints,
      }))
      .sort((a, b) => b.points - a.points || b.wins - a.wins || a.losses - b.losses || a.p.name.localeCompare(b.p.name, 'tr'));
  }

  function featured() {
    const list = pending();
    const chosen = list.find((m) => m.id === state.settings.featuredId);
    if (chosen) return chosen;
    const soon = list.filter((m) => time(m) > Date.now() - 3 * 36e5).sort((a, b) => time(a) - time(b));
    return soon[0] || list[0];
  }

  /* ---------- Site görünümü ---------- */
  function matchHtml(m, i = 0) {
    const p1 = player(m.p1Id);
    const p2 = player(m.p2Id);
    const done = Boolean(m.winnerId);
    const scored = done && m.p1Score !== null && m.p2Score !== null;
    const side = (p, champ, cls) => `
      <div class="side ${cls} ${done ? (m.winnerId === p.id ? 'won' : 'lost') : ''}">
        ${avatar(p, champ)}
        <span><b>${esc(p.name)}</b><small>${done && m.winnerId === p.id ? 'Kazandı' : esc(champ || p.main)}</small></span>
      </div>`;
    const sub = !m.date ? '' : done ? fmt(m, { day: 'numeric', month: 'short' }) : `${fmt(m, { day: 'numeric', month: 'short' })}<br>${fmt(m, { hour: '2-digit', minute: '2-digit' })}`;
    return `
      <article class="match stagger" style="--i:${Math.min(i, 12)}">
        <div class="match-row">
          ${side(p1, m.p1Champ, 'p1')}
          <div class="mid">${scored ? `${m.p1Score} - ${m.p2Score}` : done ? 'Bitti' : 'VS'}${sub ? `<small>${sub}</small>` : ''}</div>
          ${side(p2, m.p2Champ, 'p2')}
        </div>
        ${done && m.method ? `<div class="match-note">${esc(m.method)}</div>` : ''}
      </article>`;
  }

  function weeksHtml(list) {
    const weeks = new Map();
    list.forEach((m) => weeks.set(m.round, [...(weeks.get(m.round) || []), m]));
    let i = 0;
    return [...weeks.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([round, ms]) => {
        const left = state.matches.filter((m) => m.round === round && !m.winnerId).length;
        return `<section class="week">
          <div class="week-head"><h2>${round}. hafta</h2><span>${left ? `${left} maç oynanacak` : 'Tamamlandı'}</span></div>
          <div class="matches">${ms.map((m) => matchHtml(m, i++)).join('')}</div>
        </section>`;
      })
      .join('');
  }

  const empty = (text) => `<p class="empty">${text}</p>`;
  const matchList = (ms, text) => (ms.length ? `<div class="matches">${ms.map(matchHtml).join('')}</div>` : empty(text));

  function tableHtml(rows, compact) {
    if (!rows.length) return empty('Henüz oyuncu eklenmedi.');
    const started = rows.some((r) => r.points || r.wins || r.losses);
    return `<div class="table-scroll"><table class="table ${compact ? 'compact' : ''}">
      <thead><tr>
        <th scope="col">Sıra</th><th scope="col" class="left">Oyuncu</th><th scope="col"><abbr title="Oynanan">O</abbr></th>
        <th scope="col"><abbr title="Galibiyet">G</abbr></th><th scope="col"><abbr title="Mağlubiyet">M</abbr></th>
        ${compact ? '' : '<th scope="col" class="wide">Kazanma</th><th scope="col" class="wide">Son 5 maç</th>'}
        <th scope="col">Puan</th>
      </tr></thead>
      <tbody>${rows.map((r, i) => {
        const played = r.wins + r.losses;
        const form = r.form.slice(-5).map((f) => `<i class="${f === 'G' ? 'w' : 'l'}" title="${f === 'G' ? 'Galibiyet' : 'Mağlubiyet'}">${f}</i>`).join('');
        return `<tr class="stagger ${i === 0 && started ? 'first' : ''}" style="--i:${i}">
          <td class="rank">${i + 1}</td>
          <td class="left"><div class="who">${avatar(r.p)}<span><b>${esc(r.p.name)}</b>${compact ? '' : `<small>${esc(r.p.riotId)}</small>`}</span></div></td>
          <td>${played}</td><td>${r.wins}</td><td>${r.losses}</td>
          ${compact ? '' : `<td class="wide">${played > 0 ? `%${Math.round((r.wins / played) * 100)}` : '–'}</td><td class="wide"><span class="form">${form || '–'}</span></td>`}
          <td class="pts">${r.points}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  }

  function renderBanner(rows) {
    if (offline) {
      $('banner').innerHTML = '<div class="banner-solo"><div class="wrap"><h1>Veriler alınamadı</h1><p>Sunucuya ulaşılamıyor. Bağlantı gelince sayfa kendiliğinden güncellenir.</p></div></div>';
      return;
    }
    const m = featured();
    if (!m) {
      const over = state.matches.length && rows.length;
      $('banner').innerHTML = `<div class="banner-solo"><div class="wrap">${over
        ? `<h1>Şampiyon ${esc(rows[0].p.name)}</h1><p>${rows[0].points} puanla ${esc(state.settings.season || 'turnuvayı')} zirvede bitirdi.</p>`
        : `<h1>${esc(state.settings.title)}</h1><p>Fikstür hazırlanıyor, ilk maç yakında burada.</p>`}</div></div>`;
      return;
    }
    const p1 = player(m.p1Id);
    const p2 = player(m.p2Id);
    const rec = (id) => {
      const i = rows.findIndex((r) => r.p.id === id);
      return `${i + 1}. sırada, ${rows[i].points} puan`;
    };
    const name = (p) => `<div>${p.tagline ? `<q>${esc(p.tagline)}</q>` : ''}<strong>${esc(p.name)}</strong><span>${rec(p.id)}</span></div>`;
    $('banner').innerHTML = `
      <div class="duel">
        <div class="duel-side blue">${champImg(m.p1Champ || p1.main, 'splash')}</div>
        <div class="duel-side red">${champImg(m.p2Champ || p2.main, 'splash')}</div>
        <div class="duel-content wrap">
          <div class="duel-top"><h1>Önümüzdeki haftanın maçı</h1><p>${esc([state.settings.season, `${m.round}. hafta`].filter(Boolean).join(', '))}</p></div>
          <div class="duel-names">${name(p1)}${name(p2)}</div>
        </div>
        <div class="duel-vs"><b>VS</b><svg viewBox="0 0 170 130" aria-hidden="true"><path class="ink" pathLength="1" d="M118 14C70 0 14 22 10 64s44 56 84 52 70-32 64-66S108 6 62 16" /></svg></div>
      </div>
      <div class="duel-bar"><div class="wrap">
        <p>${m.date ? fmt(m, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 'Maç saati yakında belli olacak'}</p>
        ${preseason() ? '<button type="button" class="btn btn-quiet" id="playIntroBtn">Tanıtımı izle</button>' : ''}
        <div class="count" data-at="${m.date ? time(m) : ''}"></div>
      </div></div>`;
    tick();
  }

  function tick() {
    document.querySelectorAll('.count[data-at]').forEach(tickBox);
  }
  function tickBox(box) {
    if (!box.dataset.at) return;
    const left = Number(box.dataset.at) - Date.now();
    if (left <= 0) {
      box.textContent = left > -3 * 36e5 ? 'Maç saati geldi!' : 'Sonuç bekleniyor';
      return;
    }
    const parts = [[Math.floor(left / DAY), 'gün'], [Math.floor(left / 36e5) % 24, 'saat'], [Math.floor(left / 6e4) % 60, 'dk'], [Math.floor(left / 1e3) % 60, 'sn']];
    box.innerHTML = parts.map(([n, u]) => `<span><b>${n}</b>${u}</span>`).join('');
  }

  /* ---------- Lig başlayana kadar oynayan tanıtım ---------- */
  const firstMatch = () => state.matches.filter((m) => m.date).sort((a, b) => time(a) - time(b))[0];
  function preseason() {
    const first = firstMatch();
    return state.players.length > 1 && state.matches.length > 0 && !state.matches.some((m) => m.winnerId) && (!first || time(first) > Date.now());
  }

  let introRun = 0;
  async function playIntro() {
    const box = $('intro');
    const stage = $('introStage');
    if (box.open || document.querySelector('dialog[open]')) return;
    const run = ++introRun;
    const live = () => run === introRun && box.open;
    const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
    const cast = [...state.players];
    // Kalabalık kadroda sahneler kısalır, tanıtım uzayıp sıkmaz.
    const beat = Math.max(1300, Math.min(2300, 20000 / cast.length));
    // Dik ekranda şampiyonu ortalayan görsel kullanılır.
    const art = innerHeight > innerWidth ? 'centered' : 'splash';
    const first = firstMatch();
    const { title, season } = state.settings;

    const scene = (html, cls = '', style = '') => {
      const el = document.createElement('div');
      el.className = `scene ${cls}`;
      el.style.cssText = style;
      el.innerHTML = html;
      stage.append(el);
      // Yeni sahne öncekinin üstünü kapladıktan sonra eskiyi kaldır.
      setTimeout(() => { while (el.isConnected && el.previousElementSibling) el.previousElementSibling.remove(); }, 750);
      return el;
    };
    const ready = cast.map((p) => {
      const src = champImg(p.main, art).match(/src="([^"]+)"/)?.[1];
      if (!src) return null;
      const img = new Image();
      img.src = src;
      return Promise.race([img.decode().catch(() => {}), wait(2500)]);
    });

    stage.innerHTML = '';
    $('introBars').innerHTML = cast.map(() => '<i></i>').join('');
    $('introBars').style.setProperty('--beat', `${beat}ms`);
    $('introClose').textContent = 'Geç';
    box.showModal();

    scene(`<div class="intro-title"><p>${esc(season)}</p><h2>${esc(title)}</h2><svg viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden="true"><path class="ink" pathLength="1" d="M3 8C40 3 90 3 130 5s50 3 67-1" /></svg><p>${cast.length} oyuncu, tek şampiyon</p></div>`, 'opening');
    await wait(2300);

    for (let i = 0; i < cast.length; i++) {
      await ready[i];
      if (!live()) return;
      const p = cast[i];
      scene(`${champImg(p.main, art)}
        <div class="intro-player">
          ${p.tagline ? `<q>${esc(p.tagline)}</q>` : ''}
          <strong>${esc(p.name)}</strong>
          <span>${esc([p.main, p.riotId].filter(Boolean).join(', '))}</span>
        </div>`, i % 2 ? 'red' : 'blue');
      $('introBars').children[i].className = 'on';
      await wait(beat);
      if (!live()) return;
    }

    scene(`<div class="lineup">${cast.map((p, i) => `<div style="--c:${p.color};--i:${i}">${champImg(p.main, 'loading').replace('loading="lazy"', '')}<b>${esc(p.name)}</b></div>`).join('')}</div>
      <div class="intro-end"><h2>${first ? 'Lig başlıyor' : 'Lig yakında başlıyor'}</h2>
        ${first ? `<p>${fmt(first, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</p><div class="count" data-at="${time(first)}"></div>` : ''}</div>`, 'finale');
    $('introClose').textContent = 'Siteye gir';
    tick();
    await wait(9000);
    if (live()) box.close();
  }

  // Her ziyarette bir kez, sadece ana sayfada kendiliğinden oynar.
  function autoIntro() {
    const key = 'analiz_masasi_intro';
    if ($('page-ana').hidden || !preseason() || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch { return; }
    playIntro();
  }

  function renderTicker(rows) {
    const items = finished().slice(0, 6).map((m) => {
      const w = player(m.winnerId);
      const l = player(m.winnerId === m.p1Id ? m.p2Id : m.p1Id);
      const scored = m.p1Score !== null && m.p2Score !== null;
      const s = scored ? ` ${Math.max(m.p1Score, m.p2Score)}-${Math.min(m.p1Score, m.p2Score)}` : '';
      return `${m.round}. hafta: ${w.name}${s} ${l.name}${s ? '' : ' karşısında kazandı'}`;
    });
    if (items.length && rows[0]) items.unshift(`Lider ${rows[0].p.name}, ${rows[0].points} puan`);
    if (!items.length) { $('ticker').innerHTML = ''; return; }
    while (items.length < 8) items.push(...items);
    const run = items.map((t) => `<span>${esc(t)}</span>`).join('');
    $('ticker').innerHTML = `<div class="ticker"><strong>Son durum</strong><div class="ticker-view"><div class="ticker-track" style="--dur:${items.length * 5}s">${run}<div aria-hidden="true" style="display:contents">${run}</div></div></div></div>`;
  }

  function renderFixtures() {
    const list = [...state.matches].sort(byTime).filter((m) =>
      (filter === 'all' || (filter === 'completed') === Boolean(m.winnerId)) &&
      (playerFilter === 'all' || m.p1Id === playerFilter || m.p2Id === playerFilter));
    $('fixtures').innerHTML = list.length ? weeksHtml(list) : empty(state.matches.length ? 'Bu filtreye uyan maç yok.' : 'Fikstür henüz açıklanmadı.');
  }

  function renderSite() {
    const { settings: s, players, matches } = state;
    const rows = table();
    const done = finished();
    $('navTitle').textContent = s.title;
    $('subtitleText').textContent = s.subtitle;
    $('rulesText').textContent = s.rules;
    $('footerSeason').textContent = [s.title, s.season].filter(Boolean).join(', ');

    renderBanner(rows);
    renderTicker(rows);
    const next = featured();
    $('homeStandings').innerHTML = tableHtml(rows.slice(0, 6), true);
    $('homeResults').innerHTML = matchList(done.slice(0, 3), 'Henüz maç oynanmadı.');
    $('homeUpcoming').innerHTML = matchList(pending().filter((m) => m !== next).slice(0, 3), 'Sırada başka maç yok.');

    if (!player(playerFilter)) playerFilter = 'all';
    $('playerFilter').innerHTML = '<option value="all">Tüm oyuncular</option>' + players.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    $('playerFilter').value = playerFilter;
    renderFixtures();

    $('pointsHint').textContent = `Galibiyet ${s.winPoints} puan, mağlubiyet ${s.lossPoints} puan`;
    $('standings').innerHTML = tableHtml(rows);
    $('playersHint').textContent = `${players.length} kişi masada`;
    $('players').innerHTML = rows.map((r, i) => `
      <article class="player stagger" style="--c:${r.p.color};--i:${i}">
        ${champImg(r.p.main, 'loading')}
        <div class="player-info">
          <h2>${esc(r.p.name)}</h2>
          ${r.p.tagline ? `<q>${esc(r.p.tagline)}</q>` : ''}
          <p>${esc([r.p.main, r.p.riotId].filter(Boolean).join(', '))}</p>
          <p class="record">${i + 1}. sırada, ${r.wins} galibiyet, ${r.losses} mağlubiyet</p>
        </div>
      </article>`).join('') || empty('Henüz oyuncu eklenmedi.');
  }

  /* ---------- Panel ---------- */
  const v = (x) => (x === null ? '' : x);

  const statusText = (m) => (m.winnerId ? `Kazanan: ${esc(player(m.winnerId).name)}` : 'Sonuç bekleniyor');

  // Tarihi olan ve henüz oynanmamış maçlar kaydırılabilir. Hafta 0: bütün fikstür.
  const movable = (round, after) => state.matches.filter((m) => (after ? m.round >= round : m.round === round) && !m.winnerId && m.date);
  function weekHead(round) {
    const all = round === 0;
    const title = all ? 'Bütün fikstür' : `${round}. hafta`;
    return `<div class="am-week ${all ? 'am-all' : ''}" data-round="${round}"><h4>${title}</h4>${movable(round, all).length ? `
      <div class="shift">
        ${all ? '' : `<select class="input shift-scope" aria-label="${title} için kapsam"><option value="">Sadece bu hafta</option><option value="after">Bu hafta ve sonrası</option></select>`}
        <input type="number" class="input" min="1" max="365" value="${all ? 7 : 1}" aria-label="${title} kaç gün kaydırılsın" /><span>gün</span>
        <button type="button" class="btn btn-quiet" data-shift="1">${all ? 'Hepsini ertele' : 'Ertele'}</button>
        <button type="button" class="btn btn-quiet" data-shift="-1">Öne al</button>
      </div>` : ''}</div>`;
  }

  function renderAdminMatches() {
    const open = new Set([...document.querySelectorAll('.am details[open]')].map((d) => d.closest('.am').dataset.id));
    const list = [...state.matches].sort(byTime).filter((m) => adminFilter === 'all' || (adminFilter === 'completed') === Boolean(m.winnerId));
    $('adminMatchCount').textContent = `${state.matches.length} maç, ${pending().length} tanesi sonuç bekliyor`;
    let week = 0;
    const allBar = adminFilter !== 'completed' && movable(0, true).length ? weekHead(0) : '';
    $('adminMatches').innerHTML = allBar + (list.map((m) => {
      const a = player(m.p1Id);
      const b = player(m.p2Id);
      const pick = (p) => `<button type="button" class="pick" data-win="${esc(p.id)}" aria-pressed="${m.winnerId === p.id}">${esc(p.name)}</button>`;
      const score = (f, p) => `<input type="number" min="0" class="input" data-field="${f}" value="${v(m[f])}" placeholder="Skor" aria-label="${esc(p.name)} skoru" />`;
      const champ = (f, p) => `<label class="field"><span>${esc(p.name)} şampiyonu</span><input type="text" class="input" data-field="${f}" value="${esc(m[f])}" list="championList" maxlength="24" /></label>`;
      const head = m.round === week ? '' : weekHead(m.round);
      week = m.round;
      return `${head}<div class="am" data-id="${esc(m.id)}">
        <p class="am-status ${m.winnerId ? 'done' : ''}">${statusText(m)}</p>
        <div class="am-pick">${pick(a)}${score('p1Score', a)}${score('p2Score', b)}${pick(b)}</div>
        <div class="am-when">
          <label class="field"><span>Hafta</span><input type="number" min="1" class="input" data-field="round" value="${m.round}" /></label>
          <label class="field"><span>Tarih ve saat</span><input type="datetime-local" class="input" data-field="date" value="${esc(m.date)}" /></label>
        </div>
        <details ${open.has(m.id) ? 'open' : ''}><summary>Kazanma şekli ve şampiyonlar</summary>
          <div class="am-extra">${champ('p1Champ', a)}${champ('p2Champ', b)}
            <label class="field"><span>Kazanma şekli</span><select class="input" data-field="method">${METHODS.map((x) => `<option value="${x}" ${x === m.method ? 'selected' : ''}>${x || 'Belirtilmedi'}</option>`).join('')}</select></label>
          </div>
        </details>
        <div class="am-foot">
          ${m.winnerId ? '<span></span>' : `<button type="button" class="btn btn-quiet" data-act="feature" aria-pressed="${state.settings.featuredId === m.id}">${state.settings.featuredId === m.id ? "Banner'da" : "Banner'a koy"}</button>`}
          <button type="button" class="btn btn-danger" data-act="delete">Maçı sil</button>
        </div>
      </div>`;
    }).join('') || empty(!state.matches.length ? 'Henüz maç yok. "Maç ekle" bölümünden fikstürü kur.' : adminFilter === 'pending' ? 'Sonuç bekleyen maç kalmadı.' : 'Henüz biten maç yok.'));
  }

  function renderAdminPoints() {
    const rows = table();
    const cell = (r, f, val, label) => `<input type="number" class="input" data-adj="${f}" value="${val}" aria-label="${esc(r.p.name)} ${label}" />`;
    $('adminPoints').innerHTML = rows.length
      ? `<div class="adj adj-head"><span></span><span>Galibiyet</span><span>Mağlup</span><span>Puan</span></div>` +
        rows.map((r) => `<div class="adj" data-id="${esc(r.p.id)}"><b>${esc(r.p.name)}</b>${cell(r, 'wins', r.wins, 'galibiyet')}${cell(r, 'losses', r.losses, 'mağlubiyet')}${cell(r, 'points', r.points, 'puan')}</div>`).join('')
      : empty('Önce oyuncu ekle.');
  }

  function renderAdmin() {
    renderAdminMatches();
    renderAdminPoints();
    $('adminPlayerCount').textContent = `${state.players.length} oyuncu`;
    $('adminPlayers').innerHTML = state.players.map((p) => `
      <div class="ap" data-id="${esc(p.id)}">${avatar(p)}<div><b>${esc(p.name)}</b><small>${esc([p.main, p.riotId].filter(Boolean).join(', '))}</small></div>
        <button type="button" class="btn btn-quiet" data-act="edit">Düzenle</button><button type="button" class="btn btn-danger" data-act="delete">Sil</button></div>`).join('') || empty('Henüz oyuncu yok.');
    const opts = state.players.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    ['matchP1', 'matchP2'].forEach((id, i) => {
      const old = $(id).value;
      $(id).innerHTML = opts;
      if (player(old)) $(id).value = old;
      else $(id).selectedIndex = Math.min(i, state.players.length - 1);
    });
    const s = state.settings;
    $('cfgWin').value = s.winPoints;
    $('cfgLoss').value = s.lossPoints;
    $('cfgTitle').value = s.title;
    $('cfgSeason').value = s.season;
    $('cfgSubtitle').value = s.subtitle;
    $('cfgRules').value = s.rules;
  }

  function openLogin() {
    if ($('loginDialog').open) return;
    $('loginError').hidden = true;
    $('loginPassword').value = '';
    $('loginDialog').showModal();
    $(!$('loginUser').value ? 'loginUser' : 'loginPassword').focus();
  }

  async function openAdmin() {
    const btn = $('openAdminBtn');
    btn.disabled = true;
    try {
      // Eski bir kopyanın üstüne yazmamak için panel hep güncel veriyle açılır.
      await getToken();
      if (dirty) save();
      else { await pull(); setStatus('Yaptığın her değişiklik anında kaydedilir ve herkese görünür.'); }
      renderSite();
      renderAdmin();
      if (!$('adminDialog').open) $('adminDialog').showModal();
    } catch (e) {
      if (e.status === 401) openLogin();
      else toast('Veritabanına ulaşılamadı, panel açılamıyor.');
    } finally { btn.disabled = false; }
  }

  function commit(msg) {
    save();
    renderSite();
    renderAdmin();
    if (msg) toast(msg);
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    // Yeniden açmak bildirimi açık pencerenin de üstüne taşır.
    if (t.matches(':popover-open')) t.hidePopover();
    t.showPopover();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.hidePopover(), 3000);
  }

  function generate(double, start) {
    const ids = state.players.map((p) => p.id);
    if (ids.length % 2) ids.push(null);
    const n = ids.length;
    const rot = ids.slice(1);
    const out = [];
    const add = (round, p1Id, p2Id) => out.push({ id: uid('m'), round, p1Id, p2Id, date: start ? shiftDays(start, (round - 1) * 7) : '' });
    for (let r = 0; r < n - 1; r++) {
      const line = [ids[0], ...rot];
      for (let i = 0; i < n / 2; i++) {
        const [a, b] = r % 2 ? [line[n - 1 - i], line[i]] : [line[i], line[n - 1 - i]];
        if (a && b) add(r + 1, a, b);
      }
      rot.unshift(rot.pop());
    }
    if (double) [...out].forEach((m) => add(m.round + n - 1, m.p2Id, m.p1Id));
    state = normalize({ ...state, matches: out });
  }

  function resetPlayerForm() {
    $('playerForm').reset();
    $('editPlayerId').value = '';
    $('playerFormTitle').textContent = 'Oyuncu ekle';
    $('playerSubmit').textContent = 'Oyuncuyu ekle';
    $('cancelEditBtn').hidden = true;
  }

  /* ---------- Sayfa geçişi ---------- */
  let enterTimer;
  function route() {
    const name = location.hash.replace(/^#\/?/, '') || 'ana';
    const page = $(`page-${name}`) || $('page-ana');
    document.querySelectorAll('.page').forEach((p) => { p.hidden = p !== page; p.classList.remove('enter'); });
    void page.offsetWidth;
    page.classList.add('enter');
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => page.classList.remove('enter'), 1800);
    let label = '';
    document.querySelectorAll('.nav a').forEach((a) => {
      const on = `page-${a.dataset.route}` === page.id;
      if (on) { a.setAttribute('aria-current', 'page'); label = a.textContent; a.parentElement.scrollLeft = a.offsetLeft - a.parentElement.offsetLeft - 60; } else a.removeAttribute('aria-current');
    });
    document.title = page.id === 'page-ana' ? `${state.settings.title} | LoL 1v1` : `${label} | ${state.settings.title}`;
    window.scrollTo(0, 0);
  }

  function bind() {
    window.addEventListener('hashchange', route);
    // Açık duran sayfalar da yeni sonuçları görsün.
    const sync = async () => {
      if (document.hidden || dirty || saving) return;
      try {
        if (await pull()) { renderSite(); if ($('adminDialog').open) renderAdmin(); }
      } catch { /* bir sonraki denemede alınır */ }
    };
    setInterval(sync, 30000);
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('beforeunload', (e) => { if (dirty || saving) e.preventDefault(); });
    setInterval(tick, 1000);

    document.querySelector('.filters .segmented').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      filter = b.dataset.filter;
      document.querySelectorAll('.filters .segmented button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      renderFixtures();
    });
    $('playerFilter').addEventListener('change', (e) => { playerFilter = e.target.value; renderFixtures(); });

    $('banner').addEventListener('click', (e) => { if (e.target.closest('#playIntroBtn')) playIntro(); });
    $('introClose').addEventListener('click', () => $('intro').close());
    $('intro').addEventListener('close', () => {
      introRun++;
      $('introStage').innerHTML = '';
      route(); // ana sayfa giriş animasyonuyla açılsın
    });
    $('openAdminBtn').addEventListener('click', openAdmin);
    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('loginError');
      err.hidden = true;
      $('loginSubmit').disabled = true;
      try {
        await signIn($('loginUser').value.trim(), $('loginPassword').value);
        $('loginDialog').close();
        openAdmin();
      } catch (x) {
        err.textContent = x.code === 'email_not_confirmed' ? "Hesap onaylanmamış. Supabase'de kullanıcıyı onayla."
          : x.status === 429 ? 'Çok fazla deneme yapıldı, biraz bekle.'
            : x.status === 400 ? 'Kullanıcı adı veya şifre yanlış.' : 'Sunucuya ulaşılamadı, tekrar dene.';
        err.hidden = false;
      } finally { $('loginSubmit').disabled = false; }
    });
    $('retryBtn').addEventListener('click', save);
    $('logoutBtn').addEventListener('click', async () => {
      if (saving) await saving;
      if (dirty && !confirm('Kaydedilmemiş değişiklik var. Yine de çıkılsın mı?')) return;
      const s = getSession();
      store.del(SESSION_KEY);
      if (s) api('/auth/v1/logout?scope=local', { method: 'POST', token: s.token }).catch(() => {});
      $('adminDialog').close();
      if (dirty) { dirty = false; pull().then(renderSite).catch(() => {}); }
      toast('Çıkış yapıldı.');
    });
    document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) d.close();
    }));

    document.querySelector('.admin-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      document.querySelectorAll('.admin-tabs button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== `tab-${b.dataset.tab}`; });
      document.querySelector('.admin-body').scrollTop = 0;
    });

    /* Maçlar */
    $('adminFilter').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      adminFilter = b.dataset.filter;
      document.querySelectorAll('#adminFilter button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      renderAdminMatches();
    });
    const matchOf = (e) => state.matches.find((m) => m.id === e.target.closest('.am')?.dataset.id);
    $('adminMatches').addEventListener('click', (e) => {
      const shift = e.target.closest('[data-shift]');
      if (shift) {
        const head = shift.closest('.am-week');
        const days = Number(head.querySelector('input').value);
        if (!Number.isInteger(days) || days < 1 || days > 365) { toast('1 ile 365 arasında bir gün sayısı yaz.'); return; }
        const round = Number(head.dataset.round);
        const after = round === 0 || head.querySelector('select').value === 'after';
        const list = movable(round, after);
        list.forEach((m) => { m.date = shiftDays(m.date, days * Number(shift.dataset.shift)); });
        commit(`${round === 0 ? 'Fikstürdeki' : after ? `${round}. hafta ve sonrasındaki` : `${round}. haftanın`} ${list.length} maç${round && !after ? 'ı' : ''} ${days} gün ${shift.dataset.shift === '1' ? 'ertelendi' : 'öne alındı'}.`);
        return;
      }
      const m = matchOf(e);
      const b = e.target.closest('button');
      if (!m || !b) return;
      if (b.dataset.win) {
        const undo = m.winnerId === b.dataset.win;
        m.winnerId = undo ? null : b.dataset.win;
        // Seçilen kazananla çelişen skoru tutma.
        const byScore = m.p1Score > m.p2Score ? m.p1Id : m.p2Id;
        if (undo || m.p1Score === m.p2Score || byScore !== m.winnerId) { m.p1Score = null; m.p2Score = null; }
        commit(undo ? 'Sonuç geri alındı.' : `${player(m.winnerId).name} kazandı olarak kaydedildi.`);
      } else if (b.dataset.act === 'feature') {
        const on = state.settings.featuredId === m.id;
        state.settings.featuredId = on ? '' : m.id;
        commit(on ? 'Banner sıradaki maça döndü.' : "Maç banner'a kondu.");
      } else if (b.dataset.act === 'delete' && confirm('Bu maç silinsin mi?')) {
        state.matches = state.matches.filter((x) => x !== m);
        commit('Maç silindi.');
      }
    });
    // Alan değişince liste yeniden çizilmez; yoksa yazarken odak kaybolur.
    $('adminMatches').addEventListener('change', (e) => {
      const m = matchOf(e);
      const f = e.target.dataset.field;
      if (!m || !f) return;
      const val = e.target.value.trim();
      if (f === 'p1Score' || f === 'p2Score') {
        m[f] = val === '' ? null : Math.max(0, Math.floor(num(val)));
        e.target.value = v(m[f]);
        if (m.p1Score !== null && m.p2Score !== null) {
          m.winnerId = m.p1Score === m.p2Score ? null : m.p1Score > m.p2Score ? m.p1Id : m.p2Id;
        }
        e.target.closest('.am').querySelectorAll('.pick').forEach((b) => b.setAttribute('aria-pressed', b.dataset.win === m.winnerId));
        const st = e.target.closest('.am').querySelector('.am-status');
        st.innerHTML = statusText(m);
        st.classList.toggle('done', Boolean(m.winnerId));
        $('adminMatchCount').textContent = `${state.matches.length} maç, ${pending().length} tanesi sonuç bekliyor`;
      } else if (f === 'round') {
        m.round = Math.max(1, Math.floor(num(val, 1)));
        e.target.value = m.round;
      } else m[f] = val;
      save();
      renderSite();
      renderAdminPoints();
    });
    $('addMatchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const p1Id = $('matchP1').value;
      const p2Id = $('matchP2').value;
      if (p1Id === p2Id) { toast('İki farklı oyuncu seç.'); return; }
      state = normalize({ ...state, matches: [...state.matches, { p1Id, p2Id, round: $('matchRound').value, date: $('matchDate').value }] });
      commit('Maç eklendi.');
    });
    $('generateForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.players.length < 2) { toast('Önce en az 2 oyuncu ekle.'); return; }
      if (state.matches.length && !confirm('Mevcut maçlar ve sonuçları silinip yeni fikstür oluşturulacak. Devam edilsin mi?')) return;
      generate($('genDouble').checked, $('genDate').value);
      commit(`${state.matches.length} maçlık fikstür hazır.`);
    });

    /* Oyuncular */
    $('playerForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const data = { name: $('pName').value.trim(), riotId: $('pRiotId').value.trim(), main: $('pMain').value.trim(), tagline: $('pTagline').value.trim() };
      if (!data.name) return;
      const old = player($('editPlayerId').value);
      if (old) Object.assign(old, data);
      else state = normalize({ ...state, players: [...state.players, data] });
      resetPlayerForm();
      commit(old ? `${data.name} güncellendi.` : `${data.name} eklendi.`);
    });
    $('cancelEditBtn').addEventListener('click', resetPlayerForm);
    $('adminPlayers').addEventListener('click', (e) => {
      const p = player(e.target.closest('.ap')?.dataset.id);
      const act = e.target.closest('button')?.dataset.act;
      if (!p || !act) return;
      if (act === 'edit') {
        $('editPlayerId').value = p.id;
        $('pName').value = p.name;
        $('pRiotId').value = p.riotId;
        $('pMain').value = p.main;
        $('pTagline').value = p.tagline;
        $('playerFormTitle').textContent = `${p.name} düzenleniyor`;
        $('playerSubmit').textContent = 'Değişiklikleri kaydet';
        $('cancelEditBtn').hidden = false;
        document.querySelector('.admin-body').scrollTop = 0;
        $('pName').focus();
      } else if (confirm(`${p.name} ve bütün maçları silinsin mi?`)) {
        state.players = state.players.filter((x) => x !== p);
        state.matches = state.matches.filter((m) => m.p1Id !== p.id && m.p2Id !== p.id);
        resetPlayerForm();
        commit(`${p.name} silindi.`);
      }
    });

    /* Puanlar */
    $('adminPoints').addEventListener('change', (e) => {
      const r = table().find((x) => x.p.id === e.target.closest('.adj')?.dataset.id);
      const f = e.target.dataset.adj;
      if (!r || !f) return;
      if (e.target.value === '') { e.target.value = r[f]; return; }
      const val = Math.trunc(num(e.target.value));
      if (f === 'points') r.p.bonusPoints = val - r.matchPoints;
      if (f === 'wins') r.p.bonusWins = Math.max(0, val) - r.mw;
      if (f === 'losses') r.p.bonusLosses = Math.max(0, val) - r.ml;
      e.target.value = f === 'points' ? val : Math.max(0, val);
      save();
      renderSite();
    });
    const clearAdjust = () => state.players.forEach((p) => { p.bonusPoints = 0; p.bonusWins = 0; p.bonusLosses = 0; });
    $('clearAdjustBtn').addEventListener('click', () => {
      if (!confirm('Elle yapılan düzeltmeler silinip tablo sadece maç sonuçlarına göre hesaplansın mı?')) return;
      clearAdjust();
      commit('Tablo maç sonuçlarına döndü.');
    });
    $('pointsForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.settings.winPoints = num($('cfgWin').value);
      state.settings.lossPoints = num($('cfgLoss').value);
      commit('Puanlama kaydedildi.');
    });

    /* Ayarlar */
    $('settingsForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const s = state.settings;
      s.title = $('cfgTitle').value.trim() || 'ANALİZ MASASI';
      s.season = $('cfgSeason').value.trim();
      s.subtitle = $('cfgSubtitle').value.trim();
      s.rules = $('cfgRules').value.trim();
      commit('Ayarlar kaydedildi.');
    });
    $('resetScoresBtn').addEventListener('click', () => {
      if (!confirm('Bütün sonuçlar ve elle düzeltmeler silinsin mi? Fikstür kalır.')) return;
      state.matches.forEach((m) => Object.assign(m, { winnerId: null, p1Score: null, p2Score: null, method: '', p1Champ: '', p2Champ: '' }));
      clearAdjust();
      commit('Sonuçlar sıfırlandı.');
    });
    $('clearAllBtn').addEventListener('click', () => {
      if (!confirm('Bütün oyuncular ve maçlar silinsin mi? Bu geri alınamaz.')) return;
      state.players = [];
      state.matches = [];
      resetPlayerForm();
      commit('Liste temizlendi, oyuncularını ekleyebilirsin.');
    });
    $('importInput').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const data = tryParse(await file.text());
      if (!data) { toast('Bu dosya okunamadı. Panelden indirdiğin yedeği seç.'); return; }
      if (!confirm('Mevcut veriler dosyadakilerle değiştirilsin mi?')) return;
      state = data;
      resetPlayerForm();
      commit('Yedek yüklendi.');
    });

    /* Yedek */
    $('exportBtn').addEventListener('click', () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
      Object.assign(document.createElement('a'), { href: url, download: 'analiz-masasi-yedek.json' }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Yedek indirildi.');
    });
  }

  (async () => {
    $('championList').innerHTML = (window.CHAMPIONS || []).map(([, name]) => `<option value="${esc(name)}"></option>`).join('');
    try { await pull(); } catch {
      offline = true;
      state = normalize({ players: [] });
    }
    renderSite();
    route();
    bind();
    autoIntro();
  })();
})();
