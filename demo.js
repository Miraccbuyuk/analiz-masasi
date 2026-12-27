// Tanıtım modunun örnek ligi: 8 oyuncu, 7 haftalık fikstürün ortası. Tarihler açıldığı güne göre hesaplanır.
// Gerçek ligle ilgisi yoktur ve veritabanına hiç yazılmaz.
window.demoLeague = () => {
  'use strict';
  const pad = (n) => String(n).padStart(2, '0');
  const at = (days, hour) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(hour)}:00`;
  };

  // [ad, renk, laf, sevdiği kazanma şekli, şampiyonları (ilki ana şampiyon)]
  const CAST = [
    ['Kaptan', '#c8aa6e', 'Gemi benim, kural benim', 'İlk Kan', ['Gangplank', 'Yasuo', 'Renekton']],
    ['Gölge', '#f27c7c', 'Gördüğünde çok geçti', 'İlk Kan', ['Zed', 'Talon']],
    ['Ayaz', '#7ba9f5', 'Sakin ol, üşürsün', '100 Minyon', ['Ashe', 'Lissandra', 'Anivia']],
    ['Kıvılcım', '#f59a55', 'Ayıcığım nerede?', 'İlk Kule', ['Annie', 'Brand']],
    ['Dede', '#a78bfa', 'Bizim zamanımızda böyle değildi', '100 Minyon', ['Zilean', 'Veigar']],
    ['Pusucu', '#5bcb99', 'O çalıya girme', 'İlk Kule', ['Teemo', 'Shaco', 'Talon']],
    ['Demir', '#4fc9bd', 'Vur, kaçma', 'İlk Kan', ['Mordekaiser', 'Darius', 'Garen']],
    ['Çaylak', '#ee86b7', 'Bu tuş ne yapıyor?', '100 Minyon', ['Lux', 'Ezreal']],
  ];
  const id = (i) => `ornek${i}`;
  const players = CAST.map(([name, color, tagline, , [main]], i) => ({ id: id(i), name, color, tagline, main, riotId: `${name}#ÖRNEK`, theme: i === 1 ? '#c0392b' : '' }));

  // Hafta hafta [soldaki, sağdaki, oyunları sırayla kim aldı]; boş olanlar oynanmadı.
  const WEEKS = [
    [[0, 7, '11'], [1, 6, '121'], [2, 5, '11'], [3, 4, '211']],
    [[0, 6, '11'], [7, 5, '122'], [1, 4, '121'], [2, 3, '211']],
    [[0, 5, '122'], [6, 4, '211'], [7, 3, '22'], [1, 2, '121']],
    [[0, 4, '11'], [5, 3, '22'], [6, 2, '121'], [7, 1, '']], // son maç ertelendi
    [[0, 3, ''], [4, 2, ''], [5, 1, ''], [6, 7, '']],
    [[0, 2, ''], [3, 1, ''], [4, 7, ''], [5, 6, '']],
    [[0, 1, ''], [2, 7, ''], [3, 6, ''], [4, 5, '']],
  ];
  const METHODS = ['İlk Kan', '100 Minyon', 'İlk Kule'];
  const matches = WEEKS.flatMap((week, w) => week.map(([a, b, wins], k) => {
    const pick = (i, g) => CAST[i][4][(w + g) % CAST[i][4].length];
    const won = (side) => wins.split(side).length - 1;
    const [s1, s2] = [won('1'), won('2')];
    return {
      id: `ornekmac${w + 1}${k + 1}`,
      round: w + 1,
      p1Id: id(a),
      p2Id: id(b),
      p1Score: wins ? s1 : null,
      p2Score: wins ? s2 : null,
      winnerId: wins ? id(s1 > s2 ? a : b) : null,
      startedAt: 0,
      // Sıradaki hafta iki gün sonra başlar; ertelenen maç ondan sonraya kaldı.
      date: w === 3 && !wins ? at(5, 21) : at(2 + (w - 4) * 7 + (k > 1 ? 1 : 0), 21 + (k % 2)),
      games: [...wins].map((x, g) => {
        const fav = CAST[x === '1' ? a : b][3];
        return { win: Number(x), p1Champ: pick(a, g), p2Champ: pick(b, g), method: g === 2 ? METHODS[(w + k) % 3] : fav };
      }),
    };
  }));

  const old = (i, points, wins, losses) => ({ name: CAST[i][0], main: CAST[i][4][0], color: CAST[i][1], points, wins, losses });
  const oldMatch = (round, a, b, s1, s2, method) => ({ round, a: CAST[a][0], b: CAST[b][0], s1, s2, win: s1 > s2 ? 1 : 2, method });
  return {
    settings: {
      season: 'Sezon 2',
      featuredId: 'ornekmac51',
      event: { title: 'Pusucu lideri devirdi', text: 'Üçüncü haftada ilk oyunu kaybeden Pusucu, çalılardan çıkıp seriyi 2-1 çevirdi. Kaptan hâlâ o çalıya bakıyor.', playerId: id(5), link: '' },
    },
    players,
    matches,
    archive: [{
      id: 'orneksezon1',
      season: 'Sezon 1',
      endedAt: Date.now() - 60 * 864e5,
      championId: id(2),
      table: [old(2, 9, 3, 0), old(0, 6, 2, 1), old(3, 3, 1, 2), old(5, 0, 0, 3)],
      matches: [
        oldMatch(1, 2, 5, 2, 1, 'İlk Kan'), oldMatch(1, 0, 3, 2, 1, 'İlk Kan'),
        oldMatch(2, 2, 3, 2, 0, '100 Minyon'), oldMatch(2, 5, 0, 0, 2, 'İlk Kule'),
        oldMatch(3, 0, 2, 1, 2, '100 Minyon'), oldMatch(3, 3, 5, 2, 1, 'İlk Kule'),
      ],
    }],
  };
};
