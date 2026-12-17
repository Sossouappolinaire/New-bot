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
export function publicMonitor(m){return {sources:m.sources,destination:m.destination,enabled:m.enabled,tokenSet:!!m.token,channels:m.channels,history:m.history.slice(0,50),error:m.error,checked:m.checked};}

// Durable reservations prevent automatic duplicate sends after a network ambiguity.
export async function processPost(m,post,{send,edit,save,stopRanks}){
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
   channel.phase='armed';channel.afterMessageId=channel.lastMessageId;channel.lastTarget=parsed.target;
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
}
export async function pollMonitor(m,{call,save,stopRanks}){
 if(!m.token||!m.primed)return;
 const updates=await call('getUpdates',{offset:m.offset,limit:100,timeout:0,allowed_updates:['channel_post','edited_channel_post']});
 const resolved=new Set(updates.flatMap(u=>{const p=u.channel_post??u.edited_channel_post;const r=parsePrediction(p?.text??p?.caption);return p&&r&&r.status!=='pending'?[String(p.chat?.id)+':'+p.message_id]:[];}));
 for(const update of updates){
  let post=update.channel_post??update.edited_channel_post;
  // Do not publish a prediction whose result is already queued in the same poll.
  if(post&&parsePrediction(post.text??post.caption)?.status==='pending'&&resolved.has(String(post.chat?.id)+':'+post.message_id))post=null;
  try{if(post)await processPost(m,post,{send:p=>call('sendMessage',p),edit:p=>call('editMessageText',p),save,stopRanks});}
  finally{m.offset=update.update_id+1;save();}
 }
 for(const record of m.history.filter(h=>h.editNeeded&&h.destinationMessageId)){
  try{await call('editMessageText',{chat_id:record.destination,message_id:record.destinationMessageId,text:record.text});record.editNeeded=false;save();}catch{m.error='Modification du résultat en attente.';save();}
 }
 m.checked=new Date().toISOString();save();
}
