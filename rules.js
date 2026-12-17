import {validCompleted} from './public/completed.js';
export const future=(target,live)=>Number.isInteger(target)&&Number.isInteger(live)&&target>live;
export const allowedTarget=(games,live)=>games.length>0&&future(games.at(-1).n+1,live);
export const validChannel=id=>/^-100\d+$/.test(id)||/^@[A-Za-z][A-Za-z0-9_]{4,}$/.test(id);
export function completeGame(g){
 if(!g||!Array.isArray(g.player)||!Array.isArray(g.banker))return null;
 const parse=labels=>labels.map(c=>String(c).replace(/\uFE0F/g,'').replace(/❤/g,'♥')).map(c=>c.match(/^(10|[2-9AJQK])([♠♥♣♦])$/)).filter(Boolean).map(m=>[m[1],m[2]]);
 const p=parse(g.player),b=parse(g.banker);
 if(!g.finished||p.length<2||b.length<2)return null;
 const result={n:g.number,p,b,ps:g.playerValue,bs:g.bankerValue,x:g.playerValue===g.bankerValue};
 return validCompleted(result)?result:null;
}
