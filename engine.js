// Original statistical engine preserved from the supplied predictions.html.
const S=['♠','♥','♣','♦'];
const LB={'♠':'Pique','♥':'Cœur','♣':'Trèfle','♦':'Carreau'};
const K=(a,b)=>[a,b].sort().join('');
const cnt=a=>{const o={'♠':0,'♥':0,'♣':0,'♦':0};a.forEach(s=>o[s]++);return o};
const top=o=>{let b=null,v=-Infinity;for(const k in o)if(o[k]>v){v=o[k];b=k}return v>0?b:null};
const suits=h=>h.map(x=>x[1]);
const val=c=>c==='A'?1:/^(10|J|Q|K)$/.test(c)?0:+c;

function parse(t){
t=t.replace(/\uFE0F/g,'').replace(/❤/g,'♥');
const out={};
t.split(/(?=#N\s*\d+)/i).forEach(ch=>{
const m=ch.match(/^#N\s*(\d+)/i);if(!m)return;
const rest=ch.replace(/^#N\s*\d+\.?/i,'');
const sg=[...rest.matchAll(/(\d{1,2})\s*\(([^)]*)\)/g)];if(sg.length<2)return;
const cd=s=>[...s.matchAll(/(10|[2-9AJQK])\s*([♠♣♥♦])/gi)].map(x=>[x[1].toUpperCase(),x[2]]);
const p=cd(sg[0][2]),b=cd(sg[1][2]);if(p.length<2||b.length<2)return;
out[m[1]]={n:+m[1],ps:+sg[0][1],bs:+sg[1][1],p,b,x:/#X|🟣|🔰/.test(rest)||sg[0][1]===sg[1][1]};
});
return Object.values(out).sort((a,b)=>a.n-b.n);
}

/* ---- règles ---- */
const CB={[K('♠','♣')]:'♥',[K('♥','♦')]:'♣',[K('♦','♣')]:'♠',[K('♠','♥')]:'♦'},CS={'♥':'♦','♦':'♣','♣':'♠','♠':'♥'};
const combo=h=>h[0][1]===h[1][1]?CS[h[0][1]]:(CB[K(h[0][1],h[1][1])]||null);
const PA=[K('♣','♦'),K('♠','♥'),K('♣','♠'),K('♦','♥')];
const HI={1:'♥',0:'♠'},LO={1:'♣',0:'♦'};
function cote(n){
const d=String(n).split('').map(Number);
if(d.length<=2)return LO[d[d.length-1]%2];
if(d.length>=4){const o=d.reduce((s,x)=>s+x%2,0),e=d.length-o;return o!==e?(o>e?'♣':'♦'):HI[Math.max(...d)%2]}
const m={};d.forEach(x=>m[x]=(m[x]||0)+1);
const [r,k]=Object.entries(m).sort((a,b)=>b[1]-a[1])[0].map(Number);
if(k===3)return HI[r%2];
if(k===2){const x=d.find(v=>v!==r);return r>x?HI[r%2]:(r%2===x%2?LO[r%2]:HI[r%2])}
return HI[Math.max(...d)%2];
}
const red=n=>{let s=String(n).split('').reduce((a,x)=>a+ +x,0);while(s>10)s=String(s).split('').reduce((a,x)=>a+ +x,0);return s};
const FT={1:'♣',2:'♥',3:'♠',4:'♦',5:'♣',6:'♥',7:'♠',8:'♦',9:'♣',0:'♦'};
function formule(n){const B=(n/3)*.618+String(n).split('').reduce((a,x)=>a+ +x,0)*11.11,C=B+(n%7)*4.4,E=C*1.33-9.7;return FT[((Math.floor(E)%10)+10)%10]}
const known=(c,n)=>n<=c.G[c.i].n?c.M[n]:null;
const q4=h=>{if(h.length<2||h.length>3)return null;const a=h[0][0],b=h[h.length-1][0];if(!/^(10|[2-9])/.test(a)||!/^(10|[2-9])/.test(b))return null;return {0:'♥',1:'♠',2:'♣',3:'♦'}[(+a+ +b)%4]};
const L=c=>c.G[c.i];
const miss=g=>{const a=new Set(suits(g.p).concat(suits(g.b)));const m=S.filter(s=>!a.has(s));return m.length===1?m[0]:null};
const cond=(c,ctx)=>{const key=ctx(L(c)),o=cnt([]);let n=0;for(let j=Math.max(0,c.i-400);j<c.i;j++){if(ctx(c.G[j])===key){n++;c.PS[j+1].forEach(s=>o[s]++)}}if(n<8)return null;S.forEach(s=>o[s]/=n);return top(o)};
const ST=[
{k:'Fréquence joueur',f:c=>{const a=c.G.slice(Math.max(0,c.i-19),c.i+1),o=cnt([]);a.forEach((g,j)=>{const w=a.length-1-j<3?2:1;suits(g.p).forEach(s=>o[s]+=w)});return top(o)}},
{k:'Tendance 4 jeux',f:c=>{const o=cnt([]);c.G.slice(Math.max(0,c.i-3),c.i+1).forEach(g=>new Set(suits(g.p)).forEach(s=>o[s]++));return top(o)}},
{k:'Retard de couleur',f:c=>{const o={};S.forEach(s=>{let k=0;for(let j=c.i;j>=0&&!suits(c.G[j].p).includes(s);j--)k++;o[s]=k});return top(o)}},
{k:'Miroir banquier',f:c=>top(cnt(suits(L(c).b)))},
{k:'Valeurs du joueur',f:c=>{const o=cnt([]);L(c).p.forEach(x=>o[x[1]]+=val(x[0]));return top(o)}},
{k:'Belzebut (2 cartes)',f:c=>{const a=combo(L(c).p),b=combo(L(c).b);return a&&b?null:(a||b)}},
{k:'Paires jumelles',f:c=>{const a=L(c).p[0][1],b=L(c).p[1][1];return a!==b&&PA.includes(K(a,b))?a:null}},
{k:'Cote paire',f:c=>cote(c.t)},
{k:'Terminaisons',f:c=>({2:'♦',5:'♥',6:'♣',9:'♠'})[c.t%10]||null},
{k:'Tableau du numéro',f:c=>red(c.t)%2?['♣','♥']:['♦','♠']},
{k:'Formule GANIYE',f:c=>formule(c.t)},
{k:'Signal +2 (banquier)',f:c=>{const g=known(c,c.t-2);if(!g)return null;const pc=g.p.length,bc=g.b.length;if((pc===2&&bc===3)||(pc===3&&bc===2))return null;return ({1:'♣',2:'♠',3:'♥',4:'♦'})[g.bs]||null}},
{k:'4/4 Joueur',f:c=>{const g=known(c,c.t-4);return g?q4(g.p):null}},
{k:'4/4 Banquier',f:c=>{const g=known(c,c.t-4);return g?q4(g.b):null}},
{k:'Cycle auto',f:c=>{let bp=0,bs=-1;for(let p=2;p<=12;p++){let h=0,n=0;for(let j=Math.max(0,c.i-59);j<=c.i;j++){const s=c.M[c.G[j].n-p];if(s){n++;if(suits(c.G[j].p).includes(s.p[0][1]))h++}}if(n>=15&&h/n>bs){bs=h/n;bp=p}}if(!bp)return null;c.meta.lag=bp;const s=c.M[c.t-bp];return s?s.p[0][1]:null}},
{k:'Pique après nul',f:c=>L(c).x?'♠':null},
{k:'Après nul (appris)',f:c=>cond(c,g=>g.x?1:0)},
{k:'Cartes J/B (appris)',f:c=>cond(c,g=>g.p.length+'/'+g.b.length)},
{k:'Absence → retour',f:c=>{let best=null,bv=0;S.forEach(s=>{const st=suits(L(c).p).includes(s)?1:0;let h=0,n=0;for(let j=Math.max(0,c.i-400);j<c.i;j++){if((suits(c.G[j].p).includes(s)?1:0)===st){n++;if(suits(c.G[j+1].p).includes(s))h++}}if(n>=8&&h/n>bv){bv=h/n;best=s}});return best}},
{k:'Manquante unique',f:c=>{const a=known(c,c.t-2),b=known(c,c.t-4);return (a&&miss(a))||(b&&miss(b))||null}},
{k:'Total Joueur (appris)',f:c=>cond(c,g=>g.ps)},
{k:'Total Banquier (appris)',f:c=>cond(c,g=>g.bs)},
{k:'Valeurs 5 jeux',f:c=>{const o=cnt([]);c.G.slice(Math.max(0,c.i-4),c.i+1).forEach(g=>g.p.forEach(x=>o[x[1]]+=val(x[0])));return top(o)}},
{k:'Modèle statistique',f:c=>{const i=c.i,lo=Math.max(0,i-400),T0={},T1={},P={},L0=L(c);S.forEach(s=>P[s]=[[0,0],[0,0]]);
for(let j=lo;j<i;j++){const nx=c.PS[j+1];S.forEach(s=>{const h=nx.has(s)?1:0,a=Math.min(c.GAP[s][j],5),b=c.CN[s][j];(T0[a]=T0[a]||[0,0]);(T1[b]=T1[b]||[0,0]);T0[a][0]+=h;T0[a][1]++;T1[b][0]+=h;T1[b][1]++;if(c.G[j].p.length===L0.p.length){P[s][0][1]++;P[s][0][0]+=h}if(c.G[j].ps===L0.ps){P[s][1][1]++;P[s][1][0]+=h}})}
const sm=t=>t?(t[0]+2)/(t[1]+4):.5,r={};
S.forEach(s=>{r[s]=(sm(T0[Math.min(c.GAP[s][i],5)])+sm(T1[c.CN[s][i]])+sm(P[s][0])+sm(P[s][1]))/4});return top(r)}}
];

function engine(G,AB,SM){
const M={};G.forEach(g=>M[g.n]=g);
const PS=G.map(g=>new Set(suits(g.p))),GAP={},CN={};
S.forEach(s=>{GAP[s]=[];CN[s]=[];let gp=0;G.forEach((g,j)=>{gp=PS[j].has(s)?0:gp+1;GAP[s].push(gp);let k=0;for(let q=Math.max(0,j-9);q<=j;q++)if(PS[q].has(s))k++;CN[s].push(k)})});
const ds=G.map(g=>new Set(suits(g.p)).size);
const base=ds.reduce((a,b)=>a+b,0)/G.length/4;
const base2=ds.reduce((a,d)=>a+1-((4-d)*(3-d)/2)/6,0)/G.length;
const st=ST.map(()=>({h:0,t:0,sh:0,st:0}));let cy=false;
const wt=s=>{if(s.t<5)return 1;const lr=(s.h/s.t)/base,sr=s.st>=4?(s.sh/s.st)/base:lr,m=cy?.9:.6;return Math.min(2.5,Math.max(.2,m*sr+(1-m)*lr))};
let streak={s:null,n:0};
const vote=(i,t)=>{
const c={G,i,t,M,PS,GAP,CN,meta:{}},v={'♠':0,'♥':0,'♣':0,'♦':0},sig=[];
ST.forEach((s,k)=>{let o=null;try{o=s.f(c)}catch(e){}o=o?[].concat(o):null;sig.push(o);
if(o&&o.length){const w=wt(st[k]);o.forEach(x=>v[x]+=w/o.length)}});
const av=S.filter(s=>GAP[s][i]>=AB);av.forEach(s=>v[s]=0);let blk=null;if(streak.s&&streak.n>=SM&&!av.includes(streak.s)){blk=streak.s;v[blk]=0}
const rk=S.slice().sort((a,b)=>v[b]-v[a]),tot=S.reduce((a,x)=>a+v[x],0);
return{v,sig,tot,avoid:av,blk,lag:c.meta.lag,fav:tot>0?rk[0]:null,sec:tot>0&&v[rk[1]]>0?rk[1]:null};
};
const fz={t:0,h:0,h2:0,miss:0,log:[]},rec=[];
for(let i=0;i<G.length-1;i++){
const tg=G[i+1],r=vote(i,tg.n),has=s=>tg.p.some(x=>x[1]===s);
r.sig.forEach((o,k)=>{if(o&&o.length){const s=st[k],f=o.filter(has).length/o.length;s.sh*=.9;s.st*=.9;s.t++;s.h+=f;s.st++;s.sh+=f}});
streak=r.fav?{s:r.fav,n:r.fav===streak.s?streak.n+1:1}:{s:null,n:0};
if(r.fav){fz.t++;const h=has(r.fav);if(h){fz.h++;fz.miss=0}else{fz.miss++;r.sig.forEach((o,k)=>{if(o&&o.includes(r.fav))st[k].st+=.5})}
if(h||(r.sec&&has(r.sec)))fz.h2++;fz.log.push({n:tg.n,f:r.fav,h});rec.push(h?1:0);if(rec.length>8)rec.shift();
cy=rec.length>=6&&fz.t>=14&&rec.reduce((a,b)=>a+b,0)/rec.length<fz.h/fz.t-.2}
}
const last=G[G.length-1];
return{r:vote(G.length-1,last.n+1),st,fz,base,base2,wt,cy,t:last.n+1};
}

const TG=[
{id:'val',name:'Valeur du Joueur',out:g=>g.ps,f:k=>String(k),n:3},
{id:'win',name:'Victoire',out:g=>g.ps>g.bs?'J':g.ps<g.bs?'B':'N',f:k=>({J:'Joueur',B:'Banquier',N:'Nul'})[k],n:3},
{id:'car',name:'Nombre de cartes du Joueur',out:g=>g.p.length,f:k=>k+' cartes',n:2}
];
const PRD=[
{ka:()=>0,w:8},{ka:()=>0,w:20},{ka:()=>0,w:60},
{ka:(T,G,j)=>T.out(G[j]),w:300},
{ka:(T,G,j)=>j>0?T.out(G[j-1])+','+T.out(G[j]):null,w:300},
{ka:(T,G,j)=>G[j].p.length+'/'+G[j].b.length,w:300},
{ka:(T,G,j)=>G[j].x?1:0,w:300},
{ka:(T,G,j)=>G[j].ps,w:300},
{ka:(T,G,j)=>G[j].bs,w:300},
{nx:true,w:300}
];
function pdist(T,G,i,t,P){
const o={};let n=0;const key=P.nx?t%10:P.ka(T,G,i);
for(let j=Math.max(0,i-P.w);j<i;j++){const m=P.nx?G[j+1].n%10:P.ka(T,G,j);if(m===key){n++;const k=T.out(G[j+1]);o[k]=(o[k]||0)+1}}
if(n<6)return null;for(const k in o)o[k]/=n;return o;
}
function engine2(G){
const res={},N=G.length;
TG.forEach(T=>{
const i0=Math.max(0,N-301),st=PRD.map(()=>({h:0,t:0,sh:0,st:0})),cc={};
const outs=G.slice(i0+1).map(T.out);outs.forEach(k=>cc[k]=(cc[k]||0)+1);
const maj=outs.length?Math.max(...Object.values(cc))/outs.length:0;
const wt=s=>{if(s.t<8)return 1;const lr=s.h/s.t/(maj||1),sr=s.st>=4?s.sh/s.st/(maj||1):lr;return Math.min(2.5,Math.max(.2,.6*sr+.4*lr))};
const mix=(i,t)=>{const tot={},ds=PRD.map(P=>pdist(T,G,i,t,P));
ds.forEach((d,k)=>{if(!d)return;const w=wt(st[k]);for(const c in d)tot[c]=(tot[c]||0)+w*d[c]});
const sum=Object.values(tot).reduce((a,b)=>a+b,0)||1;
return{ds,d:Object.entries(tot).map(([k,v])=>[isNaN(k)?k:+k,v/sum]).sort((a,b)=>b[1]-a[1])}};
let h=0,t=0,h1=0;
for(let i=i0;i<N-1;i++){
const m=mix(i,G[i+1].n),a=T.out(G[i+1]);
m.ds.forEach((d,k)=>{if(!d)return;const s=st[k],best=Object.entries(d).sort((x,y)=>y[1]-x[1])[0][0],ok=String(best)===String(a)?1:0;s.sh*=.92;s.st*=.92;s.t++;s.h+=ok;s.st++;s.sh+=ok});
if(m.d.length){t++;if(String(m.d[0][0])===String(a))h++;if(T.id==='val'&&Math.abs(+m.d[0][0]-a)<=1)h1++}
}
res[T.id]={d:mix(N-1,G[N-1].n+1).d,h,t,h1,maj};
});
return res;
}

export { parse, engine, engine2, S, LB, ST };
