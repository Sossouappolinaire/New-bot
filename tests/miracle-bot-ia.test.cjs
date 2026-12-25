// Tests du Miracle bot v171 (aucun accès réseau : Telegram est simulé, aucun vrai token n'est utilisé).
// Lancer : node --test tests/miracle-bot-ia.test.cjs   (le projet complet doit être en CommonJS, comme sur le site de production)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

// ── modules du site remplacés par des doublures ──────────────────────────────
const mem = {};
const stubs = {
  './store': { read: () => mem, patch: (o) => Object.assign(mem, JSON.parse(JSON.stringify(o))) },
  './db': { ready: false },
  './formats': { FORMAT_COUNT: 108, renderMessage: (f, o) => ({ text: `F${f} #${o.gameNumber} ${o.suit} ${o.status || 'attente'} ${o.rattrapage || ''}`, parse_mode: null }), formatPreview: () => 'aperçu' },
  './miracle-bot-config.cjs': {},
};
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && parent.filename && path.basename(parent.filename) === 'miracle-bot.js' && Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return realLoad.apply(this, arguments);
};
const mb = require('../miracle-bot.js');

// ── faux Telegram ────────────────────────────────────────────────────────────
const SRC_A = '-1001111111111'; const SRC_B = '-1004444444444'; const DEST_1 = '-1002222222222'; const DEST_2 = '-1003333333333'; const OTHER = '-1005555555555';
const tg = { updates: [], uid: 0, mid: 1000, sent: [], edits: [], deleted: [], delay: 0, chats: {} };
for (const [id, title] of [[SRC_A, 'Source A'], [SRC_B, 'Source B'], [DEST_1, 'Envoi 1'], [DEST_2, 'Envoi 2']]) tg.chats[id] = { id: Number(id), type: 'channel', title };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
global.fetch = async (url, opts) => {
  const method = String(url).split('/').pop(); const body = JSON.parse(opts.body);
  const ok = (result) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) });
  const bad = (status, description) => ({ ok: false, status, json: async () => ({ ok: false, description }) });
  if (tg.delay && method === 'getUpdates') await sleep(tg.delay);
  switch (method) {
    case 'getWebhookInfo': return ok({ url: '' });
    case 'getMe': return ok({ id: 99, is_bot: true });
    case 'getChat': return tg.chats[String(body.chat_id)] ? ok(tg.chats[String(body.chat_id)]) : bad(400, 'Bad Request: chat not found');
    case 'getChatMember': return ok({ status: 'administrator', can_post_messages: true });
    case 'getUpdates': tg.polls = (tg.polls || 0) + 1; return ok(tg.updates.filter((u) => u.update_id >= (body.offset || 0)).slice(0, 100));
    case 'sendMessage': { const message_id = ++tg.mid; tg.sent.push({ chat_id: String(body.chat_id), text: body.text, message_id }); return ok({ message_id }); }
    case 'editMessageText': tg.edits.push(body); return ok({});
    case 'deleteMessage': tg.deleted.push(body); return ok(true);
    default: return bad(404, 'unknown ' + method);
  }
};
let sid = 0;
function post(chatId, text, { edit = false, id } = {}) {
  const message_id = id || ++sid; if (id && id > sid) sid = id;
  tg.updates.push({ update_id: ++tg.uid, [edit ? 'edited_channel_post' : 'channel_post']: { message_id, chat: { id: Number(chatId), type: 'channel', title: (tg.chats[chatId] || { title: 'Autre' }).title }, text, date: Math.floor(Date.now() / 1000) } });
  return message_id;
}
const ch = (id) => mb.status().channels.find((c) => c.id === id);
const sentTo = (dest) => tg.sent.filter((s) => s.chat_id === dest);

test('lecture des messages : format exact, mises en page voisines, bilans écartés', () => {
  assert.deepEqual(mb.parsePrediction('⚜️ #1108 | ♦️ | ⏳'), { target: 1108, suit: '♦', status: 'pending', rank: null });
  assert.equal(mb.parsePrediction('⚜️ #1108 | ❤️ | ✅1️⃣').rank, 1);
  assert.equal(mb.parsePrediction('⚜️ #1108 | ♠️ | ❌').status, 'lost');
  const loose = mb.parsePrediction('🎯 N°1109 — ♣️ — ✅2️⃣');
  assert.equal(loose.target, 1109); assert.equal(loose.suit, '♣'); assert.equal(loose.status, 'won'); assert.equal(loose.rank, 2);
  assert.equal(mb.parsePrediction('Jeu #1110 ♥️ ❌').status, 'lost');
  assert.equal(mb.parsePrediction('⚜️ #𝟏𝟏𝟏𝟏 | ♦️ | ⏳').target, 1111);
  assert.equal(mb.parsePrediction('📊 BILAN #12 : ♦️ 45 %'), null);
  assert.equal(mb.parsePrediction('Bonjour à tous'), null);
});

test('identifiants de canaux : -100…, chiffres seuls, @nom, liens t.me', () => {
  assert.equal(mb.normalizeId(' -1003329818758 '), '-1003329818758');
  assert.equal(mb.normalizeId('3329818758'), '-1003329818758');
  assert.equal(mb.normalizeId('1003329818758'), '-1003329818758');
  assert.equal(mb.normalizeId('https://t.me/c/3329818758/55'), '-1003329818758');
  assert.equal(mb.normalizeId('https://t.me/mon_canal'), '@mon_canal');
  assert.equal(mb.normalizeId('mon_canal'), '@mon_canal');
});

test('enregistrer les canaux ne répond plus « contrôle en cours » pendant la lecture, et garde l’activation', async () => {
  await mb.configure({ token: '123456:ABC_def', sources: SRC_A, destinations: DEST_1 });
  await mb.start();
  assert.equal(mb.status().enabled, true);
  tg.delay = 60;
  const tick = mb.monitorTick();                                   // lecture automatique en cours…
  const out = await mb.configure({ destinations: `${DEST_1}\n${DEST_2}` });   // …l'enregistrement attend au lieu d'échouer
  await tick; tg.delay = 0;
  assert.equal(out.paused, false);
  const s = mb.status();
  assert.equal(s.enabled, true);
  assert.deepEqual(s.destinations, [DEST_1, DEST_2]);
});

test('canal inconnu : message précis, bot en pause, erreur durable ; la correction se fait sans ressaisir le token', async () => {
  await assert.rejects(mb.configure({ sources: `${SRC_A}\n-1009999999999` }), /introuvable ou inaccessible/);
  assert.equal(mb.status().enabled, false);
  assert.match(mb.status().lastError, /-1009999999999/);
  await mb.monitorTick();                                          // la lecture automatique n'efface plus l'erreur
  assert.match(mb.status().lastError, /-1009999999999/);
  await mb.configure({ sources: `${SRC_A}\n${SRC_B}` });
  await mb.start();
  const s = mb.status();
  assert.equal(s.enabled, true); assert.equal(s.lastError, null);
  assert.deepEqual(s.channels.map((c) => c.id), [SRC_A, SRC_B]);
});

test('diagnostic : message non reconnu et canal non surveillé', async () => {
  post(SRC_A, 'Bonjour, ceci n’est pas une prédiction');
  post(OTHER, '⚜️ #1 | ♦️ | ⏳');
  await mb.monitorTick();
  assert.equal(ch(SRC_A).unparsed, 1);
  assert.match(ch(SRC_A).lastUnparsedText, /Bonjour/);
  assert.ok(mb.status().foreign.some((f) => f.id === OTHER));
});

test('cycle complet : perte → annonce → prédiction suivante retransmise → résultat édité → libération', async () => {
  const before = sentTo(DEST_1).length;
  post(SRC_A, '⚜️ #1108 | ♦️ | ❌'); await mb.monitorTick();
  assert.equal(ch(SRC_A).phase, 'armed');
  assert.equal(sentTo(DEST_1).length, before + 1);                 // annonce « soyez prêt »
  const idPred = post(SRC_A, '⚜️ #1109 | ❤️ | ⏳'); await mb.monitorTick();
  assert.equal(ch(SRC_A).phase, 'verifying');
  assert.equal(sentTo(DEST_1).length, before + 2); assert.equal(sentTo(DEST_2).length >= 1, true);
  assert.ok(tg.deleted.length >= 2);                               // l'annonce est supprimée dans les deux canaux d'envoi
  post(SRC_A, '⚜️ #1109 | ❤️ | ✅1️⃣', { edit: true, id: idPred }); await mb.monitorTick();
  assert.equal(ch(SRC_A).phase, 'waiting');
  assert.ok(tg.edits.some((e) => /✅1️⃣/.test(e.text)));
});

test('canal bloqué en « vérification » : résultat posté en NOUVEAU message, ou prédiction bien plus récente', async () => {
  post(SRC_A, '⚜️ #3000 | ♦️ | ❌'); await mb.monitorTick();
  post(SRC_A, '⚜️ #3001 | ♥️ | ⏳'); await mb.monitorTick();
  assert.equal(ch(SRC_A).phase, 'verifying');
  post(SRC_A, '⚜️ #3001 | ♥️ | ✅2️⃣'); await mb.monitorTick();    // résultat dans un autre message
  assert.equal(ch(SRC_A).phase, 'waiting');

  post(SRC_A, '⚜️ #4000 | ♦️ | ❌'); await mb.monitorTick();
  post(SRC_A, '⚜️ #4001 | ♥️ | ⏳'); await mb.monitorTick();
  assert.equal(ch(SRC_A).phase, 'verifying');
  post(SRC_A, '⚜️ #4010 | ♠️ | ⏳'); await mb.monitorTick();      // le résultat de #4001 n'est jamais arrivé
  assert.equal(ch(SRC_A).phase, 'waiting');
  assert.ok(ch(SRC_A).releases >= 1);
});

test('simulate : une règle « 2 pertes de suite » bat « 1 perte » quand les pertes vont par deux', () => {
  const seq = []; for (let i = 0; i < 12; i++) seq.push(...['won', 'won', 'won', 'lost', 'lost'].map((s) => ({ s, r: s === 'won' ? 0 : null })));
  const one = mb.simulate(seq, { mode: 'perte', losses: 1, rattrapage: 2 }, 4);
  const two = mb.simulate(seq, { mode: 'perte', losses: 2, rattrapage: 2 }, 4);
  assert.ok(two.rate > one.rate); assert.equal(Math.round(two.rate * 100), 100);
});

test('proposition intelligente : créée seule après une perte, jamais appliquée sans validation, valider / refuser', async () => {
  // deux canaux, résultats groupés par deux pertes : 1 perte de suite fait mal, 2 pertes de suite réussit
  let target = 10000;
  const feed = async (chan, results) => {
    for (const r of results) {
      const id = post(chan, `⚜️ #${++target} | ♦️ | ⏳`); await mb.monitorTick();
      post(chan, `⚜️ #${target} | ♦️ | ${r}`, { edit: true, id }); await mb.monitorTick();
    }
  };
  const pattern = []; for (let i = 0; i < 14; i++) pattern.push('✅0️⃣', '✅0️⃣', '✅0️⃣', '❌', '❌');
  await mb.resetCycles();
  await feed(SRC_A, pattern); await feed(SRC_B, pattern);
  let s = mb.status();
  const a = s.proposals.find((p) => p.source === SRC_A && p.status === 'pending');
  const b = s.proposals.find((p) => p.source === SRC_B && p.status === 'pending');
  assert.ok(a && b, 'une proposition en attente par canal');
  assert.match(a.proposed, /2 pertes de suite/);
  assert.ok(a.stats.proposed.rate > a.stats.current.rate);
  assert.equal(ch(SRC_A).rule.losses, 1);                          // rien n'est appliqué tant que l'administrateur n'a pas validé
  assert.equal(ch(SRC_B).rule.losses, 1);
  assert.equal(s.pendingProposals, 2);

  mb.acceptProposal(a.id);                                         // l'administrateur valide A
  assert.equal(ch(SRC_A).rule.losses, 2);
  mb.rejectProposal(b.id);                                         // et refuse B
  assert.equal(ch(SRC_B).rule.losses, 1);
  s = mb.status();
  assert.equal(s.proposals.find((p) => p.id === a.id).status, 'accepted');
  assert.equal(s.proposals.find((p) => p.id === b.id).status, 'rejected');
  assert.throws(() => mb.acceptProposal(a.id), /déjà traitée/);
  const again = mb.analyzeNow({ source: SRC_B });                  // une règle refusée n'est pas reproposée aussitôt
  assert.match(again.message, /refusée récemment|reste la meilleure/);
  assert.equal(mb.status().proposals.filter((p) => p.source === SRC_B && p.status === 'pending').length, 0);
});

test('réglages de l’analyse intelligente', () => {
  mb.configureAi({ afterLosses: 0, onRattrapage: 4, every: 25, minSamples: 12, margin: 8, enabled: true });
  const ai = mb.status().ai;
  assert.deepEqual([ai.afterLosses, ai.onRattrapage, ai.every, ai.minSamples, ai.margin], [0, 4, 25, 12, 8]);
  assert.throws(() => mb.configureAi({ notifyChatId: 'pas un id' }), /notification/);
});

test('token du site : aucun second lecteur getUpdates, les messages arrivent par le bot principal', async () => {
  mb.setMainToken(() => '777000:MAIN_TOKEN');
  await mb.configure({ useMainToken: true, sources: `${SRC_A}\n${SRC_B}`, destinations: `${DEST_1}\n${DEST_2}` });
  assert.equal(mb.status().sharedToken, true);
  await mb.start();
  const polls = tg.polls; const before = sentTo(DEST_1).length;
  const feedShared = async (text, opts = {}) => { const id = opts.id || ++sid; mb.onChannelPost({ message_id: id, chat: { id: Number(SRC_A), type: 'channel', title: 'Source A' }, text, date: Math.floor(Date.now() / 1000) }, !!opts.edit); await mb.monitorTick(); return id; };
  await feedShared('⚜️ #6999 | ♦️ | ❌');                       // la règle de A est « 2 pertes de suite » (proposition validée plus haut)
  await feedShared('⚜️ #7000 | ♦️ | ❌');
  assert.equal(ch(SRC_A).phase, 'armed');
  const id = await feedShared('⚜️ #7001 | ♥️ | ⏳');
  assert.equal(ch(SRC_A).phase, 'verifying'); assert.ok(sentTo(DEST_1).length >= before + 2);
  await feedShared('⚜️ #7001 | ♥️ | ✅0️⃣', { id, edit: true });
  assert.equal(ch(SRC_A).phase, 'waiting');
  assert.equal(tg.polls, polls, 'Miracle bot ne doit plus appeler getUpdates avec le token du site');
});
