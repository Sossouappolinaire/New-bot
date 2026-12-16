import {test} from 'node:test';import assert from 'node:assert/strict';import {future,validChannel,completeGame} from '../rules.js';import {parse,engine} from '../engine.js';
test('target must be strictly higher than live',()=>{assert.equal(future(663,662),true);assert.equal(future(662,662),false);assert.equal(future(661,662),false)});
test('original engine predicts original next round',()=>{assert.equal(engine(parse('#N662. 7(2♣5♠) - 9(5♥4♥)'),3,4).t,663)});
test('only Telegram channels are accepted',()=>{assert.equal(validChannel('-1001234567890'),true);assert.equal(validChannel('@canaltest'),true);assert.equal(validChannel('12345'),false)});
test('unfinished and incomplete API games are excluded',()=>{assert.equal(completeGame({finished:false,player:['2♣','5♠'],banker:['5♥','4♥']}),null);assert.equal(completeGame({finished:true,player:['2♣'],banker:['5♥','4♥']}),null)});
