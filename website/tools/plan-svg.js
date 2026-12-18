// Builds a stylised SVG floor plan of one level from house-data.js (rotated: front of house on the left).
const fs=require('fs'),vm=require('vm');
const ctx={window:{}};vm.runInNewContext(fs.readFileSync(process.argv[2],'utf8'),ctx);
const H=ctx.window.HOUSE, lvId=process.argv[3], out=process.argv[4];
const L=H.levels.find(l=>l.id===lvId);
const S=24, P=(x,d)=>[(d+3)*S,(x+2)*S]; // rotate
let svg=[], minD=-3,maxD=0,maxX=0;
const f=n=>n.toFixed(1);
(L.floors||[]).forEach(fl=>{const [x0,d0,x1,d1]=fl.rect;const [a,b]=P(x0,d0),[c,e]=P(x1,d1);
 svg.push(`<rect x="${f(Math.min(a,c))}" y="${f(Math.min(b,e))}" width="${f(Math.abs(c-a))}" height="${f(Math.abs(e-b))}" fill="${fl.mat==='oak'?'#ead9bd':fl.mat==='slate'?'#d7d6d2':fl.mat==='carpet'?'#e6e1d8':'#e9e3d7'}"/>`);maxD=Math.max(maxD,d1);maxX=Math.max(maxX,x1);});
// furniture
const MEAS=process.argv[5]==='measure';
const items=MEAS?[]:(L.furniture||[]).concat((H.myFurniture||[]).filter(i=>i.level===lvId));
items.forEach(it=>{ if(!it.at||it.type==='art'||it.type==='scallopPendant') return;
 let w=1.8,dd=1.8; if(Array.isArray(it.size)){w=it.size[0];dd=it.size[1]||it.size[0];} else if(typeof it.size==='number'){w=dd=it.size*0.6;}
 if(it.type==='chair'){w=1.6;dd=1.6;} if(it.type==='toilet'){w=1.4;dd=2.2;}
 const side=it.face==='left'||it.face==='right'; const wx=side?dd:w, wd=side?w:dd;
 const [cx,cy]=P(it.at[0],it.at[1]); const rw=wd*S, rh=wx*S;
 const rug=it.type==='rug', fill=rug?'none':'#fbf8f2', st=rug?'#c9b48f':'#7b8693';
 if(it.round||it.type==='plant') svg.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(Math.min(rw,rh)/2)}" fill="${it.type==='plant'?'#9bb08f':fill}" stroke="${st}" stroke-width="1.5"/>`);
 else svg.push(`<rect x="${f(cx-rw/2)}" y="${f(cy-rh/2)}" width="${f(rw)}" height="${f(rh)}" rx="3" fill="${fill}" stroke="${st}" stroke-width="1.5" ${rug?'stroke-dasharray="4 3"':''}/>`);
});
// walls with openings
(L.walls||[]).forEach(w=>{ const len=Math.hypot(w.b[0]-w.a[0],w.b[1]-w.a[1]); const ux=(w.b[0]-w.a[0])/len, ud=(w.b[1]-w.a[1])/len;
 let cuts=(w.open||[]).map(o=>[o.at-o.w/2,o.at+o.w/2,o.type]).sort((a,b)=>a[0]-b[0]); let s=0, segs=[];
 cuts.forEach(c=>{ if(c[0]>s) segs.push([s,c[0]]); s=Math.max(s,c[1]); }); if(s<len) segs.push([s,len]);
 segs.forEach(([s0,s1])=>{const [a,b]=P(w.a[0]+ux*s0,w.a[1]+ud*s0),[c,e]=P(w.a[0]+ux*s1,w.a[1]+ud*s1);
  svg.push(`<line x1="${f(a)}" y1="${f(b)}" x2="${f(c)}" y2="${f(e)}" stroke="#16212b" stroke-width="${f(Math.max(w.t*S,5))}" stroke-linecap="square"/>`);});
 cuts.filter(c=>c[2]==='window').forEach(([s0,s1])=>{const [a,b]=P(w.a[0]+ux*s0,w.a[1]+ud*s0),[c,e]=P(w.a[0]+ux*s1,w.a[1]+ud*s1);
  svg.push(`<line x1="${f(a)}" y1="${f(b)}" x2="${f(c)}" y2="${f(e)}" stroke="#8fb3c9" stroke-width="${f(Math.max(w.t*S*0.5,3))}"/>`);});
 maxD=Math.max(maxD,w.a[1],w.b[1]);maxX=Math.max(maxX,w.a[0],w.b[0]);
});
(H.rooms||[]).filter(r=>r.level===lvId).forEach(r=>{const [x,y]=P(...(r.label||r.at));
 svg.push(`<text x="${f(x)}" y="${f(y)}" text-anchor="middle" font-family="Figtree, system-ui, sans-serif" font-size="13" font-weight="600" letter-spacing=".06em" fill="#16212b">${r.name.toUpperCase()}</text>`);});
if(MEAS)(H.measures||[]).filter(m=>m.level===lvId&&m.a&&m.kind!=='fixture'&&m.a[1]<42&&m.b[1]<42).forEach(m=>{
 const [a,b]=P(...m.a),[c,e]=P(...m.b); const mx=(a+c)/2,my=(b+e)/2, vert=Math.abs(e-b)>Math.abs(c-a);
 svg.push(`<g stroke="#b5552f" stroke-width="1.6"><line x1="${f(a)}" y1="${f(b)}" x2="${f(c)}" y2="${f(e)}"/><circle cx="${f(a)}" cy="${f(b)}" r="2.6" fill="#b5552f"/><circle cx="${f(c)}" cy="${f(e)}" r="2.6" fill="#b5552f"/></g>`);
 const t=m.text.replace(/"/g,'&quot;'), tw=t.length*6.6+10;
 svg.push(`<rect x="${f(mx-tw/2)}" y="${f(my-9)}" width="${f(tw)}" height="18" rx="4" fill="#fff" stroke="#b5552f" stroke-width="1"/><text x="${f(mx)}" y="${f(my+4)}" text-anchor="middle" font-family="Figtree, system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#7a3418">${t}</text>`);
});
const W=(maxD+6)*S, Hh=(maxX+4)*S;
fs.writeFileSync(out,`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(W)} ${f(Hh)}" role="img" aria-label="${L.name} floor plan">${svg.join('')}</svg>`);
console.log(out,f(W),f(Hh),items.length);
