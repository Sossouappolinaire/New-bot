import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialMonitor,validateMonitor,parsePrediction,processPost,pollMonitor,publicMonitor} from '../surveillance.js';
function setup(){
 const m={...initialMonitor(),enabled:true,sources:['-10011','-10022'],destination:'-10033'};
 const sent=[],edited=[];const io={stopRanks:[3,4],send:async p=>{sent.push(p);return {message_id:sent.length+100};},edit:async p=>edited.push(p),save:()=>{}};
 const post=(id,text,source='-10011')=>processPost(m,{message_id:id,text,chat:{id:source}},io);
 return {m,sent,edited,io,post};
}
test('reads the owner’s loss, R+3 and R+4 examples',()=>{
 assert.equal(parsePrediction('⚜️ #1108 | ♦️ | ❌').status,'lost');
 assert.equal(parsePrediction('⚜️ #119 | ❤️ | ✅3️⃣').rank,3);
 assert.equal(parsePrediction('⚜️ #1389 | ♦️ | ✅4️⃣').rank,4);
 assert.equal(parsePrediction('⚜️ #1389 | ♦️ | ✅R+4').rank,4);
 assert.equal(parsePrediction('⚜️ #119 | ❤️ | ⏳').status,'pending');
 assert.equal(parsePrediction('Annonce #119 | ❤️ | ❌'),null);
 assert.equal(parsePrediction('⚜️ #119 | ❤️ | message'),null);
});
test('a loss arms only the same source and the next pending prediction is sent',async()=>{
 const {post,sent,m}=setup();
 await post(1,'⚜️ #1107 | ♦️ | ⏳');assert.equal(sent.length,0);
 await post(2,'⚜️ #1108 | ♦️ | ❌');assert.equal(sent.length,0);
 await post(3,'⚜️ #1109 | ❤️ | ⏳','-10022');assert.equal(sent.length,0);
 await post(3,'⚜️ #1109 | ❤️ | ⏳');assert.equal(sent.length,1);assert.equal(sent[0].chat_id,'-10033');
 assert.equal(m.channels['-10011'].phase,'verifying');
});
for(const rank of [3,4])test(`R+${rank} arms one prediction and waits for its verification`,async()=>{
 const {post,sent,m}=setup();
 await post(1,`⚜️ #118 | ♦️ | ✅${rank}️⃣`);assert.equal(m.channels['-10011'].phase,'armed');
 await post(2,'⚜️ #119 | ❤️ | ⏳');assert.equal(sent.length,1);assert.equal(m.channels['-10011'].phase,'verifying');
 await post(3,'⚜️ #120 | ♦️ | ⏳');assert.equal(sent.length,1);
 await post(2,'⚜️ #119 | ❤️ | ✅1️⃣');assert.equal(m.channels['-10011'].phase,'waiting');
 await post(4,'⚜️ #121 | ♦️ | ⏳');assert.equal(sent.length,1);
 await post(4,'⚜️ #121 | ♦️ | ❌');await post(5,'⚜️ #122 | ❤️ | ⏳');assert.equal(sent.length,2);
});
test('R+0, R+1 and R+2 do not trigger the next prediction',async()=>{
 const {post,m,sent}=setup();
 for(const rank of [0,1,2]){await post(rank+1,`⚜️ #${119+rank} | ❤️ | ✅${rank}️⃣`);assert.equal(m.channels['-10011'].phase,'waiting');}
 await post(4,'⚜️ #123 | ♦️ | ⏳');assert.equal(sent.length,0);
});
test('each sent prediction is verified before another send is allowed',async()=>{
 const {post,m,sent}=setup();await post(1,'⚜️ #118 | ♦️ | ❌');await post(2,'⚜️ #119 | ❤️ | ⏳');
 await post(3,'⚜️ #120 | ♦️ | ⏳');assert.equal(sent.length,1);
 await post(2,'⚜️ #119 | ❤️ | ✅3️⃣');assert.equal(m.channels['-10011'].phase,'armed');
 await post(4,'⚜️ #121 | ♦️ | ⏳');assert.equal(sent.length,2);assert.equal(m.channels['-10011'].phase,'verifying');
});
test('source edits update the original destination message without another send',async()=>{
 const {post,sent,edited}=setup();await post(1,'⚜️ #118 | ♦️ | ❌');await post(2,'⚜️ #119 | ❤️ | ⏳');
 await post(2,'⚜️ #119 | ❤️ | ✅3️⃣');await post(2,'⚜️ #119 | ❤️ | ✅3️⃣');
 assert.equal(sent.length,1);assert.equal(edited.length,1);assert.equal(edited[0].message_id,101);
});
test('failed edits are retried on the same destination ID even in pause',async()=>{
 const {post,m,io,edited}=setup();await post(1,'⚜️ #118 | ♦️ | ❌');await post(2,'⚜️ #119 | ❤️ | ⏳');
 io.edit=async()=>{throw new Error('simulated');};await post(2,'⚜️ #119 | ❤️ | ❌');assert.equal(m.history[0].editNeeded,true);
 m.token='test-only';m.primed=true;m.enabled=false;
 await pollMonitor(m,{stopRanks:[3,4],save:()=>{},call:async(method,p)=>method==='getUpdates'?[]:edited.push(p)});
 assert.equal(m.history[0].editNeeded,false);assert.equal(edited[0].message_id,101);
});
test('duplicate or uncertain sends are not resent after serialization and restart',async()=>{
 const {m,io,post}=setup();await post(1,'⚜️ #118 | ♦️ | ❌');let attempts=0;
 io.send=async()=>{attempts++;throw new Error('simulated');};await assert.rejects(()=>post(2,'⚜️ #119 | ❤️ | ⏳'));
 assert.equal(m.history[0].status,'uncertain');const restored=JSON.parse(JSON.stringify(m));
 await processPost(restored,{message_id:2,text:'⚜️ #119 | ❤️ | ⏳',chat:{id:'-10011'}},io);assert.equal(attempts,1);
});
test('pausing stops sends but preserves result updates',async()=>{
 const {post,m,sent,edited}=setup();await post(1,'⚜️ #118 | ♦️ | ❌');await post(2,'⚜️ #119 | ❤️ | ⏳');m.enabled=false;
 await post(2,'⚜️ #119 | ❤️ | ✅3️⃣');await post(3,'⚜️ #120 | ♦️ | ⏳');assert.equal(sent.length,1);assert.equal(edited.length,1);
});
test('two source cycles are independent',async()=>{
 const {post,m,sent}=setup();for(const source of m.sources){await post(1,'⚜️ #118 | ♦️ | ❌',source);await post(2,'⚜️ #119 | ❤️ | ⏳',source);}
 await post(2,'⚜️ #119 | ❤️ | ✅3️⃣');await post(3,'⚜️ #120 | ♦️ | ⏳');
 assert.equal(m.channels['-10011'].phase,'verifying');assert.equal(m.channels['-10022'].phase,'verifying');assert.equal(sent.length,3);
});
test('late verification results arm the next future prediction',async()=>{
 const {post,m}=setup();await post(1,'⚜️ #118 | ♦️ | ❌');await post(2,'⚜️ #119 | ❤️ | ⏳');await post(3,'⚜️ #120 | ♦️ | ⏳');
 await post(2,'⚜️ #119 | ❤️ | ✅3️⃣');assert.equal(m.channels['-10011'].phase,'armed');
});
test('configuration rejects loops, keeps blank token and never exposes it',()=>{
 const old={...initialMonitor(),token:'test-only'};
 assert.throws(()=>validateMonitor({sources:'-10011',destination:'-10011'},old));
 assert.throws(()=>validateMonitor({sources:'wrong',destination:'-10022'},old));
 const m=validateMonitor({sources:'-10011\n-10022\n-10011',destination:'-10033',token:''},old);
 assert.deepEqual(m.sources,['-10011','-10022']);assert.equal(m.token,old.token);assert.equal(m.enabled,false);
 assert.equal('token' in publicMonitor(m),false);
});

test('a queued completed prediction is not sent as a fresh pending prediction',async()=>{
 const {m,sent}=setup();m.token='test-only';m.primed=true;
 const texts=['⚜️ #118 | ♦️ | ❌','⚜️ #119 | ❤️ | ⏳','⚜️ #119 | ❤️ | ✅1️⃣'];
 const updates=texts.map((text,i)=>({update_id:i+1,channel_post:{chat:{id:'-10011'},message_id:i===0?1:2,text}}));
 await pollMonitor(m,{stopRanks:[3,4],save:()=>{},call:async(method,p)=>{if(method==='getUpdates')return updates;if(method==='sendMessage'){sent.push(p);return {message_id:100};}return {};}});
 assert.equal(sent.length,0);assert.equal(m.offset,4);
});
