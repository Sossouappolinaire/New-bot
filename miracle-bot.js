// miracle-bot.js — bouton « 🪄 Miracle bot » (v167) : panneau « Surveillance des canaux » de Fusion2 v7, repris à l'identique.
//
// Le module possède SON PROPRE token (de préférence un bot dédié créé avec BotFather) et lit lui-même les canaux avec
// getUpdates (channel_post + edited_channel_post), exactement comme le fichier Fusion2. Il ne dépend donc ni du bot principal
// du site, ni de ses droits, ni de sa lecture des messages.
//
// Règle (un cycle indépendant par canal source) :
//   waiting   — on attend une PERTE (❌) ou un ✅3️⃣ / ✅4️⃣ sur une prédiction du canal ;
//   armed     — la PROCHAINE nouvelle prédiction « ⚜️ #NUMÉRO | COSTUME | ⏳ » du canal est retransmise UNE seule fois dans le canal d'envoi ;
//   verifying — aucune autre prédiction de ce canal n'est retransmise avant le résultat de celle qui a été envoyée ;
//               les modifications du message source mettent à jour le MÊME message du canal d'envoi (jamais un second message).
// Dès qu'une perte / ✅3️⃣ / ✅4️⃣ arme le canal, une annonce « SOYEZ PRÊT ! » (avec l'écart maximal observé et un conseil différent à
// chaque fois) est envoyée dans le canal d'envoi ; elle est supprimée dès que la prédiction est envoyée.
// Sécurité : une réservation d'envoi non confirmée est marquée « Envoi à vérifier » et n'est JAMAIS renvoyée automatiquement.
// v171 : (1) enregistrer / tester / activer attendent la fin du contrôle en cours au lieu de répondre « Contrôle en cours » (409) ;
//        (2) les erreurs ne sont plus effacées toutes les 2 s ; (3) lecture plus tolérante des messages du canal + diagnostic par canal ;
//        (4) un canal bloqué en « vérification » est débloqué ; (5) « proposition intelligente » : le bot analyse les résultats observés et
//        PROPOSE une autre règle de déclenchement ; elle n'est appliquée qu'après validation de l'administrateur.
// Réglages préremplis : miracle-bot-config.cjs (token, canaux, activation automatique, textes), appliqués seulement si rien n'est enregistré.
'use strict';

const store = require('./store');
const db = require('./db');
const fmt = require('./formats');
let seed = {};
try { seed = require('./miracle-bot-config.cjs') || {}; } catch (_) { seed = {}; }

const DB_KEY = 'miracle_bot_state';
const STORE_KEY = 'miracleBot';
const STOP_RANKS = [3, 4];       // ✅3️⃣ / ✅4️⃣ : traités comme une perte (mode « pertes de suite »)
const DEFAULT_MAX_R = 4;         // rattrapages affichés dans le message (format ≥ 1)
const MAX_R_LIMIT = 9;
const LOSSES_MAX = 10;           // pertes de suite : 1 à 10
const RATTRAPAGE_MAX = 9;        // rattrapage déclencheur : 1 à 9
const DEFAULT_RULE = { mode: 'perte', losses: 1, rattrapage: 2 };   // 1 perte de suite = comportement des versions précédentes
const SOURCES_MAX = 20;
const HISTORY_MAX = 2000;
const RESULTS_MAX = 2000;
const OUTCOMES_MAX = 400;                    // résultats observés gardés par canal (analyse intelligente)
const VERIFY_TIMEOUT_MS = 45 * 60 * 1000;    // une prédiction envoyée sans résultat depuis 45 min libère le canal
const PROPOSALS_MAX = 100;
const REJECT_QUIET_MS = 24 * 3600 * 1000;    // une règle refusée n'est pas reproposée pendant 24 h
const DEFAULT_AI = { enabled: true, afterLosses: 1, onRattrapage: 3, every: 10, minSamples: 8, margin: 5, notifyChatId: '' };

const DEFAULT_MESSAGES = {
  STAKES: 5,
  MIN_GAPS: 3,           // nombre minimal d'écarts observés avant d'annoncer une durée
  MAX_GAP_KEEP: 10800,   // écarts > 3 h ignorés (pause de nuit, interruption du canal)
  ANNONCE: '⚠️ SOYEZ PRÊT !\nUne nouvelle prédiction arrive dans moins de {duree}.\n{conseil}',
  ANNONCE_SANS_DUREE: '⚠️ SOYEZ PRÊT !\nUne nouvelle prédiction arrive très bientôt.\n{conseil}',
  CONSEILS: [
    '💰 Gérez votre mise en tenant compte de votre banque : {mises} mises max.',
    '💰 Adaptez votre mise à votre banque, {mises} mises max.',
    '💰 Préparez votre banque : prévoyez {mises} mises max, pas une de plus.',
    '💰 Misez avec prudence : votre banque doit couvrir {mises} mises max.',
    '💰 Calculez votre mise de départ pour que votre banque tienne sur {mises} mises max.',
    '💰 Ne dépassez pas {mises} mises max et restez dans les limites de votre banque.',
    '💰 Votre banque d’abord : répartissez-la sur {mises} mises max.',
    '💰 Fixez votre mise selon votre banque, avec {mises} mises max au total.',
    '💰 Gardez la tête froide : {mises} mises max, selon votre banque.',
    '💰 Avant de miser, vérifiez que votre banque supporte {mises} mises max.',
    '💰 Une bonne gestion de banque : {mises} mises max, jamais plus.',
    '💰 Restez disciplinés : misez selon votre banque, {mises} mises max.',
  ],
};
const MESSAGES = { ...DEFAULT_MESSAGES, ...(seed.MESSAGES || {}) };

const initial = () => ({
  token: '', sources: [], destinations: [], format: 0, maxR: DEFAULT_MAX_R, rules: {}, enabled: false, offset: 0, primed: false, channels: {}, history: [],
  error: '', pollError: '', notices: {}, checked: null, deletions: [], lastConseil: undefined, autoStarted: false, channelTitles: {},
  ai: { ...DEFAULT_AI }, proposals: [], foreign: {},
});
let m = initial();
// Token du site (bot principal). Si Miracle bot utilise CE token, deux lecteurs getUpdates se disputeraient les messages (erreur 409, messages perdus) :
// le bot principal reçoit déjà les publications de canal ; bot.js les transmet via onChannelPost, et Miracle bot ne lit plus lui-même.
let mainTokenFn = () => '';
const mainToken = () => { try { return String(mainTokenFn() || '').trim(); } catch (_) { return ''; } };
const tokenOf = () => m.token || mainToken();
const isShared = () => { const t = mainToken(); return !!t && (!m.token || m.token === t); };
const inbox = [];
function setMainToken(fn) { if (typeof fn === 'function') mainTokenFn = fn; }
function onChannelPost(post, edited) {
  if (!post || !m.primed || !isShared()) return;      // avant l'activation, on n'accumule rien : les anciens messages ne sont jamais rejoués
  inbox.push({ post, edited: !!edited }); if (inbox.length > 500) inbox.shift();
}
let running = false;       // un contrôle / une action à la fois (comme Fusion2 : 409 si occupé)

// ── lecture d'un message (format Fusion2) ───────────────────────────────────────────────────────────────────────────────
const BOLD_DIGITS = /[\u{1D7CE}-\u{1D7FF}]/gu;   // chiffres gras / doublés Unicode (𝟏𝟐𝟑…)
const normText = (text) => String(text).replace(/\uFE0F/g, '').replace(BOLD_DIGITS, (c) => String((c.codePointAt(0) - 0x1D7CE) % 10));
// format exact « ⚜️ #1108 | ♦️ | ⏳ » (Fusion2)
function parseStrict(text) {
  if (typeof text !== 'string') return null;
  const clean = normText(text);
  const match = clean.match(/^\s*⚜\s*#\s*(\d+)\s*\|\s*([♦♥❤♠♣])\s*\|\s*(.*?)\s*$/u);
  if (!match) return null;
  const target = Number(match[1]);
  if (!Number.isSafeInteger(target) || target < 1) return null;
  const suffix = match[3];
  let status = 'pending'; let rank = null;
  if (suffix === '❌') status = 'lost';
  else if (/^✅(?:[0-9]\u20E3|R\+\d+|\d+)?$/u.test(suffix)) { status = 'won'; const n = suffix.match(/\d+/); rank = n ? Number(n[0]) : null; }
  else if (suffix !== '' && suffix !== '⏳') return null;
  return { target, suit: match[2].replace('❤', '♥'), status, rank };
}
// lecture tolérante (autres mises en page : « 🎯 N°1108 ♦️ ✅1️⃣ », « Jeu #1108 — ♦️ — ❌ »…) ; les bilans / annonces sont écartés
const NOT_PREDICTION = /bilan|statistique|r[ée]sum[ée]|taux|pourcentage|%|annonce|pr[êe]t\s*!|soyez|b[ée]n[ée]fice|classement|rapport/i;
function parseLoose(text) {
  if (typeof text !== 'string' || text.length > 500) return null;
  const clean = normText(text).replace(/[*`~]/g, '');
  if (NOT_PREDICTION.test(clean)) return null;
  const num = clean.match(/(?:#|N\s*°|№|\bjeu\s*(?:n\s*°)?|\bgame\s*)\s*(\d{1,7})(?!\d)/iu);
  if (!num) return null;
  const target = Number(num[1]);
  if (!Number.isSafeInteger(target) || target < 1) return null;
  const rest = clean.slice(num.index + num[0].length);
  const suitMatch = rest.match(/[♦♥❤♠♣]/u);
  if (!suitMatch || suitMatch.index > 80) return null;
  const after = rest.slice(suitMatch.index + 1);
  let status = 'pending'; let rank = null;
  if (/[✅☑✔]|gagn[ée]/iu.test(after)) { status = 'won'; const n = after.match(/(?:[✅☑✔]|gagn[ée])\s*(?:R\s*\+\s*)?(\d)/iu); rank = n ? Number(n[1]) : null; }
  else if (/[❌🚫✖]|perdu|perte/iu.test(after)) status = 'lost';
  return { target, suit: suitMatch[0].replace('❤', '♥'), status, rank };
}
const parsePrediction = (text) => parseStrict(text) || parseLoose(text);
// ── réglages : règle de déclenchement de chaque canal surveillé, format et rattrapages du message ───────────────────────
const clampInt = (v, lo, hi, def) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };
function normalizeRule(r) {
  const x = r && typeof r === 'object' ? r : {};
  return {
    mode: x.mode === 'rattrapage' ? 'rattrapage' : 'perte',
    losses: clampInt(x.losses, 1, LOSSES_MAX, DEFAULT_RULE.losses),
    rattrapage: clampInt(x.rattrapage, 1, RATTRAPAGE_MAX, DEFAULT_RULE.rattrapage),
  };
}
const ruleOf = (id) => normalizeRule(m.rules && m.rules[id]);
const isLoss = (p) => p.status === 'lost' || (p.status === 'won' && STOP_RANKS.includes(p.rank));
// message envoyé / modifié dans les canaux d'envoi : format 0 = message du canal source tel quel ; sinon format du site (1 à 108).
// Au-delà du nombre de rattrapages réglé, un ✅ du canal source est affiché ❌.
function messageFor(format, maxR, parsed, rawText) {
  if (!format) return { text: rawText, parse_mode: null };
  let status = null; let rattrapage = 0;
  if (parsed.status === 'lost') { status = 'perdu'; rattrapage = maxR; }
  else if (parsed.status === 'won') {
    const r = parsed.rank || 0;
    if (r > maxR) { status = 'perdu'; rattrapage = maxR; } else { status = 'gagne'; rattrapage = r; }
  }
  const out = fmt.renderMessage(format, { gameNumber: parsed.target, suit: parsed.suit, maxR, status, rattrapage, strategy: 'Miracle bot' }, null, { noAnimate: true });
  return { text: out.text, parse_mode: out.parse_mode || null };
}
const sendPayload = (chat_id, msg, extra = {}) => ({ chat_id, text: msg.text, ...(msg.parse_mode ? { parse_mode: msg.parse_mode } : {}), ...extra });
const validChannel = (id) => /^-100\d+$/.test(id) || /^@[A-Za-z][A-Za-z0-9_]{4,}$/.test(id);
// accepte : -100…, 100… / chiffres seuls (préfixe -100 ajouté), @nom, nom seul, liens t.me/nom et t.me/c/ID/…, espaces et guillemets autour
function normalizeId(raw) {
  let t = String(raw == null ? '' : raw).trim().replace(/[−–—]/g, '-').replace(/^["'`«»]+|["'`«»]+$/g, '').trim();
  if (!t) return '';
  let mm = t.match(/^(?:https?:\/\/)?(?:www\.)?t\.me\/c\/(\d+)/i);
  if (mm) return '-100' + mm[1];
  mm = t.match(/^(?:https?:\/\/)?(?:www\.)?t\.me\/(?:s\/)?([A-Za-z][A-Za-z0-9_]{4,})/i);
  if (mm) return '@' + mm[1];
  if (/^-100\d+$/.test(t)) return t;
  if (/^100\d{9,}$/.test(t)) return '-' + t;
  if (/^\d{6,}$/.test(t)) return '-100' + t;
  if (/^[A-Za-z][A-Za-z0-9_]{4,}$/.test(t)) return '@' + t;
  return t;
}

function sourceId(post, sources) {
  const chat = post.chat || {};
  return sources.find((id) => id === String(chat.id) || (id.startsWith('@') && chat.username && id.slice(1).toLowerCase() === String(chat.username).toLowerCase()));
}

// ── Telegram (token propre au module) ───────────────────────────────────────────────────────────────────────────────────
async function call(method, payload, token = tokenOf()) {
  if (!token) throw new Error('Ajoutez le token Telegram du bot de surveillance (ou connectez d’abord le bot du site).');
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(8000) });
  } catch (_) { throw new Error('Telegram ne répond pas. Envoi non confirmé ; aucun nouvel essai automatique.'); }
  let data;
  try { data = await res.json(); } catch (_) { throw new Error('Réponse Telegram invalide.'); }
  // jamais de corps brut, d'URL ni d'erreur réseau dans les messages : ils pourraient contenir le token
  if (method === 'editMessageText' && !data.ok && data.description === 'Bad Request: message is not modified') return {};
  if (!res.ok || !data.ok) {
    throw new Error(res.status === 401 ? 'Token Telegram refusé. Saisissez-le à nouveau.'
      : res.status === 409 ? 'Token déjà utilisé par une autre lecture (autre application, autre bouton ou webhook). Utilisez un bot dédié à Miracle bot.'
        : res.status === 403 ? 'Le bot ne peut pas publier dans le canal. Vérifiez ses droits administrateur.'
          : `Telegram a refusé la demande (${res.status}). Vérifiez le canal et les droits du bot.`);
  }
  return data.result;
}

// avis durables (suppression d'annonce, modification en attente, envoi à vérifier) : ils restent affichés jusqu'à ce que la cause disparaisse
const setNotice = (key, msg) => { m.notices = m.notices || {}; m.notices[key] = msg; };
const clearNotice = (key) => { if (m.notices && m.notices[key]) delete m.notices[key]; };

// ── annonce « Soyez prêt » ──────────────────────────────────────────────────────────────────────────────────────────────
function formatDuration(seconds) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60); const r = minutes % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}
function maxGap(channel, minGaps = MESSAGES.MIN_GAPS) {
  const gaps = channel && channel.gaps;
  return gaps && gaps.length >= minGaps ? Math.max(...gaps) : null;
}
function trackGap(channel, post, parsed, fresh) {
  if (!fresh || parsed.status !== 'pending') return;
  const t = Number.isFinite(post.date) ? post.date * 1000 : Date.now();
  if (channel.lastPredAt != null && t > channel.lastPredAt) {
    const gap = Math.round((t - channel.lastPredAt) / 1000);
    if (gap > 0 && gap <= MESSAGES.MAX_GAP_KEEP) {
      channel.gaps = channel.gaps || []; channel.gaps.push(gap);
      if (channel.gaps.length > 200) channel.gaps.splice(0, channel.gaps.length - 200);
    }
  }
  if (channel.lastPredAt == null || t > channel.lastPredAt) channel.lastPredAt = t;
}
function pickConseil(count, last) {
  if (count <= 1) return 0;
  let i = Math.floor(Math.random() * count); if (i === last) i = (i + 1) % count; return i;
}
function announcementText(channel, conseilIndex) {
  const gap = maxGap(channel);
  const list = Array.isArray(MESSAGES.CONSEILS) && MESSAGES.CONSEILS.length ? MESSAGES.CONSEILS : DEFAULT_MESSAGES.CONSEILS;
  const template = gap === null ? MESSAGES.ANNONCE_SANS_DUREE : MESSAGES.ANNONCE;
  return String(template).split('{conseil}').join(list[conseilIndex % list.length]).split('{duree}').join(gap === null ? '' : formatDuration(gap)).split('{mises}').join(String(MESSAGES.STAKES));
}
async function announce(channel) {
  const count = (Array.isArray(MESSAGES.CONSEILS) && MESSAGES.CONSEILS.length) || DEFAULT_MESSAGES.CONSEILS.length;
  const index = pickConseil(count, m.lastConseil); m.lastConseil = index;
  const a = channel.announce = { text: announcementText(channel, index), at: new Date().toISOString(), items: m.destinations.map((chatId) => ({ chatId, status: 'pending' })) };
  persist();
  for (const item of a.items) {
    try { const r = await call('sendMessage', { chat_id: item.chatId, text: a.text }); item.messageId = r.message_id; item.status = 'sent'; }
    catch (_) { item.status = 'uncertain'; }
    persist();
  }
}
// suppression de l'annonce (dans chaque canal d'envoi) dès que la prédiction est envoyée ; réessais espacés si Telegram refuse
function queueAnnouncementDeletion(channel) {
  const a = channel.announce;
  if (!a || !Array.isArray(a.items)) return;
  for (const item of a.items) {
    if (item.status !== 'sent' || !item.messageId) continue;
    (m.deletions = m.deletions || []).push({ chat_id: item.chatId, message_id: item.messageId, attempts: 0, next: 0 }); item.status = 'deleting';
  }
}
async function flushDeletions() {
  if (!m.deletions || !m.deletions.length) return;
  const keep = [];
  for (const d of m.deletions) {
    if (Date.now() < d.next) { keep.push(d); continue; }
    try { await call('deleteMessage', { chat_id: d.chat_id, message_id: d.message_id }); }
    catch (_) {
      d.attempts++; d.next = Date.now() + 10000;
      if (d.attempts < 50) { keep.push(d); setNotice('delete', 'Suppression de l’annonce en attente : donnez au bot le droit « Supprimer les messages » dans le canal d’envoi.'); }
      else setNotice('delete', 'Annonce non supprimée après plusieurs essais : supprimez-la manuellement.');
    }
  }
  m.deletions = keep; if (!keep.length) clearNotice('delete'); persist();
}

// ── traitement d'une publication ────────────────────────────────────────────────────────────────────────────────────────
// modifie, sur le MÊME message de chaque canal d'envoi, le texte de la prédiction retransmise (résultat ajouté au message source)
async function retryEdits(record) {
  for (const t of record.targets || []) {
    if (!t.editNeeded || !t.messageId) continue;
    try { await call('editMessageText', sendPayload(t.chatId, { text: record.text, parse_mode: record.parseMode || null }, { message_id: t.messageId })); t.editNeeded = false; clearNotice('edit'); persist(); }
    catch (_) { setNotice('edit', 'Modification du résultat en attente (nouvel essai automatique).'); persist(); }
  }
}
function noteForeign(chat, text) {
  if (!chat || chat.id == null || (chat.type && chat.type !== 'channel')) return;
  m.foreign = m.foreign || {};
  m.foreign[String(chat.id)] = { title: String(chat.title || '').slice(0, 120), username: chat.username || '', at: new Date().toISOString(), text: String(text == null ? '' : text).slice(0, 100) };
  const keys = Object.keys(m.foreign); if (keys.length > 10) delete m.foreign[keys[0]];
  persist();
}
function recordOutcome(channel, parsed) {
  channel.outcomes = channel.outcomes || [];
  const o = { t: parsed.target, s: parsed.status, r: parsed.rank, f: 0 };
  channel.outcomes.push(o);
  if (channel.outcomes.length > OUTCOMES_MAX) channel.outcomes.splice(0, channel.outcomes.length - OUTCOMES_MAX);
  return o;
}
function releaseVerifying(channel, why) {
  channel.phase = 'waiting'; channel.awaitingMessageId = null; channel.awaitingTarget = null; channel.awaitingSince = null;
  channel.releases = (channel.releases || 0) + 1; channel.lastRelease = { why, at: new Date().toISOString() };
}
// raison pour laquelle le résultat d'une prédiction ENVOYÉE doit déclencher une analyse intelligente ('' = aucune)
function afterForwardedResult(channel, parsed) {
  const ai = normalizeAi(m.ai); const maxR = m.maxR != null ? m.maxR : DEFAULT_MAX_R;
  const win = parsed.status === 'won' && (parsed.rank || 0) <= maxR;
  channel.fwdSince = (channel.fwdSince || 0) + 1;
  channel.fwdLossStreak = win ? 0 : (channel.fwdLossStreak || 0) + 1;
  if (!ai.enabled) return '';
  if (ai.afterLosses && channel.fwdLossStreak >= ai.afterLosses) return `${channel.fwdLossStreak} perte(s) de suite sur les prédictions envoyées`;
  if (ai.onRattrapage && parsed.status === 'won' && (parsed.rank || 0) >= ai.onRattrapage) return `rattrapage ${parsed.rank} atteint sur une prédiction envoyée`;
  if (ai.every && channel.fwdSince >= ai.every) return `${channel.fwdSince} prédictions envoyées depuis la dernière analyse`;
  return '';
}
async function processPost(post) {
  const chat = post.chat || {};
  const text = post.text != null ? post.text : post.caption;
  const source = sourceId(post, m.sources);
  if (!source) { noteForeign(chat, text); return; }           // canal non surveillé : mémorisé pour le diagnostic (mauvais ID ?)
  if (chat.title) m.channelTitles[source] = String(chat.title).slice(0, 120);
  const channel = m.channels[source] || (m.channels[source] = { phase: 'waiting', lastMessageId: 0, lastTarget: null });
  channel.seenCount = (channel.seenCount || 0) + 1; channel.lastSeenAt = new Date().toISOString(); channel.lastSeenText = String(text == null ? '' : text).slice(0, 160);
  const parsed = parsePrediction(text);
  if (!parsed || !Number.isInteger(post.message_id)) {
    if (!parsed) { channel.unparsed = (channel.unparsed || 0) + 1; channel.lastUnparsedText = channel.lastSeenText; }
    persist(); return;
  }
  const forwarded = m.history.find((h) => h.source === source && h.sourceMessageId === post.message_id);
  if (forwarded) {
    const next = messageFor(forwarded.format || 0, forwarded.maxR != null ? forwarded.maxR : DEFAULT_MAX_R, parsed, text);
    if (forwarded.text !== next.text) { forwarded.text = next.text; forwarded.parseMode = next.parse_mode; for (const t of forwarded.targets || []) if (t.messageId) t.editNeeded = true; persist(); }
  }
  if (forwarded) await retryEdits(forwarded);
  const fresh = post.message_id > channel.lastMessageId;
  if (fresh) channel.lastMessageId = post.message_id;
  trackGap(channel, post, parsed, fresh);
  channel.results = channel.results || {};
  let duplicate = false; let outcome = null;
  if (parsed.status !== 'pending') {
    const key = post.message_id + ':' + parsed.status + ':' + parsed.rank;
    if (channel.results[key]) duplicate = true;
    else {
      channel.results[key] = true;
      const keys = Object.keys(channel.results); if (keys.length > RESULTS_MAX) delete channel.results[keys[0]];
      outcome = recordOutcome(channel, parsed);                 // résultats observés (même en pause) : base de l'analyse intelligente
    }
  }
  const isAwaited = (channel.phase === 'verifying') && (post.message_id === channel.awaitingMessageId || (channel.awaitingTarget && parsed.target === channel.awaitingTarget));
  if (!m.enabled) {
    if (parsed.status !== 'pending' && isAwaited) releaseVerifying(channel, 'résultat reçu pendant la pause');
    persist(); return;
  }
  if (duplicate) { persist(); return; }
  if (parsed.status !== 'pending') {
    let fwdResolved = false;
    if (channel.phase === 'verifying') {
      if (!isAwaited) { persist(); return; }
      channel.phase = 'waiting'; channel.awaitingMessageId = null; channel.awaitingTarget = null; channel.awaitingSince = null;
      fwdResolved = true; if (outcome) outcome.f = 1;
    }
    // règle propre à ce canal : N pertes de suite (❌ ou ✅3️⃣/✅4️⃣, un ✅0️⃣/1️⃣/2️⃣ remet le compte à zéro) OU rattrapage R atteint (✅ de rang ≥ R, ou ❌)
    const rule = ruleOf(source);
    let trigger = false;
    if (rule.mode === 'rattrapage') trigger = parsed.status === 'lost' || (parsed.status === 'won' && (parsed.rank || 0) >= rule.rattrapage);
    else if (channel.phase === 'waiting') { channel.lossCount = isLoss(parsed) ? (channel.lossCount || 0) + 1 : 0; trigger = channel.lossCount >= rule.losses; }
    const reason = fwdResolved ? afterForwardedResult(channel, parsed) : '';
    if (trigger && channel.phase === 'waiting') {
      channel.phase = 'armed'; channel.lossCount = 0; channel.afterMessageId = channel.lastMessageId; channel.lastTarget = parsed.target; persist();
      await announce(channel);
    }
    if (reason) { try { analyze(source, reason); } catch (_) { /* analyse indicative : ne bloque jamais le suivi */ } }
    persist(); return;
  }
  // prédiction envoyée dont le résultat n'est jamais arrivé (message supprimé, résultat posté ailleurs…) : une prédiction bien plus récente libère le canal
  if (channel.phase === 'verifying' && fresh && channel.awaitingTarget && parsed.target > channel.awaitingTarget + 4) releaseVerifying(channel, 'nouvelle prédiction sans résultat de la précédente');
  if (!fresh || channel.phase !== 'armed' || post.message_id <= channel.afterMessageId || parsed.target === channel.lastTarget) { persist(); return; }
  if (m.history.some((h) => h.source === source && h.sourceMessageId === post.message_id)) { persist(); return; }
  const out = messageFor(m.format || 0, m.maxR != null ? m.maxR : DEFAULT_MAX_R, parsed, text);
  const record = { source, sourceMessageId: post.message_id, target: parsed.target, text: out.text, parseMode: out.parse_mode, format: m.format || 0, maxR: m.maxR != null ? m.maxR : DEFAULT_MAX_R, destinations: [...m.destinations], status: 'pending', at: new Date().toISOString(), targets: m.destinations.map((chatId) => ({ chatId, status: 'pending', editNeeded: false })) };
  m.history.unshift(record); m.history = m.history.slice(0, HISTORY_MAX);
  channel.lastTarget = parsed.target; channel.afterMessageId = post.message_id; channel.phase = 'verifying'; channel.awaitingMessageId = post.message_id; channel.awaitingTarget = parsed.target; channel.awaitingSince = Date.now();
  persist(); // réservation durable AVANT l'envoi : jamais de renvoi automatique après une incertitude réseau
  for (const t of record.targets) {
    try { const result = await call('sendMessage', sendPayload(t.chatId, out)); t.messageId = result.message_id; t.status = 'sent'; m.sentCount = (m.sentCount || 0) + 1; m.lastAt = Date.now(); }
    catch (_) { t.status = 'uncertain'; }
    persist();
  }
  record.status = record.targets.every((t) => t.status === 'sent') ? 'sent' : 'uncertain'; persist();
  if (record.status !== 'sent') setNotice('send', 'Envoi non confirmé dans au moins un canal (« Envoi à vérifier ») : aucun renvoi automatique pour éviter un doublon.');
  else clearNotice('send');
  queueAnnouncementDeletion(channel); persist();
  await flushDeletions();
}

async function pollMonitor() {
  if (!tokenOf() || !m.primed) return;
  const updates = isShared()
    ? inbox.splice(0, inbox.length).map((x) => ({ update_id: null, [x.edited ? 'edited_channel_post' : 'channel_post']: x.post }))   // messages transmis par le bot principal
    : await call('getUpdates', { offset: m.offset, limit: 100, timeout: 0, allowed_updates: ['channel_post', 'edited_channel_post'] });
  const keyOf = (p) => String(p.chat && p.chat.id) + ':' + p.message_id;
  const resolved = new Set(updates.flatMap((u) => { const p = u.channel_post || u.edited_channel_post; const r = p && parsePrediction(p.text != null ? p.text : p.caption); return p && r && r.status !== 'pending' ? [keyOf(p)] : []; }));
  for (const update of updates) {
    let post = update.channel_post || update.edited_channel_post;
    // ne retransmet pas une prédiction dont le résultat est déjà dans le même lot de mises à jour
    const r = post && parsePrediction(post.text != null ? post.text : post.caption);
    if (r && r.status === 'pending' && resolved.has(keyOf(post))) post = null;
    try { if (post) await processPost(post); }
    finally { if (update.update_id != null) m.offset = update.update_id + 1; persist(); }
  }
  // un canal ne reste jamais bloqué en « vérification » : sans résultat après 45 min, il est libéré
  const now = Date.now();
  for (const ch of Object.values(m.channels)) {
    if (!ch || ch.phase !== 'verifying') continue;
    if (!ch.awaitingSince) ch.awaitingSince = now;
    else if (now - ch.awaitingSince > VERIFY_TIMEOUT_MS) releaseVerifying(ch, 'aucun résultat reçu après 45 min');
  }
  for (const record of m.history.filter((h) => (h.targets || []).some((t) => t.editNeeded && t.messageId))) await retryEdits(record);
  await flushDeletions();
  m.checked = new Date().toISOString(); m.lastUpdateAt = updates.length ? m.checked : (m.lastUpdateAt || null); persist();
}

async function monitorTick() {
  if (running) return; running = true;
  let err = '';
  try { await pollMonitor(); }
  catch (e) { err = e.message; }
  finally { running = false; }
  if ((m.pollError || '') !== err) { m.pollError = err; persist(); }   // l'erreur de lecture reste affichée tant qu'elle dure (plus effacée toutes les 2 s)
}

// ── vérification (webhook, droits du bot, canaux) puis « amorçage » : les anciens messages en file ne sont jamais rejoués ──
// message précis quand Telegram refuse un canal précis (au lieu d'un « refusé (400) » sans indication)
async function inspectChannel(id, label) {
  try { return await call('getChat', { chat_id: id }); }
  catch (e) {
    if (/^Telegram a refusé|^Le bot ne peut pas/.test(e.message)) throw new Error(`${label} ${id} introuvable ou inaccessible : vérifiez l’ID et ajoutez le bot comme administrateur de ce canal.`);
    throw e;
  }
}
async function verifyMonitor() {
  const shared = isShared();
  if (!shared) { const hook = await call('getWebhookInfo', {}); if (hook.url) throw new Error('Ce token utilise un webhook. Utilisez un bot dédié à Miracle bot.'); }
  const bot = await call('getMe', {}); const sources = [];
  for (const id of m.sources) {
    const chat = await inspectChannel(id, 'Canal surveillé');
    if (chat.type !== 'channel') throw new Error(`${id} n’est pas un canal Telegram : chaque source doit être un canal.`);
    const member = await call('getChatMember', { chat_id: chat.id, user_id: bot.id });
    if (!['administrator', 'creator'].includes(member.status)) throw new Error(`Ajoutez le bot comme administrateur du canal surveillé ${id}.`);
    sources.push(String(chat.id));
    if (String(chat.id) !== id && m.rules && m.rules[id] && !m.rules[String(chat.id)]) { m.rules[String(chat.id)] = m.rules[id]; delete m.rules[id]; } // canal saisi en @nom : la règle suit l'ID numérique
    if (chat.title) m.channelTitles[String(chat.id)] = String(chat.title).slice(0, 120);
  }
  const destinations = [];
  for (const id of m.destinations) {
    const destination = await inspectChannel(id, 'Canal d’envoi');
    if (destination.type !== 'channel' || sources.includes(String(destination.id))) throw new Error(`Le canal d’envoi ${id} doit être un canal distinct des sources.`);
    const member = await call('getChatMember', { chat_id: destination.id, user_id: bot.id });
    if (member.status !== 'creator' && !(member.status === 'administrator' && member.can_post_messages)) throw new Error(`Le bot doit pouvoir publier dans le canal d’envoi ${id}.`);
    destinations.push(String(destination.id));
    if (destination.title) m.channelTitles[String(destination.id)] = String(destination.title).slice(0, 120);
  }
  m.sources = [...new Set(sources)]; m.destinations = [...new Set(destinations)];
  persist();
  if (!m.primed && shared) { inbox.length = 0; m.primed = true; persist(); }   // token du site : rien à amorcer, on suit les messages à partir de maintenant
  else if (!m.primed) {
    while (true) {
      const updates = await call('getUpdates', { offset: m.offset, limit: 100, timeout: 0, allowed_updates: ['channel_post', 'edited_channel_post'] });
      if (!updates.length) break; m.offset = updates[updates.length - 1].update_id + 1; persist();
    }
    m.primed = true; persist();
  }
}
// activation automatique après déploiement (une seule fois ; une pause manuelle est respectée)
async function autoStart() {
  if (!seed.AUTO_START || m.autoStarted) return;
  if (m.enabled) { m.autoStarted = true; persist(); return; }
  if (!tokenOf() || !m.sources.length || !m.destinations.length || running) return;
  running = true;
  try { await verifyMonitor(); m.enabled = true; m.error = ''; m.autoStarted = true; persist(); console.log('Miracle bot : surveillance activée automatiquement.'); }
  catch (e) { m.error = e.message; persist(); }
  finally { running = false; }
}

// ── actions (routes du site) ────────────────────────────────────────────────────────────────────────────────────────────
// Un contrôle Telegram à la fois. Avant v171, Enregistrer / Tester / Activer répondaient « Contrôle en cours » (409) dès que la lecture
// automatique (toutes les 2 s) était en train de tourner : on ATTEND maintenant la fin du contrôle (20 s au maximum).
async function acquire() {
  const t0 = Date.now();
  while (running) {
    if (Date.now() - t0 > 20000) { const e = new Error('Un contrôle Telegram est encore en cours. Réessayez dans quelques secondes.'); e.status = 409; throw e; }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  running = true;
}
function parseIds(value) {
  const list = Array.isArray(value) ? value : String(value == null ? '' : value).split(/[\s,;]+/);
  const out = [];
  for (const raw of list) { const t = normalizeId(raw); if (t && !out.includes(t)) out.push(t); }
  return out;
}
async function configure(input = {}) {
  await acquire();
  try {
    const sources = input.sources !== undefined ? parseIds(input.sources) : m.sources;
    const destinations = input.destinations !== undefined || input.destination !== undefined ? parseIds(input.destinations !== undefined ? input.destinations : input.destination) : m.destinations;
    if (!sources.length || sources.length > SOURCES_MAX || sources.some((id) => !validChannel(id)) || !destinations.length || destinations.length > SOURCES_MAX || destinations.some((id) => !validChannel(id))) throw new Error('Utilisez entre 1 et 20 canaux à surveiller et entre 1 et 20 canaux d’envoi valides (-100…, @nom ou lien t.me).');
    if (destinations.some((id) => sources.includes(id))) throw new Error('Un canal d’envoi doit être différent des canaux surveillés.');
    let token = m.token;
    if (input.useMainToken === true) token = '';                   // « utiliser le token du site » : plus de token propre, plus de second lecteur
    else if (input.token !== undefined && input.token !== '') {
      if (typeof input.token !== 'string' || !/^\d+:[A-Za-z0-9_-]+$/.test(input.token.trim())) throw new Error('Token Telegram invalide.');
      token = input.token.trim();
    }
    let format = m.format || 0; let maxR = m.maxR != null ? m.maxR : DEFAULT_MAX_R;
    if (input.format !== undefined && input.format !== '') {
      const f = Number(input.format);
      if (!Number.isInteger(f) || f < 0 || f > fmt.FORMAT_COUNT) throw new Error(`Le format doit être un nombre entre 1 et ${fmt.FORMAT_COUNT} (0 = message du canal source tel quel).`);
      format = f;
    }
    if (input.maxR !== undefined && input.maxR !== '') {
      const r = Number(input.maxR);
      if (!Number.isInteger(r) || r < 0 || r > MAX_R_LIMIT) throw new Error(`Le nombre de rattrapages doit être un entier entre 0 et ${MAX_R_LIMIT}.`);
      maxR = r;
    }
    // règle de chaque canal surveillé : { id, mode: 'perte' | 'rattrapage', losses: 1-10, rattrapage: 1-9 }
    const rules = {};
    const given = {};
    if (Array.isArray(input.rules)) { for (const r of input.rules) { if (r && r.id != null) given[normalizeId(r.id)] = r; } }
    else if (input.rules && typeof input.rules === 'object') { for (const [k, v] of Object.entries(input.rules)) given[normalizeId(k)] = v; }
    const ruleChanged = [];
    for (const id of sources) {
      if (given[id] !== undefined) {
        const g = given[id];
        if (g && g.mode !== undefined && g.mode !== 'perte' && g.mode !== 'rattrapage') throw new Error('Le déclencheur d’un canal est « pertes de suite » ou « rattrapage atteint ».');
        if (g && g.losses !== undefined && g.losses !== '' && (!Number.isInteger(Number(g.losses)) || Number(g.losses) < 1 || Number(g.losses) > LOSSES_MAX)) throw new Error(`Le nombre de pertes de suite doit être un entier entre 1 et ${LOSSES_MAX}.`);
        if (g && g.rattrapage !== undefined && g.rattrapage !== '' && (!Number.isInteger(Number(g.rattrapage)) || Number(g.rattrapage) < 1 || Number(g.rattrapage) > RATTRAPAGE_MAX)) throw new Error(`Le rattrapage déclencheur doit être un entier entre 1 et ${RATTRAPAGE_MAX}.`);
        rules[id] = normalizeRule({ ...ruleOf(id), ...g });
      } else rules[id] = ruleOf(id);
      if (JSON.stringify(rules[id]) !== JSON.stringify(ruleOf(id))) ruleChanged.push(id);
    }
    const wasEnabled = m.enabled;
    const tokenChanged = token !== m.token;
    const listsChanged = destinations.join() !== m.destinations.join() || sources.join() !== m.sources.join();
    if (tokenChanged) {
      // nouveau token : nouvelle file de messages, donc pause ; à tester puis réactiver
      m = { ...initial(), token, sources, destinations, format, maxR, rules, history: m.history, channelTitles: m.channelTitles, sentCount: m.sentCount, lastAt: m.lastAt, ai: m.ai, proposals: m.proposals, autoStarted: true };
    } else {
      // même token : on garde la lecture en cours (décalage, cycles, activation) ; seuls les canaux modifiés sont revérifiés
      m.sources = sources; m.destinations = destinations; m.format = format; m.maxR = maxR; m.rules = rules; m.error = '';
      for (const id of ruleChanged) if (m.channels[id]) m.channels[id].lossCount = 0; // règle modifiée : le compte de pertes repart à zéro
    }
    persist();
    if (!tokenChanged && listsChanged && tokenOf()) {
      try { await verifyMonitor(); }
      catch (e) { m.enabled = false; m.error = e.message; persist(); throw new Error(`Canaux enregistrés, mais le bot est en pause : ${e.message}`); }
    }
    for (const k of Object.keys(m.channels)) if (!m.sources.includes(k)) delete m.channels[k];   // canal retiré de la surveillance : son cycle disparaît
    persist();
    return { paused: tokenChanged || (wasEnabled && !m.enabled) };
  } finally { running = false; }
}
async function start() {
  await acquire();
  try { await verifyMonitor(); m.enabled = true; m.error = ''; persist(); }
  catch (e) { m.error = e.message; persist(); throw e; }   // l'erreur reste affichée sur la page (elle n'est plus effacée par la lecture automatique)
  finally { running = false; }
}
function stop() { m.enabled = false; persist(); }
const ruleLabelOf = (r) => (r.mode === 'rattrapage' ? `après un rattrapage ${r.rattrapage} ou plus (ou une perte)` : r.losses === 1 ? 'après 1 perte' : `après ${r.losses} pertes de suite`);
const ruleLabel = (id) => ruleLabelOf(ruleOf(id));
const channelLabel = (id) => (m.channelTitles[id] ? `${m.channelTitles[id]} (${id})` : id);
function testText() {
  return ['⚜️ Miracle bot · connexion confirmée.', '', '📡 Canaux surveillés :', ...m.sources.map((id) => `• ${channelLabel(id)}`), '', '📤 Canaux d’envoi des prédictions :', ...m.destinations.map((id) => `• ${channelLabel(id)}`), '', `🎨 Format : ${m.format ? m.format : 'message du canal tel quel'}${m.format ? ` · Rattrapages : ${m.maxR}` : ''}`, '', '🎯 Déclencheur de chaque canal surveillé :', ...m.sources.map((id) => `• ${channelLabel(id)} — ${ruleLabel(id)}`)].join('\n');
}
async function test() {
  await acquire();
  try {
    await verifyMonitor();
    const text = testText(); const failed = [];
    for (const chat_id of m.destinations) { try { await call('sendMessage', { chat_id, text }); } catch (e) { failed.push(`${chat_id} (${e.message})`); } }
    if (failed.length) throw new Error('Message de test non envoyé dans : ' + failed.join(' ; '));
    m.error = ''; persist();
  } catch (e) { m.error = e.message; persist(); throw e; }
  finally { running = false; }
}
async function resetCycles() { await acquire(); try { m.channels = {}; m.error = ''; m.notices = {}; persist(); } finally { running = false; } }
const config = () => ({ enabled: m.enabled, sources: [...m.sources], destinations: [...m.destinations] });
function setChannelTitle() { /* les titres sont lus par la vérification Telegram */ }

function previewOf() {
  if (!m.format) return null;
  try {
    const mr = m.maxR != null ? m.maxR : DEFAULT_MAX_R; const o = { maxR: mr, gameNumber: 1234, suit: '♦️' };
    return { pending: fmt.formatPreview(m.format, o), win: fmt.formatPreview(m.format, { ...o, status: 'gagné', rattrapage: Math.min(1, mr) }), loss: fmt.formatPreview(m.format, { ...o, status: 'perdu', rattrapage: mr }) };
  } catch (_) { return null; }
}
// ═══ Proposition intelligente de configuration ═══════════════════════════════════════════════════════════════════════════
// Le bot REJOUE les résultats observés d'un canal avec chaque règle de déclenchement possible (N pertes de suite / rattrapage atteint) et
// mesure combien de prédictions suivantes auraient gagné (dans les rattrapages réglés). Si une autre règle fait nettement mieux que la règle
// actuelle, il la PROPOSE. Rien n'est appliqué sans la validation de l'administrateur (acceptProposal) ; c'est une statistique sur le passé,
// pas une garantie de gain.
function normalizeAi(a) {
  const x = a && typeof a === 'object' ? a : {};
  let notify = String(x.notifyChatId == null ? '' : x.notifyChatId).trim();
  if (notify && !/^-?\d{5,}$/.test(notify) && !/^@[A-Za-z][A-Za-z0-9_]{4,}$/.test(notify)) notify = '';
  return {
    enabled: x.enabled === undefined ? DEFAULT_AI.enabled : !!x.enabled,
    afterLosses: clampInt(x.afterLosses, 0, LOSSES_MAX, DEFAULT_AI.afterLosses),        // 0 = jamais ; N = après N pertes de suite sur les prédictions envoyées
    onRattrapage: clampInt(x.onRattrapage, 0, RATTRAPAGE_MAX, DEFAULT_AI.onRattrapage), // 0 = jamais ; R = quand une prédiction envoyée gagne au rattrapage R ou plus
    every: clampInt(x.every, 0, 200, DEFAULT_AI.every),                                 // 0 = jamais ; N = toutes les N prédictions envoyées
    minSamples: clampInt(x.minSamples, 3, 100, DEFAULT_AI.minSamples),                  // envois simulés minimum pour qu'une règle soit comparée
    margin: clampInt(x.margin, 1, 50, DEFAULT_AI.margin),                               // écart minimal de réussite (points) pour proposer
    notifyChatId: notify,                                                               // chat privé (ou canal) prévenu d'une nouvelle proposition (facultatif)
  };
}
const wilsonLower = (wins, n) => { if (!n) return 0; const z = 1.96; const p = wins / n; return (p + z * z / (2 * n) - z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n)) / (1 + z * z / n); };
function simulate(outcomes, rule, maxR) {
  let lc = 0; let awaiting = false; let wins = 0; let losses = 0; let streak = 0; let worst = 0; let triggers = 0;
  for (const o of outcomes) {
    const loss = o.s === 'lost' || (o.s === 'won' && STOP_RANKS.includes(o.r));
    if (awaiting) {                                   // ce résultat est celui de la prédiction qui aurait été envoyée
      awaiting = false;
      if (o.s === 'won' && (o.r || 0) <= maxR) { wins++; streak = 0; } else { losses++; streak++; if (streak > worst) worst = streak; }
    }
    let trig;
    if (rule.mode === 'rattrapage') trig = o.s === 'lost' || (o.s === 'won' && (o.r || 0) >= rule.rattrapage);
    else { lc = loss ? lc + 1 : 0; trig = lc >= rule.losses; }
    if (trig) { lc = 0; awaiting = true; triggers++; }
  }
  const n = wins + losses;
  return { n, wins, losses, triggers, rate: n ? wins / n : 0, lower: wilsonLower(wins, n), worstStreak: worst };
}
const sameRule = (a, b) => a.mode === b.mode && (a.mode === 'rattrapage' ? a.rattrapage === b.rattrapage : a.losses === b.losses);
const candidateRules = () => {
  const out = [];
  for (let k = 1; k <= 5; k++) out.push({ mode: 'perte', losses: k, rattrapage: DEFAULT_RULE.rattrapage });
  for (let r = 1; r <= 5; r++) out.push({ mode: 'rattrapage', losses: 1, rattrapage: r });
  return out;
};
const pct = (x) => Math.round(x * 100);
function analyze(source, reason) {
  const ai = normalizeAi(m.ai); const ch = m.channels[source];
  if (ch) ch.fwdSince = 0;
  const outcomes = (ch && ch.outcomes) || [];
  if (outcomes.length < ai.minSamples) return { created: false, note: `pas assez de résultats observés (${outcomes.length}/${ai.minSamples})` };
  const maxR = m.maxR != null ? m.maxR : DEFAULT_MAX_R; const cur = ruleOf(source);
  const base = simulate(outcomes, cur, maxR);
  if (base.n < 3) return { created: false, note: 'la règle actuelle ne s’est pas encore déclenchée assez de fois pour être comparée' };
  let best = null;
  for (const c of candidateRules()) {
    if (sameRule(c, cur)) continue;
    const st = simulate(outcomes, c, maxR);
    if (st.n < ai.minSamples) continue;
    if (!best || st.lower > best.st.lower) best = { rule: normalizeRule(c), st };
  }
  if (!best) return { created: false, note: 'aucune autre règle n’a encore assez d’envois simulés' };
  if (best.st.rate - base.rate < ai.margin / 100 || best.st.lower <= base.lower) return { created: false, note: `la règle actuelle reste la meilleure (${pct(base.rate)} % sur ${base.n} envois simulés)` };
  const list = m.proposals = Array.isArray(m.proposals) ? m.proposals : [];
  if (list.some((p) => p.source === source && p.status === 'pending' && sameRule(p.proposed, best.rule))) return { created: false, note: 'une proposition identique attend déjà votre validation' };
  if (list.some((p) => p.source === source && p.status === 'rejected' && sameRule(p.proposed, best.rule) && Date.now() - Date.parse(p.decidedAt || 0) < REJECT_QUIET_MS)) return { created: false, note: 'cette règle a été refusée récemment' };
  for (const p of list) if (p.source === source && p.status === 'pending') { p.status = 'replaced'; p.decidedAt = new Date().toISOString(); }
  const stats = { samples: outcomes.length, current: { n: base.n, wins: base.wins, rate: pct(base.rate), worstStreak: base.worstStreak }, proposed: { n: best.st.n, wins: best.st.wins, rate: pct(best.st.rate), worstStreak: best.st.worstStreak } };
  const summary = `${channelLabel(source)} : passer de « ${ruleLabelOf(cur)} » à « ${ruleLabelOf(best.rule)} » — réussite simulée ${stats.proposed.rate} % sur ${stats.proposed.n} envois, contre ${stats.current.rate} % sur ${stats.current.n} avec la règle actuelle (indicatif, sans garantie de gain).`;
  const proposal = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), source, at: new Date().toISOString(), reason, status: 'pending', current: cur, proposed: best.rule, stats, summary };
  list.unshift(proposal); if (list.length > PROPOSALS_MAX) list.length = PROPOSALS_MAX;
  persist();
  if (ai.notifyChatId) call('sendMessage', { chat_id: ai.notifyChatId, text: `🤖 Miracle bot · nouvelle proposition de configuration\nDéclencheur : ${reason}\n\n${summary}\n\nElle n’est appliquée qu’après votre validation sur la page Miracle bot.` }).catch(() => {});
  return { created: true, proposal };
}
function configureAi(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const next = normalizeAi({ ...normalizeAi(m.ai), ...src });
  if (src.notifyChatId !== undefined && String(src.notifyChatId).trim() && !next.notifyChatId) throw new Error('Le chat de notification doit être un ID numérique ou @nom.');
  m.ai = next; persist();
  return {};
}
function analyzeNow(input = {}) {
  const wanted = input && input.source ? normalizeId(input.source) : '';
  const ids = wanted ? [wanted] : m.sources;
  const notes = []; let created = 0;
  for (const id of ids) {
    if (!m.sources.includes(id)) continue;
    const r = analyze(id, 'analyse demandée');
    if (r.created) created++; else notes.push(`${channelLabel(id)} : ${r.note}`);
  }
  persist();
  return { message: created ? `${created} proposition(s) à valider.` : 'Aucune proposition : ' + (notes.join(' ; ') || 'aucun canal surveillé.') };
}
function acceptProposal(id) {
  const p = (m.proposals || []).find((x) => x.id === id && x.status === 'pending');
  if (!p) throw new Error('Proposition introuvable ou déjà traitée.');
  if (!m.sources.includes(p.source)) { p.status = 'obsolete'; p.decidedAt = new Date().toISOString(); persist(); throw new Error('Ce canal n’est plus surveillé : proposition abandonnée.'); }
  m.rules = m.rules || {};
  m.rules[p.source] = normalizeRule({ ...ruleOf(p.source), ...p.proposed });
  if (m.channels[p.source]) { m.channels[p.source].lossCount = 0; m.channels[p.source].fwdLossStreak = 0; }
  p.status = 'accepted'; p.decidedAt = new Date().toISOString(); persist();
  return { message: `Configuration appliquée : ${ruleLabelOf(m.rules[p.source])}.` };
}
function rejectProposal(id) {
  const p = (m.proposals || []).find((x) => x.id === id && x.status === 'pending');
  if (!p) throw new Error('Proposition introuvable ou déjà traitée.');
  p.status = 'rejected'; p.decidedAt = new Date().toISOString(); persist();
  return { message: 'Proposition refusée : la configuration actuelle est conservée.' };
}

const PHASES = { waiting: 'En attente d’une perte ou ✅3️⃣/✅4️⃣', armed: 'Prochaine prédiction attendue', verifying: 'Vérification de la prédiction envoyée' };
function status() {
  const mr = m.maxR != null ? m.maxR : DEFAULT_MAX_R;
  const notice = Object.values(m.notices || {})[0] || '';
  return {
    ...config(), format: m.format || 0, maxR: mr, formatCount: fmt.FORMAT_COUNT, preview: previewOf(),
    tokenSet: !!tokenOf(), sharedToken: isShared(), sentCount: m.sentCount || 0, lastAt: m.lastAt || null, lastError: m.error || m.pollError || notice || null, checked: m.checked, lastUpdateAt: m.lastUpdateAt || null, running,
    channelTitles: m.channelTitles, destinationRows: m.destinations.map((id) => ({ id, title: m.channelTitles[id] || '' })),
    foreign: Object.entries(m.foreign || {}).map(([id, v]) => ({ id, ...v })),   // canaux qui écrivent au bot mais ne sont PAS surveillés (ID erroné ?)
    channels: m.sources.map((id) => {
      const ch = m.channels[id] || {}; const gap = maxGap(ch);
      const rule = ruleOf(id); const phase = ch.phase || 'waiting';
      let phaseLabel = PHASES[phase];
      if (phase === 'waiting') phaseLabel = rule.mode === 'rattrapage' ? `En attente d’un rattrapage ${rule.rattrapage} ou plus (ou d’une perte)` : rule.losses === 1 ? PHASES.waiting : `En attente de ${rule.losses} pertes de suite (${Math.min(ch.lossCount || 0, rule.losses)}/${rule.losses})`;
      const outs = ch.outcomes || []; const sim = outs.length ? simulate(outs, rule, mr) : null;
      return {
        id, title: m.channelTitles[id] || '', phase, phaseLabel, rule, lossCount: ch.lossCount || 0, maxGapSeconds: gap, maxGapLabel: gap === null ? '' : formatDuration(gap),
        seenCount: ch.seenCount || 0, lastSeenAt: ch.lastSeenAt || null, lastSeenText: ch.lastSeenText || '', unparsed: ch.unparsed || 0, lastUnparsedText: ch.lastUnparsedText || '',
        awaitingTarget: ch.awaitingTarget || null, releases: ch.releases || 0, lastRelease: ch.lastRelease || null,
        observed: outs.length, sim: sim ? { n: sim.n, wins: sim.wins, rate: pct(sim.rate) } : null,
      };
    }),
    ai: normalizeAi(m.ai),
    pendingProposals: (m.proposals || []).filter((p) => p.status === 'pending').length,
    proposals: (m.proposals || []).slice(0, 30).map((p) => ({ id: p.id, source: p.source, sourceTitle: m.channelTitles[p.source] || '', at: p.at, reason: p.reason, status: p.status, summary: p.summary, current: ruleLabelOf(p.current), proposed: ruleLabelOf(p.proposed), stats: p.stats, decidedAt: p.decidedAt || null })),
    history: m.history.slice(0, 50).map((h) => ({ source: h.source, destinations: h.destinations || (h.destination ? [h.destination] : []), text: h.text, status: h.status, editNeeded: (h.targets || []).some((t) => t.editNeeded), at: h.at })),
  };
}

// ── sauvegarde (data.json + base) : le token n'est jamais renvoyé au navigateur ─────────────────────
let dbDirty = false;
function persist() {
  const saved = { ...m };
  try { store.patch({ [STORE_KEY]: saved }); } catch (_) { /* suivi seulement */ }
  if (db.ready) db.setSetting(DB_KEY, JSON.stringify(saved)).then(() => { dbDirty = false; }).catch(() => { dbDirty = true; });
  else dbDirty = true;
}
function applySaved(saved) {
  if (!saved || typeof saved !== 'object') return;
  const next = { ...initial(), ...saved };
  if (saved.config && typeof saved.config === 'object') {   // ancienne forme (v164-166) : on reprend les canaux, en pause
    next.sources = parseIds(saved.config.sources).filter(validChannel); next.destinations = parseIds(saved.config.destination); next.enabled = false;
  }
  delete next.config;
  if (!Array.isArray(next.destinations)) next.destinations = [];
  if (next.destination) { if (!next.destinations.length) next.destinations = parseIds(next.destination); delete next.destination; } // ancienne forme : un seul canal d'envoi
  next.destinations = next.destinations.map(String);
  next.sources = Array.isArray(next.sources) ? next.sources.map(String) : [];
  next.history = Array.isArray(next.history) ? next.history.slice(0, HISTORY_MAX) : [];
  next.channels = next.channels && typeof next.channels === 'object' ? next.channels : {};
  next.channelTitles = next.channelTitles && typeof next.channelTitles === 'object' ? next.channelTitles : {};
  next.deletions = Array.isArray(next.deletions) ? next.deletions : [];
  next.format = Number.isInteger(next.format) && next.format >= 0 && next.format <= fmt.FORMAT_COUNT ? next.format : 0;
  next.maxR = Number.isInteger(next.maxR) && next.maxR >= 0 && next.maxR <= MAX_R_LIMIT ? next.maxR : DEFAULT_MAX_R;
  next.rules = next.rules && typeof next.rules === 'object' ? next.rules : {};
  next.ai = normalizeAi(next.ai); next.proposals = Array.isArray(next.proposals) ? next.proposals.slice(0, PROPOSALS_MAX) : [];
  next.foreign = next.foreign && typeof next.foreign === 'object' ? next.foreign : {}; next.notices = next.notices && typeof next.notices === 'object' ? next.notices : {}; next.pollError = '';
  for (const h of next.history) {
    if (!h) continue;
    if (!Array.isArray(h.targets)) { h.targets = h.destination ? [{ chatId: h.destination, messageId: h.destinationMessageId, status: h.status === 'sent' ? 'sent' : 'uncertain', editNeeded: !!h.editNeeded }] : []; h.destinations = h.destination ? [h.destination] : []; }
    for (const t of h.targets) if (t.status === 'pending') t.status = 'uncertain';
    if (h.status === 'pending') h.status = 'uncertain';
  }
  for (const k of Object.keys(next.channels)) { const a = next.channels[k] && next.channels[k].announce; if (a && !Array.isArray(a.items)) delete next.channels[k].announce; } // ancienne annonce (un seul canal) : abandonnée // envoi interrompu par un redémarrage : jamais renvoyé
  m = next;
}
// Valeurs de miracle-bot-config.cjs : utilisées seulement si rien n'est encore enregistré.
function applySeed() {
  if (!seed || typeof seed !== 'object') return;
  if (!m.token && seed.TOKEN) m.token = String(seed.TOKEN);
  if (!m.sources.length && Array.isArray(seed.SOURCES) && seed.SOURCES.length) m.sources = seed.SOURCES.map(String);
  const seedDest = Array.isArray(seed.DESTINATIONS) ? seed.DESTINATIONS : (seed.DESTINATION ? [seed.DESTINATION] : []);
  if (!m.destinations.length && seedDest.length) m.destinations = seedDest.map(String);
}
function restore() { try { const s = (store.read() || {})[STORE_KEY]; if (s) applySaved(s); } catch (_) { /* défauts */ } applySeed(); startLoop(); }
async function restoreFromDb() {
  if (db.ready) {
    if (dbDirty) { persist(); }
    else { try { const raw = await db.getSetting(DB_KEY); if (raw) applySaved(JSON.parse(raw)); } catch (_) { /* défauts */ } applySeed(); persist(); }
  }
  startLoop();
}
let timers = null;
function startLoop() {
  if (timers) return;
  timers = [setInterval(() => { void monitorTick(); }, 2000), setInterval(() => { void autoStart(); }, 30000), setTimeout(() => { void autoStart(); }, 3000)];
}

module.exports = { setMainToken, onChannelPost, monitorTick, parsePrediction, announcementText, configure, config, start, stop, test, resetCycles, status, setChannelTitle, persist, restore, restoreFromDb, startLoop, configureAi, analyzeNow, acceptProposal, rejectProposal, simulate, normalizeId };
