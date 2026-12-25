// sabot-abdallah.js — Sabot + 2 stratégies indépendantes (Abdallah) : A Miroir, B Division.
// Même logique que la version Supabase (tv-kouame).
const SUITS = ['♦️', '❤️', '♣️', '♠️'];
const SEUIL = 0.25, PAUSE = 5, PAR_COSTUME = 78, COUPE = 260;

function carte(label) {
  const t = String(label || '').replace(/\uFE0F/g, '').replace('♥', '❤');
  const m = /^(10|[2-9AJQK])([♠❤♦♣])/.exec(t);
  return m ? { rang: m[1], suit: SUITS.find((s) => s.startsWith(m[2])) } : null;
}

function mains(game) {
  const j = (game.player || []).map(carte), b = (game.banker || []).map(carte);
  const ok = (h) => (h.length === 2 || h.length === 3) && h.every(Boolean);
  return ok(j) && ok(b) ? { j, b } : null;
}

function miroir({ j, b }) {
  const images = j.map((c) => ['J', 'Q', 'K'].includes(c.rang));
  if (images.some((x, i) => x && images[i + 1]) || !images.includes(true)) return null;
  const c = j[images.indexOf(true)].suit;
  if (b[0].suit === c) return b[1].suit;
  if (b[1].suit === c) return b[0].suit;
  return null;
}

function division({ b }) {
  const chiffre = (c) => /^\d+$/.test(c.rang);
  if (b.length !== 3 || !chiffre(b[0]) || !chiffre(b[2])) return null;
  return ['❤️', '♠️', '♣️', '♦️'][(Number(b[0].rang) + Number(b[2].rang)) % 4];
}

// Part de chaque costume restant dans le sabot, recompté depuis les jeux connus
function sabot(games, dernier) {
  let restant, sorties;
  const neuf = () => { restant = Object.fromEntries(SUITS.map((s) => [s, PAR_COSTUME])); sorties = 0; };
  neuf();
  const numeros = [...games.keys()].map(Number).filter((n) => n <= dernier).sort((a, b) => a - b);
  for (const n of numeros) {
    const g = games.get(n);
    const m = g && g.finished && mains(g);
    if (!m) continue;
    const cartes = [...m.j, ...m.b];
    if (sorties + cartes.length > COUPE) neuf();
    for (const c of cartes) restant[c.suit] -= 1;
    sorties += cartes.length;
  }
  const total = SUITS.reduce((t, s) => t + restant[s], 0);
  return { restant, parts: Object.fromEntries(SUITS.map((s) => [s, restant[s] / total])) };
}

function creer(key, name, regle, decalage, format) {
  return {
    key,
    name,
    about:
      (key === 'abdallahMiroir'
        ? "Carte image (J, Q, K) du JOUEUR sans deux images côte à côte : si son costume est sur l'une des 2 premières cartes du Banquier, on prédit le costume de l'autre."
        : 'Banquier à 3 cartes, 1re et 3e en chiffres : (somme) modulo 4 → 0 ❤️, 1 ♠️, 2 ♣️, 3 ♦️.') +
      ` Prédiction à +${decalage}, 2 rattrapages, costume à au moins 25 % du sabot, pause de ${PAUSE} jeux après un gain.`,
    defaults: { enabled: false, format, maxR: 2, b: 0, decalage, template: null, channels: [] },
    usesB: false,
    source: 'finished',
    detect(game, cfg, ctx) {
      if (!game || !game.finished) return null;
      const m = mains(game);
      if (!m) return null;
      const miennes = ((ctx && ctx.predictions) || []).filter((p) => p.strategy === key);
      if (miennes.some((p) => p.status === 'en attente')) return null;
      const suit = regle(m);
      if (!suit) return null;
      const offset = Math.max(1, Math.min(99, parseInt(cfg && cfg.decalage, 10) || decalage));
      const target = game.number + offset;
      const games = (ctx && ctx.games) || new Map();
      // pause après un gain (les gains d'une ancienne série de numéros sont ignorés)
      const enPause = miennes.some((p) => {
        if (p.status !== 'gagné') return false;
        const gain = Number(p.hitNumber ?? Number(p.target) + (Number(p.rattrapage) || 0));
        return gain <= game.number && target < gain + PAUSE + 1;
      });
      if (enPause) return null;
      const s = sabot(games, game.number);
      if (s.parts[suit] < SEUIL) return null;
      return {
        kind: 'suit',
        target,
        suit,
        label: suit,
        trigger: game.number,
        reason: `${name} sur #N${game.number} → ${suit} (${(s.parts[suit] * 100).toFixed(1)} % du sabot) sur #N${target}`,
        meta: { decalage: offset, restant: s.restant },
      };
    },
  };
}

module.exports = (format) => [
  creer('abdallahMiroir', 'Sabot A Miroir', miroir, 1, format),
  creer('abdallahDivision', 'Sabot B Division', division, 4, format),
];
