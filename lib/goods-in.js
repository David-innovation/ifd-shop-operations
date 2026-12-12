'use strict';
const crypto=require('node:crypto');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const fail=(status,message)=>{throw {status,code:'goods_in',message};};
const fields=`id title sku product{id title productType coverage:metafield(namespace:"custom",key:"coverage_per_pack"){value}} rollWidth:metafield(namespace:"custom",key:"roll_width_m"){value} rollNumber:metafield(namespace:"custom",key:"roll_number"){value} inventoryItem{id tracked inventoryLevels(first:50){nodes{location{id name} quantities(names:["available","on_hand"]){name quantity}}}}`;
const SEARCH=`query GoodsInSearch($q:String!,$after:String){productVariants(first:50,after:$after,query:$q){pageInfo{hasNextPage endCursor} nodes{${fields}}}}`;
const ONE=`query GoodsInVariant($id:ID!){productVariant(id:$id){${fields}}}`;
/* stock ordered in for a customer's job is read and adjusted with the same two operations the shop screens use, so
   Shopify and shop-only clearance stock are both handled the way they already are */
const JOB_VARIANT=`query OpsVariants($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{id inventoryItem{id tracked inventoryLevels(first:50){nodes{location{id name} quantities(names:["available","on_hand","committed","reserved"]){name quantity}}}}}}}`;
const jobAdjust=key=>`mutation OpsAdjust($input:InventoryAdjustQuantitiesInput!){inventoryAdjustQuantities(input:$input) @idempotent(key:"${key}"){inventoryAdjustmentGroup{id} userErrors{field message code}}}`;
const mutation=id=>`mutation GoodsInReceive($input:InventoryAdjustQuantitiesInput!){inventoryAdjustQuantities(input:$input) @idempotent(key:"goods-${id}"){inventoryAdjustmentGroup{id} userErrors{field message code}}}`;
function make({st,shop,now,broadcast,L}){
 const db=st.db,stamp=()=>new Date(now()).toISOString(),{docPath}=require('./store');
 db.exec('CREATE TABLE IF NOT EXISTS goods_receipts(id TEXT PRIMARY KEY,fingerprint TEXT UNIQUE NOT NULL,json TEXT NOT NULL); CREATE TABLE IF NOT EXISTS goods_costs(variant TEXT PRIMARY KEY,json TEXT NOT NULL);');
 const get=id=>{const r=db.prepare('SELECT json FROM goods_receipts WHERE id=?').get(id);return r?JSON.parse(r.json):null;};
 const save=r=>db.prepare('UPDATE goods_receipts SET json=? WHERE id=?').run(JSON.stringify(r),r.id);
 // A process restart cannot safely assume an in-flight remote write failed.
 for(const row of db.prepare('SELECT json FROM goods_receipts').all()){const r=JSON.parse(row.json);if(r.state==='sending'){r.state='uncertain';r.error='Office must check Shopify stock history before resolving this receipt.';save(r);}}
 const office=u=>['owner','shop'].includes(u?.role),access=u=>{if(!office(u)&&u?.role!=='warehouse')fail(403,'Warehouse access is required.');};
 const cost=id=>{const r=db.prepare('SELECT json FROM goods_costs WHERE variant=?').get(id);return r?JSON.parse(r.json):null;};
 async function gql(q,v){const r=await shop.graphql(q,v);if(r.errors?.length)throw Error(r.errors.map(x=>x.message).join('; '));return r.data;}
 function product(v){if(!v)return null;const width=Number(v.rollWidth?.value)||0,roll=width>0||v.product.productType==='Carpet roll',coverage=Number(v.product.coverage?.value)||0;return {id:v.id,productId:v.product.id||'',title:v.product.title+(v.title==='Default Title'?'':' — '+v.title),sku:v.sku||'',unit:roll?'roll':coverage>0?'packs':'items',width,rollNumber:v.rollNumber?.value||'',coverage,tracked:!!v.inventoryItem?.tracked,itemId:v.inventoryItem?.id,locations:(v.inventoryItem?.inventoryLevels?.nodes||[]).map(l=>({id:l.location.id,name:l.location.name,...Object.fromEntries(l.quantities.map(q=>[q.name,q.quantity]))}))};}
 async function find(u,q,after){access(u);const r=await gql(SEARCH,{q:String(q||'').slice(0,150),after:after||null});return {products:r.productVariants.nodes.map(product),...r.productVariants.pageInfo};}
 async function one(id){if(!/^gid:\/\/(?:shopify\/ProductVariant\/\d+|floor-pilot\/ProductVariant\/CL-[A-F0-9]{8})$/.test(id||''))fail(400,'Choose a catalogue product.');return product((await gql(ONE,{id})).productVariant);}
 function safe(r){const {unitCost,clearanceCost,costHistory,...rest}=r;return rest;}
 function list(u,includeCosts=false){access(u);return {role:u?.role||'',office:u?.role==='owner',expected:includeCosts?[]:expected(u),bays:st.getDoc('settings/main').data?.bays||[],receipts:db.prepare('SELECT json FROM goods_receipts ORDER BY rowid DESC LIMIT 100').all().map(x=>{const r=JSON.parse(x.json);return includeCosts&&u?.role==='owner'?{...r,cost:cost(r.variantId)}:safe(r);})};}
 function validate(p,b){
  if(!p?.tracked)fail(400,'This product does not have tracked stock. Ask the office to set it up.');
  const location=p.locations.find(l=>l.id===b.locationId);if(!location)fail(400,'Choose a stock location for this product.');
  const bay=String(b.bay||'').trim().toUpperCase(),bays=st.getDoc('settings/main').data?.bays||[];if(!bay||!bays.includes(bay))fail(400,'Choose a storage bay.');
  const supplier=String(b.supplier||'').trim(),reference=String(b.reference||'').trim(),line=String(b.line||'').trim();if(!supplier||!reference||!line||[supplier,reference,line].some(x=>x.length>120))fail(400,'Enter supplier, delivery reference and delivery-note line number.');
  let qty=Number(b.quantity),length=0,width=p.width,roll=String(b.roll||'').trim();
  if(p.unit==='roll'){length=Number(b.length);if(!(width>0)||Number(b.width)!==width)fail(400,'Roll width must match the chosen catalogue roll.');if(!roll||roll.length>80)fail(400,'Enter the roll number from its label.');if(!(length>0&&length<=1000)||Math.abs(length*10-Math.round(length*10))>0.00001)fail(400,'Enter roll length in metres, to the nearest 10 cm.');qty=Math.round(length*10);if(p.rollNumber&&p.rollNumber!==roll)fail(400,'The roll number must match the catalogue roll. Ask the office to add the new roll first.');}
  else if(!Number.isInteger(qty)||qty<=0||qty>100000)fail(400,'Enter a whole number of packs or items.');
  return {variantId:p.id,productId:p.productId||'',title:p.title,unit:p.unit,coverage:p.coverage,quantity:qty,length,width,roll,supplier,reference,line,bay,locationId:location.id,locationName:location.name,before:location.available,onHandBefore:location.on_hand,itemId:p.itemId};
 }
 async function receive(u,b){access(u);if(['cost','unitCost','clearanceCost'].some(k=>Object.hasOwn(b,k)))fail(400,'Costs are entered separately by the office.');
  if(!/^[\w-]{8,100}$/.test(b.key||''))fail(400,'Refresh the receiving form.');const prior=get(b.key);if(prior)return {...safe(prior),duplicate:true};
  const p=await one(b.variantId),r=validate(p,b),fingerprint=hash([r.supplier,r.reference,r.line].map(x=>x.toLowerCase()).join('|'));
  const duplicate=db.prepare('SELECT json FROM goods_receipts WHERE fingerprint=?').get(fingerprint);if(duplicate)return {...safe(JSON.parse(duplicate.json)),duplicate:true};
  if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='roll_ends'").get()&&db.prepare('SELECT variant FROM roll_ends WHERE variant=?').get(r.variantId))fail(409,'This is a labelled roll end. A new delivery needs its own catalogue roll record; do not add it to the old piece.');
  // Existing supplier orders must use their own receipt route, which allocates to jobs.
  const reorderOf=d=>L?L.dLines(d).filter(l=>l.reorderFor&&L.dOutstanding(l)>0&&(l.reorderFor===r.variantId||(l.reorderProduct&&l.reorderProduct===r.productId&&(!l.reorderWidth||Number(l.reorderWidth)===Number(r.width))))):[];
  const match=st.list('deliveries').find(x=>[x.data.ref,x.data.orderRef].some(ref=>ref&&String(ref).toLowerCase()===r.reference.toLowerCase()));if(match&&!reorderOf(match.data).length)fail(409,'This delivery note is for a supplier order. Book it in from the list at the top of the page, For a customer’s job, so it goes to the right job.');
  if(r.roll&&db.prepare('SELECT json FROM goods_receipts').all().some(x=>{const z=JSON.parse(x.json);return z.variantId===r.variantId&&z.roll===r.roll&&z.state!=='rejected';}))fail(409,'This roll has already been logged. Check the receipt history.');
  Object.assign(r,{id:b.key,state:'sending',at:stamp(),by:u.name,byId:u.id,test:/^ZZ.*TEST/i.test(r.title),fingerprint});
  try{db.prepare('INSERT INTO goods_receipts VALUES(?,?,?)').run(r.id,fingerprint,JSON.stringify(r));}catch(e){const same=db.prepare('SELECT json FROM goods_receipts WHERE fingerprint=?').get(fingerprint),existing=get(r.id)||(same&&JSON.parse(same.json));if(existing)return {...safe(existing),duplicate:true};throw e;}
  try{const data=await gql(mutation(r.id),{input:{name:'available',reason:'received',referenceDocumentUri:'gid://floor-pilot/GoodsReceipt/'+r.id,changes:[{inventoryItemId:r.itemId,locationId:r.locationId,delta:r.quantity,changeFromQuantity:r.before}]}}),out=data.inventoryAdjustQuantities;
   if(out.userErrors?.length){r.state='rejected';r.error=out.userErrors.map(x=>x.message).join('; ');save(r);return safe(r);}
   if(!out.inventoryAdjustmentGroup?.id)throw Error('Stock update returned no confirmation.');r.state='received';r.adjustmentId=out.inventoryAdjustmentGroup.id;r.receivedAt=stamp();save(r);
   const d=require('./store').docPath('bays/'+r.variantId.split('/').pop()),was=st.getDoc(d.path).data||{};const place=r.locationName||was.place||'';st.setDoc(d,{...was,place,bay:r.bay,at:new Date().toISOString(),moves:[...(was.moves||[]),{at:new Date().toISOString(),byName:u.name||'',from:[was.place,was.bay].filter(Boolean).join(', '),to:[place,r.bay].filter(Boolean).join(', ')+' (delivery booked in)'}].slice(-50)});st.audit(u.id,'goods received',r.id+' '+r.title+' '+r.quantity+' stock units');broadcast('bays');
   /* a low-stock reorder of this product that has been sent: it has now arrived */
   let ticked=false;for(const row of st.list('deliveries')){const o=row.data;if(!o||o.status==='closed'||!(o.placedAt||o.supplierSend))continue;for(const l of reorderOf(o)){st.updateDoc(docPath('deliveries/'+row.id),{lines:{[l.k]:{recs:{['g'+hash(r.id).slice(0,16)]:{at:stamp(),by:u.id,byName:u.name,via:'warehouse',qty:L.dOutstanding(l),damaged:0,note:'Booked in at the warehouse: '+(r.unit==='roll'?'roll '+r.roll+', '+r.length+' m':r.quantity+' '+r.unit),bay:r.bay,put:true,kind:'available',shop:'skip',applied:true}}}}});ticked=true;}}
   if(ticked)broadcast('deliveries');
  }catch(e){if(r.state!=='received'){r.state='uncertain';r.error='Stock update not confirmed. Do not receive again. Office must check Shopify history. '+(e.message||'');save(r);}}
  return safe(r);
 }

 /* ---- stock ordered in for customers' jobs ----
    What is still to come, for the warehouse to see and tick off as it arrives. No prices, and only the customer's name
    and job number, because that is what is written on the label. */
 const testJob=j=>j.test===true||/\bZZ[ -]?TEST\b/i.test((j.customer||{}).name||'')||/^ZZ[- ]/i.test(j.ref||'');
 function expected(u){access(u);if(!L)return [];const today=stamp().slice(0,10),out=[];
  for(const row of st.list('deliveries')){const d=row.data;if(!d||d.status==='closed')continue;
   /* an order made automatically that nobody has sent to the supplier yet cannot be on a van */
   if(d.auto&&!d.placedAt&&!['sent','sending','uncertain'].includes(d.supplierSend?.state))continue;
   for(const l of L.dLines(d)){const left=L.dOutstanding(l);if(!l.jobId||!(left>0))continue;const j=st.getDoc('jobs/'+l.jobId).data;if(!j||j.status!=='open'||!j.lines?.[l.jobLine])continue;if(testJob(j)&&!office(u))continue;
    out.push({deliveryId:row.id,line:l.k,title:l.title+(l.sub?' · '+l.sub:''),unit:l.unit||'items',outstanding:l.unit==='m'?left/10:left,outstandingText:L.fmtQty(left,l.unit),orderedText:L.fmtQty(l.qty,l.unit),supplier:d.supplier||'',reference:d.orderRef||d.ref||'',expected:L.validISO(d.expected)?d.expected:'',expectedText:L.validISO(d.expected)?L.fmtDay(d.expected):'',late:L.validISO(d.expected)&&d.expected<today,customer:(j.customer||{}).name||l.jobName||'',jobRef:j.ref||l.jobRef||'',fittingText:j.diary&&L.validISO(j.date)?L.fmtDay(j.date):'',test:testJob(j)});}}
  return out.sort((a,b)=>String(a.expected||'9999').localeCompare(String(b.expected||'9999'))||a.customer.localeCompare(b.customer));}
 /* The warehouse books in what arrived for one customer's item: how many, and the bay it is in. The receipt is written
    onto the supplier order exactly as the shop's Deliveries screen writes it, Shopify's figure is moved once, and the
    job's own line takes the bay, so the job sheet and the fitter's sheet show where the stock is. If Shopify cannot be
    reached the receipt is kept and marked for the shop to finish in Deliveries; nothing is added twice. */
 async function receiveForJob(u,b){access(u);if(!L)fail(500,'Receiving for jobs is not set up.');
  if(!/^[\w-]{8,100}$/.test(b.key||''))fail(400,'Refresh the receiving form.');
  const dp=docPath('deliveries/'+String(b.deliveryId||'')),d=dp&&st.getDoc(dp.path).data;if(!d)fail(404,'That supplier order was not found. Refresh the list.');
  const lk=String(b.line||''),line=L.dLines(d).find(l=>l.k===lk);if(!line||!line.jobId)fail(400,'Choose an item from the customers’ list.');
  const rk='w'+hash(String(b.key)).slice(0,16),jp=docPath('jobs/'+line.jobId),jobNow=()=>st.getDoc(jp.path).data;
  const told=(rec,duplicate)=>{const cur=st.getDoc(dp.path).data,l=L.dLines(cur).find(x=>x.k===lk),j=jobNow()||{},ok=rec.shop==='ok'||rec.shop==='skip';return {state:ok?'received':duplicate&&(rec.shop==='new'||rec.shop==='sending')?'busy':'office',duplicate:!!duplicate,title:line.title,quantityText:L.fmtQty(rec.qty,line.unit),bay:rec.bay,customer:(j.customer||{}).name||line.jobName||'',jobRef:j.ref||line.jobRef||'',stillText:L.dOutstanding(l)>0?L.fmtQty(L.dOutstanding(l),line.unit):'',allIn:ok&&!!j.lines&&L.allAllocated(j),error:ok?'':rec.msg||'The stock figure was not updated.'};};
  const prior=(line.recs||{})[rk];if(prior)return told(prior,true);
  if(d.status==='closed')fail(409,'This supplier order has been closed. Ask the shop.');
  const job=jobNow(),jl=job&&job.lines&&job.lines[line.jobLine];if(!job||job.status!=='open'||!jl)fail(409,'The job this was ordered for has changed. Ask the shop before booking it in.');
  const metres=line.unit==='m',typed=Number(b.quantity),qty=metres?Math.round(typed*10):typed,left=L.dOutstanding(line);
  if(!Number.isInteger(qty)||qty<=0||(metres&&Math.abs(typed*10-qty)>1e-6))fail(400,metres?'Enter the metres that arrived, to the nearest 10 cm.':'Enter a whole number for how many arrived.');
  if(qty>left)fail(400,'Only '+L.fmtQty(left,line.unit)+' of this is still to come for this job. Book in that many here, and anything extra as shop stock.');
  const bay=String(b.bay||'').trim().toUpperCase(),bays=st.getDoc('settings/main').data?.bays||[];if(!bay||!bays.includes(bay))fail(400,'Choose the bay it is in.');
  const at=stamp(),rec={at,by:u.id,byName:u.name,via:'warehouse',qty,damaged:0,note:'',bay,put:L.isFinalBay(bay),kind:line.kind||'available',shop:line.variantId?'new':'skip'};
  const setRec=p=>{Object.assign(rec,p);st.updateDoc(dp,{lines:{[lk]:{recs:{[rk]:p}}}});};
  st.updateDoc(dp,{lines:{[lk]:{recs:{[rk]:rec}}}});
  if(!line.variantId)setRec({msg:'Not a Shopify product, so no stock figure was changed.'});
  else{let sent=false;
   try{for(let turn=0;;turn++){
     const v=((await gql(JOB_VARIANT,{ids:[line.variantId]})).nodes||[])[0];if(!v)throw Error('Shopify no longer has this product.');
     const fig=L.levelFigures(v);if(!fig.tracked){setRec({shop:'skip',msg:'Shopify is not tracking stock for this product, so its figure was not changed.'});break;}
     const lv=fig.per[0];if(!lv)throw Error('Shopify has no stock location for this product.');
     const name=rec.kind==='reserved'?'reserved':'available',cur=lv[name],change={inventoryItemId:v.inventoryItem.id,locationId:lv.id,delta:qty,changeFromQuantity:cur};if(name==='reserved')change.ledgerDocumentUri='gid://ifd-ops/Job/'+line.jobId;
     setRec({shop:'sending',from:cur,locationId:lv.id,sentAt:stamp(),msg:''});sent=true;
     const out=(await gql(jobAdjust('rcp-'+rk+'-'+cur),{input:{name,reason:'received',changes:[change]}})).inventoryAdjustQuantities;sent=false;
     if(out.userErrors?.length){if(out.userErrors.some(e=>e.code==='CHANGE_FROM_QUANTITY_STALE')&&turn<2){setRec({shop:'new',from:null,msg:''});continue;}throw Error(out.userErrors.map(e=>e.message).join('; '));}
     if(!out.inventoryAdjustmentGroup?.id){sent=true;throw Error('Stock update returned no confirmation.');}
     setRec({shop:'ok',msg:''});break;}
   }catch(e){/* refused outright, or never sent: nothing was added. Sent with no answer: the shop checks before anyone retries. */
    setRec({shop:sent?'pending':'error',msg:(sent?'The stock update was sent but not confirmed. ':'Shopify did not take the stock update, so nothing was added. ')+(e.message||'')});
    st.audit(u.id,'customer stock receipt needs the shop',dp.id+' '+lk+' '+rk);broadcast('deliveries');return told(rec);}
  }
  /* onto the job: what arrived, where it is, and whether everything for the job is now in */
  const fresh=jobNow()||{},line0=fresh.lines&&fresh.lines[line.jobLine];
  if(!line0){setRec({msg:'The stock figure was updated, but the job changed while this was being booked in. Check the job.'});st.audit(u.id,'customer stock receipt needs the shop',dp.id+' '+lk+' '+rk);broadcast('deliveries');return {...told(rec),state:'office',allIn:false,error:rec.msg};}
  const entry={qty,bay,put:rec.put,at},merged={...line0,rx:{...(line0.rx||{}),[rk]:entry}},state=L.supplyState(merged),lp={rx:{[rk]:entry},state,bay:state==='allocated'?L.supplyOf(merged).bay:''};
  if(rec.kind==='reserved'&&rec.shop==='ok')lp.hold='reserved';if(state!=='allocated'){lp.picked=false;lp.checked=false;}
  const before=L.allAllocated(fresh),note=text=>({['wh_'+crypto.randomUUID()]:{at:stamp(),by:u.id,text}});
  st.updateDoc(jp,{lines:{[line.jobLine]:lp},log:note(L.fmtQty(qty,line.unit)+' of '+line.title+' arrived'+(L.isFinalBay(bay)?' and put in bay '+bay:', now in GOODS-IN')+', booked in at the warehouse by '+u.name)});
  if(!before&&L.allAllocated(jobNow()))st.updateDoc(jp,{allInAt:stamp(),log:note('Everything for this job is now allocated. It can go in the diary')});
  setRec({applied:true});st.audit(u.id,'customer stock received',dp.id+' '+lk+' '+line.title+' '+qty+' into '+bay);broadcast('deliveries');broadcast('jobs');
  return told(rec);
 }
 async function setCost(u,b){if(u?.role!=='owner')fail(403,'Only office staff can edit purchase costs.');const p=await one(b.variantId);if(!p)fail(404,'Product not found.');const amount=Number(b.amount);if(b.amount===''||!Number.isFinite(amount)||amount<0||amount>1000000)fail(400,'Enter a purchase cost excluding VAT.');const basis=p.unit==='roll'?'m²':p.unit==='packs'?'pack':'item';
  if(b.receiptId){const r=get(b.receiptId);if(!r||r.variantId!==p.id)fail(400,'Choose the correct receipt.');if(!String(b.reason||'').trim())fail(400,'Add a reason for the clearance cost.');r.costHistory=[...(r.costHistory||[]),{at:stamp(),by:u.name,previous:r.clearanceCost??null}];r.clearanceCost={amount,basis,reason:String(b.reason).slice(0,500),at:stamp(),by:u.name};save(r);}
  else{const old=cost(p.id);db.prepare('INSERT INTO goods_costs VALUES(?,?) ON CONFLICT(variant) DO UPDATE SET json=excluded.json').run(p.id,JSON.stringify({amount,basis,at:stamp(),by:u.name,history:[...(old?.history||[]),...(old?[{amount:old.amount,at:old.at}]:[])]}));}
  st.audit(u.id,'goods cost recorded',p.id+(b.receiptId?' receipt '+b.receiptId:' standard cost'));return {ok:true};
 }
 async function valuation(u){if(u?.role!=='owner')fail(403,'Stock values are for the office only.');let after=null,rows=[];do{const data=await find(u,'',after);for(const p of data.products){if(/^ZZ.*TEST/i.test(p.title))continue;const onHand=p.locations.reduce((n,l)=>n+Math.max(0,l.on_hand||0),0);if(!onHand)continue;const c=cost(p.id),units=p.unit==='roll'?onHand/10*p.width:onHand;rows.push({...p,onHand,units,cost:c,value:c?Math.round(units*c.amount*100)/100:null});}after=data.hasNextPage?data.endCursor:null;}while(after);return {rows,knownValue:Math.round(rows.reduce((n,r)=>n+(r.value||0),0)*100)/100,missing:rows.filter(r=>r.value===null).length,basis:'Current on-hand stock at standard purchase cost, excluding VAT. Clearance receipt costs are recorded separately and are not a FIFO/accounting valuation.',stocktakeVerified:st.getDoc('stocktake/main').data?.status==='done'};}
 return {find,list,receive,setCost,valuation,expected,receiveForJob};
}
module.exports={make,SEARCH,ONE,mutation};