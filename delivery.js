const suitEmoji={'♠':'♠️','♥':'♥️','♣':'♣️','♦':'♦️'};
const steps=['0️⃣','1️⃣','2️⃣','3️⃣'];
export function messageText(message){
 const suit=suitEmoji[message.favorite]??message.favorite;
 const result=message.status==='won'&&Number.isInteger(message.winOffset)&&message.winOffset>=0&&message.winOffset<=3?`✅${steps[message.winOffset]}`:message.status==='lost'?'❌':'⏳';
 return `⚜️ #${message.target} | ${suit} | ${result}`;
}
export function observeResult(message,completed){
 const observations=new Map((message.observed??[]).map(g=>[g.n,g]));
 for(const game of completed){if(game.n>=message.target&&game.n<=message.target+3)observations.set(game.n,game)}
 message.observed=[...observations.values()].sort((a,b)=>a.n-b.n);
 for(let offset=0;offset<=3;offset++){
  const game=observations.get(message.target+offset);
  // A missing or incomplete round is not a loss. Preserve pending verification.
  if(!game)return null;
  if(game.p.some(card=>card[1]===message.favorite))return {status:'won',winOffset:offset,resolvedNumber:game.n};
 }
 return {status:'lost',resolvedNumber:message.target+3};
}
export async function reconcileMessages(messages,completed,{edit,save}){
 for(const message of messages){
  if(message.status==='sent'){
   const result=observeResult(message,completed);
   if(result){Object.assign(message,result);message.editNeeded=true;message.text=messageText(message)}
   save();
  }
  if(!message.editNeeded||!message.messageId)continue;
  try{
   await edit({chat_id:message.channel,message_id:message.messageId,text:message.text});
   message.editNeeded=false;message.editFailed=false;save();
  }catch{message.editFailed=true;save()}
 }
}