'use strict';
/* Supplier orders that make themselves, and the three-day stock alarm.
   The moment a sale leaves an item to be ordered in, the supplier order is made for it, so nobody has to remember to.
   The supplier comes from what the shop typed on the sale, the supplier range the product belongs to, or the product's
   supplier name in Shopify. Items for the same supplier go on one order until that order has been sent. The order is
   made ready, with the supplier's saved email: sending it stays a person's decision, on the usual preview.
   An item whose supplier is not known is left exactly as before, under Waiting to be ordered.
   Three days before a fitting, delivery or collection, a job whose ordered-in stock has not arrived gets a to-do for the
   shop to check with the supplier. The to-do ticks itself off when the stock arrives or the job moves. */
const crypto=require('node:crypto'),{docPath}=require('./store'),{local}=require('./local-stock');
const Q='query AutoOrderSuppliers($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{id product{id supplier:metafield(namespace:"custom",key:"supplier_name"){value} actualName:metafield(namespace:"custom",key:"actual_product_name"){value} supplierFloor:metafield(namespace:"custom",key:"supplier_floor_name"){value}}}}}';
const hash=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
/* the same supplier under its different spellings: "Furlong" and "Furlong Flooring", "Invictus / Associated Weavers" and "Associated Weavers" */
const supplierKey=s=>{const base=String(s||'').split('/').pop().toLowerCase();return base.replace(/\([^)]*\)/g,' ').replace(/\b(flooring|floors|floor|ltd|limited|carpets|uk)\b/g,' ').replace(/[^a-z0-9]+/g,' ').trim()||base.replace(/\s+/g,' ').trim();};
/* the product's supplier name in Shopify is sometimes the shop's own notes (costs, invoices, things to check). Only a
   short, plain name is ever offered for a supplier email; anything else is left for the shop to type. */
const orderingName=s=>{s=String(s||'').trim();return s&&s.length<=90&&!/£|\b(cost|costs|invoice|ex vat|rrp|price|priced|clearance|per david|confirm|confirmed|check|est|estimate|roll x|rolls x|put live|stock from|not verified)\b/i.test(s)?s:'';};
function make({st,L,shop,now,broadcast,log=()=>{},ranges=require('./supplier-ranges'),refFor=require('./supplier-mail').refFor,retryMs=6*3600000}){
 const iso=()=>new Date(now()).toISOString(),today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now()));
 const norm=s=>String(s||'').trim().toLowerCase().replace(/\s+/g,' '),testJob=j=>j.test===true||/\bZZ[ -]?TEST\b/i.test((j.customer||{}).name||'')||/^ZZ[- ]/i.test(j.ref||'');
 let rangeMap;const rangeOf=id=>{if(!id)return null;if(!rangeMap){rangeMap=new Map();try{for(const r of ranges.list())rangeMap.set(r.id,r);}catch{}}return rangeMap.get(id)||null;};
 /* an item still to be ordered that nothing has been done about: not on an order, nothing recorded by hand, never auto-ordered */
 const wanting=j=>!j||j.status!=='open'||j.type==='Quote'?[]:L.orderNeeded(j).filter(l=>!l.deliveryId&&!l.autoOrder&&!l.orderedAt&&!l.orderRef&&L.supplyOf(l).outstanding>0);
 const contactFor=name=>Object.values(st.getDoc('settings/supplierContacts').data?.rows||{}).find(c=>supplierKey(c.name)===supplierKey(name));
 /* a supplier range product names its supplier in its own title, "Zenith Easy-Clean Twist Carpet — Cormar · Caribou": the
    name after the dash, when it is a supplier the shop knows (from the price lists or Supplier contacts) */
 const knownSuppliers=()=>{const names=new Set();try{for(const r of ranges.list())if(r.supplier)names.add(String(r.supplier).split('/').pop().trim());}catch{}for(const c of Object.values(st.getDoc('settings/supplierContacts').data?.rows||{}))if(c.name)names.add(String(c.name).trim());return [...names].filter(Boolean).sort((a,b)=>b.length-a.length);};
 const fromTitle=title=>{const t=String(title||'');if(!/[—–]/.test(t))return '';for(const name of knownSuppliers())if(new RegExp('[—–/]\\s*'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*(?:·|$)','i').test(t))return name;return '';};
 const tried=new Map(),triedKey=(id,l)=>id+'|'+l.k+'|'+(l.variantId||'')+'|'+norm(l.supplier)+'|'+(l.internalId||'');
 async function lookup(ids){const out={};if(!ids.length)return out;
  try{const r=await shop.graphql(Q,{ids}),own=st.getDoc('settings/reorder').data?.rows||{};for(const n of r?.data?.nodes||[]){if(!n?.id)continue;const p=n.product||{},mine=own[String(p.id||'').split('/').pop()]||{};out[n.id]={supplier:String(mine.supplier||p.supplier?.value||'').trim(),name:String(mine.name||'').trim()||orderingName(p.actualName?.value)||orderingName(p.supplierFloor?.value)};}}
  catch(e){log('Supplier lookup for an automatic order failed');}
  return out;}
 async function ensure(jobId){
  const jp=docPath('jobs/'+jobId);if(!jp)return {made:0};let j=st.getDoc(jp.path).data,lines=wanting(j);if(!lines.length)return {made:0};
  const ask=[...new Set(lines.filter(l=>!String(l.supplier||'').trim()&&!rangeOf(l.internalId)&&!fromTitle(l.title)&&l.variantId&&!local(l.variantId)).map(l=>l.variantId))],meta=await lookup(ask);
  j=st.getDoc(jp.path).data;lines=wanting(j);if(!lines.length)return {made:0};          /* the job may have changed while Shopify answered */
  const groups=new Map();
  for(const l of lines){const m=meta[l.variantId]||{},found=String(l.supplier||'').trim()||rangeOf(l.internalId)?.supplier||fromTitle(l.title)||m.supplier||'';
   if(!found){tried.set(triedKey(jobId,l),now());continue;}
   /* the name the shop saved the supplier's email under wins, so the order and the contact always read the same */
   const supplier=contactFor(found)?.name||String(found).split('/').pop().trim(),key=supplierKey(supplier);if(!groups.has(key))groups.set(key,{supplier,items:[]});groups.get(key).items.push({l,name:m.name||''});}
  let made=0;const at=iso(),notes={},patch={};
  for(const g of groups.values()){
   /* one order per supplier until it is sent: later sales for the same supplier join it */
   const found=st.list('deliveries').find(r=>r.data&&r.data.auto&&r.data.status==='open'&&!r.data.placedAt&&!r.data.supplierSend&&supplierKey(r.data.supplier)===supplierKey(g.supplier)&&!L.dLines(r.data).some(x=>L.dRecs(x).length));
   const id=found?found.id:'p'+crypto.randomUUID().replace(/-/g,'').slice(0,16),dp=docPath('deliveries/'+id),supplier=found?found.data.supplier:g.supplier,contact=contactFor(supplier),held=found?found.data.lines||{}:{};
   let n=found?L.dLines(found.data).reduce((m,x)=>Math.max(m,Number(x.n)||0),0):0;const dl={};
   for(const it of g.items){do{n++;}while(held['a'+n]);const l=it.l,qty=L.supplyOf(l).outstanding;
    dl['a'+n]={n,variantId:l.variantId||'',title:l.title,sub:l.sub||'',unit:l.unit||'items',qty,jobId,jobLine:l.k,jobRef:j.ref||'',jobName:(j.customer||{}).name||'',kind:'reserved',...(it.name?{orderingName:it.name}:{nameNeeded:true})};
    patch[l.k]={state:'ordered',supplier,deliveryId:id,autoOrder:true};
    notes['auto_'+crypto.randomUUID()]={at,by:'system',text:'Supplier order to '+supplier+' made automatically for '+L.fmtQty(qty,l.unit)+' of '+l.title+'. It has not been sent to the supplier yet.'};made++;}
   if(found)st.updateDoc(dp,{lines:dl,...(!found.data.supplierEmail&&contact?{supplierEmail:contact.email}:{})});
   else st.setDoc(dp,{v:1,auto:true,supplier,supplierEmail:contact?.email||'',ref:'',orderRef:refFor(id),expected:'',status:'open',at,by:'system',lines:dl});
  }
  if(made){st.updateDoc(jp,{lines:patch,log:notes});st.audit('system','supplier order made automatically',jobId);broadcast('deliveries');broadcast('jobs');}
  return {made};
 }
 /* a line of shop stock to reorder (a pallet, a roll) goes on the supplier's unsent order, or starts one. Returns the order's id. */
 function addStockLine(found,line){
  const supplier=contactFor(found)?.name||String(found).split('/').pop().trim(),at=iso();
  const open=st.list('deliveries').find(r=>r.data&&r.data.auto&&r.data.status==='open'&&!r.data.placedAt&&!r.data.supplierSend&&supplierKey(r.data.supplier)===supplierKey(supplier)&&!L.dLines(r.data).some(x=>L.dRecs(x).length));
  const id=open?open.id:'p'+crypto.randomUUID().replace(/-/g,'').slice(0,16),dp=docPath('deliveries/'+id),held=open?open.data.lines||{}:{},contact=contactFor(supplier);
  let n=open?L.dLines(open.data).reduce((m,x)=>Math.max(m,Number(x.n)||0),0):0;do{n++;}while(held['a'+n]);
  const dl={['a'+n]:{n,variantId:'',sub:'',jobId:'',kind:'available',...line}};
  if(open)st.updateDoc(dp,{lines:dl,...(!open.data.supplierEmail&&contact?{supplierEmail:contact.email}:{})});
  else st.setDoc(dp,{v:1,auto:true,supplier:open?open.data.supplier:supplier,supplierEmail:contact?.email||'',ref:'',orderRef:refFor(id),expected:'',status:'open',at,by:'system',lines:dl});
  st.audit('system','low stock reorder added to supplier order',id+' '+(line.title||''));broadcast('deliveries');return id;
 }
 /* one at a time, so two saves of the same job can never make two orders */
 let chain=Promise.resolve();
 const queue=id=>(chain=chain.then(()=>stopped?{made:0}:ensure(id)).catch(()=>{log('Automatic supplier order failed');return {made:0};}));
 const fresh=(id,j)=>wanting(j).some(l=>!(now()-(tried.get(triedKey(id,l))||-Infinity)<retryMs));
 /* called after a job is saved */
 function jobSaved(id){const j=st.getDoc('jobs/'+id).data;if(wanting(j).length){for(const l of wanting(j))tried.delete(triedKey(id,l));return queue(id);}return chain;}
 /* ---- three days to go and the stock is not in ---- */
 function alarms(){const t=today();let changed=false;
  for(const r of st.list('jobs')){const j=r.data;if(!j||testJob(j))continue;const a=L.stockAlarm(j,t);if(!a)continue;
   const id='stock-'+hash(r.id+'|'+j.date).slice(0,20),tp=docPath('tasks/'+id);if(st.getDoc(tp.path).data)continue;
   const items=a.lines.map(l=>L.fmtQty(L.supplyOf(l).outstanding,l.unit)+' of '+l.title+(l.supplier?' ('+l.supplier+')':'')).join('; ');
   st.setDoc(tp,{text:'Stock not in for '+((j.customer||{}).name||'a customer')+' '+(j.ref||'')+'. The '+a.what+' '+a.when+'. Still to come: '+items+'. Check with the supplier today. The job may need moved.',due:t,done:false,at:iso(),by:'system',auto:'stock',jobId:r.id,jobDate:j.date});changed=true;}
  for(const r of st.list('tasks')){const k=r.data;if(!k||k.auto!=='stock'||k.done)continue;const j=st.getDoc('jobs/'+k.jobId).data;
   if(!j||j.date!==k.jobDate||!L.stockAlarm(j,t)){st.updateDoc(docPath('tasks/'+r.id),{done:true,doneAt:iso(),doneBy:'system'});changed=true;}}
  if(changed)broadcast('tasks');return changed;}
 let timer,first,stopped=false;
 function sweep(){if(stopped)return chain;try{for(const r of st.list('jobs'))if(fresh(r.id,r.data))queue(r.id);alarms();}catch(e){log('Stock order and alarm check failed');}return chain;}
 function start(ms=120000){stopped=false;timer=setInterval(()=>{sweep();},ms);timer.unref();first=setTimeout(()=>{sweep();},5000);first.unref();}
 function stop(){stopped=true;clearInterval(timer);clearTimeout(first);}
 return {ensure,queue,jobSaved,sweep,alarms,wanting,addStockLine,start,stop,idle:()=>chain};
}
module.exports={make,supplierKey,orderingName};
