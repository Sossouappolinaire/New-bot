import {test} from 'node:test';
import assert from 'node:assert/strict';
import {messageText,observeResult,reconcileMessages} from '../delivery.js';
const message=()=>({target:1108,favorite:'♦',status:'sent',channel:'-1001234567890',messageId:42,text:'⚜️ #1108 | ♦️ | ⏳'});
const game=(n,hit=false)=>({n,p:[['2',hit?'♦':'♣'],['5','♠']]});
test('success at predicted round has offset zero',()=>{
 assert.deepEqual(observeResult(message(),[game(1108,true)]),{status:'won',winOffset:0,resolvedNumber:1108});
});
for(const offset of [1,2,3])test(`success at N+${offset} resolves at that offset`,()=>{
 const games=Array.from({length:offset+1},(_,i)=>game(1108+i,i===offset));
 assert.deepEqual(observeResult(message(),games),{status:'won',winOffset:offset,resolvedNumber:1108+offset});
});
test('a miss at N stays pending until later rounds',()=>{
 const m=message();assert.equal(observeResult(m,[game(1108)]),null);assert.equal(m.status,'sent');
 assert.equal(observeResult(m,[game(1109),game(1110)]),null);
});
test('N+3 is the final allowed round, N+4 is never used',()=>{
 assert.deepEqual(observeResult(message(),[game(1108),game(1109),game(1110),game(1111),game(1112,true)]),{status:'lost',resolvedNumber:1111});
});
test('missing rounds do not count as losses',()=>{
 assert.equal(observeResult(message(),[game(1108),game(1110),game(1111)]),null);
});
test('observations survive persisted state between polls',()=>{
 const m=message();observeResult(m,[game(1108)]);const restored=JSON.parse(JSON.stringify(m));
 assert.deepEqual(observeResult(restored,[game(1109,true)]),{status:'won',winOffset:1,resolvedNumber:1109});
});
test('resolving edits the original Telegram message ID, only once',async()=>{
 const m=message();const edits=[];const io={edit:async payload=>{edits.push(payload)},save:()=>{}};
 await reconcileMessages([m],[game(1108,true)],io);
 assert.equal(m.status,'won');assert.equal(m.winOffset,0);
 assert.equal(edits.length,1);assert.equal(edits[0].message_id,42);assert.equal(edits[0].chat_id,m.channel);
 assert.equal(m.text,messageText({...m,status:'won',winOffset:0}));
 await reconcileMessages([m],[game(1108,true)],io);assert.equal(edits.length,1);
});
test('failed edit retries the same message without another broadcast',async()=>{
 const m=message();let attempts=0;const ids=[];
 const io={edit:async payload=>{ids.push(payload.message_id);if(++attempts===1)throw new Error('Simulated connection failure')},save:()=>{}};
 await reconcileMessages([m],[game(1108,true)],io);assert.equal(m.editNeeded,true);
 await reconcileMessages([m],[],io);assert.equal(m.editNeeded,false);assert.deepEqual(ids,[42,42]);
});