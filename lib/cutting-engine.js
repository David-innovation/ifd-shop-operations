'use strict';
// Integer-centimetre guillotine packing. A piece keeps its orientation inside one plan; forJob tries each plain-carpet
// room both ways (turned 90°) and keeps the cheapest. Stair steps and turning blanks never turn: the pile runs down the stairs.
// A room wider than the widest roll both ways round is joined (see JOINS below); a room that fits one way is never joined.
const crypto=require('node:crypto'),shapes=require('./cutting-shapes');
const cm=x=>Math.round(Number(x)*100),area=b=>b.w*b.l;
/* Rolls are sold by their nominal width but the makers allow about 1% either way: a 4 m roll can arrive 3.96 m wide.
   Pieces are planned on the narrowest roll that could turn up, so the 10 cm trimming allowance is never eaten into. */
const tolerance=w=>Math.ceil(w*0.01);
const usable=w=>w-tolerance(w);
function planCore(input){
 const signature=crypto.createHash('sha256').update(JSON.stringify(['shape-nesting-v2-tolerance',input])).digest('hex');
 if(!input||!input.material||input.pattern!=='plain'||input.sameBatch!==true||input.pileConfirmed!==true)return {blocked:'Confirm a plain carpet, same dye batch and pile direction before planning.',signature};
 const nominal=[...new Set(input.widths||[])].map(cm).filter(w=>Number.isFinite(w)&&w>=50&&w<=600),widths=nominal.map(usable),full=Object.fromEntries(nominal.map(w=>[usable(w),w]));
 if(!widths.length||!Array.isArray(input.pieces)||!input.pieces.length||input.pieces.length>60)return {blocked:'Provide between 1 and 60 measured pieces and verified supplier roll widths.',signature};
 const pieces=input.pieces.map(p=>({...p,w:cm(p.width),l:cm(p.length)}));
 if(pieces.some(p=>p.shape&&(!p.shape.rects?.length||p.shape.rects.length>128||p.shape.w!==p.w||p.shape.l!==p.l||p.shape.rects.some(r=>![r.x,r.y,r.w,r.l].every(Number.isInteger)||r.x<0||r.y<0||r.w<=0||r.l<=0||r.x+r.w>p.w||r.y+r.l>p.l))))return {blocked:'Invalid cutting outline. Review the measured room plan.',signature};
 if(new Set(pieces.map(p=>p.id)).size!==pieces.length||pieces.some(p=>!p.id||!p.name||!Number.isFinite(p.w)||!Number.isFinite(p.l)||p.w<=0||p.l<=0||p.l>3000||p.w>Math.max(...widths)))return {blocked:'A piece is missing measurements, too wide, or has a duplicate label. Review it manually.',signature};
 pieces.sort((a,b)=>b.l-a.l||b.w-a.w||a.id.localeCompare(b.id,undefined,{numeric:true}));
 let beam=[{bins:[],cost:0}];
 for(const p of pieces){const next=[];
 for(const state of beam){
 const options=[];state.bins.forEach((b,bi)=>b.free.forEach((r,ri)=>{if(p.w<=r.w&&p.l<=r.l)options.push({bi,ri});}));
 for(const w of widths)if(p.w<=w)options.push({w});
 for(const o of options){const s={cost:state.cost,bins:state.bins.map(b=>({...b,free:b.free.map(r=>({...r})),pieces:b.pieces.slice()}))};let bi=o.bi,ri=o.ri;
 if(o.w){bi=s.bins.length;ri=0;const l=Math.ceil(p.l/10)*10;s.bins.push({w:o.w,l,pieces:[],free:[{x:0,y:0,w:o.w,l}]});s.cost+=o.w*l;}
 const b=s.bins[bi],r=b.free.splice(ri,1)[0];b.pieces.push({id:p.id,name:p.name,x:r.x,y:r.y,w:p.w,l:p.l,source:p.source||'',sources:p.sources||[p.source],pile:p.pile||'down',...(p.turned?{turned:true}:{}),...(p.join?{join:p.join}:{})});
 // Two non-overlapping offcuts, each cuttable with straight guillotine cuts.
 if(r.w>p.w)b.free.push({x:r.x+p.w,y:r.y,w:r.w-p.w,l:r.l});
 if(r.l>p.l)b.free.push({x:r.x,y:r.y+p.l,w:p.w,l:r.l-p.l});next.push(s);
 }
 }
 next.sort((a,b)=>a.cost-b.cost||a.bins.length-b.bins.length);const seen=new Set();beam=[];for(const s of next){const k=JSON.stringify(s.bins.map(b=>[b.w,b.l,b.free]));if(seen.has(k))continue;seen.add(k);beam.push(s);if(beam.length===64)break;}
 }
 const best=beam[0],used=pieces.reduce((n,p)=>n+p.w*p.l,0),baseline=Number(input.baselineArea)||0;
 const result={signature,status:'proposal',material:input.material,area:best.cost/10000,pieceArea:used/10000,waste:(best.cost-used)/10000,baselineArea:baseline,saving:baseline?Math.round((baseline-best.cost/10000)*100)/100:null,bins:best.bins.map((b,i)=>({...b,id:'CUT '+(i+1)})),pieceCount:pieces.length,notes:'Proposal only. Check measurements, allowances, roll availability, dye batch, stair template and pile arrows before approval. No stock or quote changes. This search finds a practical plan; it does not guarantee the absolute minimum.'};
 if(!pieces.some(p=>p.shape))return nominalRolls(result,full);
 const rect=Math.round(result.bins.reduce((n,b)=>n+(full[b.w]||b.w)*b.l,0))/10000,out=nominalRolls(shapes.nest(pieces,widths,result),full);
 if(out&&!out.blocked){out.rectangularArea=rect;out.shapeSaving=Math.round((rect-out.area)*100)/100;}return out;
}
/* ---------- JOINS ----------
   Only for a piece wider than the widest roll the carpet comes in. The main piece is the full usable width of the
   roll. The rest is a side strip off the same carpet with the pile running the SAME way as the main piece: a strip is
   never turned. ONE PIECE ALWAYS COMES FIRST: the strip is only split in two, end to end, when keeping it whole would
   take at least half a metre more off the roll. A whole strip is also tried running down the roll beside two or more
   cuts, so it can stay in one piece at no extra carpet. Three pieces is a last resort and is only tried when a person
   allowed it on that room (joinPieces: 3); more is never planned.
   10 cm is added across the strip for the seam, and 10 cm along it for every end-to-end seam. A strip is never cut
   narrower than 30 cm: a sliver will not hold a seam. A strip is only split when every piece is at least 1 m long: a short
   strip goes in whole. */
const JOIN_CM=10,JOIN_AUTO=2,JOIN_MAX=3,JOIN_MIN_W=30,JOIN_MIN_L=100,JOIN_SPLIT_SAVES=50;
const clipX=(rects,x0,x1)=>rects.map(r=>{const x=Math.max(r.x,x0),right=Math.min(r.x+r.w,x1);return right>x?{x,y:r.y,w:right-x,l:r.l}:null;}).filter(Boolean);
const boxOf=rects=>{const x=Math.min(...rects.map(r=>r.x)),y=Math.min(...rects.map(r=>r.y));return {x,y,w:Math.max(...rects.map(r=>r.x+r.w))-x,l:Math.max(...rects.map(r=>r.y+r.l))-y};};
function joinParts(p,maxW,k){
 const W=cm(p.width),L=cm(p.length),all=p.shape?.rects||[{x:0,y:0,w:W,l:L}],drops=Math.max(1,Math.floor(W/maxW)),rem=W-drops*maxW,isShape=!!p.shape&&!(all.length===1&&all[0].w===W&&all[0].l===L);
 /* the strip goes on the side that needs the smaller strip; level, it goes on the far side */
 const far=clipX(all,drops*maxW,W),near=clipX(all,0,rem),side=rem>0&&near.length&&(!far.length||boxOf(near).w*boxOf(near).l<boxOf(far).w*boxOf(far).l)?'near':'far',rest=rem>0?(side==='near'?near:far):[],start=side==='near'?rem:0;
 const base={source:p.source,sources:p.sources,pile:p.pile,...(p.turned?{turned:true}:{})},out=[];
 for(let d=0;d<drops;d++){const rects=clipX(all,start+d*maxW,start+(d+1)*maxW);if(!rects.length)continue;const b=boxOf(rects),name=p.name+(drops>1?' piece '+(d+1)+' of '+drops:' main piece'),id=drops>1?p.id+'-drop-'+(d+1):p.id,join={room:p.id,role:'main',part:d+1,parts:drops};
  if(!isShape){out.push({...base,id,name,width:b.w/100,length:b.l/100,join});continue;}
  const moved=shapes.union(rects.map(r=>({...r,x:r.x-b.x,y:r.y-b.y})));out.push({...base,id,name,width:b.w/100,length:b.l/100,join,shape:{version:1,allowanceCm:p.shape.allowanceCm??5,rects:moved,outlines:shapes.outlines(moved),w:b.w,l:b.l,area:moved.reduce((n,r)=>n+r.w*r.l,0)}});}
 let strip=null;
 if(rest.length){const b=boxOf(rest),w=Math.min(Math.max(b.w+JOIN_CM,JOIN_MIN_W),maxW),each=Math.ceil((b.l+(k-1)*JOIN_CM)/k);strip={width:w,length:b.l,pieces:k,each,side};
  for(let i=1;i<=k;i++)out.push({...base,id:p.id+'-join-'+i,name:p.name+' join strip'+(k>1?' '+i+' of '+k:''),width:w/100,length:each/100,join:{room:p.id,role:'strip',part:i,parts:k}});}
 return {pieces:out,info:{id:p.id,name:p.name,drops,mainWidth:maxW,strip,seamCm:JOIN_CM}};
}
function plan(input){
 const usableW=[...new Set(input?.widths||[])].map(cm).filter(w=>Number.isFinite(w)&&w>=50&&w<=600).map(usable);
 if(!input||!Array.isArray(input.pieces)||!usableW.length)return planCore(input);
 const maxW=Math.max(...usableW),wide=input.pieces.filter(p=>p&&!p.noJoin&&!p.shape?.continuous&&cm(p.width)>maxW&&cm(p.length)>0);
 if(!wide.length)return planCore(input);
 const signature=crypto.createHash('sha256').update(JSON.stringify(['shape-nesting-v2-tolerance',input])).digest('hex'),choice=new Map(wide.map(p=>[p.id,1]));let info=[];
 const parts=()=>{info=[];const pieces=[],whole=[];for(const p of input.pieces){if(!choice.has(p.id)){pieces.push(p);continue;}const j=joinParts(p,maxW,choice.get(p.id));info.push(j.info);for(const x of j.pieces)(x.join.role==='strip'&&x.join.parts===1?whole:pieces).push(x);}return {pieces,whole};};
 /* every piece packed in the usual way */
 const nested=()=>{const x=parts();return planCore({...input,pieces:x.pieces.concat(x.whole)});};
 /* whole strips laid down the roll beside two or more cuts, which then come off as one length */
 const beside=()=>{const x=parts();if(!x.whole.length||!x.pieces.length)return null;const r=planCore({...input,pieces:x.pieces});if(!r||r.blocked)return null;
  for(const s of x.whole.map(p=>({...p,w:cm(p.width),l:cm(p.length)})).sort((a,b)=>b.l-a.l)){if(!alongside(r,s))return null;}
  return retotal(r);};
 const score=r=>!r||r.blocked?Infinity:Math.round(r.area*10000);
 const evaluate=()=>{const a=nested(),ia=info,b=beside(),ib=info;if(b&&score(b)<score(a)){info=ib;return b;}info=ia;return a;};
 let best=evaluate(),bestInfo=info;
 /* one piece first: two (or, with a person's say-so, three) only when it saves at least half a metre of roll */
 const worth=JOIN_SPLIT_SAVES*Math.min(...[...new Set(input.widths||[])].map(cm).filter(w=>Number.isFinite(w)&&w>=50&&w<=600));
 for(const p of wide){const most=Number(p.joinPieces)>=3?JOIN_MAX:JOIN_AUTO;let keep=1;
  for(let k=2;k<=most;k++){choice.set(p.id,k);const split=joinParts(p,maxW,k).info.strip;if(!split||split.each<JOIN_MIN_L)break;const r=evaluate();if(score(best)-score(r)>=worth){best=r;bestInfo=info;keep=k;}}choice.set(p.id,keep);}
 best.signature=signature;if(best.blocked)return best;
 best.joins=bestInfo;
 const say=j=>j.name+': '+(j.drops>1?j.drops+' full-width pieces':'main piece the full width of the roll')+(j.strip?', plus a join strip '+(j.strip.width/100).toFixed(2)+' m wide in '+(j.strip.pieces===1?'one piece':j.strip.pieces+' pieces, each '+(j.strip.each/100).toFixed(2)+' m long, laid end to end')+(j.strip.pieces===3?' (three pieces: last resort, agreed by the shop)':''):'');
 best.joinNotes='JOINS. '+bestInfo.map(say).join('. ')+'. Every piece of a joined room is cut with the pile running the SAME way: never turn a join strip. 10 cm is already added for each seam.'+(best.bins.some(b=>b.together)?' A strip marked down the side of more than one room comes off in one piece before those rooms are cut apart.':'');
 best.notes=(best.notes||'')+' '+best.joinNotes;
 return best;
}
/* A whole join strip beside cuts that follow one another down the roll. Each cut has to be clear down its far side
   for the width of the strip. The fewest cuts that are long enough between them are taken; if none are long enough the
   roll is run on for the difference. Those cuts become one length, with the strip marked down the side. */
function alongside(r,s){
 const groups={};r.bins.forEach((b,i)=>{const occ=Math.max(0,...b.pieces.map(p=>p.x+p.w));if((b.usable||b.w)-occ>=s.w)(groups[b.w]||(groups[b.w]=[])).push({i,l:b.l});});
 let best=null;
 for(const [w,list] of Object.entries(groups)){const items=list.sort((a,b)=>b.l-a.l).slice(0,12),n=items.length;
  for(let m=1;m<(1<<n);m++){let sum=0,cnt=0;for(let k=0;k<n;k++)if(m>>k&1){sum+=items[k].l;cnt++;}
   const extra=Math.max(0,Math.ceil((s.l-sum)/10)*10),c={w:Number(w),cost:extra*Number(w),extra,cnt,sum,idx:items.filter((_,k)=>m>>k&1).map(x=>x.i).sort((a,b)=>a-b)};
   if(!best||c.cost<best.cost||(c.cost===best.cost&&(c.cnt<best.cnt||(c.cnt===best.cnt&&c.sum<best.sum))))best=c;}}
 if(!best)return false;
 const chosen=best.idx.map(i=>r.bins[i]),pieces=[];let y=0;for(const b of chosen){for(const p of b.pieces)pieces.push({...p,y:p.y+y});y+=b.l;}
 const first=chosen[0],usableW=first.usable||first.w,occ=Math.max(0,...pieces.map(p=>p.x+p.w));
 pieces.push({id:s.id,name:s.name,x:occ,y:0,w:s.w,l:s.l,source:s.source||'',sources:s.sources||[s.source],pile:s.pile||'down',...(s.turned?{turned:true}:{}),join:s.join});
 const merged={...first,l:y+best.extra,pieces,together:chosen.length>1};
 merged.free=shapes.free({w:usableW,l:merged.l,pieces}).map(f=>merged.tolerance&&f.x+f.w===usableW?{...f,w:f.w+merged.tolerance}:f);
 r.bins=r.bins.filter(b=>!chosen.includes(b));r.bins.splice(Math.min(best.idx[0],r.bins.length),0,merged);
 r.pieceArea=Math.round(((r.pieceArea||0)+s.w*s.l/10000)*10000)/10000;r.pieceCount=(r.pieceCount||0)+1;
 return true;
}
/* the totals again after cuts have been put together */
function retotal(r){r.bins.forEach((b,i)=>{b.id='CUT '+(i+1);});r.area=Math.round(r.bins.reduce((n,b)=>n+b.w*b.l,0)/100)/100;if(typeof r.pieceArea==='number')r.waste=Math.round((r.area-r.pieceArea)*10000)/10000;if(r.baselineArea)r.saving=Math.round((r.baselineArea-r.area)*100)/100;return r;}
/* back from the planning width to the roll that is bought and cut: the strip down the far edge is the tolerance */
function nominalRolls(r,full){if(!r||r.blocked||!r.bins)return r;
 for(const b of r.bins){const w=full[b.w]||b.w;b.tolerance=w-b.w;b.usable=b.w;b.w=w;if(b.free&&b.tolerance)b.free=b.free.map(f=>f.x+f.w===b.usable?{...f,w:f.w+b.tolerance}:f);}
 const area=r.bins.reduce((n,b)=>n+b.w*b.l,0)/10000;r.area=Math.round(area*100)/100;if(typeof r.pieceArea==='number')r.waste=Math.round((r.area-r.pieceArea)*10000)/10000;if(r.baselineArea)r.saving=Math.round((r.baselineArea-r.area)*100)/100;
 r.rollTolerance='Planned on '+[...new Set(r.bins.map(b=>(b.usable/100).toFixed(2)+'m usable of a '+(b.w/100).toFixed(2)+'m roll'))].join(', ')+' (maker\'s 1% width tolerance).';return r;}
function forJob(j){
 const spec=j.cuttingSpec;if(!spec)return null;const carpetRooms=Object.values(j.rooms||{}).filter(r=>!r.gone&&r.spec?.floor!=='flooring'),choice=j.brief?.choices?.find(c=>c.k===carpetRooms[0]?.want);if(choice){const allowed=require("./carpet-widths").forChoice(choice);if(!spec.widths?.length||spec.widths.some(w=>!allowed.includes(Number(w))))return {blocked:"The cutting plan uses a width not verified for this carpet and colour. Reconfigure with the supplier widths."};}
 const identities=carpetRooms.map(r=>r.want||(r.line&&j.lines?.[r.line]?JSON.stringify([j.lines[r.line].variantId||j.lines[r.line].title,j.lines[r.line].colour||j.lines[r.line].color||'']):null));if(identities.some(x=>!x)||new Set(identities).size!==1)return {blocked:'Assign the same carpet to every room in this plan. Different carpets must be planned separately.'};
 let pieces=[];const flights=[];const shaped=(key,r,id,name)=>{const shape=shapes.fromDrawing(r.drawing?.doors?.some(d=>d.intoCupboard)?{...r.drawing,direction:'down'}:r.drawing);return {id,name,source:key,width:shape.w/100,length:shape.l/100,shape};};for(const [key,r] of Object.entries(j.rooms||{})){
  if(r.gone)continue;
  /* flooring rooms go in packs, not off the roll: only the carpet is planned here */
  if(r.spec?.floor==='flooring')continue;
  if(r.status!=='verified')return {blocked:'Check and verify every room measurement before planning.'};
  if(r.walkinStairs){const S=require('./walkin-stairs'),d=S.read(r.walkinStairs),expected=S.room(r.walkinStairs,r.name);if(JSON.stringify(r.hsl)!==JSON.stringify(expected.hsl)||Math.abs(Number(r.len)-expected.len)>1e-6||Math.abs(Number(r.wid)-expected.wid)>1e-6)return {blocked:'Walk-in stair measurements changed; review the staircase record before cutting.'};if(d.turns.some((t,i)=>!t.confirmed&&!(spec.winderTemplates?.[key+'-winder-'+(i+1)]?.confirmed&&Math.abs(Number(spec.winderTemplates[key+'-winder-'+(i+1)].width)-t.width)<.001&&Math.abs(Number(spec.winderTemplates[key+'-winder-'+(i+1)].length)-t.run)<.001)))return {blocked:'Estimator must confirm every turning-step blank before final cutting approval.'};flights.push({key,room:r});continue;}
  if(r.hsl){const parts=['hall','landing'].filter(part=>r.hsl[part]?.on);if(r.drawing?.points?.length&&parts.length!==1)return {blocked:'Give each hall and landing its own drawing before shape planning.'};for(const part of parts){const x=r.hsl[part];try{pieces.push(r.drawing?.points?.length?shaped(key,r,key+'-'+part,r.name+' '+part):{id:key+'-'+part,name:r.name+' '+part,length:Number(x.len)+0.10,width:Number(x.wid)+0.10,source:key});}catch(e){return {blocked:r.name+': '+e.message};}}if(!r.hsl.stairs?.on)continue;}
  if(r.hsl?.stairs?.on){const st=r.hsl.stairs,sections=r.drawing?.stairs?.length?r.drawing.stairs:[{kind:'straight',count:st.n,width:st.wid,tread:st.tread,riser:st.riser},{kind:'turn',count:st.winders,width:st.wid}];let sn=0,wn=0;for(const section of sections){for(let n=0;n<(section.count||0);n++){if(section.kind==='turn'){const id=key+'-winder-'+(++wn),t=spec.winderTemplates?.[id];if(!t||t.confirmed!==true||!(t.width>0&&t.length>0))return {blocked:'Winders require individually measured templates; enter each turning-step cutting blank before configuring.'};pieces.push({id,name:r.name+' turning step '+wn,length:Number(t.length)+0.10,width:Number(t.width)+0.10,source:key,fixed:true,noJoin:true});}else pieces.push({id:key+'-'+(++sn),name:r.name+' stair '+sn,length:(Number(section.tread)+Number(section.riser))/100+0.05,width:Number(section.width)+0.10,source:key,fixed:true,noJoin:true});}}}

  else {if(!r.len||!r.wid)return {blocked:'Complete all exact room measurements first.'};try{pieces.push(r.drawing?.points?.length?shaped(key,r,key,r.name):{id:key,name:r.name,length:Number(r.len)+0.10,width:Number(r.wid)+0.10,source:key});}catch(e){return {blocked:r.name+': '+e.message};}}
 }
 try{pieces=require('./continuous-carpet').combine(j.rooms||{},pieces);}catch(e){return {blocked:e.message};}
 if(flights.length){try{const widths=(spec.widths||[]).filter(w=>require("./carpet-widths").valid(w)).map(w=>usable(Math.round(Number(w)*100)));if(!widths.length)return {blocked:'Choose a verified supplier roll width.'};/* a room wider than the roll is joined by the planner afterwards, so the stair sections are sized around the rest */
  const top=Math.max(...widths),tooWide=pieces.filter(p=>Math.ceil(p.width*100-1e-7)>top);const selected=require('./walkin-stairs').optimize(pieces.filter(p=>!tooWide.includes(p)).map(p=>({...p,w:Math.ceil(p.width*100-1e-7),l:Math.ceil(p.length*100-1e-7)})),flights,widths);pieces.splice(0,pieces.length,...tooWide,...selected.parts.map(p=>({...p,width:p.w/100,length:p.l/100})));}catch(e){return {blocked:e.message};}}/* the estimator's chosen pile direction, and a bedroom running on into a cupboard, are never turned */
 pieces=pieces.map(p=>{const rs=(p.sources||[p.source]).map(k=>j.rooms?.[k]).filter(Boolean);if(!p.noJoin&&rs.some(r=>Number(r.spec?.joinPieces)>=3))p={...p,joinPieces:3};if(p.fixed||!rs.length)return p;if(rs.some(r=>r.spec?.dir==='wid'))return {...turn(p),fixed:true};if(rs.some(r=>r.spec?.dir==='len'||r.drawing?.direction||r.drawing?.doors?.some(d=>d.intoCupboard)))return {...p,fixed:true};return p;});
 const result=spec.pattern==='plain'?bestWay(spec,pieces):plan({...spec,pieces});if(Object.values(j.rooms||{}).some(r=>r.walkinStairs))result.allowances=(result.shapeNesting?result.allowances+' ':'')+'Numbered stair sections: +10cm width, +30cm run on EACH section. Split only between complete steps; keep all pile arrows aligned. Rooms / landings and turning blanks: +10cm each direction. Already included; do not add again.';return result;
}
/* a room turned a quarter: width and length swap and its outline turns with it; the pile then runs across the room */
function turn(p){if(p.fixed)return p;const out={...p,width:p.length,length:p.width,pile:(p.pile||'down')==='down'?'across':'down',turned:!p.turned};
 if(p.shape){const W=p.shape.w,L=p.shape.l,rects=p.shape.rects.map(r=>({x:L-(r.y+r.l),y:r.x,w:r.l,l:r.w}));out.shape={...p.shape,w:L,l:W,rects,outlines:shapes.outlines(rects)};out.width=L/100;out.length=W/100;}
 return out;}
/* try plain-carpet rooms both ways and keep the plan that takes least off the roll; level ties stay as drawn */
function bestWay(spec,pieces){const idx=pieces.map((p,i)=>i).filter(i=>!pieces[i].fixed),run=set=>plan({...spec,pieces:pieces.map((p,i)=>set.has(i)?turn(p):p)}),score=r=>!r||r.blocked?Infinity:(r.joins?.length||0)*1e15+Math.round(r.area*10000)*1000+r.bins.length;
 let cur=new Set(),best=run(cur);
 if(idx.length<=5){for(let m=1;m<(1<<idx.length);m++){const s=new Set(idx.filter((_,k)=>m>>k&1)),r=run(s);if(score(r)<score(best)){best=r;cur=s;}}}
 else{let better=true;for(let pass=0;better&&pass<4;pass++){better=false;for(const i of idx){const s=new Set(cur);s.has(i)?s.delete(i):s.add(i);const r=run(s);if(score(r)<score(best)){best=r;cur=s;better=true;}}}}
 if(!best.blocked){best.turned=[...cur].map(i=>pieces[i].name);if(cur.size)best.notes=(best.notes||'')+' Turned to run across (plain carpet only): '+best.turned.join(', ')+'. Keep the pile the same way across each turned room.';}
 return best;}
module.exports={plan,forJob,turn,joinParts,JOIN_CM};
