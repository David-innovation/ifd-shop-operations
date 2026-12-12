'use strict';
const {ONE}=require('./goods-in'),{docPath}=require('./store');
const fail=(message,status=409)=>{throw {status,code:'roll_end',message};};
/* Two kinds of roll end share this register and its one run of codes.
   A marked roll: what is left on a roll that is already in stock. It keeps the roll's own stock record and only gains a code.
   A roll end piece: a piece the shop types in for a sale label (what it is, colour, size, RRP, price now). It was not in
   stock before, so it is stock of its own from the moment its label is made: it counts in the shop's stock value, it is
   found by its code or its name when selling, and it comes off stock when a job carries it. Nothing is stored to say a
   piece is sold; that is read from the jobs, so cancelling the sale puts the piece back on its own. */
const tidy=(s,max)=>String(s??'').replace(/[\u0000-\u001f<>]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const num=v=>{const n=Number(String(v??'').replace(/[£,\s]/g,''));return Number.isFinite(n)?Math.round(n*100)/100:0;};
const round2=n=>Math.round(n*100)/100;
const plain=s=>' '+String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()+' ';
/* RE-000012, re12 and "re 12" are the same code */
const codeOf=q=>{const m=/^\s*re[-\s]?0*(\d{1,6})\s*$/i.exec(String(q||''));return m?'RE-'+m[1].padStart(6,'0'):'';};
function make({st,shop,now,broadcast,ranges,mailer,manage}){
 st.db.exec('CREATE TABLE IF NOT EXISTS roll_ends(n INTEGER PRIMARY KEY AUTOINCREMENT,variant TEXT NOT NULL UNIQUE,json TEXT NOT NULL)');
 const all=()=>st.db.prepare('SELECT n,json FROM roll_ends ORDER BY n DESC').all().map(r=>({...JSON.parse(r.json),code:'RE-'+String(r.n).padStart(6,'0')}));
 const linked=()=>all().filter(r=>!r.piece),pieces=()=>all().filter(r=>r.piece);
 const access=u=>{if(!['owner','shop','warehouse'].includes(u?.role))fail('Warehouse or shop access required.',403);};
 const staff=u=>{if(!['owner','shop'].includes(u?.role))fail('Only shop staff can price a roll end or take one off stock.',403);};
 async function variant(id){if(!/^gid:\/\/(?:shopify\/ProductVariant\/\d+|floor-pilot\/ProductVariant\/CL-[A-F0-9]{8})$/.test(id||''))fail('Choose a carpet or vinyl roll.');const r=await shop.graphql(ONE,{id});if(r.errors?.length)fail(r.errors.map(x=>x.message).join('; '));const v=r.data?.productVariant;if(!v)fail('Roll no longer exists.');return v;}
 function figures(v){const locations=v.inventoryItem?.inventoryLevels?.nodes||[];return locations.map(x=>({id:x.location.id,name:x.location.name,...Object.fromEntries(x.quantities.map(q=>[q.name,q.quantity]))}));}
 async function create(u,b){access(u);const prior=linked().find(r=>r.variantId===b.variantId);if(prior)return {...prior,duplicate:true};const v=await variant(b.variantId),width=Number(v.rollWidth?.value),length=Number(b.length),bay=String(b.bay||'').trim().toUpperCase();
  if(!v.inventoryItem?.tracked||!(width>0))fail('Choose a tracked carpet or vinyl roll with its width recorded.');
  if(!(length>0)||Math.abs(length*10-Math.round(length*10))>0.00001)fail('Enter the measured remaining length in metres, to the nearest 10 cm.');
  if(!(st.getDoc('settings/main').data?.bays||[]).includes(bay))fail('Choose its storage bay.');
  const stock=figures(v),live=stock.filter(x=>x.on_hand!==0||x.available!==0);
  if(live.length!==1)fail('The roll must be in one Shopify location. Ask the office to check its stock locations.');
  const f=live[0];if(f.on_hand!==f.available)fail('Part of this roll is still reserved for jobs. Finish those cuts and stock allocations before marking the remainder as a roll end.');
  if(Math.round(length*10)!==f.available)fail('The measured length does not match current stock ('+(f.available/10).toFixed(1)+' m). Have the office reconcile the stock count first. Nothing has changed.');
  const r={variantId:v.id,productId:v.product.id,title:v.product.title,originalVariant:v.title,originalRoll:v.rollNumber?.value||'',width,length,bay,locationId:f.id,location:f.name,at:new Date(now()).toISOString(),by:u.name,test:/^ZZ.*TEST/i.test(v.product.title)};
  try{st.db.prepare('INSERT INTO roll_ends(variant,json) VALUES(?,?)').run(v.id,JSON.stringify(r));}catch(e){const existing=linked().find(r=>r.variantId===v.id);if(existing)return {...existing,duplicate:true};throw e;}
  const saved=linked().find(x=>x.variantId===v.id);{const bd=docPath('bays/'+v.id.split('/').pop()),was=st.getDoc(bd.path).data||{};st.setDoc(bd,{...was,bay});}st.audit(u.id,'roll end labelled',saved.code+' '+v.id+' '+length+' x '+width+' m in '+bay+'. Stock quantity unchanged.');broadcast('bays');return saved;
 }
 async function list(u,q=''){access(u);const rows=linked().filter(r=>[r.code,r.title,r.originalRoll,r.bay].join(' ').toLowerCase().includes(String(q).toLowerCase()));const out=[];for(const r of rows){try{const v=await variant(r.variantId),s=figures(v),available=s.reduce((n,x)=>n+x.available,0)/10;out.push({...r,available,status:available>0?'Available':'No free stock'});}catch(e){out.push({...r,available:null,status:'Stock check unavailable'});}}const t=taken(),mine=pieces().filter(r=>!r.test).map(r=>show(r,t)),inStock=mine.filter(r=>r.status==='stock');
  return {rows:out,pieces:find(u,q),summary:{count:inStock.length,atPrice:round2(inStock.reduce((n,r)=>n+r.price,0)),atRrp:round2(inStock.reduce((n,r)=>n+r.rrp,0))},canPrice:['owner','shop'].includes(u.role),suppliers:contacts(),codeSet:!!(manage&&manage.status(u).set),bays:st.getDoc('settings/main').data?.bays||[]};}
 function query(op,variables){if(op!=='OpsSearch')return variables;const code=String(variables?.q||'').match(/RE-\d{6}/i)?.[0]?.toUpperCase(),r=code&&linked().find(x=>x.code===code);return r?{...variables,q:'id:'+r.productId.split('/').pop()}:variables;}
 function decorate(data){const by=new Map(linked().map(r=>[r.variantId,r]));function walk(x){if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(walk);return;}const r=by.get(x.id);if(r&&typeof x.title==='string'){x.title=(x.title==='Default Title'?'':x.title+' · ')+r.code+' · Roll end';if(x.rollStatus)x.rollStatus={value:'Remnant'};if(x.rollLocation)x.rollLocation={value:r.bay};}Object.values(x).forEach(walk);}walk(data);return data;}
 async function inspect(u,id){access(u);const v=await variant(id);return {title:v.product.title+' · '+v.title,width:Number(v.rollWidth?.value)||0,originalRoll:v.rollNumber?.value||'',stock:figures(v)};}
 /* ---------- roll end pieces: typed in for a sale label, and stock from then on ---------- */
 /* which pieces are on a live job: a cancelled job, a practice job or a line taken off a job gives its piece back */
 function taken(){const out=new Map();for(const j of st.list('jobs')){const d=j.data;if(!d||d.status==='cancelled'||d.test===true)continue;for(const l of Object.values(d.lines||{}))if(l&&!l.gone&&!l.released&&l.rollEnd)out.set(String(l.rollEnd).toUpperCase(),{jobId:j.id,ref:d.ref||'',customer:d.customer?.name||''});}return out;}
 const show=(r,t)=>{const sold=t.get(r.code)||null;return {code:r.code,piece:true,name:r.name,colour:r.colour,length:r.length,width:r.width,rrp:r.rrp,price:r.price,at:r.at,by:r.by,test:!!r.test,status:r.removed?'removed':r.back&&r.back.collected?'returned':r.back?'returning':sold?'sold':'stock',sold,removed:r.removed||null,bay:r.bay||'',back:r.back||null};};
 /* found by its code, or by any words from its name and colour */
 function find(u,q='',onlyStock=false){access(u);const t=taken(),text=String(q||'').trim().toLowerCase(),exact=codeOf(text),words=text.split(/\s+/).filter(Boolean);
  let rows=pieces().map(r=>show(r,t));if(onlyStock)rows=rows.filter(r=>r.status==='stock');
  if(exact)rows=rows.filter(r=>r.code===exact);else if(words.length)rows=rows.filter(r=>{const hay=(r.code+' '+r.name+' '+r.colour+' roll end').toLowerCase();return words.every(w=>hay.includes(w));});
  return rows;}
 function createPiece(u,b){staff(u);const key=String(b?.key||'');if(!/^[\w-]{8,100}$/.test(key))fail('Reload the page and make the label again.',400);
  const prior=pieces().find(r=>r.key===key);if(prior)return {...show(prior,taken()),duplicate:true};
  const name=tidy(b.name,40),colour=tidy(b.colour,30),length=num(b.length),width=num(b.width),rrp=num(b.rrp),price=num(b.price);
  if(!name)fail('Say what the piece is: the carpet or vinyl’s name.',400);
  if(!(length>=0.3&&length<=40)||!(width>=0.3&&width<=6))fail('Put in the size of the piece in metres: its length and its width.',400);
  if(!(price>0)||price>100000)fail('Put in the price now for this piece.',400);
  if(!(rrp>price)||rrp>100000)fail('The RRP has to be more than the price now.',400);
  const r={piece:true,key,name,colour,length,width,rrp,price,at:new Date(now()).toISOString(),by:u.name,byId:u.id,test:/^ZZ.*TEST/i.test(name)};
  try{st.db.prepare('INSERT INTO roll_ends(variant,json) VALUES(?,?)').run('piece:'+key,JSON.stringify(r));}catch(e){const existing=pieces().find(x=>x.key===key);if(existing)return {...show(existing,taken()),duplicate:true};throw e;}
  const saved=pieces().find(x=>x.key===key);st.audit(u.id,'roll end added to shop stock',saved.code+' '+name+(colour?', '+colour:'')+' '+length+' x '+width+' m. RRP '+rrp+', price now '+price+'.');return show(saved,taken());}
 /* a piece comes off stock without a sale only with a reason, and the record stays */
 function removePiece(u,b){staff(u);const code=codeOf(b?.code)||String(b?.code||'').toUpperCase(),reason=tidy(b?.reason,200),r=pieces().find(x=>x.code===code);
  if(!r)fail('That roll end is not on the stock list.',404);if(r.removed)return {...show(r,taken()),duplicate:true};
  const on=taken().get(code);if(on)fail('Roll end '+code+' is sold'+(on.ref?' on '+on.ref:'')+'. Cancel that sale first if it is not going ahead.');
  if(reason.length<3)fail('Say why it is coming off stock: damaged, binned, sold before it was labelled, or typed in wrong.',400);
  const {code:_,...keep}=r;st.db.prepare('UPDATE roll_ends SET json=? WHERE n=?').run(JSON.stringify({...keep,removed:{at:new Date(now()).toISOString(),by:u.name,byId:u.id,reason}}),Number(code.slice(3)));
  st.audit(u.id,'roll end taken off shop stock',code+' '+r.name+'. Reason: '+reason);return show(pieces().find(x=>x.code===code),taken());}
 /* the piece a label is printed for: any piece still on the list, sold or not, so a lost label can be printed again */
 function label(u,code){staff(u);const c=codeOf(code)||String(code||'').toUpperCase(),r=pieces().find(x=>x.code===c);if(!r)fail('That roll end is not on the stock list. Make its label with Roll end label in stock search.',404);if(r.removed)fail('Roll end '+c+' has been taken off stock, so it has no label.');return show(r,taken());}
 /* a job cannot take a roll end that is gone, or one another job already has */
 function guardJob(jobId,previous,proposed){if(!proposed||proposed.status==='cancelled'||proposed.test===true)return;
  const live=j=>Object.values(j?.lines||{}).filter(l=>l&&!l.gone&&!l.released&&l.rollEnd).map(l=>String(l.rollEnd).toUpperCase()),now_=live(proposed);if(!now_.length)return;
  if(new Set(now_).size!==now_.length)fail('The same roll end is on this sale twice. It is one piece.');
  const was=new Set(previous&&previous.status!=='cancelled'&&previous.test!==true?live(previous):[]),fresh=now_.filter(c=>!was.has(c));if(!fresh.length)return;
  const t=taken(),list=pieces();
  for(const code of fresh){const r=list.find(x=>x.code===code);if(!r)fail('Roll end '+code+' is not on the stock list. Search for it again.');if(r.removed)fail('Roll end '+code+' has been taken off stock.');const on=t.get(code);if(on&&on.jobId!==jobId)fail('Roll end '+code+' has already been sold'+(on.ref?' on '+on.ref:'')+'. Take it off this sale.');}
 }
 /* ---------- the … menu on a piece: move it, send it back to the supplier, or delete it ---------- */
 const piece=code=>{const c=codeOf(code)||String(code||'').toUpperCase(),r=pieces().find(x=>x.code===c);if(!r)fail('That roll end is not on the stock list.',404);return r;};
 const save=(r,patch)=>{const {code:_,...keep}=r;st.db.prepare('UPDATE roll_ends SET json=? WHERE n=?').run(JSON.stringify({...keep,...patch}),Number(r.code.slice(3)));return pieces().find(x=>x.code===r.code);};
 const contacts=()=>Object.values(st.getDoc('settings/supplierContacts').data?.rows||{}).filter(c=>c&&c.name).map(c=>({name:c.name,email:c.email||''}));
 function moveTo(u,b){staff(u);const r=piece(b?.code),bay=tidy(b?.bay,40);if(!bay)fail('Say where it is going: a bay, the shop floor or the warehouse.',400);
  if(r.removed||r.back)fail('Roll end '+r.code+' is not in shop stock any more.');const was=r.bay||'not recorded';
  const saved=save(r,{bay,moves:[...(r.moves||[]),{at:new Date(now()).toISOString(),by:u.name,from:r.bay||'',to:bay}]});st.audit(u.id,'roll end moved',r.code+' from '+was+' to '+bay);return show(saved,taken());}
 /* faulty: it waits for the supplier to collect it, off the stock list for selling */
 function sendBack(u,b){staff(u);const r=piece(b?.code),supplier=tidy(b?.supplier,60),fault=tidy(b?.fault,300),want=b?.want==='replacement'?'replacement':'refund';
  if(r.removed||r.back)fail('Roll end '+r.code+' is not in shop stock any more.');const on=taken().get(r.code);if(on)fail('Roll end '+r.code+' is sold'+(on.ref?' on '+on.ref:'')+'. Cancel that sale first.');
  const c=contacts().find(x=>x.name.toLowerCase()===supplier.toLowerCase());if(!c)fail('Choose the supplier it is going back to. A supplier with no email has to be added under supplier contacts first.',400);
  if(!require('./mail').validEmail(c.email))fail(c.name+' has no email address on file. Add it under supplier contacts first.',400);
  if(fault.length<5)fail('Say what is wrong with it, so the supplier knows.',400);
  const saved=save(r,{back:{at:new Date(now()).toISOString(),by:u.name,supplier:c.name,email:c.email,fault,want}});st.audit(u.id,'roll end going back to supplier',r.code+' to '+c.name+' for a '+want+'. Fault: '+fault);return show(saved,taken());}
 function backEmail(r,u){const b=r.back;return {to:b.email,subject:'Faulty roll end collected: '+r.name+(r.colour?', '+r.colour:'')+' (our ref '+r.code+')',
  body:'Hello '+b.supplier+',\n\nYour driver collected a faulty roll end from us today:\n\n'+r.name+(r.colour?', '+r.colour:'')+'\nSize '+r.length.toFixed(2)+' m x '+r.width.toFixed(2)+' m\nOur reference '+r.code+'\n\nWhat is wrong with it: '+b.fault+'\n\nPlease arrange a '+b.want+' for this piece and let us know when it is done.\n\nThank you,\n'+(u?.name||'')+'\nInnovation Flooring Direct\n2 South Elgin Place, Clydebank G81 1XP\n0141 952 5200'};}
 /* collected: the email is shown first and only goes when someone presses Send */
 function collectedEmail(u,code){staff(u);const r=piece(code);if(!r.back)fail('Roll end '+r.code+' is not marked as going back to a supplier.');return backEmail(r,u);}
 async function collected(u,b){staff(u);const r=piece(b?.code);if(!r.back)fail('Roll end '+r.code+' is not marked as going back to a supplier.');if(r.back.collected)return {...show(r,taken()),duplicate:true};
  if(!mailer?.ready)fail('Email is not set up, so the supplier could not be emailed. Nothing was changed.');
  const draft=backEmail(r,u),body=String(b?.body||'').trim()?String(b.body).replace(/\r/g,'').slice(0,3000):draft.body;
  const sent=await mailer.send({to:draft.to,subject:draft.subject,text:body});
  const saved=save(r,{back:{...r.back,collected:{at:new Date(now()).toISOString(),by:u.name,emailRef:sent&&sent.ref||'',to:draft.to}}});
  st.audit(u.id,'roll end collected by supplier',r.code+' by '+r.back.supplier+'. Email sent to '+draft.to+' asking for a '+r.back.want+'.');return show(saved,taken());}
 /* deleted for good, only with the management code: for a piece typed in by mistake or for practice */
 function deletePiece(u,b){staff(u);const r=piece(b?.code);const on=taken().get(r.code);if(on)fail('Roll end '+r.code+' is on a sale'+(on.ref?' ('+on.ref+')':'')+'. Cancel that sale first.');
  if(!manage)fail('Deleting is not set up.');manage.check(u,b?.pin,'delete roll end '+r.code);
  st.db.prepare('DELETE FROM roll_ends WHERE n=?').run(Number(r.code.slice(3)));st.audit(u.id,'roll end deleted',r.code+' '+r.name+(r.colour?', '+r.colour:'')+' '+r.length+' x '+r.width+' m, price '+r.price+'. Management code given.');return {deleted:r.code};}
 /* what the pieces still in stock are worth: at cost where the price list knows the range, and at their label prices */
 function costOf(name,list){const t=plain(name),hits=(list||[]).filter(r=>r.roll&&(Number(r.rollCost)>0||Number(r.cost)>0)&&plain(r.name).trim().length>=3&&t.includes(plain(r.name)));hits.sort((a,b)=>String(b.name).length-String(a.name).length);const h=hits[0];return h?{amount:Number(h.rollCost)>0?Number(h.rollCost):Number(h.cost),from:(h.supplier?h.supplier+' ':'')+h.name}:null;}
 function value(u){if(u?.role!=='owner')fail('Stock values are for the office only.',403);let list=[];try{list=ranges?ranges():[];}catch(e){list=[];}
  const t=taken(),rows=pieces().map(r=>show(r,t)).filter(r=>r.status==='stock'&&!r.test).map(r=>{const c=costOf(r.name,list),area=round2(r.length*r.width);return {...r,area,costPerM2:c?c.amount:null,costFrom:c?c.from:'',cost:c?round2(area*c.amount):null};});
  const sum=k=>round2(rows.reduce((n,r)=>n+(r[k]||0),0));
  return {count:rows.length,area:sum('area'),atPrice:sum('price'),atRrp:sum('rrp'),knownCost:sum('cost'),noCost:rows.filter(r=>r.cost===null).length,rows,basis:'Roll end pieces still in stock. Cost is the range’s roll price per m² from your price list where the name on the label matches a range, excluding VAT. The price now is what the label says, including VAT.'};}
 return {create,list,query,decorate,inspect,find,createPiece,removePiece,label,guardJob,value,codeOf,moveTo,sendBack,collectedEmail,collected,deletePiece,contacts};
}
module.exports={make};
