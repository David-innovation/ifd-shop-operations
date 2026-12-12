'use strict';
/* The warehouse print: a pick sheet for the whole job, then one sheet per cut off the roll. Every room keeps the same
   colour on every page so a piece can be matched to its room at a glance. A4 portrait, prints in colour or grey. */
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const m=v=>(v/100).toFixed(2);
const PALETTE=[['#fde4e7','#c51932'],['#dceafe','#1d4ed8'],['#dcf5e3','#15803d'],['#fdf0d2','#b45309'],['#ece6fd','#6d28d9'],['#d4f3f8','#0e7490'],['#fbe3f0','#be185d'],['#e8eaed','#374151']];
const FONT='Helvetica Neue, Helvetica, Arial, sans-serif';
function edges(p,index){let n=0;return (p.shape?.outlines||[]).flatMap(points=>points.map((a,i)=>{const b=points[(i+1)%points.length];return {label:'P'+(index+1)+'.'+(++n),x:p.x+a.x,y:p.y+a.y,x2:p.x+b.x,y2:p.y+b.y,length:Math.abs(a.x-b.x)+Math.abs(a.y-b.y)};}));}
const roomOf=p=>(p.sources&&p.sources[0])||p.source||p.name;
/* one colour per room, in the order rooms first appear on the roll */
function colours(bins){const map={};let n=0;for(const b of bins)for(const p of b.pieces){const k=roomOf(p);if(!(k in map))map[k]=PALETTE[n++%PALETTE.length];}return map;}
const short=name=>{const s=/ stair (\d+)$/i.exec(name);if(s)return 'Stair '+s[1];const t=/ turning step (\d+)$/i.exec(name);if(t)return 'Turn '+t[1];return name;};
/* attributes given in extra replace the defaults rather than repeating them */
function svgText(x,y,t,size,extra=''){const at={'font-family':FONT,'font-size':size,'text-anchor':'middle',fill:'#111'};for(const [,k,v] of String(extra).matchAll(/([\w:-]+)="([^"]*)"/g))at[k]=v;
 return '<text x="'+x.toFixed(1)+'" y="'+y.toFixed(1)+'" '+Object.entries(at).map(([k,v])=>k+'="'+esc(v)+'"').join(' ')+'>'+esc(t)+'</text>';}
/* a plain rectangle needs no edge schedule; only L-shapes, recesses and the like do */
const shaped=p=>!!(p.shape&&!(p.shape.outlines?.length===1&&p.shape.outlines[0].length===4));
/* split a name over two lines when it is too wide for its piece */
function lines(t,fit,px){if(t.length*px<=fit)return [t];const w=t.split(' ');let best=[t];for(let i=1;i<w.length;i++){const a=w.slice(0,i).join(' '),b=w.slice(i).join(' ');if(Math.max(a.length,b.length)*px<=fit||Math.max(a.length,b.length)<Math.max(...best.map(x=>x.length)))best=[a,b];}return best;}
let uid=0;
/* the dimensioned drawing of one cut: roll width across, cut length down, measured from the top-left corner */
function diagram(b,opts={}){
 const col=opts.colours||colours([b]),k=++uid,S=640/b.w,left=74,top=78,W=b.w*S,H=b.l*S,usable=b.usable||b.w,tol=b.w-usable,shape=b.pieces.some(shaped);
 let s='<defs><pattern id="off'+k+'" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="10" height="10" fill="#f3f4f6"/><line x1="0" y1="0" x2="0" y2="10" stroke="#d1d5db" stroke-width="3"/></pattern><pattern id="tol'+k+'" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="8" height="8" fill="#fff5f6"/><line x1="0" y1="0" x2="0" y2="8" stroke="#f3a5b1" stroke-width="2"/></pattern><marker id="arr'+k+'" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#6b7280"/></marker></defs>';
 s+=svgText(left+W/2,22,b.id+' · '+m(b.l)+' m off the '+m(b.w)+' m roll',18,'font-weight="700"');
 s+=svgText(left+W/2,42,'Pile runs down the roll · measure every piece from the top-left corner',12,'fill="#6b7280"');
 s+='<rect x="'+left+'" y="'+top+'" width="'+W+'" height="'+H+'" fill="url(#off'+k+')" stroke="#111" stroke-width="2"/>';
 if(tol>0){s+='<rect x="'+(left+usable*S)+'" y="'+top+'" width="'+tol*S+'" height="'+H+'" fill="url(#tol'+k+')"/>';s+=svgText(left+usable*S+tol*S/2+4,top+H/2,'roll tolerance '+tol+' cm',11,'fill="#c51932" transform="rotate(-90 '+(left+usable*S+tol*S/2+4)+' '+(top+H/2)+')"');}
 /* rulers: every piece edge, in metres from the top-left corner */
 const xs=[...new Set([0,b.w,...b.pieces.flatMap(p=>[p.x,p.x+p.w])])].sort((a,c)=>a-c),ys=[...new Set([0,b.l,...b.pieces.flatMap(p=>[p.y,p.y+p.l])])].sort((a,c)=>a-c);
 let lastX=-99;for(const v of xs){const x=left+v*S;s+='<line x1="'+x+'" y1="'+(top-10)+'" x2="'+x+'" y2="'+top+'" stroke="#111" stroke-width="1.5"/>';if(x-lastX>34){s+=svgText(x,top-16,m(v),12,'font-weight="600"');lastX=x;}}
 let lastY=-99;for(const v of ys){const y=top+v*S;s+='<line x1="'+(left-10)+'" y1="'+y+'" x2="'+left+'" y2="'+y+'" stroke="#111" stroke-width="1.5"/>';if(y-lastY>16){s+=svgText(left-14,y+4,m(v),12,'font-weight="600" text-anchor="end"');lastY=y;}}
 s+='<line x1="'+(left-52)+'" y1="'+(top+8)+'" x2="'+(left-52)+'" y2="'+(top+Math.min(H-8,90))+'" stroke="#6b7280" stroke-width="2" marker-end="url(#arr'+k+')"/>'+svgText(left-58,top+Math.min(H,90)/2+8,'pile',11,'fill="#6b7280" transform="rotate(-90 '+(left-58)+' '+(top+Math.min(H,90)/2+8)+')"');
 let labels='';
 b.pieces.forEach((p,i)=>{const [fill,stroke]=col[roomOf(p)]||PALETTE[i%PALETTE.length];
  const paths=p.shape?.outlines||[[{x:0,y:0},{x:p.w,y:0},{x:p.w,y:p.l},{x:0,y:p.l}]];
  const d=paths.map(path=>path.map((v,j)=>(j?'L':'M')+(left+(p.x+v.x)*S).toFixed(1)+','+(top+(p.y+v.y)*S).toFixed(1)).join(' ')+' Z').join(' ');
  s+='<path d="'+d+'" fill="'+fill+'" fill-rule="evenodd" stroke="'+stroke+'" stroke-width="2.2"/>';
  const a=(p.shape?.rects||[{x:0,y:0,w:p.w,l:p.l}]).reduce((q,r)=>r.w*r.l>q.w*q.l?r:q),cx=left+(p.x+a.x+a.w/2)*S,cy=top+(p.y+a.y+a.l/2)*S,pw=a.w*S,ph=a.l*S,fit=Math.max(30,pw-12),big=pw>150&&ph>70;
  const bx=left+(p.x+a.x)*S+14,by=top+(p.y+a.y)*S+14;
  labels+='<circle cx="'+bx+'" cy="'+by+'" r="10" fill="'+stroke+'"/>'+svgText(bx,by+4,String(i+1),11,'fill="#fff" font-weight="700"');
  const nm=short(p.name),size=m(p.l)+' × '+m(p.w)+' m';
  if(ph>=44){const px=big?8.4:6.8,ls=lines(nm,fit,px),y0=cy-(big?6:2)-(ls.length-1)*(big?9:7);ls.forEach((l,n)=>{labels+=svgText(cx,y0+n*(big?18:14),l,big?15:12,'font-weight="700"'+(l.length*px>fit?' textLength="'+fit+'" lengthAdjust="spacingAndGlyphs"':''));});labels+=svgText(cx,y0+(ls.length-1)*(big?18:14)+(big?20:15),size+(shaped(p)?' outer size':''),big?12:10,'fill="#374151"'+(size.length*6>fit?' textLength="'+fit+'" lengthAdjust="spacingAndGlyphs"':''));}
  else labels+=svgText(cx+8,cy+4,nm+' · '+size,10,'font-weight="700"'+((nm.length+size.length)*5.6>fit?' textLength="'+(fit-14)+'" lengthAdjust="spacingAndGlyphs"':''));
  if(p.turned&&ph>=90){const ty=cy+(big?40:32);labels+='<rect x="'+(cx-40)+'" y="'+ty+'" width="80" height="18" rx="9" fill="#111"/>'+svgText(cx,ty+13,'TURNED',10,'fill="#fff" font-weight="700" letter-spacing="1"');}
  if(p.join&&ph>=90&&pw>=64){const ty=cy+(big?40:32)+(p.turned?22:0);labels+='<rect x="'+(cx-30)+'" y="'+ty+'" width="60" height="18" rx="9" fill="#c51932"/>'+svgText(cx,ty+13,'JOIN',10,'fill="#fff" font-weight="700" letter-spacing="1"');}
  if(shaped(p))for(const e of edges(p,i)){const x=left+(e.x+e.x2)*S/2,y=top+(e.y+e.y2)*S/2,vertical=e.x===e.x2;labels+=svgText(x+(vertical?12:0),y+(vertical?0:-6),e.label+' · '+m(e.length)+'m',10,'stroke="#fff" stroke-width="3.5" paint-order="stroke" font-weight="600"'+(vertical?' transform="rotate(-90 '+(x+12)+' '+y+')"':''));}
 });
 labels+=svgText(left+W/2,top+H+28,shape?'Numbered edges are the actual cut outline. Hatched = offcut to keep.':'Hatched = offcut to keep.',12,'fill="#6b7280"');
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+(W+left+40).toFixed(0)+' '+(H+top+44).toFixed(0)+'" role="img" aria-label="'+esc(b.id)+' cutting diagram">'+s+labels+'</svg>';
}
/* the whole job laid along the roll, start to finish, one strip per roll width */
function rollMap(bins,col){
 const groups=[...new Set(bins.map(b=>b.w))].map(w=>({w,bins:bins.filter(b=>b.w===w)})),total=Math.max(...groups.map(g=>g.bins.reduce((n,b)=>n+b.l,0))),S=Math.min(0.62,660/total),left=12;let y=8,out='';
 for(const g of groups){const len=g.bins.reduce((n,b)=>n+b.l,0),H=g.w*S;out+=svgText(left,y+14,m(len)+' m off the '+m(g.w)+' m roll',13,'text-anchor="start" font-weight="700"');y+=26;let x=left;
  out+='<rect x="'+left+'" y="'+y+'" width="'+len*S+'" height="'+H+'" fill="#f3f4f6" stroke="#111" stroke-width="1.5"/>';
  for(const b of g.bins){for(const p of b.pieces){const [fill,stroke]=col[roomOf(p)]||PALETTE[0];out+='<rect x="'+(x+p.y*S).toFixed(1)+'" y="'+(y+p.x*S).toFixed(1)+'" width="'+(p.l*S).toFixed(1)+'" height="'+(p.w*S).toFixed(1)+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="1.2"/>';}
   out+=svgText(x+b.l*S/2,y+H+15,b.id.replace('CUT ','Cut ')+' · '+m(b.l)+' m',11,'font-weight="600"'+(b.l*S<70?' font-size="9"':''));
   x+=b.l*S;if(x<left+len*S-1)out+='<line x1="'+x+'" y1="'+(y-5)+'" x2="'+x+'" y2="'+(y+H+5)+'" stroke="#c51932" stroke-width="2" stroke-dasharray="4 3"/>';}
  out+=svgText(left+len*S+4,y+H/2+4,'end',10,'text-anchor="start" fill="#6b7280"');y+=H+30;}
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 '+y+'" role="img" aria-label="The whole job along the roll">'+out+'</svg>';
}
/* "Landing stair 1, Landing stair 2, Landing stair 3" reads as "Landing stairs 1–3" */
function names(pieces){const out=[],runs={};for(const x of pieces){const t=x.name+(x.turned?' (TURNED)':''),k=/^(.*) stair (\d+)$/.exec(x.name);if(!k){out.push(t);continue;}if(!runs[k[1]]){runs[k[1]]=[];out.push(runs[k[1]]);}runs[k[1]].push(Number(k[2]));}
 return out.map(x=>{if(typeof x==='string')return x;const pre=Object.keys(runs).find(k=>runs[k]===x),n=x.sort((a,b)=>a-b),parts=[];let a=n[0],b=n[0];for(const v of n.slice(1)){if(v===b+1){b=v;continue;}parts.push(a===b?a:a+'–'+b);a=b=v;}parts.push(a===b?a:a+'–'+b);return pre+(n.length>1?' stairs ':' stair ')+parts.join(', ');}).join(', ');}
const when=t=>{try{return new Date(t).toLocaleString('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});}catch(e){return t;}};
const box='<span class="box"></span>';
function head(job,title,sub){return `<header class="top"><div><div class="brand">FLOOR PILOT</div><div class="doc">${esc(title)}</div><div class="sub">${esc(sub)}</div></div><div class="job"><div class="ref">${esc(job.ref||job.id)}</div><div>${esc(job.customer?.name||'')}</div><div class="muted">Fitting: ${esc(job.date||'not booked')}${job.fitter?' · '+esc(job.fitter):''}</div></div></header>${job.test?'<div class="test">TEST JOB · DO NOT PICK OR CUT REAL STOCK</div>':''}`;}
function rollsText(bins){const by={};for(const b of bins)by[b.w]=(by[b.w]||0)+b.l;return Object.keys(by).sort((a,b)=>b-a).map(w=>m(by[w])+' m of '+(w/100)+' m').join(' + ');}
function legend(bins,col,job){const seen=[];for(const b of bins)for(const p of b.pieces){const k=roomOf(p);if(!seen.includes(k))seen.push(k);}return '<div class="legend">'+seen.map(k=>{const [f,s]=col[k];return '<span><i style="background:'+f+';border-color:'+s+'"></i>'+esc(job.rooms?.[k]?.name||k)+'</span>';}).join('')+'</div>';}
function pickPage(job,give,col,pages){const a=job.cuttingApproval,p=a.plan,base=a.baselineArea||job.cuttingSpec?.baselineArea||0,saved=Math.round((base-p.area)*100)/100,turned=p.bins.flatMap(b=>b.pieces.filter(x=>x.turned).map(x=>x.name));
 return `<section class="page">${head(job,'Pick sheet & cutting plan','Innovation Flooring Direct · Warehouse')}
<div class="tiles"><div><b>${p.area.toFixed(2)} m²</b><span>carpet for the job</span></div><div><b>${esc(rollsText(p.bins))}</b><span>off the roll</span></div><div><b>${p.bins.length}</b><span>${p.bins.length===1?'cut':'cuts'}</span></div><div class="${saved>0.004?'good':''}"><b>${saved>0.004?saved.toFixed(2)+' m²':'None'}</b><span>saved against cutting room by room</span></div></div>
<h2>The whole job on the roll</h2><div class="roll">${rollMap(p.bins,col)}</div>${legend(p.bins,col,job)}
<h2>Carpet cuts</h2><table><thead><tr><th class="c"></th><th>Cut</th><th>Off the roll</th><th>Pieces</th></tr></thead><tbody>${p.bins.map(b=>`<tr><td class="c">${box}</td><td><b>${esc(b.id)}</b></td><td>${m(b.l)} m × ${m(b.w)} m</td><td>${esc(names(b.pieces))}</td></tr>`).join('')}</tbody></table>
${p.joinNotes?`<p class="note join"><b>Joined rooms.</b> ${esc(p.joinNotes.replace(/^JOINS\. /,''))}</p>`:''}
${turned.length?`<p class="note"><b>Turned:</b> ${esc(turned.join(', '))} run across the room to save carpet. Plain carpet only; keep the pile one way within each room.</p>`:''}
${give.length?`<h2>Accessories to give out</h2><table><thead><tr><th class="c"></th><th style="width:24%">Item</th><th style="width:17%">Give out</th><th style="width:30%">Worked out as</th><th>For</th></tr></thead><tbody>${give.map(r=>`<tr><td class="c">${box}</td><td>${esc(r.what)}</td><td class="give">${esc(r.give)}</td><td>${esc(r.how)}</td><td>${esc(r.rooms)}</td></tr>`).join('')}</tbody></table><p class="note">Give out exactly these amounts. Anything extra is signed for by the fitter.</p>`:''}
<div class="sign"><div>Picked by<span></span></div><div>Checked by<span></span></div><div>Fitter signed for<span></span></div></div>
<footer>${a.auto?'Planned automatically by Floor Pilot':'Approved by '+esc(a.byName)} · ${esc(when(a.at))} · Plan ${esc(String(a.signature||'').slice(0,10))}${p.rollTolerance?' · '+esc(p.rollTolerance):''}</footer></section>`;}
function cutPage(job,b,i,col,pages,audit){const a=job.cuttingApproval,p=a.plan,offcuts=(b.free||[]).filter(f=>f.w>=30&&f.l>=30).sort((x,y)=>y.w*y.l-x.w*x.l).slice(0,4);
 return `<section class="page">${head(job,b.id+' of '+p.bins.length,'Carpet: '+(b.material||p.material||''))}
<div class="cutbar"><div><b>${m(b.l)} m</b><span>cut length</span></div><div><b>${m(b.w)} m</b><span>roll width</span></div><div><b>${b.pieces.length}</b><span>${b.pieces.length===1?'piece':'pieces'}</span></div><div class="info"><b>Sizes include the 10 cm allowance.</b> Do not add it again.${b.tolerance?' The '+b.tolerance+' cm strip on the right is the maker\'s width tolerance; nothing is planned in it.':''}</div></div>
<div class="draw">${diagram(b,{colours:col})}</div>
<table><thead><tr><th class="c"></th><th class="n">#</th><th>Room / piece</th><th>Length × width</th><th>From left</th><th>From top</th></tr></thead><tbody>${b.pieces.map((x,n)=>{const [f,s]=col[roomOf(x)];return `<tr><td class="c">${box}</td><td class="n"><i class="chip" style="background:${f};border-color:${s}"></i>${n+1}</td><td>${esc(x.name)}${x.turned?' <span class="tag">TURNED</span>':''}${x.join?' <span class="tag join">JOIN</span>':''}</td><td>${m(x.l)} × ${m(x.w)} m${shaped(x)?' outer size, follow the shape edges':''}</td><td>${m(x.x)} m</td><td>${m(x.y)} m</td></tr>`;}).join('')}</tbody></table>
${offcuts.length?`<p class="note"><b>Offcuts back to stock:</b> ${offcuts.map(f=>m(f.l)+' × '+m(f.w)+' m').join(', ')}. Label them with the roll and batch.</p>`:''}
${b.pieces.some(shaped)?'<h2>Exact shape edges</h2><p class="note">Metres from the roll’s top-left corner. Do not cut through a neighbouring piece to release a recess.</p><table><thead><tr><th>Piece / edge</th><th>Cut length</th><th>Start (left, top)</th><th>End (left, top)</th></tr></thead><tbody>'+b.pieces.flatMap((x,n)=>shaped(x)?edges(x,n).map(e=>'<tr><td>'+esc(x.name)+' · '+e.label+'</td><td>'+m(e.length)+' m</td><td>'+m(e.x)+', '+m(e.y)+'</td><td>'+m(e.x2)+', '+m(e.y2)+'</td></tr>'):[]).join('')+'</tbody></table>':''}
${b.together?'<p class="note join"><b>Keep this length whole until the join strip is off.</b> The strip runs down the side of more than one room, so it stays in one piece. Cut the strip off down its length first, then cut across between the rooms.</p>':''}
${b.pieces.some(x=>x.join)?'<p class="note join"><b>Join pieces on this cut.</b> Mark the pile arrow on the main piece and on every join strip before lifting them off the roll. All of them go down with the pile the same way. The 10 cm for each seam is already in the sizes.</p>':''}
<p class="note">Label every piece with the room, ${esc(job.ref||job.id)} and a pile arrow. Check the roll and dye batch before cutting. Never scale off the drawing.</p>
${audit||''}
<div class="sign"><div>Cut by<span></span></div><div>Checked by<span></span></div><div>Bay<span></span></div></div>
<footer>${esc(job.ref||job.id)} · ${esc(b.id)} · ${a.provisional?'PROVISIONAL PLAN · verify measurements before cutting · ':''}Sheet ${i+2} of ${pages}</footer></section>`;}
const CSS=`*{box-sizing:border-box}body{font:12px/1.4 ${FONT};color:#111;background:#e5e7eb;margin:0}
.tools{padding:14px 20px;background:#111;color:#fff;display:flex;gap:16px;align-items:center}.tools button{font:600 14px ${FONT};padding:12px 22px;border:0;border-radius:6px;background:#c51932;color:#fff;cursor:pointer}.tools span{color:#d1d5db}
.page{background:#fff;width:200mm;margin:18px auto;padding:10mm 11mm 8mm;break-after:page;page-break-after:always;box-shadow:0 2px 12px rgba(0,0,0,.12)}.page:last-child{break-after:auto;page-break-after:auto}
.top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #c51932;padding-bottom:8px;margin-bottom:10px}.brand{font-weight:800;letter-spacing:2px;font-size:11px;color:#c51932}.doc{font-size:22px;font-weight:800;line-height:1.15}.sub{color:#6b7280}.job{text-align:right}.job .ref{font-size:20px;font-weight:800}.muted{color:#6b7280}
.test{background:#c51932;color:#fff;font-weight:800;text-align:center;padding:5px;border-radius:4px;margin-bottom:10px;letter-spacing:.5px}
.tiles,.cutbar{display:grid;grid-template-columns:repeat(4,1fr);}.cutbar{grid-template-columns:1fr 1fr 1fr 2.2fr;}.tiles,.cutbar{gap:8px;margin:4px 0 10px}.tiles div,.cutbar div{border:1px solid #e5e7eb;border-radius:8px;padding:8px 10px;background:#fafafa}.tiles b,.cutbar b{display:block;font-size:17px;line-height:1.2}.tiles span,.cutbar span{color:#6b7280;font-size:11px}.tiles .good{background:#ecfdf3;border-color:#86efac}.cutbar .info{grid-column:span 1;font-size:11px;background:#fff7ed;border-color:#fdba74}.cutbar .info b{font-size:11px;display:inline}
h2{font-size:14px;margin:12px 0 6px;text-transform:uppercase;letter-spacing:1px}svg{display:block;width:100%;height:auto}.draw svg{max-height:158mm;margin:0 auto}
.legend{display:flex;flex-wrap:wrap;gap:6px 14px;margin:2px 0 6px}.legend span{display:inline-flex;align-items:center;gap:6px}.legend i,.chip{display:inline-block;width:14px;height:14px;border:2px solid;border-radius:3px;vertical-align:-3px;margin-right:4px}
tr{break-inside:avoid;page-break-inside:avoid}table{width:100%;border-collapse:collapse;font-size:11.5px;margin:2px 0 6px}th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:#6b7280;border-bottom:2px solid #111;padding:5px 6px}td{border-bottom:1px solid #e5e7eb;padding:6px;vertical-align:top}td.give{font-weight:800;font-size:13px;white-space:nowrap}.c{width:22px}.n{width:46px;white-space:nowrap}.box{display:inline-block;width:13px;height:13px;border:1.5px solid #111;border-radius:2px}
.tag{background:#111;color:#fff;font-size:9px;font-weight:700;padding:1px 6px;border-radius:9px;letter-spacing:.5px}.note{color:#374151;margin:6px 0}.tag.join{background:#c51932}.note.join{border-left:4px solid #c51932;padding:4px 8px;background:#fff5f6}
.sign{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:12px}.sign div{font-size:10px;text-transform:uppercase;letter-spacing:.6px;color:#6b7280}.sign span{display:block;border-bottom:1.5px solid #111;height:24px}
footer{margin-top:10px;padding-top:6px;border-top:1px solid #e5e7eb;color:#9ca3af;font-size:9.5px}.audit td,.audit th{font-size:10.5px}
@page{size:A4 portrait;margin:8mm}@media print{body{background:#fff;font-size:10.5px}.tools{display:none}.page{width:auto;margin:0;padding:0;box-shadow:none}.draw svg{max-height:122mm}.roll svg{max-height:58mm}table{font-size:10px}td{padding:3.5px 5px}th{padding:3px 5px}h2{font-size:12px;margin:8px 0 4px}.doc{font-size:19px}.tiles b,.cutbar b{font-size:14px}.tiles div,.cutbar div{padding:6px 8px}.note{margin:4px 0;font-size:10px}.sign{margin-top:8px}.sign span{height:18px}.top{padding-bottom:6px;margin-bottom:8px}td.give{font-size:11.5px}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}@media screen and (max-width:800px){.page{width:100%;margin:0;padding:12px}.tiles,.cutbar{grid-template-columns:repeat(2,1fr)}}`;
function render(job,extra={}){const a=job.cuttingApproval,p=a.plan,col=colours(p.bins),pages=p.bins.length+1,records=require('./cut-audit').history(job);
 const audit=records.length?'<h2>Recorded carpet cutters</h2><table class="audit"><thead><tr><th>Product / cut</th><th>Cut by</th><th>Recorded at</th><th>Bay</th></tr></thead><tbody>'+records.map(r=>'<tr><td>'+esc(r.product)+' · '+esc(r.label)+' · '+esc(r.rooms||'')+' · '+Number(r.length).toFixed(2)+' × '+Number(r.width||0).toFixed(2)+'m</td><td>'+esc(r.byName)+'</td><td>'+esc(r.at?new Date(r.at).toLocaleString('en-GB',{timeZone:'Europe/London'}):'Not recorded')+'</td><td>'+esc(r.bay)+'</td></tr>').join('')+'</tbody></table>':'<p class="note"><b>Cutting not yet recorded.</b> Each cut needs the cutter’s name when it is marked done.</p>';
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cutting plan · ${esc(job.ref||job.id)}</title><style>${CSS}</style></head><body><nav class="tools"><button onclick="window.print()">Print pick sheet & cutting plan</button><span>${pages} sheets · A4 portrait</span></nav>${pickPage(job,extra.giveOut||[],col,pages)}${p.bins.map((b,i)=>cutPage(job,b,i,col,pages,i===p.bins.length-1?audit:'')).join('')}</body></html>`;}
module.exports={render,diagram,edges,rollMap};
