'use strict';
/* Stocked products that are running low get reordered without anyone having to notice.
   The rule is the owner's: boxed flooring is low at 10 boxes or fewer and a full pallet is reordered; a carpet or vinyl
   roll is low when the last 5 metres of that product and width are left and a new roll is reordered. Clearance stock is
   never reordered, nor is anything marked discontinued here. Accessories are flagged for the shop but not ordered,
   because nobody has said how many to buy.
   "Stocked" means Shopify has shown it in stock at some point since this started watching, so the website's
   order-in products, which sit at nil, are never mistaken for something that has run out.
   A reorder joins the supplier's unsent order, exactly like an item ordered in for a customer. Nothing is emailed until
   somebody presses send. The supplier is the product's supplier name in Shopify, or one typed on the Low stock page. */
const crypto=require('node:crypto'),{docPath}=require('./store'),{supplierKey,orderingName}=require('./auto-orders');
const PRODUCT='id title productType tags clearanceRef:metafield(namespace:"custom",key:"clearance_reference"){value} coverage:metafield(namespace:"custom",key:"coverage_per_pack"){value} supplier:metafield(namespace:"custom",key:"supplier_name"){value} actualName:metafield(namespace:"custom",key:"actual_product_name"){value}';
const VARIANT='id title inventoryQuantity rollWidth:metafield(namespace:"custom",key:"roll_width_m"){value}';
/* small pages, well apart: the check must never use up the Shopify allowance the shop's own screens need */
const Q_SCAN='query LowStockScan($after:String){products(first:10,after:$after,query:"status:active AND inventory_total:>0"){pageInfo{hasNextPage endCursor} nodes{'+PRODUCT+' variants(first:15){nodes{'+VARIANT+'}}}}}';
const Q_GONE='query LowStockVariants($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{'+VARIANT+' product{status '+PRODUCT+'}}}}';
const LEVELS={packs:10,rollUnits:50};                                     /* 10 boxes; the last 5 m of a roll, in 10 cm stock units */
const ACCESSORY=/accessor|underlay|beading|gripper|door.?bar|adhesive|glue|scotia|trim|profile|sample|primer|screed|tape/i;
const num=gid=>String(gid||'').split('/').pop(),fail=(status,message)=>{throw {status,message};};
function make({st,L,shop,now,broadcast,autoOrders,log=()=>{},pauseMs=8000,sleep=ms=>new Promise(r=>{const t=setTimeout(r,ms);t.unref&&t.unref();})}){
 const iso=()=>new Date(now()).toISOString(),staff=u=>{if(!['owner','shop'].includes(u?.role))fail(403,'Shop staff only.');};
 const settings=()=>st.getDoc('settings/reorder').data?.rows||{},stocked=()=>st.getDoc('lowStock/stocked').data?.rows||{},state=()=>st.getDoc('lowStock/state').data||{rows:{}};
 const clearance=p=>!!p.clearanceRef?.value||/clearance/i.test(p.title||'')||(p.tags||[]).some(t=>/clearance/i.test(t)),practice=p=>/^ZZ[ -]?TEST/i.test(p.title||'');
 /* a roll is one of the shop's own roll records (it carries a roll width); boxed flooring has a coverage per pack; an accessory is
    flagged only. Anything else Shopify happens to hold a number for (a stair runner made to order, a website carpet listing
    sold by the cut) is not stock that runs low, and is left alone. */
 const kindOf=(p,v)=>{const accessory=ACCESSORY.test((p.productType||'')+' '+(p.title||''));return Number(v.rollWidth?.value)>0?'roll':accessory?'items':p.coverage?.value?'pallet':'other';};
 /* if Shopify says it is busy, wait and ask again rather than give up on the whole check */
 async function gql(q,v){for(let turn=0;;turn++){let r,busyNow=false;try{r=await shop.graphql(q,v);}catch(e){if(e&&e.code==='rate_limited'&&turn<3)busyNow=true;else throw e;}
   if(r&&r.errors?.length){if(r.errors.some(x=>x.extensions?.code==='THROTTLED'||/throttled/i.test(x.message||''))&&turn<3)busyNow=true;else throw Error(r.errors.map(x=>x.message).join('; '));}
   if(!busyNow)return r.data;await sleep(Math.max(pauseMs,1)*2);}}
 /* every variant Shopify shows in stock, plus the ones this has seen in stock before that are no longer listed (they have run out) */
 async function read(){
  const seen=new Map();let after=null;
  for(let page=0;page<150;page++){const d=await gql(Q_SCAN,{after});for(const p of d.products?.nodes||[])for(const v of p.variants?.nodes||[])seen.set(v.id,{p,v});
   if(!d.products?.pageInfo?.hasNextPage)break;after=d.products.pageInfo.endCursor;await sleep(pauseMs);}          /* unhurried: the shop's own screens come first */
  const missing=Object.keys(stocked()).map(n=>'gid://shopify/ProductVariant/'+n).filter(id=>!seen.has(id)),gone=new Set();
  for(let i=0;i<missing.length;i+=30){const ids=missing.slice(i,i+30),d=await gql(Q_GONE,{ids});
   ids.forEach((id,k)=>{const v=(d.nodes||[])[k];if(!v||!v.product||v.product.status!=='ACTIVE')gone.add(id);else seen.set(id,{p:v.product,v});});if(i+30<missing.length)await sleep(pauseMs);}
  return {seen,gone};
 }
 /* one check at a time. A change made on the Low stock page is worked out again from the last reading, so nobody waits on Shopify. */
 let busy=null,cache=null,stopped=false;
 function scan(fromLast){if(stopped)return Promise.resolve({ok:false});if(busy)return busy;busy=run(fromLast).catch(e=>{try{if(!stopped)st.setDoc(docPath('lowStock/state'),{...state(),ok:false,error:'Could not read stock from Shopify. It will be tried again.',failedAt:iso()});}catch{}log('Low stock check failed');return {ok:false};}).finally(()=>{busy=null;});return busy;}
 async function run(fromLast){
  const snap=fromLast&&cache&&now()-cache.at<20*60000?cache:{...(await read()),at:now()};if(stopped)return {ok:false};cache=snap;
  const {seen,gone}=snap,reg={...stocked()},cfg=settings(),before=state().rows||{},rows={};
  for(const id of gone)delete reg[num(id)];
  /* remember everything in stock now; total each roll product by width, because one short roll beside a full one is not low */
  const rollTotals=new Map();
  for(const [id,{p,v}] of seen){const qty=Number(v.inventoryQuantity)||0,kind=kindOf(p,v);if(kind==='other'){delete reg[num(id)];continue;}if(qty>0)reg[num(id)]={p:num(p.id),k:kind};
   if(kind==='roll'&&reg[num(id)]){const w=Number(v.rollWidth?.value)||0,key=num(p.id)+'w'+w,t=rollTotals.get(key)||{p,w,qty:0,any:v.id};t.qty+=Math.max(0,qty);rollTotals.set(key,t);}}
  const consider=(key,p,kind,left,variantId,width)=>{
   if(clearance(p)||practice(p))return;const own=cfg[num(p.id)]||{};
   const low=kind==='roll'?left<=LEVELS.rollUnits:left<=LEVELS.packs;if(!low)return;
   const title=p.title+(kind==='roll'&&width?' · '+width+' m wide':''),leftText=kind==='roll'?(Math.max(0,left)/10).toFixed(1)+' m':Math.max(0,left)+(kind==='pallet'?(left===1?' box':' boxes'):' left');
   rows[key]={key,productId:p.id,variantId,title,kind,width:width||0,left:Math.max(0,left),leftText,supplier:String(own.supplier||p.supplier?.value||'').trim(),name:String(own.name||'').trim()||orderingName(p.actualName?.value),discontinued:!!own.discontinued,low,since:before[key]?.since||iso()};};
  for(const [id,{p,v}] of seen){if(!reg[num(id)])continue;const kind=kindOf(p,v);if(kind==='pallet'||kind==='items')consider(num(id),p,kind,Number(v.inventoryQuantity)||0,id,0);}
  for(const [key,t] of rollTotals)consider(key,t.p,'roll',t.qty,t.any,t.w);
  /* where each one stands, and the order for anything not yet on one */
  const orders=()=>st.list('deliveries').filter(r=>r.data&&r.data.status!=='closed').map(r=>({id:r.id,...r.data})),sent=d=>!!d.placedAt||['sent','sending','uncertain'].includes(d.supplierSend?.state);
  const lineFor=key=>{for(const d of orders())for(const l of L.dLines(d))if(l.reorderKey===key&&L.dOutstanding(l)>0)return {d,l};return null;};
  for(const row of Object.values(rows)){const on=lineFor(row.key);
   if(row.discontinued){row.status='discontinued';if(on&&!sent(on.d))drop(on.d,on.l.k);continue;}
   if(on){row.status=sent(on.d)?'ordered':'tosend';row.deliveryId=on.d.id;row.expected=on.d.expected||'';row.orderRef=on.d.orderRef||'';continue;}
   if(row.kind==='items'){row.status='manual';continue;}
   if(!row.supplier){row.status='nosupplier';continue;}
   row.deliveryId=autoOrders.addStockLine(row.supplier,{title:row.title,sub:'Low stock: '+row.leftText+' left',unit:row.kind==='roll'?'rolls':'pallets',qty:1,reorderKey:row.key,reorderFor:row.variantId,reorderProduct:row.productId,reorderWidth:row.width||0,...(row.name?{orderingName:row.name}:{nameNeeded:true})});row.status='tosend';row.orderRef=st.getDoc('deliveries/'+row.deliveryId).data?.orderRef||'';row.expected='';}
  /* an unsent reorder whose stock has come back above the level is withdrawn */
  for(const d of orders())if(d.auto&&!sent(d))for(const l of L.dLines(d))if(l.reorderKey&&!rows[l.reorderKey]&&!L.dRecs(l).length)drop(d,l.k);
  st.setDoc(docPath('lowStock/stocked'),{rows:reg,at:iso()});st.setDoc(docPath('lowStock/state'),{ok:true,at:iso(),rows,levels:LEVELS});broadcast('settings');
  return {ok:true,low:Object.values(rows).filter(r=>r.low&&!r.discontinued).length};
 }
 function drop(d,key){const cur=st.getDoc('deliveries/'+d.id).data;if(!cur||cur.placedAt||cur.supplierSend||!cur.lines?.[key])return;const lines={...cur.lines};delete lines[key];
  if(Object.keys(lines).length)st.setDoc(docPath('deliveries/'+d.id),{...cur,lines,orderDraft:null});else st.deleteDoc('deliveries/'+d.id);st.audit('system','low stock reorder withdrawn',d.id+' '+key);broadcast('deliveries');}
 function list(u){staff(u);const s=state(),rows=Object.values(s.rows||{}).sort((a,b)=>(a.discontinued?1:0)-(b.discontinued?1:0)||a.title.localeCompare(b.title));
  return {at:s.at||'',ok:s.ok!==false,error:s.error||'',levels:LEVELS,suppliers:Object.values(st.getDoc('settings/supplierContacts').data?.rows||{}).map(c=>c.name),count:rows.filter(r=>r.low&&!r.discontinued).length,rows,discontinued:Object.entries(settings()).filter(([,v])=>v.discontinued).map(([id,v])=>({productId:'gid://shopify/Product/'+id,title:v.title||'',at:v.at||''}))};}
 /* the shop's own say on a product: stop reordering it, bring it back, or name its supplier */
 async function act(u,b){staff(u);const id=num(b.productId);if(!/^\d+$/.test(id))fail(400,'Choose a product.');const rows={...settings()},cur={...(rows[id]||{})},title=String(b.title||cur.title||'').slice(0,200);
  if(b.action==='discontinue')Object.assign(cur,{discontinued:true,title,at:iso(),by:u.id});
  else if(b.action==='restore')Object.assign(cur,{discontinued:false,title,at:iso(),by:u.id});
  else if(b.action==='supplier'){const supplier=String(b.supplier||'').trim(),name=String(b.name||'').trim();if(!supplier||supplier.length>120||name.length>160)fail(400,'Enter the supplier’s name.');Object.assign(cur,{supplier,name,title,at:iso(),by:u.id});}
  else fail(400,'Unknown action.');
  rows[id]=cur;st.setDoc(docPath('settings/reorder'),{rows});st.audit(u.id,'low stock '+b.action,id+' '+title);await scan(true);return list(u);}
 let timer,first;function start(ms=3600000){stopped=false;timer=setInterval(()=>{scan();},ms);timer.unref();first=setTimeout(()=>{scan();},45000);first.unref();}function stop(){stopped=true;clearInterval(timer);clearTimeout(first);}
 return {scan,list,act,start,stop,LEVELS};
}
module.exports={make,LEVELS};
