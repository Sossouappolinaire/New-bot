const store = require('./store');
let cfg = { token: '', chat: '' };
let error = null, queue = Promise.resolve();

async function call(method, body, c = cfg) {
  const r = await fetch(`https://api.telegram.org/bot${c.token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  const d = await r.json();
  if (!d.ok) throw new Error(d.description || 'Erreur Telegram');
  return d.result;
}
// file d'attente : un message est toujours envoyé avant d'être modifié
function enqueue(job) {
  const p = queue.then(job).then(v => { error = null; return v; }).catch(e => { error = e.message; return null; });
  queue = p; return p;
}
const ready = () => !!(cfg.token && cfg.chat);
const send = text => ready() ? enqueue(async () => ({ chat: cfg.chat, id: (await call('sendMessage', { chat_id: cfg.chat, text })).message_id })) : null;
function edit(msg, text) {
  if (msg) enqueue(async () => { const m = await msg; if (m) await call('editMessageText', { chat_id: m.chat, message_id: m.id, text }); });
}
async function save(token, chat) {
  const next = { token: String(token).trim(), chat: String(chat).trim() };
  if (!next.token || !next.chat) throw new Error('Token et ID du canal obligatoires');
  await call('sendMessage', { chat_id: next.chat, text: '🔔 Bot Sabot en direct activé.\nLes prédictions seront envoyées dans ce canal (vérification jusqu’à +3).' }, next);
  await store.keep('tg', next);
  cfg = next; error = null;
}
const restore = saved => { if (saved) cfg = saved; };
module.exports = { restore, send, edit, save, status: () => ({ ready: ready(), error }) };
