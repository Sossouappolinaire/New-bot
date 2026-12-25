const http = require('http'); const fs = require('fs'); const path = require('path');
const bot = require('./miracle-bot');
const PASS = process.env.ADMIN_PASSWORD || '';
const routes = {
  config: (b) => bot.configure(b), start: () => bot.start(), stop: () => bot.stop(), test: () => bot.test(), reset: () => bot.resetCycles(),
  ai: (b) => bot.configureAi(b), 'proposals/analyze': (b) => bot.analyzeNow(b),
  'proposals/accept': (b) => bot.acceptProposal(b.id), 'proposals/reject': (b) => bot.rejectProposal(b.id),
};
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type + '; charset=utf-8' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') return send(res, 200, 'ok', 'text/plain');
  if (PASS) {
    const given = Buffer.from(String(req.headers.authorization || '').slice(6), 'base64').toString();
    if (given.slice(given.indexOf(':') + 1) !== PASS) { res.writeHead(401, { 'www-authenticate': 'Basic realm="Miracle bot"' }); return res.end('Mot de passe requis'); }
  }
  try {
    if (req.method === 'GET' && url === '/api/miracle-bot') return send(res, 200, bot.status());
    const name = url.replace('/api/miracle-bot/', '');
    if (req.method === 'POST' && url.startsWith('/api/miracle-bot/') && Object.hasOwn(routes, name)) {
      let raw = ''; for await (const c of req) { raw += c; if (raw.length > 100000) throw new Error('Requête trop grande'); }
      const out = await routes[name](raw ? JSON.parse(raw) : {});
      return send(res, 200, { ok: true, ...(out || {}), miracleBot: bot.status() });
    }
    if (req.method === 'GET') return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'miracle-bot-ia.html'), 'utf8'), 'text/html');
    send(res, 404, { error: 'Introuvable' });
  } catch (e) { send(res, e.status || 400, { error: e.message }); }
}).listen(process.env.PORT || 10000, () => { console.log('Miracle bot démarré'); bot.restore(); });
