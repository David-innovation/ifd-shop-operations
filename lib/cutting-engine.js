'use strict';
// Integer-centimetre guillotine packing. A piece keeps its orientation inside one plan; forJob tries each plain-carpet
// room both ways (turned 90°) and keeps the cheapest. Stair steps and turning blanks never turn: the pile runs down the stairs.
const crypto=require('node:crypto'),shapes=require('./cutting-shapes');
const cm=x=>Math.round(Number(x)*100),area=b=>b.w*b.l;
/* Rolls are sold by their nominal width but the makers allow about 1% either way: a 4 m roll can arrive 3.96 m wide.
   Pieces are planned on the narrowest roll that could turn up, so the 10 cm trimming allowance is never eaten into. */
const tolerance=w=>Math.ceil(w*0.01);
const usable=w=>w-tolerance(w);
function plan(input){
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
 const b=s.bins[bi],r=b.free.splice(ri,1)[0];b.pieces.push({id:p.id,name:p.name,x:r.x,y:r.y,w:p.w,l:p.l,source:p.source||'',sources:p.sources||[p.source],pile:p.pile||'down',...(p.turned?{turned:true}:{})});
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
  if(r.hsl?.stairs?.on){const st=r.hsl.stairs,sections=r.drawing?.stairs?.length?r.drawing.stairs:[{kind:'straight',count:st.n,width:st.wid,tread:st.tread,riser:st.riser},{kind:'turn',count:st.winders,width:st.wid}];let sn=0,wn=0;for(const section of sections){for(let n=0;n<(section.count||0);n++){if(section.kind==='turn'){const id=key+'-winder-'+(++wn),t=spec.winderTemplates?.[id];if(!t||t.confirmed!==true||!(t.width>0&&t.length>0))return {blocked:'Winders require individually measured templates; enter each turning-step cutting blank before configuring.'};pieces.push({id,name:r.name+' turning step '+wn,length:Number(t.length)+0.10,width:Number(t.width)+0.10,source:key,fixed:true});}else pieces.push({id:key+'-'+(++sn),name:r.name+' stair '+sn,length:(Number(section.tread)+Number(section.riser))/100+0.05,width:Number(section.width)+0.10,source:key,fixed:true});}}}

  else {if(!r.len||!r.wid)return {blocked:'Complete all exact room measurements first.'};try{pieces.push(r.drawing?.points?.length?shaped(key,r,key,r.name):{id:key,name:r.name,length:Number(r.len)+0.10,width:Number(r.wid)+0.10,source:key});}catch(e){return {blocked:r.name+': '+e.message};}}
 }
 try{pieces=require('./continuous-carpet').combine(j.rooms||{},pieces);}catch(e){return {blocked:e.message};}
 if(flights.length){try{const widths=(spec.widths||[]).filter(w=>require("./carpet-widths").valid(w)).map(w=>usable(Math.round(Number(w)*100)));if(!widths.length)return {blocked:'Choose a verified supplier roll width.'};const selected=require('./walkin-stairs').optimize(pieces.map(p=>({...p,w:Math.ceil(p.width*100-1e-7),l:Math.ceil(p.length*100-1e-7)})),flights,widths);pieces.splice(0,pieces.length,...selected.parts.map(p=>({...p,width:p.w/100,length:p.l/100})));}catch(e){return {blocked:e.message};}}/* the estimator's chosen pile direction, and a bedroom running on into a cupboard, are never turned */
 pieces=pieces.map(p=>{const rs=(p.sources||[p.source]).map(k=>j.rooms?.[k]).filter(Boolean);if(p.fixed||!rs.length)return p;if(rs.some(r=>r.spec?.dir==='wid'))return {...turn(p),fixed:true};if(rs.some(r=>r.spec?.dir==='len'||r.drawing?.direction||r.drawing?.doors?.some(d=>d.intoCupboard)))return {...p,fixed:true};return p;});
 const result=spec.pattern==='plain'?bestWay(spec,pieces):plan({...spec,pieces});if(Object.values(j.rooms||{}).some(r=>r.walkinStairs))result.allowances=(result.shapeNesting?result.allowances+' ':'')+'Numbered stair sections: +10cm width, +30cm run on EACH section. Split only between complete steps; keep all pile arrows aligned. Rooms / landings and turning blanks: +10cm each direction. Already included; do not add again.';return result;
}
/* a room turned a quarter: width and length swap and its outline turns with it; the pile then runs across the room */
function turn(p){if(p.fixed)return p;const out={...p,width:p.length,length:p.width,pile:(p.pile||'down')==='down'?'across':'down',turned:!p.turned};
 if(p.shape){const W=p.shape.w,L=p.shape.l,rects=p.shape.rects.map(r=>({x:L-(r.y+r.l),y:r.x,w:r.l,l:r.w}));out.shape={...p.shape,w:L,l:W,rects,outlines:shapes.outlines(rects)};out.width=L/100;out.length=W/100;}
 return out;}
/* try plain-carpet rooms both ways and keep the plan that takes least off the roll; level ties stay as drawn */
function bestWay(spec,pieces){const idx=pieces.map((p,i)=>i).filter(i=>!pieces[i].fixed),run=set=>plan({...spec,pieces:pieces.map((p,i)=>set.has(i)?turn(p):p)}),score=r=>!r||r.blocked?Infinity:Math.round(r.area*10000)*1000+r.bins.length;
 let cur=new Set(),best=run(cur);
 if(idx.length<=5){for(let m=1;m<(1<<idx.length);m++){const s=new Set(idx.filter((_,k)=>m>>k&1)),r=run(s);if(score(r)<score(best)){best=r;cur=s;}}}
 else{let better=true;for(let pass=0;better&&pass<4;pass++){better=false;for(const i of idx){const s=new Set(cur);s.has(i)?s.delete(i):s.add(i);const r=run(s);if(score(r)<score(best)){best=r;cur=s;better=true;}}}}
 if(!best.blocked){best.turned=[...cur].map(i=>pieces[i].name);if(cur.size)best.notes=(best.notes||'')+' Turned to run across (plain carpet only): '+best.turned.join(', ')+'. Keep the pile the same way across each turned room.';}
 return best;}
module.exports={plan,forJob,turn};
