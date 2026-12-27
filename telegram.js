const store = require('./store');
// formats.js et predictor.js du site principal : à la racine, dans le dossier parent, ou absents
const duSite = nom => {
  for (const chemin of ['./' + nom, '../' + nom]) {
    try { return require(chemin); }
    catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || !e.message.includes(`'${chemin}'`)) throw e; }
  }
  return null;
};
const formats = duSite('formats'), predictor = duSite('predictor');
// le token du bot est celui du site ; seuls le canal et le format sont gardés dans la base du sabot
// le token saisi sur la page passe avant celui du site principal ou de Render
const siteToken = () => String(cfg.token || predictor?.state?.botToken || process.env.BOT_TOKEN || '');
// `chat` reste vide dans la base : c'est le site, et lui seul, qui envoie sur `canal`
let cfg = { canal: '', chat: '', format: 0, maxR: 3, suivi: null, victoire: null, vu: 0 };
// après une prédiction gagnée, on laisse passer 10 jeux avant de revérifier le sabot
const SAUT = 10, MAX = 1440;
const wrap = n => ((n - 1 + MAX) % MAX) + 1;
const dist = (a, b) => (b - a + MAX) % MAX;
const EMOS = ['0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];
const clampR = v => { const n = parseInt(v, 10); return n >= 0 && n <= 5 ? n : 3; };
const maxR = () => clampR(cfg.maxR);
let error = null, queue = Promise.resolve(), charge = false, aEcrire = false;
// une seule opération à la fois sur les réglages (relais et formulaire)
const enFile = f => { const r = queue.then(f); queue = r.catch(() => {}); return r; };

async function call(method, body, token = siteToken()) {
  if (!token) throw new Error('Aucun token : saisissez-le sur la page du sabot');
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  const d = await r.json();
  if (!d.ok) throw new Error(d.description || 'Erreur Telegram');
  return d.result;
}
const ready = () => !!(siteToken() && cfg.canal);
// les moteurs envoient en texte simple : on retire les balises de mise en forme (formats 6, 7, 54, 80…)
const plain = ({ text, parse_mode }) => {
  if (parse_mode === 'HTML') return text.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  if (parse_mode === 'Markdown') return text.replace(/[*_`]/g, '');
  return text;
};
// le moteur Supabase n'a pas les formats du site : on les prépare ici (987654 = numéro du jeu)
function templates(format, rattrapages) {
  if (!format || !formats) return null;
  const all = {};
  for (const suit of ['❤️', '♦️', '♣️', '♠️']) {
    const t = (status, rattrapage) => plain(formats.renderMessage(format, { gameNumber: 987654, suit, maxR: rattrapages, status, rattrapage }, null, { noAnimate: true }));
    all[suit] = { '⏳': t(null, -1), '❌': t('perdu', -1) };
    for (let r = 0; r <= 5; r++) all[suit]['✅' + r] = t('gagné', r);
  }
  return all;
}
async function save(chat, format, rattrapages, cle) {
  const token = String(cle || '').trim();
  if (!/^\d+:[\w-]{30,}$/.test(token)) throw new Error('Token du bot invalide : copiez celui donné par @BotFather');
  const canal = String(chat).trim();
  if (!canal) throw new Error('ID du canal obligatoire');
  const r = clampR(rattrapages), f = Number(format) || 0;
  // sans formats.js, seul le format déjà enregistré dans la base reste utilisable
  if (f && !formats && !(cfg.tpl && f === cfg.format && r === cfg.maxR)) throw new Error('Ce format nécessite formats.js : choisissez « Format d’origine »');
  await call('sendMessage', { chat_id: canal, text: '🔔 Bot Sabot en direct activé.\nLes prédictions seront envoyées dans ce canal (vérification jusqu’à +' + r + ').' }, token);
  return enFile(async () => {
    const next = { ...cfg, token, canal, chat: '', format: f, maxR: r, tpl: formats ? templates(f, r) : (f ? cfg.tpl : null), victoire: null, vu: 0 };
    await store.keep('token', token);
    await store.keep('tg', next);
    cfg = next; charge = true; error = null;
  });
}
function restore(saved) {
  charge = true;
  if (!saved) return;
  // ancien réglage : le canal était dans `chat`, on le déplace pour que la base n'envoie plus
  aEcrire = !!saved.chat;
  cfg = { ...cfg, ...saved, canal: saved.canal || saved.chat || '', chat: '', format: saved.format || 0, maxR: clampR(saved.maxR) };
}
function texte(p, resultat) {
  const k = resultat.startsWith('✅') ? '✅' + EMOS.findIndex(x => resultat.includes(x)) : resultat;
  const tpl = cfg.format && !/⚠️/.test(resultat) && cfg.tpl?.[p.suit]?.[k];
  return tpl ? tpl.split('987654').join(String(p.game)) : `⚜️ #${p.game} | ${p.suit} | ${resultat}`;
}
async function complet(p, resultat, chat) {
  const t = texte(p, resultat);
  return t.includes('{CANAL}') ? t.split('{CANAL}').join((await call('getChat', { chat_id: chat }))?.title || 'Canal') : t;
}
// résultat d'une prédiction que la base a terminée
function issue(p, etat, live) {
  const h = (etat?.S?.history || []).find(x => x.game === p.game && x.suit === p.suit);
  if (h) return { resultat: h.result, hit: h.hit };
  // historique effacé (nouveau sabot) : on relit le direct
  const g = live.find(x => dist(p.game, x.number) <= p.max && x.playerSuits.includes(p.suit));
  return g ? { resultat: '✅' + EMOS[dist(p.game, g.number)], hit: true } : { resultat: '⚠️ non vérifié', hit: null };
}
// la base prédit sans pause ; le site choisit ce qui part sur Telegram
const relayer = (d, live = []) => enFile(async () => {
  if (!charge) restore(d.tg);
  // sans token, on n'écrit rien : la base continue d'envoyer elle-même
  if (!siteToken()) { error = 'Token manquant : saisissez-le ci-dessous (la base continue d’envoyer elle-même)'; return; }
  const avant = JSON.stringify(cfg), now = Date.now(), p = d.pred;
  try {
    if (cfg.format && !cfg.tpl) cfg.tpl = templates(cfg.format, cfg.maxR);
    const s = cfg.suivi;
    if (s && (!p || p.id !== s.id)) {
      const { resultat, hit } = issue(s, d.etat, live);
      try { await call('editMessageText', { chat_id: s.chat, message_id: s.msg, text: await complet(s, resultat, s.chat) }); error = null; }
      catch (e) { error = e.message; }
      if (hit) cfg.victoire = { game: wrap(s.game + EMOS.findIndex(x => resultat.includes(x))), at: now };
      cfg.suivi = null;
    }
    if (!cfg.suivi && p && p.id !== cfg.vu && ready()) {
      const v = cfg.victoire && now - cfg.victoire.at < 3600000 ? cfg.victoire : null;
      const ecart = v ? dist(v.game, p.game) : 0;
      const enPause = !!v && !(ecart > SAUT && ecart < MAX / 2);
      // p.msg : déjà envoyée par la base ; trop vieille : le jeu est passé
      if (enPause || p.msg || now - p.at > 120000) cfg.vu = p.id;
      else {
        const sent = await call('sendMessage', { chat_id: cfg.canal, text: await complet(p, '⏳', cfg.canal) });
        cfg.suivi = { id: p.id, game: p.game, suit: p.suit, max: p.max ?? 3, chat: cfg.canal, msg: sent.message_id };
        cfg.vu = p.id; error = null;
      }
    }
  } catch (e) { error = e.message; }
  if (aEcrire || JSON.stringify(cfg) !== avant) {
    aEcrire = true;
    await store.keep('tg', cfg);
    aEcrire = false;
  }
});
// jeux restant à sauter avant le prochain envoi
function pause(dernier) {
  const v = cfg.victoire;
  if (!v || !dernier || Date.now() - v.at >= 3600000) return 0;
  const e = dist(v.game, dernier);
  return e >= MAX / 2 ? SAUT + MAX - e : Math.max(0, SAUT - e);
}
const oublier = () => enFile(async () => { cfg.victoire = null; if (charge && siteToken()) await store.keep('tg', cfg); });
module.exports = { maxR, save, relayer, pause, oublier, token: siteToken, status: () => ({ ready: ready(), error }) };
