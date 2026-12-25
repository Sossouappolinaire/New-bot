// jeux enregistrés par Supabase (clé publique, lecture seule)
const api = require('./api');
const config = require('./config');
const URL_ = config.SUPABASE_URL + '/rest/v1/sabot_jeux';
const KEY = config.SUPABASE_KEY;

// jeux des `minutes` dernières minutes, du plus ancien au plus récent
async function games(minutes) {
  const since = new Date(Date.now() - minutes * 60000).toISOString(), rows = [];
  for (let offset = 0; offset < 3000; offset += 1000) {
    const r = await fetch(`${URL_}?select=brut&maj=gte.${since}&order=id.asc&limit=1000&offset=${offset}`,
      { headers: { apikey: KEY }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('Supabase HTTP ' + r.status);
    const page = await r.json();
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows.flatMap(x => api.parseChamp({ Value: { G: [x.brut] } }));
}
// réglages Telegram et prédiction en attente, protégés par SABOT_CLE
async function rpc(name, body) {
  const r = await fetch(`${config.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: { apikey: KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ cle: config.SABOT_CLE, ...body }), signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error('Supabase HTTP ' + r.status);
  return r.status === 204 ? null : r.json().catch(() => null);
}
const load = () => rpc('sabot_lire');
const keep = (champ, valeur) => rpc('sabot_ecrire', { champ, valeur });
const record = (p, result, player) => rpc('sabot_prediction', { p_id: p.id, p_numero: p.game, p_costume: p.suit, p_resultat: result, p_joueur: player || null });
// A Miroir et B Division : calculées et envoyées sur Telegram par la base, le site les affiche seulement
const abdallah = () => rpc('sabot_abdallah_lire');
module.exports = { games, load, keep, record, abdallah };
