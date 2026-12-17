import {completedGames,completedText} from './completed.js';
const el=id=>document.getElementById(id);let signedIn=false;
async function request(url,data){const res=await fetch(url,{method:data===undefined?'GET':'POST',headers:data===undefined?{}:{'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});const result=await res.json();if(!res.ok)throw new Error(result.error||'Demande impossible');return result}
function feedback(message){el('feedback').textContent=message}
async function act(fn){try{await fn()}catch(e){feedback(e.message)}}
function renderState(s){
 el('liveState').textContent=`${s.enabled?'Bot actif':'Bot en pause'} · Jeu live : ${s.live==null?'—':'N'+s.live} · ${s.error||'Dernier contrôle : '+(s.checked?new Date(s.checked).toLocaleTimeString('fr-FR'):'—')}`;
 el('tokenState').textContent=s.tokenSet?'Token enregistré et protégé. Laissez le champ vide pour le conserver.':'Token non configuré.';
 if(document.activeElement!==el('channel'))el('channel').value=s.channel;
 for(const [id,key] of [['th','threshold'],['ab','absence'],['sm','maxStreak']])if(document.activeElement!==el(id))el(id).value=s[key];
 const games=completedGames(s.games);
 el('src').value=completedText(games);
 el('completedState').textContent=games.length?`${games.length} jeux terminés · dernier jeu : N${games.at(-1).n} · analyse automatique`:'En attente des premiers jeux terminés du flux Baccara.';
 window.fusion2Render(games,s.live);
 el('deliveryHistory').replaceChildren();const names={sent:'Envoyée',won:'Gagnée',lost:'Perdue',pending:'En cours',uncertain:'À vérifier',skipped:'Esquivée'};
 s.messages.slice(0,50).forEach(m=>{const p=document.createElement('p');p.className='chip';p.textContent=`${m.text??`N${m.target} · ${m.favorite}`} · ${names[m.status]||m.status}${m.editNeeded?' · Modification Telegram en attente':''} · ${new Date(m.at).toLocaleTimeString('fr-FR')}`;el('deliveryHistory').append(p)});
}
async function refresh(){if(signedIn)renderState(await request('/api/state'))}
el('authForm').onsubmit=e=>{e.preventDefault();act(async()=>{await request('/api/auth',{password:el('password').value});el('password').value='';signedIn=true;el('auth').hidden=true;el('app').hidden=false;await refresh()})};
el('configForm').onsubmit=e=>{e.preventDefault();act(async()=>{await request('/api/config',{token:el('token').value,channel:el('channel').value,threshold:+el('th').value,absence:+el('ab').value,maxStreak:+el('sm').value});el('token').value='';feedback('Configuration enregistrée. Testez le canal puis activez le bot.');await refresh()})};
for(const [id,url] of [['start','start'],['stop','stop'],['test','test'],['refresh','refresh']])el(id).onclick=()=>act(async()=>{await request('/api/'+url,{});feedback(id==='test'?'Message de test envoyé.':'Commande effectuée.');await refresh()});
el('logout').onclick=()=>act(async()=>{await request('/api/logout',{});location.reload()});
request('/api/session').then(async s=>{signedIn=s.authenticated;el('authNote').textContent=s.configured?'Connectez-vous avec votre mot de passe administrateur.':'Première visite : créez votre mot de passe administrateur (12 caractères minimum).';el('auth').hidden=signedIn;el('app').hidden=!signedIn;await refresh()}).catch(()=>{el('authNote').textContent='Connexion au serveur impossible.'});
setInterval(()=>{if(signedIn)act(refresh)},5000);
