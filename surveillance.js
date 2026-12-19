import {validChannel} from './rules.js';

export function initialMonitor(){return {token:'',sources:[],destination:'',enabled:false,offset:0,primed:false,channels:{},history:[],error:'',checked:null};}
export function validateMonitor(input,current){
 if(typeof input.sources!=='string'||typeof input.destination!=='string')throw new Error('Renseignez les canaux source et le canal d’envoi.');
 const sources=[...new Set(input.sources.split(/[\s,;]+/).filter(Boolean))];
 const destination=input.destination.trim();
 if(!sources.length||sources.length>20||sources.some(id=>!validChannel(id))||!validChannel(destination))throw new Error('Utilisez entre 1 et 20 canaux valides (-100… ou @nom).');
 if(sources.includes(destination))throw new Error('Le canal d’envoi doit être différent des canaux surveillés.');
 let token=current.token;
 if(input.token!==undefined&&input.token!==''){
  if(typeof input.token!=='string'||!/^\d+:[A-Za-z0-9_-]+$/.test(input.token))throw new Error('Token Telegram invalide.');
  token=input.token;
 }
 return {...initialMonitor(),token,sources,destination,history:current.history};
}
export function parsePrediction(text){
 if(typeof text!=='string')return null;
 const clean=text.replace(/\uFE0F/g,'');
 const match=clean.match(/^\s*⚜\s*#\s*(\d+)\s*\|\s*([♦♥❤♠♣])\s*\|\s*(.*?)\s*$/u);
 if(!match)return null;
 const target=Number(match[1]);if(!Number.isSafeInteger(target)||target<1)return null;
 const suffix=match[3];let status='pending',rank=null;
 if(suffix==='❌')status='lost';
 else if(/^✅(?:[0-9]\u20E3|R\+\d+|\d+)?$/u.test(suffix)){status='won';const n=suffix.match(/\d+/);rank=n?Number(n[0]):null;}
 else if(suffix!==''&&suffix!=='⏳')return null;
 return {target,suit:match[2].replace('❤','♥'),status,rank};
}
export function sourceId(post,sources){
 return sources.find(id=>id===String(post.chat?.id)||(id.startsWith('@')&&id.slice(1).toLowerCase()===post.chat?.username?.toLowerCase()));
}
// --- Annonce « soyez prêt » : écart maximal observé entre les prédictions d'un canal ---
export const DEFAULT_MESSAGES={
 STAKES:5,
 MIN_GAPS:3,           // nombre minimal d'écarts observés avant d'annoncer une durée
 MAX_GAP_KEEP:10800,   // écarts > 3 h ignorés (pause de nuit, interruption du canal)
 ANNONCE:'⚠️ SOYEZ PRÊT !\nUne nouvelle prédiction arrive dans moins de {duree}.\n{conseil}',
 ANNONCE_SANS_DUREE:'⚠️ SOYEZ PRÊT !\nUne nouvelle prédiction arrive très bientôt.\n{conseil}',
 // Une phrase différente à chaque annonce (jamais deux fois la même de suite).
 CONSEILS:[
   "💰 Gérez votre mise en tenant compte de votre banque : {mises} mises max.",
   "💰 Adaptez votre mise à votre banque, {mises} mises max.",
   "💰 Préparez votre banque : prévoyez {mises} mises max, pas une de plus.",
   "💰 Misez avec prudence : votre banque doit couvrir {mises} mises max.",
   "💰 Calculez votre mise de départ pour que votre banque tienne sur {mises} mises max.",
   "💰 Ne dépassez pas {mises} mises max et restez dans les limites de votre banque.",
   "💰 Votre banque d’abord : répartissez-la sur {mises} mises max.",
   "💰 Fixez votre mise selon votre banque, avec {mises} mises max au total.",
   "💰 Gardez la tête froide : {mises} mises max, selon votre banque.",
   "💰 Avant de miser, vérifiez que votre banque supporte {mises} mises max.",
   "💰 Une bonne gestion de banque : {mises} mises max, jamais plus.",
   "💰 Restez disciplinés : misez selon votre banque, {mises} mises max."
 ]
};
export function formatDuration(seconds){
 const minutes=Math.max(1,Math.ceil(seconds/60));
 if(minutes<60)return `${minutes} min`;
 const h=Math.floor(minutes/60),r=minutes%60;return r?`${h} h ${r} min`:`${h} h`;
}
export function maxGap(channel,minGaps=DEFAULT_MESSAGES.MIN_GAPS){
 const gaps=channel?.gaps;return gaps&&gaps.length>=minGaps?Math.max(...gaps):null;
}
function trackGap(channel,post,parsed,fresh,keep){
 if(!fresh||parsed.status!=='pending')return;
 const t=Number.isFinite(post.date)?post.date*1000:Date.now();
 if(channel.lastPredAt!=null&&t>channel.lastPredAt){
  const gap=Math.round((t-channel.lastPredAt)/1000);
  if(gap>0&&gap<=keep){channel.gaps??=[];channel.gaps.push(gap);if(channel.gaps.length>200)channel.gaps.splice(0,channel.gaps.length-200);}
 }
 if(channel.lastPredAt==null||t>channel.lastPredAt)channel.lastPredAt=t;
}
export function pickConseil(count,last,random=Math.random){
 if(count<=1)return 0;
 let i=Math.floor(random()*count);if(i===last)i=(i+1)%count;return i;
}
export function announcementText(channel,messages={},conseilIndex=0){
 const c={...DEFAULT_MESSAGES,...messages};const gap=maxGap(channel,c.MIN_GAPS);
 const list=Array.isArray(c.CONSEILS)&&c.CONSEILS.length?c.CONSEILS:DEFAULT_MESSAGES.CONSEILS;
 const template=gap===null?c.ANNONCE_SANS_DUREE:c.ANNONCE;
 return template.replaceAll('{conseil}',list[conseilIndex%list.length]).replaceAll('{duree}',gap===null?'':formatDuration(gap)).replaceAll('{mises}',String(c.STAKES));
}
async function announce(m,channel,io){
 if(!io.notify)return;
 const count=(io.messages?.CONSEILS?.length)||DEFAULT_MESSAGES.CONSEILS.length;
 const index=pickConseil(count,m.lastConseil,io.random);m.lastConseil=index;
 const a=channel.announce={status:'pending',text:announcementText(channel,io.messages,index),at:new Date().toISOString()};save_(io);
 try{const r=await io.notify({chat_id:m.destination,text:a.text});a.chatId=m.destination;a.messageId=r.message_id;a.status='sent';}
 catch{a.status='uncertain';}
 save_(io);
}
function save_(io){io.save()}
// Suppression de l'annonce dès que la prédiction est envoyée ; réessais espacés si Telegram refuse.
function queueAnnouncementDeletion(m,channel){
 const a=channel.announce;if(!a||a.status!=='sent'||!a.messageId)return;
 (m.deletions??=[]).push({chat_id:a.chatId,message_id:a.messageId,attempts:0,next:0});a.status='deleting';
}
export async function flushDeletions(m,{remove,save}){
 if(!remove||!m.deletions?.length)return;
 const keep=[];
 for(const d of m.deletions){
  if(Date.now()<d.next){keep.push(d);continue;}
  try{await remove({chat_id:d.chat_id,message_id:d.message_id});}
  catch{d.attempts++;d.next=Date.now()+10000;
   if(d.attempts<50){keep.push(d);m.error='Suppression de l’annonce en attente : donnez au bot le droit « Supprimer les messages » dans le canal d’envoi.';}
   else m.error='Annonce non supprimée après plusieurs essais : supprimez-la manuellement.';}
 }
 m.deletions=keep;save();
}
export function publicMonitor(m){
 const channels=Object.fromEntries(Object.entries(m.channels).map(([id,c])=>[id,{phase:c.phase,gapCount:c.gaps?.length??0,maxGapSeconds:maxGap(c,1)}]));
 return {sources:m.sources,destination:m.destination,enabled:m.enabled,tokenSet:!!m.token,channels,history:m.history.slice(0,50),error:m.error,checked:m.checked};
}

// Durable reservations prevent automatic duplicate sends after a network ambiguity.
export async function processPost(m,post,io){
 const {send,edit,save,stopRanks}=io;
 const source=sourceId(post,m.sources);const parsed=parsePrediction(post.text??post.caption);
 if(!source||!parsed||!Number.isInteger(post.message_id))return;
 const channel=m.channels[source]??={phase:'waiting',lastMessageId:0,lastTarget:null};
 const text=post.text??post.caption;
 const forwarded=m.history.find(h=>h.source===source&&h.sourceMessageId===post.message_id);
 if(forwarded&&forwarded.text!==text){
  forwarded.text=text;forwarded.editNeeded=!!forwarded.destinationMessageId;save();
 }
 if(forwarded&&forwarded.editNeeded){
  try{await edit({chat_id:forwarded.destination,message_id:forwarded.destinationMessageId,text:forwarded.text});forwarded.editNeeded=false;save();}catch{m.error='Modification du résultat en attente.';save();}
 }
 const fresh=post.message_id>channel.lastMessageId;
 if(fresh)channel.lastMessageId=post.message_id;
 trackGap(channel,post,parsed,fresh,(io.messages?.MAX_GAP_KEEP)??DEFAULT_MESSAGES.MAX_GAP_KEEP);
 if(!m.enabled){if(parsed.status!=='pending'&&channel.phase==='verifying'&&post.message_id===channel.awaitingMessageId){channel.phase='waiting';channel.awaitingMessageId=null;}save();return;}
 channel.results??={};
 if(parsed.status!=='pending'){
  const key=post.message_id+':'+parsed.status+':'+parsed.rank;
  if(channel.results[key]){save();return;}
  channel.results[key]=true;
  const keys=Object.keys(channel.results);if(keys.length>2000)delete channel.results[keys[0]];
 }
 if(parsed.status!=='pending'){
  if(channel.phase==='verifying'){
   if(post.message_id!==channel.awaitingMessageId){save();return;}
   channel.phase='waiting';channel.awaitingMessageId=null;
  }
  const trigger=parsed.status==='lost'||(parsed.status==='won'&&stopRanks.includes(parsed.rank));
  if(trigger&&channel.phase==='waiting'){
   channel.phase='armed';channel.afterMessageId=channel.lastMessageId;channel.lastTarget=parsed.target;save();
   await announce(m,channel,io);
  }
  save();return;
 }
 if(!fresh||channel.phase!=='armed'||post.message_id<=channel.afterMessageId||parsed.target===channel.lastTarget){save();return;}
 if(m.history.some(h=>h.source===source&&h.sourceMessageId===post.message_id)){save();return;}
 const record={source,sourceMessageId:post.message_id,target:parsed.target,text,destination:m.destination,status:'pending',at:new Date().toISOString(),editNeeded:false};
 m.history.unshift(record);m.history=m.history.slice(0,2000);
 channel.lastTarget=parsed.target;channel.afterMessageId=post.message_id;
 channel.phase='verifying';channel.awaitingMessageId=post.message_id;save();
 try{const result=await send({chat_id:record.destination,text});record.destinationMessageId=result.message_id;record.status='sent';save();}
 catch{record.status='uncertain';save();throw new Error('Envoi non confirmé. Aucun renvoi automatique pour éviter un doublon.');}
 queueAnnouncementDeletion(m,channel);save();
 await flushDeletions(m,io);
}
export async function pollMonitor(m,{call,save,stopRanks,messages}){
 if(!m.token||!m.primed)return;
 const updates=await call('getUpdates',{offset:m.offset,limit:100,timeout:0,allowed_updates:['channel_post','edited_channel_post']});
 const resolved=new Set(updates.flatMap(u=>{const p=u.channel_post??u.edited_channel_post;const r=parsePrediction(p?.text??p?.caption);return p&&r&&r.status!=='pending'?[String(p.chat?.id)+':'+p.message_id]:[];}));
 for(const update of updates){
  let post=update.channel_post??update.edited_channel_post;
  // Do not publish a prediction whose result is already queued in the same poll.
  if(post&&parsePrediction(post.text??post.caption)?.status==='pending'&&resolved.has(String(post.chat?.id)+':'+post.message_id))post=null;
  try{if(post)await processPost(m,post,{send:p=>call('sendMessage',p),notify:p=>call('sendMessage',p),remove:p=>call('deleteMessage',p),edit:p=>call('editMessageText',p),save,stopRanks,messages});}
  finally{m.offset=update.update_id+1;save();}
 }
 for(const record of m.history.filter(h=>h.editNeeded&&h.destinationMessageId)){
  try{await call('editMessageText',{chat_id:record.destination,message_id:record.destinationMessageId,text:record.text});record.editNeeded=false;save();}catch{m.error='Modification du résultat en attente.';save();}
 }
 await flushDeletions(m,{remove:p=>call('deleteMessage',p),save});
 m.checked=new Date().toISOString();save();
}
