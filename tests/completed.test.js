import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completedGames,completedText} from '../public/completed.js';
import {completeGame} from '../rules.js';
import {parse,engine} from '../engine.js';
const game=n=>({n,ps:7,bs:9,p:[['2','♣'],['5','♠']],b:[['5','♥'],['4','♥']],x:false});
test('automatic text is accepted by the unchanged engine',()=>{
 const text=completedText([game(662)]);assert.equal(text,'#N662. 7(2♣5♠) - 9(5♥4♥)');
 const parsed=parse(text);assert.deepEqual(parsed,[game(662)]);assert.equal(engine(parsed,3,4).t,663);
});
test('only valid complete games reach the automatic text',()=>{
 assert.equal(completedText([game(662),{...game(663),p:[['2','♣']]},{...game(664),bs:null}]),completedText([game(662)]));
});
test('games remain chronological with no duplicates after repeated checks',()=>{
 assert.deepEqual(completedGames([game(663),game(662),game(663)]).map(g=>g.n),[662,663]);
});
test('unfinished rounds never feed the engine',()=>{
 const apiGame={number:662,player:['2♣','5♠'],banker:['5♥','4♥'],playerValue:7,bankerValue:9};
 assert.equal(completeGame({...apiGame,finished:false}),null);
 assert.deepEqual(completeGame({...apiGame,finished:true}),game(662));
});
test('incomplete hands, missing scores and invalid ranks are excluded',()=>{
 assert.equal(completeGame({finished:true}),null);
 assert.equal(completeGame({number:662,finished:true,player:['2♣','?♠'],banker:['5♥','4♥'],playerValue:7,bankerValue:9}),null);
 assert.deepEqual(completedGames([{...game(662),p:[['?','♣'],['5','♠']]}]),[]);
});
