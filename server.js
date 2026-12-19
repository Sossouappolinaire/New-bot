import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {engine,engine2} from './engine.js';
import api from './api.cjs';
import config from './config.cjs';
import {initialMonitor,validateMonitor,publicMonitor,pollMonitor} from './surveillance.js';
import {future,validChannel,completeGame} from './rules.js';
import {messageText,reconcileMessages} from './delivery.js';
import {completedGames} from './public/completed.js';
const root=path.dirname(fileURLToPath(import.meta.url));
const directory=process.env.FUSION2_DATA_DIR||(fs.existsSync('/var/data')?'/var/data':path.join(root,'data'));
fs.mkdirSync(directory,{recursive:true,mode:0o700});
const file=path.join(directory,'state.json');
let state={admin:null,token:'',channel:'',channelTitle:'',enabled:false,threshold:3,absence:3,maxStreak:4,games:[],messages:[],live:null,error:'',checked:null,day:new Date().toISOString().slice(0,10)};
if(fs.existsSync(file))state={...state,...JSON.parse(fs.readFileSync(file,'utf8'))};
state.monitor={...initialMonitor(),...state.monitor};
// Valeurs de config.cjs : utilisées seulement si le panneau n'a encore rien enregistré.
const seed=process.env.FUSION2_NO_CONFIG_SEED?null:config.MONITOR;
if(seed){const m=state.monitor;
 if(!m.token&&seed.TOKEN)m.token=String(seed.TOKEN);
 if(!m.sources.length&&seed.SOURCES?.length)m.sources=seed.SOURCES.map(String);
 if(!m.destination&&seed.DESTINATION)m.destination=String(seed.DESTINATION);}
for(const m of state.monitor.history)if(m.status==='pending')m.status='uncertain';
function save(){const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(state),{mode:0o600});fs.renameSync(tmp,file)}
const sessions=new Map();const loginAttempts=new Map();
function hash(password,salt){return scryptSync(password,salt,64)}
function authenticated(req){const sid=/fusion2_session=([^;]+)/.exec(req.headers.cookie||'')?.[1];const s=sid?sessions.get(sid):null;if(!s||s.expires<Date.now())return false;return true}
function publicState(){return {configured:!!state.admin,tokenSet:!!state.token,channel:state.channel,channelTitle:state.channelTitle,enabled:state.enabled,threshold:state.threshold,absence:state.absence,maxStreak:state.maxStreak,games:completedGames(state.games),messages:state.messages,live:state.live,error:state.error,checked:state.checked,monitor:publicMonitor(state.monitor)}}
function reply(res,status,body){res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(body))}
async function body(req){let text='';for await(const chunk of req){text+=chunk;if(text.length>300000)throw new Error('Demande trop volumineuse.')}return JSON.parse(text||'{}')}
function sameOrigin(req){const origin=req.headers.origin;if(!origin)return false;try{return new URL(origin).host===req.headers.host}catch{return false}}
async function telegram(method,payload,token=state.token){
 if(!token)throw new Error('Ajoutez le token Telegram dans Configuration.');
 let res;try{res=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)})}catch{throw new Error('Telegram ne répond pas. Envoi non confirmé ; aucun nouvel essai automatique.');}
 let data;try{data=await res.json()}catch{throw new Error('Réponse Telegram invalide.');}
 // Never return or log raw provider bodies, URLs or caught fetch errors: they may contain credentials.
 if(method==='editMessageText'&&!data.ok&&data.description==='Bad Request: message is not modified')return {};
 if(!res.ok||!data.ok)throw new Error(res.status===401?'Token Telegram refusé. Saisissez-le à nouveau.':res.status===409?'Token déjà utilisé par une autre surveillance ou un webhook.':res.status===403?'Le bot ne peut pas publier dans le canal. Vérifiez ses droits administrateur.':`Telegram a refusé la demande (${res.status}). Vérifiez le canal et les droits du bot.`);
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
const MONITOR_STOP_RANKS=[3,4]; // Perte ou R+3/R+4 : envoyer la suivante, vérifier, puis attendre.
let monitorRunning=false;
async function monitorTick(){
 if(monitorRunning)return;monitorRunning=true;
 try{state.monitor.error='';await pollMonitor(state.monitor,{call:(method,payload)=>telegram(method,payload,state.monitor.token),save,stopRanks:MONITOR_STOP_RANKS,messages:config.MONITOR?.MESSAGES});}
 catch(e){state.monitor.error=e.message;save();}finally{monitorRunning=false;}
}
async function verifyMonitor(){
 const m=state.monitor;const call=(method,payload)=>telegram(method,payload,m.token);
 const hook=await call('getWebhookInfo',{});
 if(hook.url)throw new Error('Ce token utilise un webhook. Utilisez un bot dédié à la surveillance.');
 const bot=await call('getMe',{});const sources=[];
 for(const id of m.sources){
  const chat=await call('getChat',{chat_id:id});
  if(chat.type!=='channel')throw new Error('Chaque source doit être un canal Telegram.');
  const member=await call('getChatMember',{chat_id:chat.id,user_id:bot.id});
  if(!['administrator','creator'].includes(member.status))throw new Error('Ajoutez le bot comme administrateur de chaque canal source.');
  sources.push(String(chat.id));
 }
 const destination=await call('getChat',{chat_id:m.destination});
 if(destination.type!=='channel'||sources.includes(String(destination.id)))throw new Error('Le canal d’envoi doit être un canal distinct des sources.');
 const member=await call('getChatMember',{chat_id:destination.id,user_id:bot.id});
 if(member.status!=='creator'&&!(member.status==='administrator'&&member.can_post_messages))throw new Error('Le bot doit pouvoir publier dans le canal d’envoi.');
 m.sources=[...new Set(sources)];m.destination=String(destination.id);save();
 // Ignore queued history on first activation; never replay old predictions.
 if(!m.primed){
  while(true){const updates=await call('getUpdates',{offset:m.offset,limit:100,timeout:0,allowed_updates:['channel_post','edited_channel_post']});
   if(!updates.length)break;m.offset=updates.at(-1).update_id+1;save();}
  m.primed=true;save();
 }
}
// Activation automatique de la surveillance après déploiement (une seule fois ; une pause manuelle est respectée).
async function autoStartMonitor(){
 const m=state.monitor;
 if(!seed?.AUTO_START||state.autoStarted)return;
 if(m.enabled){state.autoStarted=true;save();return;}
 if(!m.token||!m.sources.length||!m.destination||monitorRunning)return;
 monitorRunning=true;
 try{await verifyMonitor();m.enabled=true;m.error='';state.autoStarted=true;save();console.log('Surveillance activée automatiquement.');}
 catch(e){m.error=e.message;save();}
 finally{monitorRunning=false}
}
let running=false;
async function tick(){
 if(running)return;running=true;
 try{
 const today=new Date().toISOString().slice(0,10);const liveGames=await api.fetchGames();const current=liveGames[0]?.number;if(!current)throw new Error('Aucun jeu Baccara disponible actuellement.');
 if(state.day!==today||(state.live&&current<state.live-10)){state.games=[];for(const m of state.messages)if(m.status==='sent')m.status='skipped';state.day=today;}
 const completed=liveGames.map(completeGame).filter(Boolean);
 state.games=completedGames([...state.games,...completed]);state.live=current;state.checked=new Date().toISOString();state.error='';save();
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
 if(url.pathname==='/favicon.ico'){res.writeHead(204);return res.end();}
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
  if(url.pathname.startsWith('/api/monitor/')&&req.method==='POST'){
   if(monitorRunning)return reply(res,409,{error:'Contrôle en cours. Réessayez dans quelques secondes.'});
   const action=url.pathname.slice('/api/monitor/'.length);
   if(action==='config'){state.monitor=validateMonitor(await body(req),state.monitor);save();return reply(res,200,{ok:true});}
   if(action==='stop'){state.monitor.enabled=false;save();return reply(res,200,{ok:true});}
   if(action==='start'||action==='test'){
    monitorRunning=true;
    try{await verifyMonitor();
    if(action==='start'){state.monitor.enabled=true;save();}
    else await telegram('sendMessage',{chat_id:state.monitor.destination,text:'⚜️ Fusion2 · Surveillance des canaux : connexion confirmée.'},state.monitor.token);
    return reply(res,200,{ok:true});
    }finally{monitorRunning=false;}
   }
   return reply(res,404,{error:'Commande inconnue.'});
  }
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

  return reply(res,404,{error:'Commande inconnue.'});
 }
 if(req.method!=='GET')return reply(res,405,{error:'Méthode refusée.'});
 const files={'/':'index.html','/client.js':'client.js','/completed.js':'completed.js'};const filename=files[url.pathname];if(!filename)return reply(res,404,{error:'Page introuvable.'});res.writeHead(200,{'content-type':filename.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8','cache-control':'no-store'});res.end(fs.readFileSync(path.join(root,'public',filename)));
 }catch(e){reply(res,400,{error:url.pathname.startsWith('/api/monitor/')&&e instanceof Error&&!(e instanceof SyntaxError)?e.message:'Demande refusée. Vérifiez vos réglages ou réessayez.'})}
});
const port=Number(process.env.PORT)||10000;
server.listen(port,'0.0.0.0',()=>{console.log(`Fusion2 démarré sur le port ${port}.`);void tick()});
// Always collect completed rounds, even while Telegram broadcasts are paused.
setInterval(()=>void tick(),5000);
setInterval(()=>void monitorTick(),2000);
setInterval(()=>void autoStartMonitor(),30000);setTimeout(()=>void autoStartMonitor(),3000);
// A pending message persisted before a crash is uncertain and must not be resent.
for(const m of state.messages)if(m.status==='pending')m.status='uncertain';save();
