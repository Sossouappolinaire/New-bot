const http = require('http'), fs = require('fs'), path = require('path');
const api = require('./api'), store = require('./store');
const tg = require('./telegram');
const EMO = ['0️⃣', '1️⃣', '2️⃣', '3️⃣'];
const MAX = 1440; // après le jeu 1440 vient le jeu 1
const wrap = n => ((n - 1 + MAX) % MAX) + 1;
const dist = (a, b) => (b - a + MAX) % MAX; // nombre de jeux de a vers b
let prev = 0; // dernier jeu compté, même après un nouveau sabot
let P = null; // prédiction en cours
const SUITS = ['❤️', '♦️', '♣️', '♠️'];
const zero = () => ({ '❤️': 0, '♦️': 0, '♣️': 0, '♠️': 0 });
let S, live = [], error = null, updated = null;
let abdallah = [];
async function suivreAbdallah() {
  try { const d = await store.abdallah(); if (d) abdallah = d.strategies; }
  catch (e) { console.error(e.message); }
  setTimeout(suivreAbdallah, 5000);
}

function reset(reason) {
  S = { out: zero(), absent: zero(), seen: new Set(), last: 0, seenSuits: 0, history: [],
        side: { player: zero(), banker: zero() }, tests: 0, hits: 0, base: 0, missed: 0, reason };
}
reset('Démarrage du serveur');

const remaining = () => SUITS.map(s => ({ suit: s, left: 78 - S.out[s] }));
// égalité en tête : pas de prédiction
const best = () => { const [a, b] = remaining().sort((x, y) => y.left - x.left); return a.left === b.left ? null : a.suit; };

function count(g) {
  const cards = [...g.playerSuits, ...g.bankerSuits];
  const total = SUITS.reduce((n, s) => n + S.out[s], 0);
  // nouveau sabot : numéros repartis à 1, ou sabot presque vide
  if (S.last && S.last < 100 && g.number > S.last + 700) return; // reste de la veille après minuit
  if (S.last && g.number < S.last - 100) reset('Nouveau sabot (automatique)');
  else if (total + cards.length > 260) { const last = S.last; reset('Nouveau sabot (automatique)'); S.last = last; }
  if (g.number <= S.last) return;
  if (S.last) S.missed += g.number - S.last - 1;
  verify(g);
  prev = g.number;
  cards.forEach(s => S.out[s]++);
  g.playerSuits.forEach(s => S.side.player[s]++);
  g.bankerSuits.forEach(s => S.side.banker[s]++);
  SUITS.forEach(s => S.absent[s] = g.playerSuits.includes(s) ? 0 : S.absent[s] + 1);
  S.seen.add(g.number); S.last = g.number;
  S.seenSuits += new Set(g.playerSuits).size;
}

const text = (p, result) => `⚜️ #${p.game} | ${p.suit} | ${result}`;

function close(result, hit, player) {
  tg.edit(P.msg, text(P, result));
  record(P, result, player);
  if (hit !== null) {
    S.tests++; if (hit) S.hits++;
    S.history.unshift({ game: P.game, suit: P.suit, hit, result, player });
    S.history.length = Math.min(S.history.length, 20);
  }
  P = null;
  remember(null);
}

function verify(g) {
  if (!P) return;
  const offset = dist(P.game, g.number);
  if (g.number < P.game && P.game - g.number < MAX - 10) return; // jeu antérieur à la prédiction
  // un jeu manqué dans la fenêtre : impossible de vérifier honnêtement
  if (offset > 3 || (offset > 0 && prev !== wrap(g.number - 1))) return close('⚠️ non vérifié', null);
  if (g.playerSuits.includes(P.suit)) close('✅' + EMO[offset], true, g.player);
  else if (offset === 3) close('❌', false, g.player);
}

// jamais de prédiction sur un jeu dont les cartes sont déjà visibles
function predict() {
  const suit = best();
  if (P || !S.last || !suit) return;
  const ahead = live.filter(g => g.dealing).map(g => dist(S.last, g.number)).filter(d => d < 100);
  P = { game: wrap(S.last + Math.max(0, ...ahead) + 1), suit, id: Date.now() };
  record(P, '⏳');
  P.msg = tg.send(text(P, '⏳'));
  const current = P;
  Promise.resolve(P.msg).then(msg => { if (P === current) remember({ id: P.id, game: P.game, suit: P.suit, at: Date.now(), msg }); });
}

let imported = false, imports = 0; // tout l'historique n'est relu qu'au démarrage
const done = g => g.finished && g.complete;

let restored = false;
const record = (p, result, player) => store.record(p, result, player).catch(e => console.error(e.message));
const remember = v => store.keep('pred', v).catch(e => console.error(e.message));

// après un redémarrage : token, canal et message ⏳ encore en attente
async function restore() {
  const d = await store.load();
  tg.restore(d.tg);
  if (d.pred && Date.now() - d.pred.at < 20 * 3600000) P = { ...d.pred, msg: Promise.resolve(d.pred.msg) };
  restored = true;
}

async function tick() {
  if (!restored) await restore().catch(e => console.error(e.message));
  let stored = [], direct = [], dbError = null, apiError = null;
  try { stored = await store.games(imported ? 10 : 1440); } catch (e) { dbError = e.message; }
  try { direct = await api.fetchGames(); } catch (e) { apiError = e.message; }
  // Supabase d'abord : il comble les jeux manqués pendant l'arrêt du site
  stored.filter(done).forEach(count);
  direct.filter(done).sort((a, b) => dist(S.last, a.number) - dist(S.last, b.number)).forEach(count);
  if (!imported && !dbError) { imported = true; imports = stored.filter(done).length; }
  live = direct.length ? direct : stored.slice(-6).reverse();
  if (restored && (imported || direct.length)) predict();
  error = apiError && !stored.length ? apiError : dbError;
  if (direct.length || stored.length) updated = Date.now();
  setTimeout(tick, 4000);
}
tick();
suivreAbdallah();

function state() {
  const rem = remaining(), total = rem.reduce((n, r) => n + r.left, 0);
  return { tie: S.seen.size > 0 && !best(), imports, side: S.side, error, updated, total, reason: S.reason, missed: S.missed, counted: S.seen.size,
    suits: rem.map(r => ({ ...r, p: 100 * r.left / total, absent: S.absent[r.suit] })),
    pred: P && { game: P.game, suit: P.suit }, tests: S.tests, hits: S.hits,
    random: S.seen.size ? 1 - Math.pow(1 - S.seenSuits / (4 * S.seen.size), 4) : 0, telegram: tg.status(), history: S.history, games: live.slice(0, 6), abdallah };
}

http.createServer((req, res) => {
  if (req.url === '/healthz') return res.end('ok');
  if (req.url === '/api/state') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(state())); }
  if (req.url === '/api/reset' && req.method === 'POST') {
    const last = S.last; reset('Remis à zéro à la main'); S.last = last; return res.end('ok');
  }
  if (req.url === '/api/telegram' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
    return req.on('end', async () => {
      try {
        const d = JSON.parse(body);
        await tg.save(d.token, d.chat);
        if (P) close('⚠️ annulée', null); // nouvelle prédiction, envoyée dans le canal
        res.end('Enregistré : message envoyé dans le canal');
      } catch (e) { res.statusCode = 400; res.end(e.message); }
    });
  }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
}).listen(process.env.PORT || 3000, '0.0.0.0', () => console.log('Site sur le port ' + (process.env.PORT || 3000)));
