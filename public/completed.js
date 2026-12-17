// Client-safe helpers shared by the live display and its tests.
const suits=new Set(['♠','♥','♣','♦']);
const validHand=hand=>Array.isArray(hand)&&hand.length>=2&&hand.length<=3&&hand.every(c=>Array.isArray(c)&&/^(10|[2-9AJQK])$/.test(c[0])&&suits.has(c[1]));
export const validCompleted=game=>!!game&&Number.isInteger(game.n)&&game.n>0&&validHand(game.p)&&validHand(game.b)&&Number.isInteger(game.ps)&&game.ps>=0&&game.ps<=9&&Number.isInteger(game.bs)&&game.bs>=0&&game.bs<=9;
export function completedGames(games){
 const by=new Map();for(const game of games??[])if(validCompleted(game))by.set(game.n,game);
 return [...by.values()].sort((a,b)=>a.n-b.n).slice(-400);
}
export const completedText=games=>completedGames(games).map(g=>`#N${g.n}. ${g.ps}(${g.p.map(c=>c.join('')).join('')}) - ${g.bs}(${g.b.map(c=>c.join('')).join('')})${g.x?' #X':''}`).join('\n');
