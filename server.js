import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {parse,engine,engine2} from './engine.js';
import api from './api.cjs';
import {future,validChannel,completeGame} from './rules.js';
import {messageText,reconcileMessages} from './delivery.js';
const root=path.dirname(fileURLToPath(import.meta.url));
const directory=fs.existsSync('/var/data')?'/var/data':path.join(root,'data');
fs.mkdirSync(directory,{recursive:true,mode:0o700});
const file=path.join(directory,'state.json');
let state={admin:null,token:'',channel:'',channelTitle:'',enabled:false,threshold:3,absence:3,maxStreak:4,games:[],messages:[],live:null,error:'',checked:null,day:new Date().toISOString().slice(0,10)};
if(fs.existsSync(file))state={...state,...JSON.parse(fs.readFileSync(file,'utf8'))};
function save(){const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(state),{mode:0o600});fs.renameSync(tmp,file)}
const sessions=new Map();const loginAttempts=new Map();
function hash(password,salt){return scryptSync(password,salt,64)}
function authenticated(req){const sid=/fusion2_session=([^;]+)/.exec(req.headers.cookie||'')?.[1];const s=sid?sessions.get(sid):null;if(!s||s.expires<Date.now())return false;return true}
function publicState(){return {configured:!!state.admin,tokenSet:!!state.token,channel:state.channel,channelTitle:state.channelTitle,enabled:state.enabled,threshold:state.threshold,absence:state.absence,maxStreak:state.maxStreak,games:state.games,messages:state.messages,live:state.live,error:state.error,checked:state.checked}}
function reply(res,status,body){res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body))}
async function body(req){let text='';for await(const chunk of req){text+=chunk;if(text.length>300000)throw new Error('Demande trop volumineuse.')}return JSON.parse(text||'{}')}
function sameOrigin(req){const origin=req.headers.origin;if(!origin)return false;try{return new URL(origin).host===req.headers.host}catch{return false}}
async function telegram(method,payload){
 if(!state.token)throw new Error('Ajoutez le token Telegram dans Configuration.');
 let res;try{res=await fetch(`https://api.telegram.org/bot${state.token}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)})}catch{throw new Error('Telegram ne répond pas. Envoi non confirmé ; aucun nouvel essai automatique.');}
 let data;try{data=await res.json()}catch{throw new Error('Réponse Telegram invalide.');}
 // Never return or log raw provider bodies, URLs or caught fetch errors: they may contain credentials.
 if(method==='editMessageText'&&!data.ok&&data.description==='Bad Request: message is not modified')return {};
 if(!res.ok||!data.ok)throw new Error(res.status===401?'Token Telegram refusé. Saisissez-le à nouveau.':res.status===403?'Le bot ne peut pas publier dans le canal. Vérifiez ses droits administrateur.':`Telegram a refusé la demande (${res.status}). Vérifiez le canal et les droits du bot.`);
 return data.result;
}
async function verifyChannel(){
 if(!validChannel(state.channel))throw new Error('ID du canal invalide : utilisez -100… ou @nomducanal.');
 const bot=await telegram('getMe',{});const chat=await telegram('getChat',{chat_id:state.channel});
 if(chat.type!=='channel')throw new Error('Sélectionnez un canal Telegram, pas un groupe.');
 const member=await telegram('getChatMember',{chat_id:chat.id,user_id:bot.id});
 if(member.status!=='creator'&&!(member.status==='administrator'&&member.can_post_messages))throw new Error('Ajoutez le bot comme administrateur avec le droit de publier.');
 state.channelTitle=chat.title||'';save();return chat;
}
let running=false;
async function tick(){
 if(running)return;running=true;
 try{
 const today=new Date().toISOString().slice(0,10);const liveGames=await api.fetchGames();const current=liveGames[0]?.number;if(!current)throw new Error('Aucun jeu Baccara disponible actuellement.');
 if(state.day!==today||(state.live&&current<state.live-10)){state.games=[];for(const m of state.messages)if(m.status==='sent')m.status='skipped';state.day=today;}
 const completed=liveGames.map(completeGame).filter(Boolean);
 const by=new Map(state.games.map(g=>[g.n,g]));for(const g of completed)by.set(g.n,g);
 state.games=[...by.values()].sort((a,b)=>a.n-b.n).slice(-400);state.live=current;state.checked=new Date().toISOString();state.error='';save();
 await reconcileMessages(state.messages,completed,{edit:payload=>telegram('editMessageText',payload),save});
 if(!state.enabled||!state.token||!state.channel||!state.games.length)return;
 const E=engine(state.games,state.absence,state.maxStreak);if(!future(E.t,current)||!E.r.fav)return;
 if(state.messages.some(m=>m.day===state.day&&m.target===E.t&&m.channel===state.channel))return;
 const p={target:E.t,favorite:E.r.fav,secondary:E.r.sec,percent:Math.round(E.r.v[E.r.fav]/E.r.tot*100),extra:engine2(state.games)};
 if(E.fz.miss>=state.threshold){state.messages.unshift({...p,day:state.day,channel:state.channel,status:'skipped',at:new Date().toISOString()});state.messages=state.messages.slice(0,2000);save();return}
 // Fresh check immediately before durable reservation. Never send a target equal to or behind live.
 const fresh=await api.fetchGames();const now=fresh[0]?.number;if(!now||!future(p.target,now))return;
 const m={...p,day:state.day,liveAtSend:now,channel:state.channel,status:'pending',text:messageText(p),at:new Date().toISOString()};state.messages.unshift(m);state.messages=state.messages.slice(0,2000);save();
 try{const result=await telegram('sendMessage',{chat_id:m.channel,text:m.text});m.messageId=result.message_id;m.status='sent';save()}catch{m.status='uncertain';save();throw new Error('Envoi Telegram non confirmé. Aucun nouvel essai automatique pour éviter les doublons.');}
 }catch(e){state.error=e instanceof Error&&String(e.message).startsWith('API 1xbet')?'API Baccara indisponible. Nouvelle vérification au prochain passage.':e instanceof Error?e.message:'Contrôle momentanément indisponible.';save()}
 finally{running=false}
}
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
 try{
 if(url.pathname==='/health')return reply(res,200,{ok:true});
 if(url.pathname==='/api/session'&&req.method==='GET')return reply(res,200,{configured:!!state.admin,authenticated:authenticated(req)});
 if(url.pathname.startsWith('/api/')){
  if(req.method==='POST'&&!sameOrigin(req))return reply(res,403,{error:'Origine de la demande refusée.'});
  if(url.pathname==='/api/auth'&&req.method==='POST'){
   const b=await body(req);if(typeof b.password!=='string'||b.password.length<12||b.password.length>200)throw new Error('Utilisez un mot de passe de 12 à 200 caractères.');
   const ip=req.socket.remoteAddress;const attempts=loginAttempts.get(ip)||{count:0,until:0};if(attempts.until>Date.now())return reply(res,429,{error:'Trop de tentatives. Réessayez dans 15 minutes.'});
   if(!state.admin){const salt=randomBytes(16).toString('hex');state.admin={salt,hash:hash(b.password,salt).toString('hex')};save()}
   else if(!timingSafeEqual(hash(b.password,state.admin.salt),Buffer.from(state.admin.hash,'hex'))){attempts.count++;if(attempts.count>=5)attempts.until=Date.now()+900000;loginAttempts.set(ip,attempts);return reply(res,401,{error:'Mot de passe incorrect.'})}
   loginAttempts.delete(ip);const sid=randomBytes(32).toString('hex');sessions.set(sid,{expires:Date.now()+43200000});const secure=req.headers['x-forwarded-proto']==='https';res.setHeader('Set-Cookie',`fusion2_session=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secure?'; Secure':''}`);return reply(res,200,{ok:true});
  }
  if(!authenticated(req))return reply(res,401,{error:'Connexion requise.'});
  if(url.pathname==='/api/state'&&req.method==='GET')return reply(res,200,publicState());
  if(url.pathname==='/api/logout'&&req.method==='POST'){const sid=/fusion2_session=([^;]+)/.exec(req.headers.cookie||'')?.[1];sessions.delete(sid);res.setHeader('Set-Cookie','fusion2_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return reply(res,200,{ok:true})}
  if(url.pathname==='/api/config'&&req.method==='POST'){
   const b=await body(req);if(typeof b.channel!=='string'||!validChannel(b.channel.trim()))throw new Error('ID de canal invalide.');
   for(const key of ['threshold','absence','maxStreak'])if(!Number.isInteger(b[key])||b[key]<1||b[key]>20)throw new Error('Les réglages doivent être compris entre 1 et 20.');
   if(b.token!==undefined&&b.token!==''){if(typeof b.token!=='string'||!/^\d+:[A-Za-z0-9_-]+$/.test(b.token))throw new Error('Token invalide. Copiez le token complet depuis BotFather.');state.token=b.token;}
   state.channel=b.channel.trim();state.threshold=b.threshold;state.absence=b.absence;state.maxStreak=b.maxStreak;state.enabled=false;save();return reply(res,200,{ok:true,tokenSet:!!state.token});
  }
  if(url.pathname==='/api/start'&&req.method==='POST'){await verifyChannel();state.enabled=true;save();void tick();return reply(res,200,{ok:true})}
  if(url.pathname==='/api/stop'&&req.method==='POST'){state.enabled=false;save();return reply(res,200,{ok:true})}
  if(url.pathname==='/api/test'&&req.method==='POST'){await verifyChannel();await telegram('sendMessage',{chat_id:state.channel,text:'🎴 Fusion2 · Connexion au canal confirmée.'});return reply(res,200,{ok:true})}
  if(url.pathname==='/api/refresh'&&req.method==='POST'){await tick();return reply(res,200,publicState())}
  if(url.pathname==='/api/import'&&req.method==='POST'){const b=await body(req);if(typeof b.text!=='string')throw new Error('Jeux invalides.');const games=parse(b.text);if(!games.length)throw new Error('Aucun jeu reconnu.');const by=new Map(state.games.map(g=>[g.n,g]));games.forEach(g=>by.set(g.n,g));state.games=[...by.values()].sort((a,b)=>a.n-b.n).slice(-400);save();return reply(res,200,{count:games.length})}
  return reply(res,404,{error:'Commande inconnue.'});
 }
 if(req.method!=='GET')return reply(res,405,{error:'Méthode refusée.'});
 const files={'/':'index.html','/client.js':'client.js'};const filename=files[url.pathname];if(!filename)return reply(res,404,{error:'Page introuvable.'});res.writeHead(200,{'content-type':filename.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','cache-control':'no-store'});res.end(fs.readFileSync(path.join(root,'public',filename)));
 }catch{reply(res,400,{error:'Demande refusée. Vérifiez vos réglages ou réessayez.'})}
});
server.listen(10000,'0.0.0.0',()=>console.log('Fusion2 démarré sur le port 10000.'));
setInterval(()=>{if(state.enabled||state.messages.some(m=>m.status==='sent'||m.editNeeded))void tick()},5000);
// A pending message persisted before a crash is uncertain and must not be resent.
for(const m of state.messages)if(m.status==='pending')m.status='uncertain';save();
