(() => {
  'use strict';

  // Supabase bağlantısı. Bu anahtar herkese açık olmak üzere tasarlanmıştır;
  // yazma iznini veritabanındaki kurallar yalnızca moderatör hesabına verir.
  const SUPABASE_URL = 'https://kselkeqjvvlmwthshxze.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_30kKCBnQbJWpMfmnj4zQ8w_ZhYC1PVR';

  const SESSION_KEY = 'analiz_masasi_session';
  // Adresin sonunda ?tanitim varsa site örnek ligle açılır. Veritabanına hiç bağlanmaz, değişiklikler bu sekmede kalır.
  const DEMO = new URLSearchParams(location.search).has('tanitim') && Boolean(window.demoLeague);
  const DEMO_KEY = 'analiz_masasi_tanitim';
  const COLORS = ['#c8aa6e', '#4fc9bd', '#7ba9f5', '#ee86b7', '#a78bfa', '#5bcb99', '#f59a55', '#f27c7c'];
  const METHODS = ['', 'İlk Kan', '100 Minyon', 'İlk Kule', 'Hükmen'];
  const LOOKS = ['', 'yilbasi', 'kirmizi']; // site temaları; boş olan varsayılan
  const DAY = 864e5;

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

  let state;
  let offline = false; // veritabanı okunamadı
  let dirty = false;
  let edits = 0; // kaç kez kaydedildi
  let saving = null;
  let filter = 'all';
  let profileId = '';
  let duo = ['', '']; // karşılaştırılan iki oyuncu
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
  // Bağlantı koparsa görsel iki kez daha denenir; yine gelmezse alttaki renk ve baş harfler görünür.
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG') return;
    const n = Number(img.dataset.retry || 0) + 1;
    if (n > 2) { img.remove(); return; }
    img.dataset.retry = n;
    img.style.visibility = 'hidden';
    setTimeout(() => { img.src = `${img.src.split('?')[0]}?r=${n}`; }, n * 800);
  }, true);
  document.addEventListener('load', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = ''; }, true);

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

  // Her karşılaşma en fazla 3 maçtır; games dizisi her birinin kazananını (1 sol, 2 sağ, 0 belli değil),
  // şampiyonlarını ve kazanma şeklini tutar.
  const winsFor = (a, b) => (a === 2 && !b ? [1, 1, 0] : b === 2 && !a ? [2, 2, 0] : a === 2 && b === 1 ? [0, 0, 1] : a === 1 && b === 2 ? [0, 0, 2]
    : a === 1 && !b ? [1, 0, 0] : b === 1 && !a ? [2, 0, 0] : [0, 0, 0]);
  function readGames(m, a, b) {
    const list = Array.isArray(m.games) ? m.games : null;
    const wins = winsFor(a, b);
    // Eski kayıtlarda karşılaşma başına tek şampiyon vardı; son maça yazılır.
    const last = Math.max(0, Math.min(2, (a || 0) + (b || 0) - 1));
    return [0, 1, 2].map((i) => {
      const g = list ? list[i] || {} : { win: wins[i], ...(i === last && { p1Champ: m.p1Champ, p2Champ: m.p2Champ, method: m.method }) };
      return { win: [1, 2].includes(g.win) ? g.win : 0, p1Champ: String(g.p1Champ || ''), p2Champ: String(g.p2Champ || ''), method: METHODS.includes(g.method) ? g.method : '' };
    });
  }
  // Görsellerde o karşılaşmada ilk seçilen şampiyon, özet satırında bütün kazanma şekilleri kullanılır.
  function derive(m) {
    const first = (f) => m.games.map((g) => g[f]).find(Boolean) || '';
    m.p1Champ = first('p1Champ');
    m.p2Champ = first('p2Champ');
    m.method = [...new Set(m.games.map((g) => g.method).filter(Boolean))].join(', ');
    return m;
  }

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
      seasonOver: s.seasonOver === true, // moderatör sezon bitişini yayınladı
      // Moderatörün seçtiği ses paketi ve tek tek değiştirdiği sesler.
      sounds: {
        pack: SES.PACKS[s.sounds?.pack] ? s.sounds.pack : 'arena',
        own: Object.fromEntries(Object.keys(SES.EVENTS).filter((k) => SES.choices(k).some(([id]) => id === s.sounds?.own?.[k])).map((k) => [k, s.sounds.own[k]])),
      },
      look: LOOKS.includes(s.look) ? s.look : '',
      event: {
        title: String(s.event?.title || ''),
        text: String(s.event?.text || ''),
        playerId: String(s.event?.playerId || ''),
        link: /^https?:\/\//i.test(s.event?.link) ? String(s.event.link) : '',
      },
    };
    const players = raw.players.filter(Boolean).map((p, i) => ({
      id: String(p.id || uid('p')),
      name: String(p.name || 'Oyuncu'),
      riotId: String(p.riotId || ''),
      main: String(p.main || ''),
      tagline: String(p.tagline || ''),
      color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : COLORS[i % COLORS.length],
      theme: /^#[0-9a-f]{6}$/i.test(p.theme) ? p.theme : '', // boşsa renk şampiyondan alınır
      bonusPoints: num(p.bonusPoints),
      bonusWins: num(p.bonusWins),
      bonusLosses: num(p.bonusLosses),
    }));
    const ids = new Set(players.map((p) => p.id));
    const score = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Number(v)));
    const matches = (Array.isArray(raw.matches) ? raw.matches : [])
      .filter((m) => m && ids.has(m.p1Id) && ids.has(m.p2Id) && m.p1Id !== m.p2Id)
      .map((m) => derive({
        id: String(m.id || uid('m')),
        round: Math.max(1, Math.floor(num(m.round, 1))),
        p1Id: m.p1Id,
        p2Id: m.p2Id,
        winnerId: m.winnerId === m.p1Id || m.winnerId === m.p2Id ? m.winnerId : null,
        p1Score: score(m.p1Score),
        p2Score: score(m.p2Score),
        games: readGames(m, score(m.p1Score), score(m.p2Score)),
        startedAt: Math.max(0, num(m.startedAt)), // moderatör maçı başlattığı an
        date: m.date && !Number.isNaN(new Date(m.date).getTime()) ? String(m.date) : '',
      }));
    const text = (x) => String(x ?? '');
    const archive = (Array.isArray(raw.archive) ? raw.archive : []).filter((a) => Array.isArray(a?.table) && a.table.length).map((a) => ({
      id: text(a.id || uid('s')),
      season: text(a.season || 'Eski sezon'),
      endedAt: num(a.endedAt),
      championId: text(a.championId),
      table: a.table.map((t) => ({ name: text(t.name), main: text(t.main), color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : COLORS[0], points: num(t.points), wins: num(t.wins), losses: num(t.losses) })),
      matches: (Array.isArray(a.matches) ? a.matches : []).map((m) => ({ round: num(m.round, 1), a: text(m.a), b: text(m.b), s1: score(m.s1), s2: score(m.s2), win: m.win === 2 ? 2 : 1, method: text(m.method) })),
    }));
    return { updatedAt: num(raw.updatedAt), settings, players, matches, archive };
  }

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch { /* depolama kapalı */ } },
    // Sekme kapanınca silinen kayıt, yalnızca tanıtım modu kullanır.
    tabGet(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    tabSet(k, v) { try { sessionStorage.setItem(k, v); } catch { /* depolama kapalı */ } },
    tabDel(k) { try { sessionStorage.removeItem(k); } catch { /* depolama kapalı */ } },
  };
  const tryParse = (text) => { try { return text ? normalize(JSON.parse(text)) : null; } catch { return null; } };

  /* ---------- Veritabanı ---------- */
  async function api(path, { token, ...opts } = {}) {
    if (DEMO) throw new Error('Tanıtım modu veritabanına bağlanmaz');
    // Okumada anahtar adrese yazılır: özel başlık olmayınca tarayıcı ek izin isteği göndermez, site hızlı açılır.
    const read = !opts.method;
    const res = await fetch(SUPABASE_URL + path + (read ? `&apikey=${SUPABASE_KEY}` : ''), {
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      ...opts,
      headers: read ? {} : { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...opts.headers },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error('Supabase hatası'), { status: res.status, code: body?.error_code || body?.code });
    return body;
  }

  const getSession = () => { if (DEMO) return { token: '', until: Infinity }; try { return JSON.parse(store.get(SESSION_KEY)); } catch { return null; } };
  function setSession(d) {
    store.set(SESSION_KEY, JSON.stringify({ token: d.access_token, refresh: d.refresh_token, until: Date.now() + (d.expires_in - 60) * 1000 }));
    syncPen();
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
      if (e.status >= 400 && e.status < 500 && e.status !== 429) { store.del(SESSION_KEY); syncPen(); e.status = 401; }
      throw e;
    }
  }

  // Güncel durumu alır; değiştiyse true döner.
  async function pull() {
    if (DEMO) {
      if (state) return false;
      state = tryParse(store.tabGet(DEMO_KEY)) || normalize(window.demoLeague());
      return true;
    }
    const at = edits;
    const rows = await api('/rest/v1/turnuva?id=eq.1&select=data');
    if (!rows.length) throw new Error('Kayıt satırı yok');
    // İstek sürerken moderatör değişiklik yaptıysa gelen veri eskimiştir, kaydı bitmiş olsa bile kullanılmaz.
    if (dirty || at !== edits) return false;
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
    if (!seasonEnd()?.champion) state.settings.seasonOver = false; // maç eklendi ya da sonuç geri alındı
    state.updatedAt = Date.now();
    dirty = true;
    edits += 1;
    saving ||= flush().finally(() => { saving = null; });
    return saving;
  }
  async function flush() {
    if (DEMO) {
      dirty = false;
      store.tabSet(DEMO_KEY, JSON.stringify(state));
      setStatus('Tanıtım modu: değişiklik sadece bu sekmede, gerçek lig aynı.');
      return true;
    }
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

  const isLive = (m) => Boolean(m.startedAt && !m.winnerId);
  const liveScore = (m) => `${m.p1Score || 0} - ${m.p2Score || 0}`;

  function table() {
    const rows = new Map(state.players.map((p) => [p.id, { p, mw: 0, ml: 0, gw: 0, gl: 0, diff: 0, mini: 0, form: [], log: [] }]));
    const done = state.matches.filter((m) => m.winnerId).sort(byTime);
    const loserOf = (m) => (m.winnerId === m.p1Id ? m.p2Id : m.p1Id);
    done.forEach((m) => {
      const w = rows.get(m.winnerId);
      const l = rows.get(loserOf(m));
      const scored = m.p1Score !== null && m.p2Score !== null;
      const gap = scored ? Math.abs(m.p1Score - m.p2Score) : 0;
      if (scored) {
        const [hi, lo] = [Math.max(m.p1Score, m.p2Score), Math.min(m.p1Score, m.p2Score)];
        w.gw += hi; w.gl += lo; w.log.push({ rival: l.p, text: `${hi}-${lo}`, gap });
        l.gw += lo; l.gl += hi; l.log.push({ rival: w.p, text: `${lo}-${hi}`, gap: -gap });
      }
      w.mw += 1; w.diff += gap; w.form.push('G');
      l.ml += 1; l.diff -= gap; l.form.push('M');
    });
    const { winPoints, lossPoints } = state.settings;
    const list = [...rows.values()].map((r) => ({
      ...r,
      wins: r.mw + r.p.bonusWins,
      losses: r.ml + r.p.bonusLosses,
      matchPoints: r.mw * winPoints + r.ml * lossPoints,
      points: r.mw * winPoints + r.ml * lossPoints + r.p.bonusPoints,
    }));
    // Puan eşitse skor averajı (2-0 = +2, 2-1 = +1), o da eşitse aralarındaki maçlar belirler.
    const level = (a, b) => a.points === b.points && a.diff === b.diff;
    list.forEach((r) => {
      const group = new Set(list.filter((x) => level(x, r)).map((x) => x.p.id));
      r.mini = done.filter((m) => m.winnerId === r.p.id && group.has(loserOf(m))).length;
    });
    const rank = (a, b) => b.points - a.points || b.diff - a.diff || b.mini - a.mini;
    list.sort((a, b) => rank(a, b) || a.p.name.localeCompare(b.p.name, 'tr'));
    list.forEach((r) => { r.tiedTop = r !== list[0] && rank(list[0], r) === 0; });
    return list;
  }

  // Bütün maçlar bittiyse lig birincisi şampiyondur. Zirvede tam eşitlik varsa henüz şampiyon yok.
  function seasonEnd(rows = table()) {
    if (!state.matches.length || state.matches.some((m) => !m.winnerId)) return null;
    const tied = rows.filter((r) => r.tiedTop);
    return { rows, tied: tied.length ? [rows[0], ...tied] : null, champion: tied.length ? null : rows[0] };
  }

  // Ziyaretçiler şampiyonu ancak moderatör yayınlayınca görür.
  const publicEnd = (rows) => (state.settings.seasonOver ? seasonEnd(rows) : null);

  /* ---------- Oyuncu analizi ---------- */
  function analyse(id) {
    const matches = state.matches.filter((m) => m.p1Id === id || m.p2Id === id).sort(byTime);
    const me = player(id);
    const a = { matches, played: [], streak: 0, best: 0, champs: new Map(), methods: new Map(), rivals: new Map(), clean: 0, picked: new Set() };
    matches.forEach((m) => {
      const first = m.p1Id === id;
      const rival = first ? m.p2Id : m.p1Id;
      const vs = a.rivals.get(rival) || { w: 0, l: 0 };
      a.rivals.set(rival, vs);
      if (!m.winnerId) return;
      a.played.push(m);
      const won = m.winnerId === id;
      vs[won ? 'w' : 'l'] += 1;
      // Artı: galibiyet serisi, eksi: mağlubiyet serisi.
      a.streak = won ? Math.max(a.streak, 0) + 1 : Math.min(a.streak, 0) - 1;
      a.best = Math.max(a.best, a.streak);
      const typed = (g) => (first ? g.p1Champ : g.p2Champ);
      const anyTyped = m.games.some(typed);
      m.games.forEach((g) => {
        if (typed(g)) a.picked.add(slug(typed(g)));
        if (!g.win) return;
        const mineWon = (g.win === 1) === first;
        if (mineWon && g.method) a.methods.set(g.method, (a.methods.get(g.method) || 0) + 1);
        // Hiç şampiyon yazılmamışsa ana şampiyonuyla oynadığı varsayılır.
        const champ = typed(g) || (anyTyped ? '' : me.main);
        if (!champ) return;
        const key = champs.get(slug(champ)) || champ;
        const c = a.champs.get(key) || { name: champ, n: 0, w: 0 };
        c.n += 1; c.w += mineWon ? 1 : 0;
        a.champs.set(key, c);
      });
      const [mine, theirs] = first ? [m.p1Score, m.p2Score] : [m.p2Score, m.p1Score];
      if (won && mine >= 2 && theirs === 0) a.clean += 1;
    });
    return a;
  }

  const ICONS = {
    cup: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 4 5M17 6h3c0 3-1 5-4 5M12 14v4M8 20h8',
    fire: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 1-3-1-5 1-9z',
    shield: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4',
    drop: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
    tower: 'M7 21l1-11h8l1 11zM6 10V4h3v2h2V4h2v2h2V4h3v6z',
    coin: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v8M9.5 10h4a1.5 1.5 0 0 1 0 3h-3',
    broom: 'M19 4l-8 8M8 11l5 5c-1 3-4 5-9 5 1-4 1-7 4-10z',
    target: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 1v5M12 18v5M1 12h5M18 12h5',
    masks: 'M4 5h10v7a5 5 0 0 1-10 0zM14 9h6v6a4 4 0 0 1-7 3M7 9h1M10 9h1',
    rain: 'M7 14a4 4 0 0 1 0-8 5 5 0 0 1 9-1 4.5 4.5 0 0 1 1 9M8 17l-1 3M12 17l-1 3M16 17l-1 3',
  };
  const icon = (k) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[k]}" /></svg>`;

  // Rozetler elle verilmez, maç sonuçlarından hesaplanır.
  function allBadges(rows) {
    const info = new Map(rows.map((r) => [r.p.id, analyse(r.p.id)]));
    const end = publicEnd(rows);
    const most = (method) => Math.max(2, ...[...info.values()].map((a) => a.methods.get(method) || 0));
    const top = { kan: most('İlk Kan'), kule: most('İlk Kule'), cs: most('100 Minyon') };
    const leader = rows[0]?.points > 0 && !rows.some((r) => r.tiedTop) ? rows[0].p.id : '';
    return new Map(rows.map(({ p }) => {
      const a = info.get(p.id);
      const out = [];
      const add = (ok, ico, name, why) => ok && out.push({ ico, name, why });
      state.archive.forEach((s) => add(s.championId === p.id, 'cup', `${s.season} şampiyonu`, `${s.season} sonunda kupayı kaldırdı`));
      add(end?.champion?.p.id === p.id, 'cup', 'Şampiyon', 'Ligi birinci bitirdi');
      add(a.streak >= 3, 'fire', 'Alev aldı', `${a.streak} maçtır kazanıyor`);
      add(a.played.length >= 3 && a.played.every((m) => m.winnerId === p.id), 'shield', 'Yenilmez', `${a.played.length} maçta hiç kaybetmedi`);
      add(a.methods.get('İlk Kan') === top.kan, 'drop', 'İlk kan canavarı', `${top.kan} oyunu ilk kanla aldı`);
      add(a.methods.get('İlk Kule') === top.kule, 'tower', 'Kule yıkıcı', `${top.kule} oyunu ilk kuleyle aldı`);
      add(a.methods.get('100 Minyon') === top.cs, 'coin', 'Minyon çiftçisi', `${top.cs} oyunu 100 minyonla aldı`);
      add(a.clean > 0, 'broom', 'Süpürge', `${a.clean} maçta rakibine hiç oyun vermedi`);
      add(leader && leader !== p.id && a.rivals.get(leader)?.w > 0, 'target', 'Dev avcısı', `Lider ${player(leader)?.name} karşısında kazandı`);
      add(a.picked.size >= 3, 'masks', 'Bukalemun', `${a.picked.size} farklı şampiyonla oynadı`);
      add(a.streak <= -3, 'rain', 'Zor günler', `${-a.streak} maçtır kazanamıyor`);
      return [p.id, out];
    }));
  }
  const badgeHtml = (b) => `<span class="badge" title="${esc(b.why)}">${icon(b.ico)}${esc(b.name)}</span>`;
  const profileUrl = (p) => `#/oyuncu/${esc(encodeURIComponent(p.id))}`;
  const plink = (p) => `<a class="plink" href="${profileUrl(p)}">${esc(p.name)}</a>`;

  function renderProfile(rows, badges) {
    const page = $('page-oyuncu');
    const i = rows.findIndex((r) => r.p.id === profileId);
    if (i < 0) {
      applyTheme(null);
      page.innerHTML = `<div class="wrap profile-missing">${empty('Bu oyuncu artık ligde değil. <a href="#/oyuncular">Oyunculara dön</a>')}</div>`;
      return;
    }
    const row = rows[i];
    const p = row.p;
    applyTheme(p);
    const a = analyse(p.id);
    const played = row.wins + row.losses;
    const streak = a.streak > 0 ? `${a.streak} galibiyet` : a.streak < 0 ? `${-a.streak} mağlubiyet` : 'Yok';
    const stat = (label, val) => `<div><dt>${label}</dt><dd>${val}</dd></div>`;
    const list = badges.get(p.id);
    const champList = [...a.champs.values()].sort((x, y) => y.n - x.n || y.w - x.w);
    const rivals = rows.filter((r) => r.p.id !== p.id).map((r) => ({ p: r.p, ...(a.rivals.get(r.p.id) || { w: 0, l: 0 }) }))
      .sort((x, y) => (y.w + y.l) - (x.w + x.l) || y.w - x.w);
    const methods = [...a.methods].sort((x, y) => y[1] - x[1]);
    const other = rivals.find((v) => v.w + v.l)?.p || rivals[0]?.p;
    page.innerHTML = `
      <div class="profile-bg" aria-hidden="true">${champImg(p.main, 'centered')}</div>
      <div class="profile-hero" style="--c:${p.color}">${champImg(p.main, 'splash')}
        <div class="wrap">
          ${p.tagline ? `<q>${esc(p.tagline)}</q>` : ''}
          <h1>${esc(p.name)}</h1>
          <p>${esc([p.main, p.riotId].filter(Boolean).join(', '))}</p>
        </div>
      </div>
      <div class="wrap profile">
        <dl class="stats">
          ${stat('Sıra', `${i + 1}.`)}${stat('Puan', row.points)}${stat('Galibiyet', row.wins)}${stat('Mağlubiyet', row.losses)}
          ${stat('Averaj', `${row.diff > 0 ? '+' : ''}${row.diff}`)}${stat('Kazanma', played > 0 ? `%${Math.round((row.wins / played) * 100)}` : '–')}${stat('Güncel seri', streak)}${stat('En uzun galibiyet serisi', a.best || '–')}
        </dl>
        ${other ? `<a class="btn btn-quiet profile-cmp" href="${duoUrl(p.id, other.id)}">Başka oyuncuyla karşılaştır</a>` : ''}
        <section><h2>Rozetler</h2>${list.length
          ? `<ul class="badges">${list.map((b) => `<li>${icon(b.ico)}<span><b>${esc(b.name)}</b>${esc(b.why)}</span></li>`).join('')}</ul>`
          : empty('Henüz rozeti yok. Sonuçlar geldikçe kendiliğinden kazanır.')}</section>
        <div class="profile-cols">
          <section><h2>Rakiplerine karşı</h2>
            <ul class="rivals">${rivals.map((v) => {
              const n = v.w + v.l;
              return `<li>${avatar(v.p)}${plink(v.p)}${n ? `<span class="bar" aria-hidden="true"><i style="width:${(v.w / n) * 100}%"></i></span><b aria-label="${v.w} galibiyet, ${v.l} mağlubiyet">${v.w} - ${v.l}</b>` : '<small>Oynamadılar</small>'}</li>`;
            }).join('')}</ul></section>
          <section><h2>Şampiyonları</h2>${champList.length
            ? `<ul class="rivals">${champList.slice(0, 6).map((c) => `<li><span class="avatar" aria-hidden="true">${champImg(c.name, 'icon')}</span><span>${esc(c.name)}</span><small>${c.n} oyun, ${c.w} galibiyet</small></li>`).join('')}</ul>`
            : empty('Henüz maç oynamadı.')}
            ${methods.length ? `<h2 class="gap">Nasıl kazanıyor</h2><ul class="rivals plain">${methods.map(([k, n]) => `<li><span>${esc(k)}</span><b>${n}</b></li>`).join('')}</ul>` : ''}</section>
        </div>
        <section><h2>Maçları</h2>${matchList([...a.played].reverse().concat(a.matches.filter((m) => !m.winnerId)), 'Fikstürde maçı yok.')}</section>
      </div>`;
  }

  /* ---------- Karşılaştırma ---------- */
  const duoUrl = (a, b) => `#/karsilastir/${esc(encodeURIComponent(a))}/${esc(encodeURIComponent(b))}`;
  function renderDuo(rows, badges) {
    const ps = state.players;
    if (!player(duo[0])) duo[0] = ps.find((p) => p.id !== duo[1])?.id || '';
    if (!player(duo[1]) || duo[1] === duo[0]) duo[1] = ps.find((p) => p.id !== duo[0])?.id || '';
    ['duoA', 'duoB'].forEach((id, i) => {
      // Aynı kişi iki tarafta birden seçilemez.
      $(id).innerHTML = ps.filter((p) => p.id !== duo[1 - i]).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
      $(id).value = duo[i];
    });
    document.querySelector('.duo-pick').hidden = ps.length < 2;
    if (ps.length < 2) { $('duo').innerHTML = `<div class="wrap">${empty('Karşılaştırmak için en az iki oyuncu lazım.')}</div>`; return; }

    const [x, y] = duo.map((id) => {
      const i = rows.findIndex((r) => r.p.id === id);
      const n = rows[i].wins + rows[i].losses;
      return { ...rows[i], rank: i + 1, a: analyse(id), rate: n > 0 ? Math.round((rows[i].wins / n) * 100) : null };
    });
    const sign = (n) => (n > 0 ? `+${n}` : n);
    const face = x.a.rivals.get(y.p.id) || { w: 0, l: 0 };
    // [ad, sol, sağ, küçük olan mı iyi, gösterim]
    const lines = [
      ['Aralarındaki galibiyet', face.w, face.l],
      ['Lig sırası', x.rank, y.rank, true, (n) => `${n}.`],
      ['Puan', x.points, y.points],
      ['Galibiyet', x.wins, y.wins],
      ['Mağlubiyet', x.losses, y.losses, true],
      ['Averaj', x.diff, y.diff, false, sign],
      ['Kazanma oranı', x.rate, y.rate, false, (n) => (n === null ? '–' : `%${n}`)],
      ['En uzun galibiyet serisi', x.a.best, y.a.best],
      ['Rakibe oyun vermeden aldığı maç', x.a.clean, y.a.clean],
      ['Oynadığı farklı şampiyon', x.a.champs.size, y.a.champs.size],
      ['Rozet', badges.get(x.p.id).length, badges.get(y.p.id).length],
    ];
    const mutual = state.matches.filter((m) => [m.p1Id, m.p2Id].every((id) => duo.includes(id))).sort(byTime).reverse();
    const side = (r) => `<div><strong>${plink(r.p)}</strong><span>${esc([r.p.main, r.p.riotId].filter(Boolean).join(', '))}</span></div>`;
    $('duo').innerHTML = `
      <div class="duel duel-small">
        <div class="duel-side blue">${champImg(x.p.main, 'centered')}</div><div class="duel-side red">${champImg(y.p.main, 'centered')}</div>
        <div class="duel-content wrap"><span></span><div class="duel-names">${side(x)}${side(y)}</div></div>
      </div>
      <div class="wrap duo-body">
        <table class="duo-table"><caption class="sr">${esc(x.p.name)} ve ${esc(y.p.name)} karşılaştırması</caption>
          <tbody>${lines.map(([label, l, rr, low, show = (n) => n]) => {
            const best = l === rr || l === null || rr === null ? 0 : (l > rr) !== Boolean(low) ? 1 : 2;
            return `<tr><td class="${best === 1 ? 'best' : ''}">${show(l)}</td><th scope="row">${label}</th><td class="${best === 2 ? 'best' : ''}">${show(rr)}</td></tr>`;
          }).join('')}</tbody></table>
        <section><h2>Aralarındaki maçlar</h2>${matchList(mutual, 'Bu ikilinin fikstürde maçı yok.')}</section>
      </div>`;
  }

  /* ---------- Lig istatistikleri ---------- */
  function renderLeague(rows) {
    const done = state.matches.filter((m) => m.winnerId);
    const scored = done.filter((m) => m.p1Score !== null && m.p2Score !== null);
    const games = scored.reduce((n, m) => n + m.p1Score + m.p2Score, 0);
    $('leagueHint').textContent = `${state.matches.length} maçın ${done.length} tanesi oynandı`;
    if (!done.length) { $('league').innerHTML = empty('İlk sonuç girilince istatistikler burada dolmaya başlar.'); return; }

    const info = rows.map((r) => ({ p: r.p, r, a: analyse(r.p.id) }));
    const champs2 = new Map();
    info.forEach(({ a }) => a.champs.forEach((c, key) => {
      const t = champs2.get(key) || { name: c.name, n: 0, w: 0 };
      t.n += c.n; t.w += c.w;
      champs2.set(key, t);
    }));
    const methods = new Map();
    done.forEach((m) => m.games.forEach((g) => g.win && g.method && methods.set(g.method, (methods.get(g.method) || 0) + 1)));

    const record = (label, get, show, min = 1) => {
      const top = Math.max(...info.map(get));
      if (top < min) return '';
      const who = info.filter((x) => get(x) === top);
      return `<li>${who.length === 1 ? avatar(who[0].p) : ''}<div><small>${label}</small><span class="names">${who.length > 3 ? `${who.length} oyuncu` : who.map((x) => plink(x.p)).join(', ')}</span></div><b>${show(top)}</b></li>`;
    };
    const wins = (method) => ({ a }) => a.methods.get(method) || 0;
    const records = [
      record('En uzun galibiyet serisi', ({ a }) => a.best, (n) => `${n} maç`, 2),
      record('En iyi averaj', ({ r }) => r.diff, (n) => `+${n}`),
      record('Rakibe oyun vermeden en çok kazanan', ({ a }) => a.clean, (n) => `${n} maç`),
      record('En çok ilk kan', wins('İlk Kan'), (n) => `${n} oyun`),
      record('En çok ilk kule', wins('İlk Kule'), (n) => `${n} oyun`),
      record('En çok 100 minyon', wins('100 Minyon'), (n) => `${n} oyun`),
      record('En çok farklı şampiyon oynayan', ({ a }) => a.champs.size, (n) => `${n} şampiyon`, 2),
      record('En uzun mağlubiyet serisi', ({ a, p }) => {
        let run = 0; let worst = 0;
        a.played.forEach((m) => { run = p.id === m.winnerId ? 0 : run + 1; worst = Math.max(worst, run); });
        return worst;
      }, (n) => `${n} maç`, 2),
    ].join('');
    const stat = (label, val) => `<div><dt>${label}</dt><dd>${val}</dd></div>`;
    const top = [...champs2.values()].sort((a, b) => b.n - a.n || b.w - a.w).slice(0, 8);
    $('league').innerHTML = `
      <div class="profile league">
        <dl class="stats">
          ${stat('Oynanan maç', done.length)}${stat('Oynanan oyun', games)}
          ${stat('2-0 biten maç', scored.filter((m) => Math.min(m.p1Score, m.p2Score) === 0).length)}
          ${stat('Son oyuna kalan maç', scored.filter((m) => Math.abs(m.p1Score - m.p2Score) === 1 && Math.min(m.p1Score, m.p2Score) > 0).length)}
          ${stat('Farklı şampiyon', champs2.size)}
        </dl>
        ${records ? `<section><h2>Rekorlar</h2><ul class="records">${records}</ul></section>` : ''}
        <div class="profile-cols">
          <section><h2>En çok oynanan şampiyonlar</h2>${top.length
            ? `<ul class="rivals">${top.map((c) => `<li><span class="avatar" aria-hidden="true">${champImg(c.name, 'icon')}</span><span>${esc(c.name)}</span><small>${c.n} kez, %${Math.round((c.w / c.n) * 100)} kazanma</small></li>`).join('')}</ul>`
            : empty('Şampiyon bilgisi girilmemiş.')}</section>
          <section><h2>Oyunlar nasıl bitiyor</h2>${methods.size
            ? `<ul class="rivals plain">${[...methods].sort((a, b) => b[1] - a[1]).map(([k, n]) => `<li><span>${esc(k)}</span><b>${n}</b></li>`).join('')}</ul>`
            : empty('Kazanma şekli girilen maç yok.')}</section>
        </div>
      </div>`;
  }

  /* ---------- Paylaşım kartı ---------- */
  async function loadArt(name) {
    const src = champImg(name, 'centered').match(/src="([^"]+)"/)?.[1];
    for (let i = 0; src && i < 3; i++) {
      const img = new Image();
      img.crossOrigin = 'anonymous'; // yoksa tarayıcı kartı dosyaya çevirmez
      img.src = `${src}?kart=${i}`;
      try { await img.decode(); return img; } catch { /* tekrar dene */ }
    }
    return null;
  }
  // Kartların ortak tuvali: koyu zemin, yazı ve çizgi araçları, üstte turnuva adı, altta site adresi.
  const cardFonts = () => ['italic 800 80px "Barlow Condensed"', '600 30px "Barlow"'].map((f) => document.fonts.load(f, 'İışğ').catch(() => {}));
  function newCard(W, H) {
    const cv = Object.assign(document.createElement('canvas'), { width: W, height: H });
    const c = cv.getContext('2d');
    const big = (n) => `italic 800 ${n}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    const body = (n) => `600 ${n}px "Barlow", sans-serif`;
    c.fillStyle = '#0e0c13';
    c.fillRect(0, 0, W, H);
    // Uzun isimler sığana kadar küçülür.
    const text = (t, x, y, size, max, { align = 'center', color = '#f5f2fa', font = big } = {}) => {
      let n = size;
      do { c.font = font(n); n -= 4; } while (n > 16 && c.measureText(t).width > max);
      c.textAlign = align;
      c.fillStyle = color;
      c.fillText(t, x, y);
    };
    const line = (x, y, w) => {
      c.beginPath();
      c.moveTo(x, y + 5);
      c.bezierCurveTo(x + w * 0.2, y - 6, x + w * 0.5, y - 5, x + w, y + 1);
      c.strokeStyle = '#ffe04a'; c.lineWidth = 9; c.lineCap = 'round';
      c.stroke();
    };
    const frame = (sub) => {
      c.textBaseline = 'alphabetic';
      c.shadowColor = '#000a';
      c.shadowBlur = 24;
      text(state.settings.title, W / 2, 130, 96, 900);
      line(W / 2 - 230, 160, 460);
      if (sub) text(sub, W / 2, 222, 38, 900, { font: body });
      if (location.host) text(location.host, W / 2, 1300, 30, 900, { font: body });
    };
    const png = () => new Promise((ok, no) => { cv.toBlob((blob) => (blob ? ok(blob) : no(new Error('Kart çizilemedi'))), 'image/png'); });
    return { c, body, text, frame, png };
  }
  async function drawCard(m) {
    const W = 1080;
    const H = 1350;
    const p1 = player(m.p1Id);
    const p2 = player(m.p2Id);
    const [a, b] = await Promise.all([
      loadArt(m.p1Champ || p1.main), loadArt(m.p2Champ || p2.main),
      ...cardFonts(),
    ]);
    const { c, body, text, frame, png } = newCard(W, H);
    const half = (img, pts, x, color, dark) => {
      c.save();
      c.beginPath();
      pts.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py)));
      c.clip();
      c.fillStyle = color;
      c.fillRect(0, 0, W, H);
      const w = W * 0.58;
      if (img) {
        // Görsel kartın üst üçte ikisini kaplar, altı düz renge karışır.
        const k = Math.max(w / img.width, (H * 0.68) / img.height);
        c.drawImage(img, x + (w - img.width * k) / 2, 0, img.width * k, img.height * k);
      }
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#0e0c13d0'); g.addColorStop(0.25, `${dark}40`); g.addColorStop(0.56, `${dark}c0`); g.addColorStop(0.67, dark); g.addColorStop(1, dark);
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      c.restore();
    };
    half(a, [[0, 0], [W * 0.575, 0], [W * 0.415, H], [0, H]], 0, '#1c3f91', '#0d2158');
    half(b, [[W * 0.585, 0], [W, 0], [W, H], [W * 0.425, H]], W * 0.42, '#8f1d2e', '#580c19');

    frame([state.settings.season, `${m.round}. hafta`].filter(Boolean).join(', '));

    const done = Boolean(m.winnerId);
    const scored = done && m.p1Score !== null && m.p2Score !== null;
    text(scored ? `${m.p1Score} - ${m.p2Score}` : 'VS', W / 2, 890, 300, 800);
    [[p1, m.p1Champ, 60, 'left'], [p2, m.p2Champ, W - 60, 'right']].forEach(([p, champ, x, align]) => {
      const won = m.winnerId === p.id;
      text(p.name, x, 1070, 128, 460, { align, color: won || !done ? '#f5f2fa' : '#c9c2d6' });
      text(champ || p.main, x, 1120, 34, 460, { align, font: body, color: '#d8d2e4' });
      if (won) {
        c.font = body(34);
        const w = c.measureText('Kazandı').width + 40;
        c.shadowBlur = 0;
        c.fillStyle = '#ffe04a';
        c.fillRect(align === 'left' ? x : x - w, 1146, w, 56);
        c.fillStyle = '#1b1822'; c.textAlign = 'left';
        c.fillText('Kazandı', (align === 'left' ? x : x - w) + 20, 1186);
        c.shadowBlur = 24;
      }
    });
    const note = done ? m.method : m.date ? fmt(m, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 'Tarih yakında';
    if (note) text(note, W / 2, 945, 38, 700, { font: body, color: '#ffe04a' });
    return png();
  }
  // Tanıtımın sonundaki kadro: herkes yan yana, kalabalıksa iki ya da daha çok sıra.
  async function drawLineup() {
    const W = 1080;
    const H = 1350;
    const cast = state.players;
    const arts = (await Promise.all([Promise.all(cast.map((p) => loadArt(p.main))), ...cardFonts()]))[0];
    const { c, body, text, frame, png } = newCard(W, H);
    const lines = cast.length < 4 ? 1 : Math.max(2, Math.ceil(cast.length / 4)); // dar sütunda yüzler kesilir
    const per = Math.ceil(cast.length / lines);
    const [top, bottom, gap, lean] = [262, 1110, 10, 56];
    const h = (bottom - top - gap * (lines - 1)) / lines;
    cast.forEach((p, i) => {
      const row = Math.floor(i / per);
      const n = Math.min(per, cast.length - row * per);
      const w = (W - 80 - lean - gap * (n - 1)) / n;
      const x = 40 + (i % per) * (w + gap);
      const y = top + row * (h + gap);
      c.save();
      c.beginPath();
      [[x + lean, y], [x + lean + w, y], [x + w, y + h], [x, y + h]].forEach(([px, py], k) => (k ? c.lineTo(px, py) : c.moveTo(px, py)));
      c.clip();
      c.fillStyle = p.color;
      c.fillRect(x, y, w + lean, h);
      const img = arts[i];
      if (img) {
        const k = Math.max((w + lean) / img.width, h / img.height);
        c.drawImage(img, x + (w + lean - img.width * k) / 2, y + (h - img.height * k) * 0.2, img.width * k, img.height * k);
      } else text(p.name.trim().slice(0, 2).toLocaleUpperCase('tr'), x + (w + lean) / 2, y + h / 2, 150, w * 0.8, { color: '#0e0c13' });
      const g = c.createLinearGradient(0, y + h * 0.5, 0, y + h);
      g.addColorStop(0, '#0e0c1300'); g.addColorStop(0.7, '#0e0c13d8'); g.addColorStop(1, '#0e0c13');
      c.fillStyle = g;
      c.fillRect(x, y, w + lean, h);
      c.fillStyle = p.color;
      c.fillRect(x, y + h - 8, w + lean, 8);
      c.restore();
      c.shadowColor = '#000a';
      c.shadowBlur = 16;
      text(p.name, x + w / 2 + 8, y + h - (p.main ? 66 : 34), 76, w - 22);
      if (p.main) text(p.main, x + w / 2 + 4, y + h - 28, 26, w - 26, { font: body, color: '#d8d2e4' });
      c.shadowBlur = 0;
    });
    frame(state.settings.season);
    const first = preseason() && firstMatch();
    text(!preseason() ? `${cast.length} oyuncu, tek şampiyon` : first ? 'Lig başlıyor' : 'Lig yakında başlıyor', W / 2, first ? 1200 : 1220, 84, 960);
    if (first) text(fmt(first, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }), W / 2, 1250, 36, 900, { font: body, color: '#ffe04a' });
    return png();
  }
  let cardUrl = '';
  function openCard(m) {
    const names = `${player(m.p1Id).name} - ${player(m.p2Id).name}`;
    return showCard(names, `analiz-masasi-${m.round}-hafta-${slug(names) || 'mac'}.png`, () => drawCard(m));
  }
  const openLineup = () => showCard('Kadro', 'analiz-masasi-kadro.png', drawLineup);
  async function showCard(label, fileName, draw) {
    const dialog = $('cardDialog');
    $('cardBox').innerHTML = '<p>Kart hazırlanıyor...</p>';
    $('cardSave').hidden = true;
    $('cardShare').hidden = true;
    dialog.showModal();
    try {
      const blob = await draw();
      if (!dialog.open) return;
      URL.revokeObjectURL(cardUrl);
      cardUrl = URL.createObjectURL(blob);
      $('cardBox').innerHTML = `<img src="${cardUrl}" alt="${esc(label)} paylaşım kartı" />`;
      const file = new File([blob], fileName, { type: 'image/png' });
      $('cardSave').href = cardUrl;
      $('cardSave').download = file.name;
      $('cardSave').hidden = false;
      if (navigator.canShare?.({ files: [file] })) {
        $('cardShare').hidden = false;
        $('cardShare').onclick = () => navigator.share({ files: [file] }).catch((e) => { if (e.name !== 'AbortError') toast('Paylaşılamadı, kartı indirip gönderebilirsin.'); });
      }
    } catch { $('cardBox').innerHTML = '<p>Kart hazırlanamadı. Pencereyi kapatıp tekrar dene.</p>'; }
  }

  /* ---------- Oyuncuya özel renk ---------- */
  const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  function toHsl([r, g, b]) {
    const [x, y, z] = [r / 255, g / 255, b / 255];
    const max = Math.max(x, y, z);
    const min = Math.min(x, y, z);
    const d = max - min;
    const l = (max + min) / 2;
    if (!d) return [0, 0, l];
    const h = max === x ? ((y - z) / d + 6) % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
    return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
  }
  // Koyu zeminde okunacak kadar parlak tonu bulur.
  function readable(h, s) {
    const f = (n, l) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    let l = 0.6;
    while (l < 0.9 && 0.2126 * lin(f(0, l)) + 0.7152 * lin(f(8, l)) + 0.0722 * lin(f(4, l)) < 0.34) l += 0.02;
    return l;
  }
  const artColors = new Map(); // şampiyon -> görselin baskın rengi [ton, doygunluk] ya da null
  async function artColor(name) {
    const id = champs.get(slug(name));
    if (!id) return null;
    if (artColors.has(id)) return artColors.get(id);
    const src = champImg(name, 'icon').match(/src="([^"]+)"/)[1];
    for (let i = 0; i < 3; i++) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = `${src}?renk=${i}`;
      try { await img.decode(); } catch { continue; }
      const cv = Object.assign(document.createElement('canvas'), { width: 48, height: 48 });
      const cx = cv.getContext('2d');
      cx.drawImage(img, 0, 0, 48, 48);
      const { data } = cx.getImageData(0, 0, 48, 48);
      const bins = Array.from({ length: 24 }, () => ({ w: 0, s: 0, h: 0 }));
      for (let k = 0; k < data.length; k += 4) {
        const [h, s, l] = toHsl([data[k], data[k + 1], data[k + 2]]);
        if (s < 0.25 || l < 0.15 || l > 0.92) continue;
        // Ten rengi her görselde var, ağırlığı düşük tutulur.
        const w = s * (1 - Math.abs(2 * l - 1)) * (h > 10 && h < 42 ? 0.45 : 1);
        const bin = bins[Math.floor(h / 15) % 24];
        bin.w += w; bin.s += s * w; bin.h += h * w;
      }
      const best = bins.reduce((x, y) => (y.w > x.w ? y : x));
      const color = best.w > 25 ? [best.h / best.w, best.s / best.w] : null;
      artColors.set(id, color);
      return color;
    }
    return null;
  }
  async function applyTheme(p) {
    const body = document.body;
    if (!p) { body.classList.remove('themed'); return; }
    const [h, s] = (p.theme && toHsl(toRgb(p.theme))) || (await artColor(p.main)) || toHsl(toRgb(p.color));
    if (profileId !== p.id) return; // renk hesaplanırken sayfadan çıkıldı
    const hue = Math.round(h);
    // Gri seçilirse gri kalır, soluk renkler biraz canlandırılır.
    const sat = s < 0.08 ? 0 : Math.max(0.6, Math.min(0.92, s));
    const tone = (a, l) => `hsl(${hue} ${sat ? a : 0}% ${l}%)`;
    const vars = { ink: `hsl(${hue} ${Math.round(sat * 100)}% ${Math.round(readable(hue, sat) * 100)}%)`, bg: tone(36, 8), panel: tone(30, 13), 'panel-2': tone(28, 18), line: tone(24, 26), soft: tone(20, 75) };
    Object.entries(vars).forEach(([k, v]) => body.style.setProperty(`--t-${k}`, v));
    body.classList.add('themed');
  }

  /* ---------- Site teması ---------- */
  function renderLook() {
    const { look } = state.settings;
    const root = document.documentElement;
    if ((root.dataset.look || '') === look) return;
    root.dataset.look = look;
    const rnd = (a, b) => (a + Math.random() * (b - a)).toFixed(1);
    $('snow').innerHTML = look ? Array.from({ length: innerWidth < 700 ? 22 : 44 }, () =>
      `<i style="left:${rnd(0, 100)}%;--s:${rnd(3, 8)}px;--t:${rnd(9, 20)}s;--d:-${rnd(0, 20)}s;--x:${rnd(-9, 9)}vw;opacity:${rnd(0.3, 0.8)}"></i>`).join('') : '';
    $('lights').innerHTML = look ? '<i></i>'.repeat(60) : '';
    document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--bg').trim();
  }

  /* ---------- Ses efektleri (sesler sounds.js içinde) ---------- */
  const SOUND_KEY = 'analiz_masasi_ses';
  let soundOn = store.get(SOUND_KEY) !== '0'; // kapatılmadıkça açık
  const packOf = (name) => state.settings.sounds.own[name] || state.settings.sounds.pack;
  const play = (name, arg) => { if (soundOn) SES.play(name, packOf(name), arg); };
  // Panelde dinleme, ziyaretçi sesi kapalı olsa da çalar.
  const listen = (name, pack) => SES.play(name, pack, state.players[0] || { id: 'deneme', name: 'Deneme' });
  function renderSound() {
    const b = $('soundBtn');
    b.setAttribute('aria-pressed', soundOn);
    b.title = soundOn ? 'Ses efektleri açık' : 'Ses efektleri kapalı';
    b.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5V5.5L7.5 9.5z${soundOn ? 'M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11' : 'M16 9.5l5 5M21 9.5l-5 5'}" /></svg>`;
  }

  /* ---------- VS ekranı ---------- */
  // Oynanan her maç: kim aldı, hangi şampiyonlarla, nasıl.
  function gamesHtml(m) {
    const list = m.games.map((g, i) => ({ ...g, n: i + 1 })).filter((g) => g.win);
    if (!list.length) return '';
    const face = (name, lost) => (name ? `<span class="avatar ${lost ? 'lost' : ''}" title="${esc(name)}">${champImg(name, 'icon')}</span>` : '');
    return `<ul class="vs-games">${list.map((g) => `<li>${face(g.p1Champ, g.win === 2)}<span><b>${g.n}. maç</b>${esc(player(g.win === 1 ? m.p1Id : m.p2Id).name)}${g.method ? `, ${esc(g.method)}` : ''}</span>${face(g.p2Champ, g.win === 1)}</li>`).join('')}</ul>`;
  }

  let vsRun = 0;
  function vsHtml(m, show) {
    const p1 = player(m.p1Id);
    const p2 = player(m.p2Id);
    const rows = table();
    const done = Boolean(m.winnerId);
    const live = isLive(m);
    const scored = (live && !show) || (done && m.p1Score !== null && m.p2Score !== null);
    const face = analyse(p1.id).rivals.get(p2.id) || { w: 0, l: 0 };
    const side = (p, champ) => {
      const i = rows.findIndex((r) => r.p.id === p.id);
      const form = rows[i].form.slice(-5);
      return `<div>${p.tagline ? `<q>${esc(p.tagline)}</q>` : ''}<strong>${plink(p)}</strong>
        <span>${esc([champ || p.main, `${i + 1}. sırada`].filter(Boolean).join(', '))}</span>
        <span class="vs-form">Son maçları ${form.length ? `<span class="form">${form.map((f) => `<i class="${f === 'G' ? 'w' : 'l'}" title="${f === 'G' ? 'Galibiyet' : 'Mağlubiyet'}">${f}</i>`).join('')}</span>` : 'henüz yok'}</span></div>`;
    };
    const lost = (p) => (done && m.winnerId !== p.id ? 'lost' : '');
    const when = live ? '' : m.date ? fmt(m, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : done ? '' : 'Maç saati yakında belli olacak';
    const sparks = Array.from({ length: 16 }, (_, i) => `<i style="--a:${i * 22.5 + Math.round(Math.random() * 14)}deg;--l:${22 + Math.round(Math.random() * 26)}vmin"></i>`).join('');
    return `
      <div class="duel vs-duel">
        <div class="duel-side blue ${lost(p1)}">${champImg(m.p1Champ || p1.main, 'centered')}</div>
        <div class="duel-side red ${lost(p2)}">${champImg(m.p2Champ || p2.main, 'centered')}</div>
        <div class="vs-flash" aria-hidden="true">${sparks}</div>
        <div class="duel-content">
          <div class="duel-top">${live ? '<span class="live-tag">CANLI</span>' : ''}<h2>${m.round}. hafta</h2>${when ? `<p>${when}</p>` : ''}${!done && !live && time(m) > Date.now() ? `<div class="count" data-at="${time(m)}"></div>` : ''}</div>
          <div>
            <div class="duel-names">${side(p1, m.p1Champ)}${side(p2, m.p2Champ)}</div>
            ${gamesHtml(m)}
            <p class="vs-face">${face.w + face.l ? `Aralarındaki maçlar <b>${face.w} - ${face.l}</b>` : 'İlk kez karşılaşıyorlar'}</p>
          </div>
        </div>
        <div class="duel-vs ${scored ? 'has-score' : ''}"><b>${scored ? liveScore(m) : 'VS'}</b>${CIRCLE}${done ? `<small>${esc(player(m.winnerId).name)} kazandı</small>` : ''}</div>
      </div>`;
  }
  const vsArt = (m) => Promise.all([m.p1Champ || player(m.p1Id).main, m.p2Champ || player(m.p2Id).main].map((main) => preload({ main }, 'centered')));
  async function openVs(m) {
    if (!m || document.querySelector('dialog[open]')) return;
    penClose();
    $('vsDialog').append($('pen')); // kalem, açık pencerenin üstünde de çizebilsin
    $('vsDialog').showModal();
    // Çarpışma, görseller inince başlar.
    const run = ++vsRun;
    await vsArt(m);
    if (run !== vsRun || !$('vsDialog').open) return;
    $('vsStage').innerHTML = vsHtml(m);
    tick();
    play('vs');
    // Çarpışmanın ardından kazananın melodisi duyulur.
    if (m.winnerId) setTimeout(() => { if (run === vsRun && $('vsDialog').open) play('player', player(m.winnerId)); }, 1500);
  }

  /* ---------- Analiz kalemi (yalnızca moderatör) ---------- */
  let strokes = [];
  let stroke = null;
  let penTool = 'free';
  let penColor = '#ffe04a';
  let penFrame = 0;
  // Çizim sayfaya yapışır: kaydırınca birlikte gider. Pencere içinde kaydırma yoktur.
  const penShift = () => ($('pen').parentElement === document.body ? [scrollX, scrollY] : [0, 0]);
  function syncPen() {
    const ok = Boolean(getSession());
    if (!ok) penClose();
    $('pen').hidden = !ok;
  }
  function penClear() { strokes = []; stroke = null; penDraw(); }
  function penClose() {
    $('penBar').hidden = true;
    $('penOpen').hidden = false;
    $('pen').classList.remove('on', 'drawing');
    penClear();
  }
  function penMode() { $('pen').classList.toggle('drawing', !$('penBar').hidden && penTool !== 'move'); }
  function penDraw() {
    cancelAnimationFrame(penFrame);
    penFrame = requestAnimationFrame(() => {
      const cv = $('penCanvas');
      const dpr = window.devicePixelRatio || 1;
      const [w, h] = [Math.round(innerWidth * dpr), Math.round(innerHeight * dpr)];
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const cx = cv.getContext('2d');
      const [sx, sy] = penShift();
      cx.setTransform(1, 0, 0, 1, 0, 0);
      cx.clearRect(0, 0, w, h);
      cx.setTransform(dpr, 0, 0, dpr, -sx * dpr, -sy * dpr);
      cx.lineCap = 'round';
      cx.lineJoin = 'round';
      (stroke ? [...strokes, stroke] : strokes).forEach(({ tool, color, pts }) => {
        const [a, b] = [pts[0], pts[pts.length - 1]];
        cx.beginPath();
        if (tool === 'circle') {
          cx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, Math.PI * 2);
        } else if (tool === 'arrow') {
          const dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
          const len = Math.min(34, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
          cx.moveTo(...a); cx.lineTo(...b);
          [2.6, -2.6].forEach((t) => { cx.moveTo(...b); cx.lineTo(b[0] + Math.cos(dir + t) * len, b[1] + Math.sin(dir + t) * len); });
        } else {
          cx.moveTo(...a);
          for (let i = 1; i < pts.length - 1; i++) cx.quadraticCurveTo(...pts[i], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
          cx.lineTo(...b);
        }
        // Açık renkli yerlerde de seçilsin diye altına koyu hat çekilir.
        cx.strokeStyle = '#0b0910a6'; cx.lineWidth = 10; cx.stroke();
        cx.strokeStyle = color; cx.lineWidth = 6; cx.stroke();
      });
    });
  }
  function bindPen() {
    const cv = $('penCanvas');
    let scratch = 0;
    const at = (e) => { const [sx, sy] = penShift(); return [e.clientX + sx, e.clientY + sy]; };
    cv.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button) return;
      cv.setPointerCapture(e.pointerId);
      stroke = { tool: penTool, color: penColor, pts: [at(e)] };
      penDraw();
    });
    cv.addEventListener('pointermove', (e) => {
      if (!stroke || !e.isPrimary) return;
      stroke.pts.push(at(e));
      penDraw();
      if (e.timeStamp - scratch > 70) { scratch = e.timeStamp; play('pen'); }
    });
    const finish = (e) => {
      if (!stroke || !e.isPrimary) return;
      // Yanlışlıkla dokunma ok ya da daire bırakmasın.
      if (stroke.tool === 'free' || stroke.pts.length > 2) strokes.push(stroke);
      stroke = null;
      penDraw();
    };
    cv.addEventListener('pointerup', finish);
    cv.addEventListener('pointercancel', finish);
    window.addEventListener('scroll', () => { if (strokes.length) penDraw(); }, { passive: true });
    window.addEventListener('resize', () => { if (strokes.length) penDraw(); });
    $('penOpen').addEventListener('click', () => {
      $('penBar').hidden = false;
      $('penOpen').hidden = true;
      $('pen').classList.add('on');
      if (penTool === 'move') $('penBar').querySelector('[data-tool=free]').click();
      penMode();
    });
    const undo = () => { strokes.pop(); penDraw(); };
    $('penBar').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const { tool, color } = b.dataset;
      if (tool || color) {
        if (tool) penTool = tool; else penColor = color;
        $('penBar').querySelectorAll(tool ? '[data-tool]' : '[data-color]').forEach((x) => x.setAttribute('aria-pressed', x === b));
        penMode();
      } else ({ undo, clear: () => { if (strokes.length) play('erase'); penClear(); }, close: penClose })[b.dataset.do]();
    });
    document.addEventListener('keydown', (e) => {
      if ($('penBar').hidden || e.target.matches('input, textarea, select')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) penClose();
    });
    window.addEventListener('storage', (e) => { if (e.key === SESSION_KEY) syncPen(); });
    syncPen();
  }

  function renderSeasons() {
    $('navSeasons').hidden = !state.archive.length;
    $('seasons').innerHTML = [...state.archive].reverse().map((a) => {
      const c = a.table[0];
      return `<article class="season stagger">
        <div class="season-champ" style="--c:${c.color}">${champImg(c.main, 'splash')}<div><p>${esc(a.season)} şampiyonu</p><h2>${esc(c.name)}</h2><span>${c.points} puan, ${c.wins} galibiyet, ${c.losses} mağlubiyet</span></div></div>
        <div class="season-body">
          <ol>${a.table.map((t) => `<li><span>${esc(t.name)}</span><small>${t.wins} G, ${t.losses} M</small><b>${t.points}</b></li>`).join('')}</ol>
          ${a.matches.length ? `<details><summary>${a.matches.length} maçın sonuçları</summary><ul>${a.matches.map((m) => {
            const nm = (n, me) => (m.win === me ? `<b>${esc(n)}</b>` : esc(n));
            return `<li><small>${m.round}. hafta</small><span>${nm(m.a, 1)} ${m.s1 !== null && m.s2 !== null ? `${m.s1}-${m.s2}` : '-'} ${nm(m.b, 2)}</span></li>`;
          }).join('')}</ul></details>` : ''}
        </div>
      </article>`;
    }).join('') || empty('Henüz biten sezon yok.');
  }

  function featured() {
    const list = pending();
    const live = list.filter(isLive).sort((a, b) => b.startedAt - a.startedAt)[0];
    if (live) return live;
    const chosen = list.find((m) => m.id === state.settings.featuredId);
    if (chosen) return chosen;
    const soon = list.filter((m) => time(m) > Date.now() - 3 * 36e5).sort((a, b) => time(a) - time(b));
    return soon[0] || list[0];
  }

  /* ---------- Site görünümü ---------- */
  // Biten karşılaşmanın satırı aşağı açılır: her maçın şampiyonları ve kazananı.
  const openRows = new Set();
  function rowGames(m) {
    const n = (m.p1Score || 0) + (m.p2Score || 0);
    const side = (g, id, champ, cls, no) => {
      const p = player(id);
      const res = !g.win ? '' : g.win === no ? 'won' : 'lost';
      return `<div class="side ${cls} ${res}">${champ ? avatar(p, champ) : ''}<span><b>${esc(champ || p.name)}</b><small>${res === 'won' ? `${esc(p.name)} kazandı` : champ ? esc(p.name) : ''}</small></span></div>`;
    };
    return `<div class="match-games"><div><ul>${m.games.slice(0, Math.min(3, n)).map((g, i) => `<li class="match-row">
      ${side(g, m.p1Id, g.p1Champ, 'p1', 1)}<div class="mid-game">${i + 1}. maç<small>${g.win ? esc(g.method) : 'Kazanan girilmedi'}</small></div>${side(g, m.p2Id, g.p2Champ, 'p2', 2)}</li>`).join('')}</ul></div></div>`;
  }
  function matchHtml(m, i = 0) {
    const p1 = player(m.p1Id);
    const p2 = player(m.p2Id);
    const done = Boolean(m.winnerId);
    const scored = done && m.p1Score !== null && m.p2Score !== null;
    const side = (p, champ, cls) => `
      <div class="side ${cls} ${done ? (m.winnerId === p.id ? 'won' : 'lost') : ''}">
        ${avatar(p, champ)}
        <span><b>${plink(p)}</b><small>${esc([done && m.winnerId === p.id ? 'Kazandı' : '', champ || p.main].filter(Boolean).join(', '))}</small></span>
      </div>`;
    const sub = !m.date ? '' : done ? fmt(m, { day: 'numeric', month: 'short' }) : `${fmt(m, { day: 'numeric', month: 'short' })}<br>${fmt(m, { hour: '2-digit', minute: '2-digit' })}`;
    return `
      <article class="match stagger ${isLive(m) ? 'live' : ''} ${scored ? 'has-games' : ''} ${openRows.has(m.id) ? 'open' : ''}" data-vs="${esc(m.id)}" style="--i:${Math.min(i, 12)}">
        <div class="match-row">
          ${side(p1, m.p1Champ, 'p1')}
          <button type="button" class="mid" title="VS ekranını aç"><span class="sr">${esc(p1.name)} ve ${esc(p2.name)} VS ekranını aç: </span>${isLive(m) ? `${liveScore(m)}<small>Canlı</small>` : `${scored ? `${m.p1Score} - ${m.p2Score}` : done ? 'Bitti' : 'VS'}${sub ? `<small>${sub}</small>` : ''}`}${scored ? '<svg class="chev" viewBox="0 0 12 8" aria-hidden="true"><path d="M2 2l4 4 4-4" /></svg>' : ''}</button>
          ${side(p2, m.p2Champ, 'p2')}
        </div>
        ${scored ? rowGames(m) : ''}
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
    const flames = started && !rows.some((r) => r.tiedTop) ? `<span class="flames" aria-hidden="true">${'<i></i>'.repeat(48)}</span>` : '';
    return `<div class="table-scroll"><table class="table ${compact ? 'compact' : ''}">
      <thead><tr>
        <th scope="col">Sıra</th><th scope="col" class="left">Oyuncu</th><th scope="col" class="wide"><abbr title="Oynanan">O</abbr></th>
        <th scope="col"><abbr title="Galibiyet">G</abbr></th><th scope="col"><abbr title="Mağlubiyet">M</abbr></th>${compact ? '' : '<th scope="col" class="wide"><abbr title="Aldığı ve verdiği oyunlar">Oyun</abbr></th>'}<th scope="col"><abbr title="Averaj: aldığı oyunlardan verdiği oyunlar çıkarılır">${compact ? 'Av' : 'Averaj'}</abbr></th>
        ${compact ? '' : '<th scope="col" class="wide">Kazanma</th><th scope="col" class="wide">Son 5 maç</th>'}
        <th scope="col">Puan</th>
      </tr></thead>
      <tbody>${rows.map((r, i) => {
        const played = r.wins + r.losses;
        const form = r.form.slice(-5).map((f) => `<i class="${f === 'G' ? 'w' : 'l'}" title="${f === 'G' ? 'Galibiyet' : 'Mağlubiyet'}">${f}</i>`).join('');
        return `<tr class="stagger ${i === 0 && started ? 'first' : ''}" data-pid="${esc(r.p.id)}" style="--i:${i}">
          <td class="rank">${i ? '' : flames}${i + 1}</td>
          <td class="left"><div class="who">${avatar(r.p)}<span><b>${plink(r.p)}</b>${compact ? '' : `<small>${esc(r.p.riotId)}</small>`}</span></div></td>
          <td class="wide">${played}</td><td>${r.wins}</td><td>${r.losses}</td>${compact ? '' : `<td class="wide">${r.gw}-${r.gl}</td>`}<td>${r.diff > 0 ? '+' : ''}${r.diff}</td>
          ${compact ? '' : `<td class="wide">${played > 0 ? `%${Math.round((r.wins / played) * 100)}` : '–'}</td><td class="wide"><span class="form">${form || '–'}</span></td>`}
          <td class="pts">${r.points}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  }

  const CIRCLE = '<svg viewBox="0 0 170 130" aria-hidden="true"><path class="ink" pathLength="1" d="M118 14C70 0 14 22 10 64s44 56 84 52 70-32 64-66S108 6 62 16" /></svg>';
  // Her maçın averaja kaç yazdığını tek tek gösterir.
  const signed = (n) => (n > 0 ? `+${n}` : String(n));
  function diffHtml(rows) {
    if (!rows.some((r) => r.log.length)) return '';
    return `<section class="diffs"><h2>Averaj nasıl oluştu</h2>
      <p>Maçlar 3 oyun üzerinden oynanır, 2 oyunu alan kazanır. 2-0 kazanan +2, 2-1 kazanan +1 alır. Kaybeden aynı sayıyı eksi olarak alır.</p>
      <ul>${rows.map((r) => `<li>${avatar(r.p)}<b>${plink(r.p)}</b><div>${r.log.map((g) => `<span class="${g.gap > 0 ? 'plus' : 'minus'}">${esc(g.rival.name)} ${g.text} <strong>${signed(g.gap)}</strong></span>`).join('') || '<small>Henüz maçı yok</small>'}</div><em>${signed(r.diff)}</em></li>`).join('')}</ul></section>`;
  }

  // Sıralama değişince satırlar eski yerinden yenisine kayar. Tablo o an ekranda değilse
  // (panel açık, başka sayfa, aşağıda kalmış) hareket, tablo görününce oynar.
  const seenOrder = {};
  function slideTables() {
    ['homeStandings', 'standings'].forEach((id) => {
      const trs = [...$(id).querySelectorAll('tr[data-pid]')];
      const now = trs.map((tr) => tr.dataset.pid);
      const old = seenOrder[id];
      if (!old) { seenOrder[id] = now; return; }
      if (old.join() === now.join()) return;
      const box = $(id).getBoundingClientRect();
      if (document.hidden || document.querySelector('dialog[open]') || !box.height || box.top > innerHeight - 160 || box.bottom < 80) return;
      seenOrder[id] = now;
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const tops = trs.map((tr) => tr.offsetTop);
      trs.forEach((tr, i) => {
        const from = old.indexOf(tr.dataset.pid);
        if (from === i) return;
        const start = from < 0 ? tops[trs.length - 1] + tr.offsetHeight : tops[from] ?? tops[trs.length - 1] + tr.offsetHeight;
        tr.classList.add(from < 0 || from > i ? 'went-up' : 'went-down');
        if (!still) tr.animate([{ transform: `translateY(${start - tops[i]}px)` }, { transform: 'none' }], { duration: 1100, delay: 250, fill: 'backwards', easing: 'cubic-bezier(0.65, 0, 0.2, 1)' });
      });
    });
  }

  function renderBanner(rows) {
    if (offline) {
      $('banner').innerHTML = '<div class="banner-solo"><div class="wrap"><h1>Veriler alınamadı</h1><p>Sunucuya ulaşılamıyor. Bağlantı gelince sayfa kendiliğinden güncellenir.</p></div></div>';
      return;
    }
    const m = featured();
    if (!m) {
      const end = rows.length ? publicEnd(rows) : null;
      const waiting = !end && rows.length && seasonEnd(rows);
      if (end?.champion) {
        const c = end.champion;
        $('banner').innerHTML = `<div class="champ-banner" style="--c:${c.p.color}">${champImg(c.p.main, 'splash')}<div class="wrap">
          <p>${esc(state.settings.season || state.settings.title)} şampiyonu</p><h1>${plink(c.p)}</h1>
          <p>${c.points} puan, ${c.wins} galibiyet, ${c.losses} mağlubiyet</p>
          <button type="button" class="btn btn-main" id="playChampBtn">Kutlamayı izle</button></div></div>`;
      } else {
        $('banner').innerHTML = `<div class="banner-solo"><div class="wrap">${end
          ? `<h1>Zirvede eşitlik</h1><p>${end.tied.map((r) => esc(r.p.name)).join(' ve ')} her şeyde eşit. Şampiyonu ek maç belirleyecek.</p>`
          : waiting ? '<h1>Bütün maçlar oynandı</h1><p>Sezonun sonucu yakında burada açıklanacak.</p>'
            : `<h1>${esc(state.settings.title)}</h1><p>Fikstür hazırlanıyor, ilk maç yakında burada.</p>`}</div></div>`;
      }
      return;
    }
    const live = isLive(m);
    const p1 = player(m.p1Id);
    const p2 = player(m.p2Id);
    const rec = (id) => {
      const i = rows.findIndex((r) => r.p.id === id);
      return `${i + 1}. sırada, ${rows[i].points} puan`;
    };
    const name = (p) => `<div>${p.tagline ? `<q>${esc(p.tagline)}</q>` : ''}<strong>${plink(p)}</strong><span>${rec(p.id)}</span></div>`;
    $('banner').innerHTML = `
      <div class="duel">
        <div class="duel-side blue">${champImg(m.p1Champ || p1.main, 'splash')}</div>
        <div class="duel-side red">${champImg(m.p2Champ || p2.main, 'splash')}</div>
        <div class="duel-content wrap">
          <div class="duel-top">${live ? '<span class="live-tag">CANLI</span>' : ''}<h1>${live ? 'Şu an oynanıyor' : 'Önümüzdeki haftanın maçı'}</h1><p>${esc([state.settings.season, `${m.round}. hafta`].filter(Boolean).join(', '))}</p></div>
          <div class="duel-names">${name(p1)}${name(p2)}</div>
        </div>
        <button type="button" class="duel-vs ${live ? 'has-score' : ''}" data-vs="${esc(m.id)}" title="VS ekranını aç"><span class="sr">VS ekranını aç: </span><b>${live ? liveScore(m) : 'VS'}</b>${CIRCLE}</button>
      </div>
      <div class="duel-bar"><div class="wrap">
        <p>${live ? '2 oyunu alan maçı kazanır' : m.date ? fmt(m, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 'Maç saati yakında belli olacak'}</p>
        ${preseason() ? '<button type="button" class="btn btn-quiet" id="playIntroBtn">Tanıtımı izle</button>' : ''}
        ${live ? '<button type="button" class="btn btn-quiet" id="playMatchBtn">Maç tanıtımını izle</button>' : ''}
        <div class="count" ${live ? `data-since="${m.startedAt}"` : `data-at="${m.date ? time(m) : ''}"`}></div>
      </div></div>`;
    tick();
  }

  let lastSec = Infinity;
  // Haftanın maçına son 10 saniye kala tik tak, saat gelince gong.
  function countdownSound() {
    const m = featured();
    const sec = m?.date && !isLive(m) ? Math.ceil((time(m) - Date.now()) / 1000) : Infinity;
    if (sec === lastSec) return;
    const quiet = document.hidden || $('page-ana').hidden || document.querySelector('dialog[open]');
    if (!quiet && sec > 0 && sec <= 10) play('tick');
    if (!quiet && sec <= 0 && lastSec > 0 && lastSec <= 10) play('gong');
    lastSec = sec;
  }
  function tick() {
    document.querySelectorAll('.count[data-at]').forEach(tickBox);
    document.querySelectorAll('.count[data-since]').forEach((box) => {
      const min = Math.max(0, Math.floor((Date.now() - box.dataset.since) / 6e4));
      box.textContent = min ? `${min} dakikadır oynanıyor` : 'Maç yeni başladı';
    });
  }
  function tickBox(box) {
    if (!box.dataset.at) return;
    const left = Number(box.dataset.at) - Date.now();
    if (left <= 0) {
      box.textContent = left > -3 * 36e5 ? 'Maç saati geldi, birazdan başlıyor' : 'Sonuç bekleniyor';
      return;
    }
    const parts = [[Math.floor(left / DAY), 'gün'], [Math.floor(left / 36e5) % 24, 'saat'], [Math.floor(left / 6e4) % 60, 'dk'], [Math.floor(left / 1e3) % 60, 'sn']];
    box.innerHTML = parts.map(([n, u]) => `<span><b>${n}</b>${u}</span>`).join('');
  }

  /* ---------- Lig başlayana kadar oynayan tanıtım ---------- */
  const firstMatch = () => state.matches.filter((m) => m.date && !m.winnerId).sort((a, b) => time(a) - time(b))[0];
  function preseason() {
    return state.players.length > 1 && state.matches.length > 0 && !state.matches.some((m) => m.winnerId || m.startedAt);
  }

  // Tam ekran gösteri: script sahneleri sırayla kurar, pencere kapanınca wait() akışı keser.
  let showRun = 0;
  const STOP = Symbol('gösteri kapandı');
  async function runShow(label, bars, beat, script) {
    const box = $('intro');
    const stage = $('introStage');
    if (document.querySelector('dialog[open]')) return;
    const run = ++showRun;
    const wait = async (ms) => {
      await new Promise((done) => { setTimeout(done, ms); });
      if (run !== showRun || !box.open) throw STOP;
    };
    const scene = (html, cls = '') => {
      const el = document.createElement('div');
      el.className = `scene ${cls}`;
      el.innerHTML = html;
      stage.append(el);
      // Yeni sahne öncekinin üstünü kapladıktan sonra eskiyi kaldır.
      setTimeout(() => { while (el.isConnected && el.previousElementSibling) el.previousElementSibling.remove(); }, 750);
    };
    stage.innerHTML = '';
    $('introBars').innerHTML = '<i></i>'.repeat(bars);
    $('introBars').style.setProperty('--beat', `${beat}ms`);
    $('introClose').textContent = 'Geç';
    box.setAttribute('aria-label', label);
    box.showModal();
    try {
      await script({ scene, wait, mark: (i) => { $('introBars').children[i].className = 'on'; } });
      box.close();
    } catch (e) { if (e !== STOP) { box.close(); throw e; } }
  }
  // Dik ekranda şampiyonu ortalayan görsel kullanılır.
  const artKind = () => (innerHeight > innerWidth ? 'centered' : 'splash');
  function preload(p, kind = artKind()) {
    const src = champImg(p.main, kind).match(/src="([^"]+)"/)?.[1];
    if (!src) return null;
    const img = new Image();
    img.src = src;
    return Promise.race([img.decode().catch(() => {}), new Promise((done) => { setTimeout(done, 2500); })]);
  }
  const UNDERLINE = '<svg viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden="true"><path class="ink" pathLength="1" d="M3 8C40 3 90 3 130 5s50 3 67-1" /></svg>';
  const opening = (over, title, under) => `<div class="intro-title"><p>${esc(over)}</p><h2>${esc(title)}</h2>${UNDERLINE}<p>${esc(under)}</p></div>`;
  const playerScene = (p, quote, sub) => `${champImg(p.main, artKind())}<div class="intro-player">${quote ? `<q>${esc(quote)}</q>` : ''}<strong>${esc(p.name)}</strong><span>${esc(sub)}</span></div>`;

  function playIntro() {
    const cast = [...state.players];
    // Kalabalık kadroda sahneler kısalır, tanıtım uzayıp sıkmaz.
    const beat = Math.max(1300, Math.min(2300, 20000 / cast.length));
    const first = firstMatch();
    const { title, season } = state.settings;
    return runShow('Oyuncu tanıtımı', cast.length, beat, async ({ scene, wait, mark }) => {
      const ready = cast.map((p) => preload(p));
      scene(opening(season, title, `${cast.length} oyuncu, tek şampiyon`), 'opening');
      play('enter');
      await wait(2300);
      for (let i = 0; i < cast.length; i++) {
        await ready[i];
        await wait(0);
        const p = cast[i];
        scene(playerScene(p, p.tagline, [p.main, p.riotId].filter(Boolean).join(', ')), i % 2 ? 'red' : 'blue');
        play('enter');
        mark(i);
        await wait(beat);
      }
      scene(`<div class="lineup">${cast.map((p, i) => `<div style="--c:${p.color};--i:${i}">${champImg(p.main, 'loading').replace('loading="lazy"', '')}<b>${esc(p.name)}</b></div>`).join('')}</div>
        <div class="intro-end"><h2>${first ? 'Lig başlıyor' : 'Lig yakında başlıyor'}</h2>
          ${first ? `<p>${fmt(first, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</p><div class="count" data-at="${time(first)}"></div>` : ''}
          <button type="button" class="btn btn-quiet" data-lineup>Kadroyu paylaş</button></div>`, 'finale');
      $('introClose').textContent = 'Siteye gir';
      play('finale');
      tick();
      await wait(9000);
      while ($('cardDialog').open) await wait(500); // paylaşırken arkadaki gösteri kapanmasın
    });
  }

  const confettiHtml = () => `<div class="confetti" aria-hidden="true">${Array.from({ length: 70 }, () => `<i style="left:${Math.random() * 100}%;--d:${(Math.random() * 4).toFixed(2)}s;--t:${(3 + Math.random() * 3).toFixed(2)}s;--r:${Math.round(Math.random() * 900 - 450)}deg;--x:${Math.round(Math.random() * 16 - 8)}vw"></i>`).join('')}</div>`;
  function playChampion() {
    const end = publicEnd();
    if (!end?.champion) return undefined;
    const podium = end.rows.slice(0, 3).map((r, i) => ({ ...r, place: i + 1 })).reverse();
    return runShow('Şampiyon kutlaması', podium.length, 2600, async ({ scene, wait, mark }) => {
      const ready = podium.map((r) => preload(r.p));
      scene(opening(state.settings.season, 'Sezon bitti', `${state.matches.length} maç oynandı, masa kararını verdi`), 'opening');
      await wait(2600);
      for (let i = 0; i < podium.length; i++) {
        const r = podium[i];
        await ready[i];
        await wait(0);
        mark(i);
        if (r.place > 1) {
          scene(playerScene(r.p, `${r.place}. sırada bitirdi`, `${r.points} puan, ${r.wins} galibiyet`), i % 2 ? 'red' : 'blue');
          play('enter');
          await wait(2600);
        } else {
          scene(`${champImg(r.p.main, artKind())}${confettiHtml()}
            <div class="crown">${icon('cup')}<p>${esc(state.settings.season)} şampiyonu</p><h2>${esc(r.p.name)}</h2>${UNDERLINE}<p>${r.points} puan, ${r.wins} galibiyet, ${r.losses} mağlubiyet</p></div>`, 'champion');
          $('introClose').textContent = 'Siteye gir';
          play('champion');
          await wait(14000);
        }
      }
    });
  }

  /* ---------- Moderatör maçı başlatınca oynayan tanıtım ---------- */
  function playMatch(m) {
    const rows = table();
    const pair = [m.p1Id, m.p2Id].map((id, i) => {
      const at = rows.findIndex((r) => r.p.id === id);
      return { ...rows[at], place: at + 1, champ: (i ? m.p2Champ : m.p1Champ) || rows[at].p.main };
    });
    return runShow('Maç tanıtımı', 2, 3600, async ({ scene, wait, mark }) => {
      const ready = pair.map((r) => preload({ main: r.champ }));
      const art = vsArt(m);
      scene(opening([state.settings.season, `${m.round}. hafta`].filter(Boolean).join(', '), 'Maç başlıyor', '2 oyunu alan kazanır'), 'opening');
      play('enter');
      await wait(2400);
      for (let i = 0; i < 2; i++) {
        const r = pair[i];
        await ready[i];
        await wait(0);
        scene(playerScene({ ...r.p, main: r.champ }, r.p.tagline, [r.champ, `${r.place}. sırada`, `${r.wins} galibiyet`, `averaj ${signed(r.diff)}`].filter(Boolean).join(', ')), i ? 'red' : 'blue');
        play('enter');
        mark(i);
        await wait(700);
        play('player', r.p);
        await wait(2900);
      }
      await art;
      await wait(0);
      scene(vsHtml(m, true), 'versus');
      play('vs');
      await wait(5200);
      scene(opening(`${pair[0].p.name} - ${pair[1].p.name}`, 'Maç başladı', 'Bol şans, bahane yok'), 'opening');
      play('gong');
      $('introClose').textContent = 'Siteye gir';
      await wait(3600);
    });
  }
  // Aynı başlangıcın tanıtımı bir sekmede bir kez oynar.
  function firstLook(m) {
    const key = `analiz_masasi_mac_${m.id}`;
    try {
      if (sessionStorage.getItem(key) === String(m.startedAt)) return false;
      sessionStorage.setItem(key, m.startedAt);
      return true;
    } catch { return false; }
  }
  function announce(m) {
    if (!firstLook(m) || Date.now() - m.startedAt > 10 * 6e4) return; // çok geç gelene eski tanıtım gösterilmez
    if ($('vsDialog').open) $('vsDialog').close();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.querySelector('dialog[open]')) toast(`Maç başladı: ${player(m.p1Id).name} - ${player(m.p2Id).name}`);
    else playMatch(m);
  }

  /* ---------- Maç sonu ekranı ---------- */
  function playWinner(m) {
    const rows = table();
    const at = rows.findIndex((r) => r.p.id === m.winnerId);
    const w = rows[at];
    const first = m.p1Id === m.winnerId;
    const rival = player(first ? m.p2Id : m.p1Id);
    const main = (first ? m.p1Champ : m.p2Champ) || w.p.main;
    const [hi, lo] = [Math.max(m.p1Score, m.p2Score), Math.min(m.p1Score, m.p2Score)];
    return runShow('Maç sonucu', 2, 4400, async ({ scene, wait, mark }) => {
      const ready = preload({ main });
      await vsArt(m);
      await wait(0);
      scene(vsHtml(m), 'versus result');
      play('vs');
      mark(0);
      await wait(4400);
      await ready;
      await wait(0);
      scene(`${champImg(main, artKind())}${confettiHtml()}
        <div class="crown won"><p>${hi}-${lo} kazandı</p><h2>${esc(w.p.name)}</h2>${UNDERLINE}<p>Rakibi ${esc(rival.name)}, averaj ${signed(hi - lo)}</p><p>Şimdi ${at + 1}. sırada, ${w.points} puan</p></div>`, 'champion');
      play('finale');
      mark(1);
      $('introClose').textContent = 'Siteye gir';
      await wait(1500);
      play('player', w.p);
      await wait(6500);
    });
  }
  async function showWinner(m) {
    if ($('vsDialog').open) $('vsDialog').close();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.querySelector('dialog[open]')) {
      play('result');
      toast(`${player(m.winnerId).name} maçı ${Math.max(m.p1Score, m.p2Score)}-${Math.min(m.p1Score, m.p2Score)} kazandı.`);
      return;
    }
    await playWinner(m);
    autoShow(); // son maçsa şampiyon kutlaması gelir
  }

  /* ---------- Maç sayısı ve son oyun uyarısı ---------- */
  let sweepTimer;
  function sweep(m) {
    const [a, b] = [m.p1Score || 0, m.p2Score || 0];
    if (a + b < 1 || $('intro').open) return;
    const ahead = player(a > b ? m.p1Id : m.p2Id).name;
    const box = $('sweep');
    if (box.matches(':popover-open')) box.hidePopover();
    box.innerHTML = `<div class="sweep-band"><strong>${a === b ? 'Son oyun' : 'Maç sayısı'}</strong><span>${a === b ? `Skor 1 - 1, bunu alan kazanır` : `${esc(ahead)} bir oyun daha alırsa kazanıyor`}</span></div>`;
    box.showPopover();
    play('alert');
    clearTimeout(sweepTimer);
    sweepTimer = setTimeout(() => { if (box.matches(':popover-open')) box.hidePopover(); }, 3400);
  }

  const CHAMP_KEY = 'analiz_masasi_kutlama';
  const champMark = (c) => `${state.settings.season}|${c.p.id}`;
  // Moderatör sezon bitişini yayınladığı an, hangi sayfada olursa olsun açık ekranlarda oynar.
  function celebrate() {
    const champ = publicEnd()?.champion;
    if (!champ) return;
    if ($('vsDialog').open) $('vsDialog').close();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.querySelector('dialog[open]')) { toast(`Sezon bitti, şampiyon ${champ.p.name}!`); return; }
    try { sessionStorage.setItem(CHAMP_KEY, champMark(champ)); } catch { /* depolama kapalı */ }
    playChampion();
  }

  // Kendiliğinden oynayan gösteriler. Moderatör sezonun ilk maçını başlatana kadar oyuncu tanıtımı
  // siteye her girişte, hangi sayfadan girilirse girilsin oynar. Diğerleri sadece ana sayfada, sekmede bir kez.
  let introShown = false; // bu girişte oynadı mı
  function autoShow(entering = false) {
    if (offline || document.querySelector('dialog[open]') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const home = !$('page-ana').hidden;
    if (preseason()) {
      if (introShown || !(entering || home)) return;
      introShown = true;
      playIntro();
      return;
    }
    if (!home) return;
    const live = state.matches.find((m) => isLive(m) && Math.abs(Date.now() - m.startedAt) < 10 * 6e4);
    if (live && firstLook(live)) { playMatch(live); return; }
    const champ = publicEnd()?.champion;
    if (!champ) return;
    try {
      if (sessionStorage.getItem(CHAMP_KEY) === champMark(champ)) return;
      sessionStorage.setItem(CHAMP_KEY, champMark(champ));
    } catch { return; }
    playChampion();
  }

  // Haberler elle yazılmaz, sonuçlardan ve fikstürden çıkar.
  function news(rows, badges) {
    if (offline || !rows.length) return [];
    const { event, season } = state.settings;
    const done = finished();
    const out = [];
    const end = publicEnd(rows);
    const next = featured();
    const tied = rows.filter((r) => r.tiedTop);
    if (end?.champion) out.push(`${season || 'Ligin'} şampiyonu ${end.champion.p.name}`);
    if (next) {
      const names = `${player(next.p1Id).name} - ${player(next.p2Id).name}`;
      const today = !isLive(next) && next.date && new Date(next.date).toDateString() === new Date().toDateString();
      if (isLive(next)) out.push(`Canlı: ${player(next.p1Id).name} ${liveScore(next)} ${player(next.p2Id).name}`);
      else out.push(today ? `Bugün maç var: ${names}, saat ${fmt(next, { hour: '2-digit', minute: '2-digit' })}`
        : `Sıradaki maç: ${names}${next.date ? `, ${fmt(next, { day: 'numeric', month: 'long', weekday: 'long', hour: '2-digit', minute: '2-digit' })}` : ''}`);
    }
    if (event.title) out.push(`Haftanın olayı: ${event.title}`);
    if (!done.length) out.push(`${rows.length} oyuncu masada, ilk sonuç bekleniyor`);
    else if (!end) {
      if (tied.length) out.push(`Zirvede eşitlik var: ${[rows[0], ...tied].map((r) => r.p.name).join(', ')}`);
      else if (rows[1]) {
        const gap = rows[0].points - rows[1].points;
        out.push(`Zirvede ${rows[0].p.name} var, ${rows[1].p.name} ${gap ? `${gap} puan geride` : 'aynı puanla ensesinde'}`);
      }
    }
    done.slice(0, 5).forEach((m) => {
      const w = player(m.winnerId).name;
      const l = player(m.winnerId === m.p1Id ? m.p2Id : m.p1Id).name;
      const s = m.p1Score !== null && m.p2Score !== null ? `${Math.max(m.p1Score, m.p2Score)}-${Math.min(m.p1Score, m.p2Score)}` : '';
      out.push(`${m.round}. hafta: ${s ? `${w} ${s} ${l}` : `${w}, ${l} karşısında kazandı`}`);
    });
    rows.forEach(({ p }) => {
      const { streak } = analyse(p.id);
      if (streak >= 2) out.push(`${p.name} ${streak} maçtır yenilmiyor`);
      if (streak <= -2) out.push(`${p.name} ${-streak} maçtır galibiyet arıyor`);
      badges.get(p.id).filter((b) => ['drop', 'tower', 'coin', 'broom'].includes(b.ico)).forEach((b) => out.push(`${p.name} ${b.why}`));
    });
    return out;
  }
  function renderTicker(rows, badges) {
    let items = news(rows, badges);
    if (!items.length) { $('ticker').innerHTML = ''; $('ticker').dataset.now = ''; return; }
    const once = items;
    while (items.length < 8) items = items.concat(once);
    const run = items.map((t) => `<span>${esc(t)}</span>`).join('');
    const html = `<div class="ticker"><strong>Haberler</strong><div class="ticker-view"><div class="ticker-track" style="--dur:${Math.round(items.join('').length / 7 + items.length)}s">${run}<div aria-hidden="true" style="display:contents">${run}</div></div></div></div>`;
    // Haber değişmediyse bant başa sarmaz.
    if ($('ticker').dataset.now !== html) { $('ticker').innerHTML = html; $('ticker').dataset.now = html; }
  }

  function renderEvent() {
    const ev = state.settings.event;
    const p = player(ev.playerId);
    const art = p ? champImg(p.main, 'splash') : '';
    $('event').hidden = !ev.title;
    $('event').innerHTML = !ev.title ? '' : `
      <div class="wrap event-grid ${art ? '' : 'no-art'}">
        ${art ? `<div class="event-art">${art}<svg viewBox="0 0 170 130" preserveAspectRatio="none" aria-hidden="true"><path class="ink" pathLength="1" d="M118 14C70 0 14 22 10 64s44 56 84 52 70-32 64-66S108 6 62 16" /></svg><b>${esc(p.name)}</b></div>` : ''}
        <div class="event-body">
          <p class="event-label" id="eventLabel">Haftanın olayı</p>
          <h2>${esc(ev.title)}</h2>
          ${ev.text ? `<p class="event-text">${esc(ev.text)}</p>` : ''}
          ${ev.link ? `<a class="btn btn-main" href="${esc(ev.link)}" target="_blank" rel="noopener noreferrer">Klibi izle</a>` : ''}
        </div>
      </div>`;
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
    renderLook();
    renderEvent();
    renderSeasons();
    const badges = allBadges(rows);
    renderTicker(rows, badges);
    if (profileId) renderProfile(rows, badges);
    renderDuo(rows, badges);
    renderLeague(rows);
    const next = featured();
    $('homeStandings').innerHTML = tableHtml(rows.slice(0, 6), true);
    $('homeResults').innerHTML = matchList(done.slice(0, 3), 'Henüz maç oynanmadı.');
    $('homeUpcoming').innerHTML = matchList(pending().filter((m) => m !== next).slice(0, 3), 'Sırada başka maç yok.');

    if (!player(playerFilter)) playerFilter = 'all';
    $('playerFilter').innerHTML = '<option value="all">Tüm oyuncular</option>' + players.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    $('playerFilter').value = playerFilter;
    renderFixtures();

    $('pointsHint').textContent = `Galibiyet ${s.winPoints} puan, mağlubiyet ${s.lossPoints} puan. Puan eşitse skor averajı (2-0 galibiyet +2, 2-1 galibiyet +1), sonra aralarındaki maç belirler.`;
    $('standings').innerHTML = tableHtml(rows) + diffHtml(rows);
    $('playersHint').textContent = `${players.length} kişi masada`;
    $('lineupBtn').hidden = players.length < 2;
    $('players').innerHTML = rows.map((r, i) => `
      <a class="player stagger ${i === 0 && r.points > 0 && !rows.some((x) => x.tiedTop) ? 'leader' : ''}" href="${profileUrl(r.p)}" style="--c:${r.p.color};--i:${i}">
        ${champImg(r.p.main, 'loading')}
        <div class="player-info">
          <h2>${esc(r.p.name)}</h2>
          ${r.p.tagline ? `<q>${esc(r.p.tagline)}</q>` : ''}
          <p>${esc([r.p.main, r.p.riotId].filter(Boolean).join(', '))}</p>
          <p class="record">${i + 1}. sırada, ${r.wins} galibiyet, ${r.losses} mağlubiyet</p>
          ${badges.get(r.p.id).length ? `<p class="badge-row">${badges.get(r.p.id).slice(0, 3).map(badgeHtml).join('')}</p>` : ''}
        </div>
      </a>`).join('') || empty('Henüz oyuncu eklenmedi.');
    slideTables();
  }

  /* ---------- Panel ---------- */
  const statusText = (m) => (m.winnerId ? `Kazanan: ${esc(player(m.winnerId).name)}, ${m.p1Score === null || m.p2Score === null ? 'skor yazılmadı, averaja sayılmaz' : `${m.p1Score} - ${m.p2Score}`}`
    : isLive(m) ? `Canlı, skor ${liveScore(m)}` : m.p1Score || m.p2Score ? `Skor ${liveScore(m)}, sıradaki maçın kazananını seç` : 'Sonuç bekleniyor');
  const RESULTS = ['2-0', '2-1', '1-2', '0-2']; // 3 oyun üzerinden, 2 alan kazanır
  function setScore(m, a, b) {
    m.p1Score = a;
    m.p2Score = b;
    m.winnerId = a === 2 ? m.p1Id : b === 2 ? m.p2Id : null;
  }
  const setWins = (m, wins) => m.games.forEach((g, i) => { g.win = wins[i]; });
  // Tek bir maçın kazananını değiştirir, toplam skoru buna göre yeniden hesaplar.
  function pickGame(m, i, side) {
    const w = m.games.map((g) => g.win);
    if (w.filter(Boolean).length < (m.p1Score || 0) + (m.p2Score || 0)) {
      // Skor belli ama sıra belli değil: ilk iki maçı farklı kişiler almıştır.
      if (i === 2) w[2] = side; else { w[i] = side; w[1 - i] = 3 - side; }
      setWins(m, w);
      if (w[2]) setScore(m, w[2] === 1 ? 2 : 1, w[2] === 1 ? 1 : 2);
      return true;
    }
    if (w.slice(0, i).includes(0)) { toast(`Önce ${w.indexOf(0) + 1}. maçın kazananını seç.`); return false; }
    const off = w[i] === side;
    w[i] = off ? 0 : side;
    const n = [0, 0, 0];
    w.forEach((x, k) => {
      if (n[1] === 2 || n[2] === 2 || (off && k > i)) w[k] = 0;
      else if (x) n[x] += 1;
    });
    setWins(m, w);
    if (n[1] + n[2]) setScore(m, n[1], n[2]); else { setScore(m, null, null); }
    return true;
  }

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
      const live = isLive(m);
      const res = (r) => `<button type="button" class="pick" data-res="${r}" aria-pressed="${Boolean(m.winnerId) && r === `${m.p1Score}-${m.p2Score}`}" aria-label="${esc(a.name)} ${r} ${esc(b.name)}">${r}</button>`;
      const won = (p, i) => `<button type="button" class="btn btn-main" data-game="${i}">Bu oyunu ${esc(p.name)} aldı</button>`;
      const game = (g, i) => {
        const win = (p, side) => `<button type="button" class="pick" data-win="${side}" aria-pressed="${g.win === side}">${esc(p.name)}</button>`;
        const champ = (f, p) => `<label class="field"><span>${esc(p.name)} şampiyonu</span><input type="text" class="input" data-game-field="${f}" value="${esc(g[f])}" list="championList" maxlength="24" /></label>`;
        return `<fieldset class="game" data-i="${i}"><legend>${i + 1}. maç sonucu</legend>
          <div class="game-win"><span>Kazanan</span>${win(a, 1)}${win(b, 2)}</div>
          <div class="am-extra">${champ('p1Champ', a)}${champ('p2Champ', b)}
            <label class="field"><span>Kazanma şekli</span><select class="input" data-game-field="method">${METHODS.map((x) => `<option value="${x}" ${x === g.method ? 'selected' : ''}>${x || 'Belirtilmedi'}</option>`).join('')}</select></label>
          </div></fieldset>`;
      };
      const third = m.games[2].win || m.games[2].p1Champ || m.games[2].p2Champ || (m.p1Score || 0) + (m.p2Score || 0) >= 2 && m.p1Score && m.p2Score;
      const head = m.round === week ? '' : weekHead(m.round);
      week = m.round;
      return `${head}<div class="am" data-id="${esc(m.id)}">
        <p class="am-status ${m.winnerId ? 'done' : live ? 'on' : ''}">${statusText(m)}</p>
        ${live ? `<div class="am-live">${won(a, 1)}${won(b, 2)}${m.p1Score || m.p2Score ? '<button type="button" class="btn btn-quiet" data-act="back">Skoru sıfırla</button>' : ''}</div>` : ''}
        <div class="am-pick"><b>${esc(a.name)}</b>${RESULTS.map(res).join('')}<b>${esc(b.name)}</b></div>
        <div class="am-when">
          <label class="field"><span>Hafta</span><input type="number" min="1" class="input" data-field="round" value="${m.round}" /></label>
          <label class="field"><span>Tarih ve saat</span><input type="datetime-local" class="input" data-field="date" value="${esc(m.date)}" /></label>
        </div>
        <details ${open.has(m.id) || live ? 'open' : ''}><summary>Maç maç sonuç, şampiyon ve kazanma şekli</summary>
          ${m.games.slice(0, third ? 3 : 2).map(game).join('')}
        </details>
        <div class="am-foot">
          ${m.winnerId ? '' : `<button type="button" class="btn ${live ? 'btn-quiet' : 'btn-main'}" data-act="start">${live ? 'Başlatmayı geri al' : 'Maçı başlat'}</button>`}
          <button type="button" class="btn btn-quiet" data-act="card">Paylaşım kartı</button>
          ${m.winnerId ? '' : `<button type="button" class="btn btn-quiet" data-act="feature" aria-pressed="${state.settings.featuredId === m.id}">${state.settings.featuredId === m.id ? "Banner'da" : "Banner'a koy"}</button>`}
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

  function renderSeasonNotice() {
    const end = seasonEnd();
    const over = state.settings.seasonOver;
    $('seasonNotice').hidden = !end;
    if (!end) return;
    const c = end.champion;
    $('seasonNotice').innerHTML = !c
      ? `<div><h3>Bütün maçlar bitti, zirvede eşitlik var</h3><p>${end.tied.map((r) => esc(r.p.name)).join(' ve ')} her şeyde eşit. "Maç ekle" bölümünden aralarına bir maç ekle, sonra sezon bitişini yayınlayabilirsin.</p></div>`
      : over
        ? `<div><h3>Sezon bitişi yayında</h3><p>Şampiyon ${esc(c.p.name)}, siteye giren herkes görüyor. Yeni sezona Ayarlar bölümünden geçebilirsin.</p></div><button type="button" class="btn btn-quiet" data-over="0">Yayından kaldır</button>`
        : `<div><h3>Sezon bitti</h3><p>Birinci ${esc(c.p.name)}, ${c.points} puan, averaj ${signed(c.diff)}. Sen yayınlayana kadar sitede şampiyon açıklanmaz.</p></div><button type="button" class="btn btn-main" data-over="1">Sezon bitişini yayınla</button>`;
  }

  function renderSoundAdmin() {
    const { pack, own } = state.settings.sounds;
    const packs = Object.entries(SES.PACKS);
    if (!$('packPick').children.length) {
      $('packPick').innerHTML = packs.map(([id, p]) => `<button type="button" data-pack="${id}"><b>${p.name}</b><small>${p.about}</small></button>`).join('');
      $('soundList').innerHTML = Object.entries(SES.EVENTS).map(([k, label]) => `<li><label for="snd-${k}">${label}</label>
        <select class="input" id="snd-${k}" data-sound="${k}"><option value="">Pakettekini kullan</option>${SES.choices(k).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select>
        <button type="button" class="btn btn-quiet" data-listen="${k}" aria-label="${label} sesini dinle">Dinle</button></li>`).join('');
    }
    $('packPick').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.pack === pack));
    $('soundList').querySelectorAll('select').forEach((x) => { x.value = own[x.dataset.sound] || ''; });
    const n = Object.keys(own).length;
    $('ownCount').textContent = n ? `${n} ses ayrıca seçildi` : '';
    $('ownClear').hidden = !n;
  }

  const ARROW = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>';
  function renderAdmin() {
    renderSoundAdmin();
    renderSeasonNotice();
    renderAdminMatches();
    renderAdminPoints();
    $('adminPlayerCount').textContent = `${state.players.length} oyuncu`;
    $('adminPlayers').innerHTML = state.players.map((p, i, all) => `
      <div class="ap" data-id="${esc(p.id)}"><span class="ap-no">${i + 1}</span>${avatar(p)}<div><b>${esc(p.name)}</b><small>${esc([p.main, p.riotId].filter(Boolean).join(', '))}</small></div>
        <span class="ap-move"><button type="button" class="btn btn-quiet" data-act="up" aria-label="${esc(p.name)} yukarı" title="Yukarı al" ${i ? '' : 'disabled'}>${ARROW}</button><button type="button" class="btn btn-quiet" data-act="down" aria-label="${esc(p.name)} aşağı" title="Aşağı al" ${i < all.length - 1 ? '' : 'disabled'}>${ARROW}</button></span>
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
    $('evPlayer').innerHTML = `<option value="">Kimse (görselsiz)</option>${opts}`;
    $('evPlayer').value = player(s.event.playerId) ? s.event.playerId : '';
    $('evTitle').value = s.event.title;
    $('evText').value = s.event.text;
    $('evLink').value = s.event.link;
    $('eventState').textContent = s.event.title ? 'Şu an yayında' : 'Şu an sitede görünmüyor';
    $('eventClearBtn').hidden = !s.event.title;
    $('nextSeason').value = s.season.replace(/\d+(?!.*\d)/, (n) => Number(n) + 1);
    $('adminSeasons').innerHTML = state.archive.map((a) => `<div class="ap" data-id="${esc(a.id)}"><div><b>${esc(a.season)}</b><small>Şampiyon ${esc(a.table[0].name)}</small></div><button type="button" class="btn btn-danger">Arşivden sil</button></div>`).join('');
    $('lookPick').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.look === s.look));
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
      else { await pull(); setStatus(DEMO ? 'Tanıtım modu: istediğini dene, gerçek lig etkilenmez.' : 'Yaptığın her değişiklik anında kaydedilir ve herkese görünür.'); }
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

  async function startMatch(m) {
    if (isLive(m)) {
      if (!confirm('Maç başlamamış sayılsın mı? Girilen canlı skor da silinir.')) return;
      m.startedAt = 0;
      setScore(m, null, null);
      setWins(m, [0, 0, 0]);
      commit('Maç başlatması geri alındı.');
      return;
    }
    if (!confirm(`${player(m.p1Id).name} - ${player(m.p2Id).name} maçı başlasın mı? Sitesi açık olan herkeste tanıtım oynar.`)) return;
    m.startedAt = Date.now();
    setScore(m, null, null);
    setWins(m, [0, 0, 0]);
    save();
    renderSite();
    renderAdmin();
    if (!(await saving)) return; // kaydedilemedi, panelde "Tekrar dene" görünür
    $('adminDialog').close();
    announce(state.matches.find((x) => x.id === m.id) || m);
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
    const [name, arg, arg2] = (location.hash.replace(/^#\/?/, '') || 'ana').split('/');
    const page = $(`page-${name}`) || $('page-ana');
    profileId = '';
    if (name !== 'oyuncu') applyTheme(null);
    if ($('vsDialog').open) $('vsDialog').close();
    penClear();
    if (name === 'oyuncu') {
      try { profileId = decodeURIComponent(arg || ''); } catch { /* bozuk adres: bulunamadı yazar */ }
      const rows = table();
      renderProfile(rows, allBadges(rows));
    }
    document.querySelectorAll('.page').forEach((p) => { p.hidden = p !== page; p.classList.remove('enter'); });
    void page.offsetWidth;
    page.classList.add('enter');
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => page.classList.remove('enter'), 1800);
    if (name === 'karsilastir') {
      if (arg) try { duo = [decodeURIComponent(arg), decodeURIComponent(arg2 || '')]; } catch { /* bozuk adres: ilk iki oyuncu */ }
      const rows = table();
      renderDuo(rows, allBadges(rows));
    }
    let label = '';
    document.querySelectorAll('.nav a').forEach((a) => {
      const on = `page-${a.dataset.route}` === page.id || (['oyuncu', 'karsilastir'].includes(name) && a.dataset.route === 'oyuncular');
      if (on) { a.setAttribute('aria-current', 'page'); label = a.textContent; a.parentElement.scrollLeft = a.offsetLeft - a.parentElement.offsetLeft - 60; } else a.removeAttribute('aria-current');
    });
    if (name === 'oyuncu' && player(profileId)) play('player', player(profileId));
    if (name === 'oyuncu') label = player(profileId)?.name || 'Oyuncu bulunamadı';
    if (name === 'karsilastir') label = 'Karşılaştır';
    document.title = page.id === 'page-ana' ? `${state.settings.title} | LoL 1v1` : `${label} | ${state.settings.title}`;
    window.scrollTo(0, 0);
    slideTables();
  }

  // Açık duran sayfada yeni gelen değişikliği gösterir: maç başlangıcı, canlı skor, sonuç ya da şampiyon.
  const snapshot = () => ({ over: Boolean(publicEnd()), before: new Map(pending().map((m) => [m.id, { ...m }])) });
  function react({ over, before }) {
    const fresh = state.matches.filter((m) => m.winnerId && before.has(m.id));
    const started = state.matches.find((m) => isLive(m) && before.has(m.id) && before.get(m.id).startedAt !== m.startedAt);
    const scored = state.matches.find((m) => isLive(m) && before.get(m.id)?.startedAt === m.startedAt && liveScore(before.get(m.id)) !== liveScore(m));
    if (started) { announce(started); return; }
    if (!over && !offline && publicEnd()) { celebrate(); return; }
    if (fresh.length === 1 && fresh[0].startedAt) { showWinner(fresh[0]); return; }
    if (fresh.length) {
      play('result');
      toast(fresh.length > 1 ? `${fresh.length} yeni sonuç geldi.` : `Yeni sonuç: ${player(fresh[0].winnerId).name} kazandı.`);
    } else if (scored) {
      toast(`Canlı skor: ${player(scored.p1Id).name} ${liveScore(scored)} ${player(scored.p2Id).name}`);
      sweep(scored);
    }
    autoShow();
  }

  /* ---------- Tanıtım modu ---------- */
  function demoReset() {
    state = normalize(window.demoLeague());
    save();
    renderSite();
    if ($('adminDialog').open) { resetPlayerForm(); renderAdmin(); }
  }
  // Ziyaretçinin ekranında ne oluyorsa aynısı oynar.
  function demoChange(change) {
    const was = snapshot();
    change();
    save();
    renderSite();
    react(was);
  }
  // Oyunları sırayla kimin aldığını yazar: '121' ilk ve son oyunu soldaki aldı demek.
  function demoGames(m, wins) {
    const [a, b] = [player(m.p1Id).main, player(m.p2Id).main];
    m.games = [0, 1, 2].map((i) => (wins[i] ? { win: Number(wins[i]), p1Champ: a, p2Champ: b, method: METHODS[i + 1] } : { win: 0, p1Champ: '', p2Champ: '', method: '' }));
    const won = (side) => wins.split(side).length - 1;
    if (wins) setScore(m, won('1'), won('2')); else setScore(m, null, null);
    derive(m);
  }
  const go = (hash) => { if ((location.hash || '#/') === hash) route(); else location.hash = hash; };
  function demoNext() {
    const m = featured();
    if (!m) toast('Oynanacak maç kalmadı. "Baştan başlat" ile sezonun ortasına dön.');
    return m;
  }
  function demoStart() {
    const m = demoNext();
    if (!m) return;
    if (isLive(m)) playMatch(m); else demoChange(() => { m.startedAt = Date.now(); });
  }
  function demoScore(wins) {
    const m = demoNext();
    if (!m) return;
    if (!isLive(m)) { m.startedAt = Date.now(); firstLook(m); }
    demoGames(m, wins.slice(0, -1));
    demoChange(() => demoGames(m, wins));
  }
  function demoCountdown() {
    const m = demoNext();
    if (!m) return;
    m.startedAt = 0;
    demoGames(m, '');
    const d = new Date(Date.now() + 13e3);
    m.date = `${toLocal(d)}:${pad(d.getSeconds())}`;
    state.settings.featuredId = m.id;
    save();
    renderSite();
  }
  function demoSeasonEnd() {
    if (publicEnd()?.champion) { playChampion(); return; }
    const top = table()[0].p.id;
    demoChange(() => {
      pending().forEach((m) => demoGames(m, m.p1Id === top ? '11' : m.p2Id === top ? '22' : '121'));
      state.settings.seasonOver = true;
    });
    if (!publicEnd()) toast('Zirvede eşitlik var. "Baştan başlat" deyip tekrar dene.');
  }
  function demoLook(look) { state.settings.look = look; save(); renderSite(); }

  // [başlık, [[ad, açıklama, sayfa, iş]]]
  const DEMO_STEPS = [
    ['Maç günü', [
      ['Oyuncu tanıtımı', 'Lig başlamadan siteye girene oynar', '', playIntro],
      ['VS ekranı', 'Fikstürde skora dokununca açılır', '', () => openVs(featured() || finished()[0])],
      ['Son 10 saniye', 'Geri sayım, tik tak ve gong', '#/', demoCountdown],
      ['Maç başlıyor', 'Moderatör başlatınca herkeste oynar', '#/', demoStart],
      ['Maç sayısı', 'Skor 1 - 0 olur, uyarı bandı geçer', '#/', () => demoScore('1')],
      ['Son oyun', 'Skor 1 - 1 olur, her şey son oyuna kalır', '#/', () => demoScore('12')],
      ['Kazanan ekranı', 'Maç 2 - 1 biter, tablo değişir', '#/', () => demoScore('121')],
      ['Şampiyon kutlaması', 'Kalan maçlar biter, sezon yayınlanır', '#/', demoSeasonEnd],
    ]],
    ['Sayfalar', [
      ['Haftanın olayı', 'Moderatörün yazdığı haber', '#/', () => setTimeout(() => $('event').scrollIntoView({ block: 'center' }), 100)],
      ['Fikstür', 'Biten maça dokun, oyun oyun açılır', '#/fikstur'],
      ['Puan durumu', 'Averajın hangi maçtan geldiği altında', '#/puan-durumu'],
      ['Oyuncu analizi', 'Form, rozetler, kendi rengi ve melodisi', '#/oyuncu/ornek5'],
      ['Karşılaştırma', 'İki oyuncu yan yana', '#/karsilastir/ornek0/ornek3'],
      ['İstatistikler', 'Ligin rekorları', '#/istatistikler'],
      ['Eski sezonlar', 'Geçmiş şampiyonlar', '#/sezonlar'],
      ['Paylaşım kartı', 'WhatsApp için hazır görsel', '', () => { const m = finished()[0] || featured(); if (m) openCard(m); }],
      ['Kadro görseli', 'Bütün oyuncular tek karede', '', openLineup],
    ]],
    ['Moderatör ve görünüm', [
      ['Moderatör paneli', 'Skor, fikstür, oyuncular, sesler', '', openAdmin],
      ['Analiz kalemi', 'Ekranın üstüne çizim yapar', '#/', () => setTimeout(() => $('penOpen').click(), 100)],
      ['Yeşil yılbaşı', 'Site teması', '#/', () => demoLook('yilbasi')],
      ['Kırmızı yılbaşı', 'Site teması', '#/', () => demoLook('kirmizi')],
      ['Varsayılan tema', 'Temayı geri alır', '#/', () => demoLook('')],
    ]],
  ];
  const demoUrl = () => `${location.origin}${location.pathname}?tanitim`;
  function bindDemo() {
    $('demoOpen').addEventListener('click', () => { store.tabDel(DEMO_KEY); location.href = demoUrl(); });
    $('demoCopy').addEventListener('click', () => {
      navigator.clipboard.writeText(demoUrl()).then(() => toast('Tanıtım linki kopyalandı.'), () => toast(demoUrl()));
    });
    if (!DEMO) return;
    const leave = () => { store.tabDel(DEMO_KEY); location.href = location.pathname; };
    const restart = () => {
      document.querySelectorAll('dialog[open]').forEach((d) => d.close());
      demoReset();
      go('#/');
      toast('Örnek lig sezonun ortasına döndü.');
    };
    $('demoBar').hidden = false;
    $('demoOff').hidden = true;
    $('demoOn').hidden = false;
    $('logoutBtn').hidden = true;
    ['demoExit', 'demoExit2'].forEach((id) => $(id).addEventListener('click', leave));
    ['demoRestart', 'demoRestart2'].forEach((id) => $(id).addEventListener('click', restart));
    $('demoShow').addEventListener('click', () => $('demoDialog').showModal());
    $('demoSteps').innerHTML = DEMO_STEPS.map(([title, steps], i) => `<section><h3>${title}</h3><div class="pack-pick">${steps.map(([name, about], k) => `<button type="button" data-step="${i}-${k}"><b>${name}</b><small>${about}</small></button>`).join('')}</div></section>`).join('');
    $('demoSteps').addEventListener('click', (e) => {
      const b = e.target.closest('[data-step]');
      if (!b) return;
      const [i, k] = b.dataset.step.split('-');
      const [, , hash, run] = DEMO_STEPS[i][1][k];
      $('demoDialog').close();
      if (hash) go(hash);
      run?.();
    });
  }

  function bind() {
    window.addEventListener('hashchange', route);
    // Açık duran sayfalar da yeni sonuçları görsün.
    const sync = async () => {
      if (document.hidden || dirty || saving) return;
      try {
        const was = snapshot();
        if (await pull()) {
          renderSite();
          if ($('adminDialog').open) renderAdmin();
          else react(was);
        }
      } catch { /* bir sonraki denemede alınır */ }
    };
    // Maç saati yaklaşınca ve maç sürerken daha sık bakılır, başlangıç ve skor hemen görünsün.
    const nextSync = () => {
      const m = featured();
      const left = m ? time(m) - Date.now() : NaN;
      const soon = m && (isLive(m) || (left < 10 * 6e4 && left > -3 * 36e5));
      setTimeout(async () => { await sync(); nextSync(); }, soon ? 3000 : 10000);
    };
    nextSync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('beforeunload', (e) => { if (dirty || saving) e.preventDefault(); });
    setInterval(() => { tick(); countdownSound(); }, 1000);

    document.querySelector('.filters .segmented').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      filter = b.dataset.filter;
      document.querySelectorAll('.filters .segmented button').forEach((x) => x.setAttribute('aria-pressed', x === b));
      renderFixtures();
    });
    $('playerFilter').addEventListener('change', (e) => { playerFilter = e.target.value; renderFixtures(); });

    $('banner').addEventListener('click', (e) => { if (e.target.closest('#playIntroBtn')) playIntro(); if (e.target.closest('#playChampBtn')) playChampion(); if (e.target.closest('#playMatchBtn')) playMatch(featured()); });
    window.addEventListener('scroll', slideTables, { passive: true });
    document.querySelectorAll('dialog').forEach((d) => d.addEventListener('close', slideTables));
    $('intro').addEventListener('click', (e) => { if (e.target.closest('a')) $('intro').close(); });
    document.addEventListener('click', (e) => { if (e.target.closest('[data-lineup]')) openLineup(); });
    document.querySelector('main').addEventListener('click', (e) => {
      const box = e.target.closest('a') ? null : e.target.closest('[data-vs]');
      if (box?.matches('.has-games') && !e.target.closest('.mid')) {
        const on = box.classList.toggle('open');
        if (on) openRows.add(box.dataset.vs); else openRows.delete(box.dataset.vs);
        return;
      }
      if (box) openVs(state.matches.find((m) => m.id === box.dataset.vs));
    });
    $('vsDialog').addEventListener('click', (e) => { if (e.target.closest('a')) $('vsDialog').close(); });
    $('vsDialog').addEventListener('close', () => {
      vsRun++;
      penClose();
      document.body.append($('pen'));
      $('vsStage').innerHTML = '';
    });
    bindPen();
    bindDemo();
    renderSound();
    $('soundBtn').addEventListener('click', () => {
      soundOn = !soundOn;
      store.set(SOUND_KEY, soundOn ? '1' : '0');
      renderSound();
      play('on');
    });
    $('introClose').addEventListener('click', () => $('intro').close());
    $('intro').addEventListener('close', () => {
      showRun++;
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
      syncPen();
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

    ['duoA', 'duoB'].forEach((id, i) => $(id).addEventListener('change', (e) => {
      duo[i] = e.target.value;
      history.replaceState(null, '', `#/karsilastir/${duo.map(encodeURIComponent).join('/')}`);
      const rows = table();
      renderDuo(rows, allBadges(rows));
    }));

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
      const wasLive = isLive(m);
      const was = liveScore(m);
      const saved = async () => {
        commit(m.winnerId ? `${player(m.winnerId).name} maçı ${Math.max(m.p1Score, m.p2Score)}-${Math.min(m.p1Score, m.p2Score)} kazandı.` : `Skor ${liveScore(m)}.`);
        if (!wasLive || was === liveScore(m)) return;
        if (!m.winnerId) { sweep(m); return; }
        if (!(await saving)) return;
        $('adminDialog').close();
        await showWinner(m);
        if (seasonEnd()) toast('Bütün maçlar bitti. Sezon bitişini moderatör panelinden yayınlayabilirsin.');
      };
      if (b.dataset.res) {
        if (b.getAttribute('aria-pressed') === 'true') {
          setScore(m, null, null);
          setWins(m, [0, 0, 0]);
          m.startedAt = 0;
          commit('Sonuç geri alındı.');
        } else {
          const [x, y] = b.dataset.res.split('-').map(Number);
          setScore(m, x, y);
          setWins(m, winsFor(x, y));
          saved();
        }
      } else if (b.dataset.win) {
        if (pickGame(m, Number(b.closest('.game').dataset.i), Number(b.dataset.win))) saved();
      } else if (b.dataset.game) {
        const next = m.games[(m.p1Score || 0) + (m.p2Score || 0)];
        if (next) next.win = Number(b.dataset.game);
        setScore(m, (m.p1Score || 0) + (b.dataset.game === '1' ? 1 : 0), (m.p2Score || 0) + (b.dataset.game === '2' ? 1 : 0));
        saved();
      } else if (b.dataset.act === 'back') {
        setScore(m, null, null);
        setWins(m, [0, 0, 0]);
        commit('Skor 0 - 0 oldu.');
      } else if (b.dataset.act === 'start') {
        startMatch(m);
      } else if (b.dataset.act === 'card') {
        openCard(m);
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
      const { field: f, gameField } = e.target.dataset;
      if (!m || !(f || gameField)) return;
      const val = e.target.value.trim();
      if (gameField) {
        m.games[Number(e.target.closest('.game').dataset.i)][gameField] = val;
        derive(m);
      } else      if (f === 'round') {
        m.round = Math.max(1, Math.floor(num(val, 1)));
        e.target.value = m.round;
      } else m[f] = val;
      save();
      renderSite();
      renderAdminPoints();
      renderSeasonNotice();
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
      const data = { name: $('pName').value.trim(), riotId: $('pRiotId').value.trim(), main: $('pMain').value.trim(), tagline: $('pTagline').value.trim(), theme: $('pThemeAuto').checked ? '' : $('pTheme').value };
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
      if (act === 'up' || act === 'down') {
        const at = state.players.indexOf(p);
        const to = at + (act === 'up' ? -1 : 1);
        if (!state.players[to]) return;
        state.players.splice(at, 1);
        state.players.splice(to, 0, p);
        commit();
        // Liste yeniden çizildi: peş peşe basılabilsin diye odak aynı oyuncuda kalır.
        const row = [...$('adminPlayers').children][to];
        (row.querySelector(`[data-act="${act}"]:not(:disabled)`) || row.querySelector('[data-act]:not(:disabled)')).focus();
        return;
      }
      if (act === 'edit') {
        $('editPlayerId').value = p.id;
        $('pName').value = p.name;
        $('pRiotId').value = p.riotId;
        $('pMain').value = p.main;
        $('pTagline').value = p.tagline;
        $('pThemeAuto').checked = !p.theme;
        $('pTheme').value = p.theme || p.color;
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

    /* Haftanın olayı */
    $('eventForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const title = $('evTitle').value.trim();
      if (!title) { toast('Önce bir başlık yaz.'); return; }
      const link = $('evLink').value.trim();
      if (link && !/^https?:\/\//i.test(link)) { toast('Klip linki https:// ile başlamalı.'); return; }
      state.settings.event = { title, text: $('evText').value.trim(), playerId: $('evPlayer').value, link };
      commit('Haftanın olayı güncellendi.');
    });
    $('eventClearBtn').addEventListener('click', () => {
      if (!confirm('Haftanın olayı silinip siteden kaldırılsın mı?')) return;
      state.settings.event = { title: '', text: '', playerId: '', link: '' };
      commit('Haftanın olayı kaldırıldı.');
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
    $('archiveForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const rows = table();
      const left = pending().length;
      if (!state.matches.some((m) => m.winnerId)) { toast('Arşivlenecek sonuç yok.'); return; }
      if (rows.some((r) => r.tiedTop)) { toast('Zirvede eşitlik var. Önce ek maç ekleyip sonucunu gir.'); return; }
      const champ = rows[0].p;
      if (!confirm(`${left ? `DİKKAT: ${left} maç henüz oynanmadı ve silinecek.\n\n` : ''}${state.settings.season} şampiyonu ${champ.name} olarak arşivlensin, fikstür ve puanlar sıfırlansın mı?`)) return;
      state.archive.push({
        id: uid('s'),
        season: state.settings.season || 'Sezon',
        endedAt: Date.now(),
        championId: champ.id,
        table: rows.map((r) => ({ name: r.p.name, main: r.p.main, color: r.p.color, points: r.points, wins: r.wins, losses: r.losses })),
        matches: finished().reverse().map((m) => ({ round: m.round, a: player(m.p1Id).name, b: player(m.p2Id).name, s1: m.p1Score, s2: m.p2Score, win: m.winnerId === m.p1Id ? 1 : 2, method: m.method })),
      });
      state.matches = [];
      state.settings.featuredId = '';
      state.settings.season = $('nextSeason').value.trim();
      clearAdjust();
      commit('Sezon arşivlendi, yeni sezon hazır.');
    });
    $('adminSeasons').addEventListener('click', (e) => {
      const id = e.target.closest('button') && e.target.closest('.ap').dataset.id;
      const a = state.archive.find((x) => x.id === id);
      if (!a || !confirm(`${a.season} arşivden silinsin mi? Bu geri alınamaz.`)) return;
      state.archive = state.archive.filter((x) => x !== a);
      commit('Sezon arşivden silindi.');
    });
    $('seasonNotice').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-over]');
      if (!b) return;
      const on = b.dataset.over === '1';
      if (on && !confirm(`Şampiyon ${seasonEnd().champion.p.name} olarak herkese açıklansın mı? Sitesi açık olan herkeste kutlama oynar.`)) return;
      state.settings.seasonOver = on;
      commit(on ? 'Sezon bitişi yayınlandı.' : 'Sezon bitişi yayından kaldırıldı.');
      if (!on || !(await saving)) return;
      $('adminDialog').close();
      celebrate();
    });
    $('packPick').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pack]');
      if (!b) return;
      const { sounds } = state.settings;
      listen('vs', b.dataset.pack);
      if (b.dataset.pack === sounds.pack) return;
      sounds.pack = b.dataset.pack;
      commit(`${SES.PACKS[sounds.pack].name} ses paketi yayında.`);
    });
    $('soundList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-listen]');
      if (b) listen(b.dataset.listen, packOf(b.dataset.listen));
    });
    $('soundList').addEventListener('change', (e) => {
      const k = e.target.dataset.sound;
      if (e.target.value) state.settings.sounds.own[k] = e.target.value; else delete state.settings.sounds.own[k];
      // Kayıttaki sıra sabit kalsın, yoksa veri değişmiş sanılır.
      state = normalize(state);
      listen(k, packOf(k));
      commit(`${SES.EVENTS[k]} sesi değişti.`);
    });
    $('ownClear').addEventListener('click', () => {
      state.settings.sounds.own = {};
      commit('Bütün sesler pakete döndü.');
    });
    $('lookPick').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.dataset.look === state.settings.look) return;
      state.settings.look = b.dataset.look;
      commit(`${b.textContent.trim()} teması yayında.`);
    });
    $('resetScoresBtn').addEventListener('click', () => {
      if (!confirm('Bütün sonuçlar ve elle düzeltmeler silinsin mi? Fikstür kalır.')) return;
      state.matches.forEach((m) => Object.assign(m, { winnerId: null, startedAt: 0, p1Score: null, p2Score: null, method: '', p1Champ: '', p2Champ: '', games: readGames({ games: [] }) }));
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
      Object.assign(document.createElement('a'), { href: url, download: DEMO ? 'analiz-masasi-tanitim.json' : 'analiz-masasi-yedek.json' }).click();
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
    $('loading').remove();
    renderSite();
    route();
    bind();
    autoShow(true);
  })();
})();
