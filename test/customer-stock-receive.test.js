'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {make}=require('../lib/goods-in'),store=require('../lib/store'),L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
/* Stock ordered in for a customer's job: the warehouse sees what is still to come, books in what arrives against the job
   and puts it in a bay. The job, and the fitter's sheet, then show where it is. Shopify's figure moves once. */
const warehouse={id:'w',name:'Wes',role:'warehouse'},office={id:'o',name:'David',role:'owner'};
function setup(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'job-stock-')),st=store.open(dir),stock={available:10,reserved:0,on_hand:10},writes=[];let mode='ok',stale=0,clock=Date.parse('2026-12-11T10:00:00Z');
 const shop={graphql:async(q,v)=>{
  if(q.includes('query OpsVariants'))return {data:{nodes:v.ids.map(id=>({id,inventoryItem:{id:'item1',tracked:true,inventoryLevels:{nodes:[{location:{id:'loc',name:'Warehouse 4'},quantities:Object.entries(stock).map(([name,quantity])=>({name,quantity}))}]}}}))}};
  if(q.includes('query GoodsInVariant'))return {data:{productVariant:{id:v.id,title:'Default Title',sku:'KO-8',product:{id:'p1',title:'Kensington Oak 8mm Laminate',productType:'Laminate',coverage:{value:'2'}},rollWidth:{value:''},rollNumber:{value:''},inventoryItem:{id:'item1',tracked:true,inventoryLevels:{nodes:[{location:{id:'loc',name:'Warehouse 4'},quantities:[{name:'available',quantity:stock.available},{name:'on_hand',quantity:stock.on_hand}]}]}}}}};
  if(q.includes('mutation GoodsInReceive')){const c=v.input.changes[0];stock.available+=c.delta;stock.on_hand+=c.delta;writes.push({name:'goods-in',...c});return {data:{inventoryAdjustQuantities:{inventoryAdjustmentGroup:{id:'gi'+writes.length},userErrors:[]}}};}
  if(q.includes('mutation OpsAdjust')){const c=v.input.changes[0];if(mode==='lost')throw Error('socket hang up');if(mode==='refuse')return {data:{inventoryAdjustQuantities:{inventoryAdjustmentGroup:null,userErrors:[{code:'INVALID',message:'Location is not active.'}]}}};
   if(stale>0){stale--;stock[v.input.name]+=1;}                                   /* somebody else moved the figure first */
   if(c.changeFromQuantity!==stock[v.input.name])return {data:{inventoryAdjustQuantities:{inventoryAdjustmentGroup:null,userErrors:[{code:'CHANGE_FROM_QUANTITY_STALE',message:'stale'}]}}};
   stock[v.input.name]+=c.delta;writes.push({name:v.input.name,key:/key:"([^"]+)"/.exec(q)[1],...c});return {data:{inventoryAdjustQuantities:{inventoryAdjustmentGroup:{id:'adj'+writes.length},userErrors:[]}}};}
  throw Error('unexpected Shopify call');}};
 st.setDoc(store.docPath('settings/main'),{bays:['W4-01','W4-02','GOODS-IN']});
 const job=(id,name,extra)=>st.setDoc(store.docPath('jobs/'+id),{status:'open',type:'Fitting',ref:'M-'+id.toUpperCase(),customer:{name,phone:'07700900555'},total:900,fitterDue:200,pay:{},date:'2026-12-18',diary:false,
  lines:{l1:{n:1,title:'Kensington Oak 8mm Laminate',unit:'packs',qty:8,hold:'supplier',state:'ordered',supplier:'Associated Weavers',due:'2026-12-14',deliveryId:'p1',variantId:'gid://shopify/ProductVariant/1',price:240}},...extra});
 job('j1','Mrs Campbell');job('j2','Mr Reid',{lines:{l1:{n:1,title:'Silver twist carpet',unit:'m',qty:31,hold:'supplier',state:'ordered',due:'2026-12-09',deliveryId:'p2',variantId:'gid://shopify/ProductVariant/1'}}});job('zz','ZZ TEST practice',{test:true,lines:{l1:{n:1,title:'Practice floor',unit:'packs',qty:2,hold:'supplier',state:'ordered',due:'2026-12-20',deliveryId:'p3'}}});
 st.setDoc(store.docPath('deliveries/p1'),{supplier:'Associated Weavers',ref:'PO-771',expected:'2026-12-14',status:'open',lines:{a1:{n:1,variantId:'gid://shopify/ProductVariant/1',title:'Kensington Oak 8mm Laminate',unit:'packs',qty:8,jobId:'j1',jobLine:'l1',jobRef:'M-J1',jobName:'Mrs Campbell',kind:'reserved'},a2:{n:2,variantId:'gid://shopify/ProductVariant/1',title:'Kensington Oak 8mm Laminate',unit:'packs',qty:20,jobId:'',kind:'available'}}});
 st.setDoc(store.docPath('deliveries/p2'),{supplier:'Cormar',ref:'PO-640',expected:'2026-12-09',status:'open',lines:{a1:{n:1,variantId:'gid://shopify/ProductVariant/1',title:'Silver twist carpet',unit:'m',qty:31,jobId:'j2',jobLine:'l1',jobRef:'M-J2',jobName:'Mr Reid',kind:'available'}}});
 st.setDoc(store.docPath('deliveries/p3'),{supplier:'Practice',ref:'PO-ZZ',expected:'2026-12-20',status:'open',lines:{a1:{n:1,title:'Practice floor',unit:'packs',qty:2,jobId:'zz',jobLine:'l1',kind:'available'}}});
 const api=make({st,shop,now:()=>clock,broadcast:()=>{},L});
 return {st,api,stock,writes,job:id=>st.getDoc('jobs/'+id).data,order:id=>st.getDoc('deliveries/'+id).data,set:m=>{mode=m;},staleOnce:()=>{stale=1;},close:()=>{st.close?.();fs.rmSync(dir,{recursive:true,force:true});}};
}
const body={deliveryId:'p1',line:'a1',quantity:8,bay:'W4-02',key:'job_receipt_001'};
test('the warehouse sees what is still to come for customers, latest first, with no prices',()=>{const x=setup();try{
 const rows=x.api.expected(warehouse);assert.deepEqual(rows.map(r=>r.customer+' '+r.jobRef+': '+r.outstandingText+' '+r.title),['Mr Reid M-J2: 3.1 m Silver twist carpet','Mrs Campbell M-J1: 8 packs Kensington Oak 8mm Laminate']);
 assert.equal(rows[0].late,true);assert.equal(rows[1].late,false);assert.equal(rows[1].supplier,'Associated Weavers');assert.equal(rows[1].reference,'PO-771');assert.equal(rows[0].outstanding,3.1);
 assert.doesNotMatch(JSON.stringify(x.api.list(warehouse)),/"price"|"total"|fitterDue|07700900555/);assert.equal(x.api.list(warehouse).expected.length,2);
 assert.equal(x.api.expected(office).length,3,'the owner also sees practice jobs');assert.throws(()=>x.api.expected({role:'fitter'}),e=>e.status===403);
}finally{x.close();}});
test('booked in against the job: Shopify moves once, the job takes the bay, and the fitter’s sheet shows it',async()=>{const x=setup();try{
 const results=await Promise.all([x.api.receiveForJob(warehouse,body),x.api.receiveForJob(warehouse,body)]),r=results.find(q=>!q.duplicate)||results[0];
 assert.equal(x.writes.length,1,'a double press adds the stock once');assert.equal(r.state,'received');assert.equal(r.quantityText,'8 packs');assert.equal(r.bay,'W4-02');assert.equal(r.customer,'Mrs Campbell');assert.equal(r.allIn,true);assert.equal(r.stillText,'');
 assert.deepEqual([x.writes[0].name,x.writes[0].delta,x.writes[0].changeFromQuantity,x.writes[0].ledgerDocumentUri],['reserved',8,0,'gid://ifd-ops/Job/j1'],'held for the job in Shopify, not put on general sale');assert.equal(x.stock.reserved,8);assert.equal(x.stock.available,10);
 const rec=Object.values(x.order('p1').lines.a1.recs)[0];assert.deepEqual([rec.qty,rec.bay,rec.put,rec.shop,rec.applied,rec.via,rec.byName],[8,'W4-02',true,'ok',true,'warehouse','Wes']);
 const line=x.job('j1').lines.l1;assert.deepEqual([line.state,line.bay,line.hold],['allocated','W4-02','reserved']);assert.ok(x.job('j1').allInAt);assert.equal(L.allAllocated(x.job('j1')),true);
 assert.match(Object.values(x.job('j1').log).map(l=>l.text).join(' | '),/8 packs of Kensington Oak 8mm Laminate arrived and put in bay W4-02, booked in at the warehouse by Wes \| Everything for this job is now allocated/);
 assert.equal(require('../lib/fitter-details').details(x.job('j1'),L).items[0].bay,'W4-02');
 assert.deepEqual(x.api.expected(warehouse).map(q=>q.jobRef),['M-J2'],'it comes off the outstanding list');
 assert.equal((await x.api.receiveForJob(warehouse,body)).duplicate,true);assert.equal(x.writes.length,1);
}finally{x.close();}});
test('part of it arrives: the rest stays outstanding and the job waits',async()=>{const x=setup();try{
 const first=await x.api.receiveForJob(warehouse,{...body,quantity:5,bay:'W4-01'});assert.equal(first.stillText,'3 packs');assert.equal(first.allIn,false);
 assert.deepEqual([x.job('j1').lines.l1.state,x.job('j1').lines.l1.bay],['part','']);assert.equal(x.api.expected(warehouse).find(q=>q.jobRef==='M-J1').outstandingText,'3 packs');
 assert.equal(require('../lib/fitter-details').details(x.job('j1'),L).items[0].bay,'W4-01','the fitter can still see where the part that came is');
 await assert.rejects(x.api.receiveForJob(warehouse,{...body,key:'job_receipt_002',quantity:4}),e=>e.status===400&&/Only 3 packs/.test(e.message));
 const rest=await x.api.receiveForJob(warehouse,{...body,key:'job_receipt_003',quantity:3});assert.equal(rest.allIn,true);assert.deepEqual([x.job('j1').lines.l1.state,x.job('j1').lines.l1.bay],['allocated','W4-02']);assert.equal(x.stock.reserved,8);
}finally{x.close();}});
test('carpet is booked in by the metre, and GOODS-IN is arrived but not ready',async()=>{const x=setup();try{
 await assert.rejects(x.api.receiveForJob(warehouse,{deliveryId:'p2',line:'a1',quantity:3.14,bay:'W4-01',key:'carpet_receipt_1'}),e=>e.status===400);
 const r=await x.api.receiveForJob(warehouse,{deliveryId:'p2',line:'a1',quantity:3.1,bay:'GOODS-IN',key:'carpet_receipt_2'});assert.equal(r.quantityText,'3.1 m');assert.deepEqual([x.writes[0].name,x.writes[0].delta],['available',31]);
 assert.deepEqual([x.job('j2').lines.l1.state,x.job('j2').lines.l1.bay],['part',''],'in GOODS-IN it has arrived but the job is not ready');assert.equal(r.allIn,false);
}finally{x.close();}});
test('what cannot be booked in is refused before anything is written',async()=>{const x=setup();try{
 await assert.rejects(x.api.receiveForJob({id:'f',role:'fitter'},body),e=>e.status===403);
 await assert.rejects(x.api.receiveForJob(warehouse,{...body,bay:'NOWHERE'}),e=>e.status===400);await assert.rejects(x.api.receiveForJob(warehouse,{...body,quantity:2.5}),e=>e.status===400);await assert.rejects(x.api.receiveForJob(warehouse,{...body,quantity:0}),e=>e.status===400);
 await assert.rejects(x.api.receiveForJob(warehouse,{...body,line:'a2'}),e=>e.status===400,'shop stock on the same order is not a customer’s');await assert.rejects(x.api.receiveForJob(warehouse,{...body,deliveryId:'nope'}),e=>e.status===404);
 x.st.updateDoc(store.docPath('deliveries/p1'),{status:'closed'});await assert.rejects(x.api.receiveForJob(warehouse,body),e=>e.status===409);
 assert.equal(x.writes.length,0);assert.equal(x.order('p1').lines.a1.recs,undefined);
 await assert.rejects(x.api.receive(warehouse,{key:'general_123',variantId:'gid://shopify/ProductVariant/1',quantity:8,supplier:'AW',reference:'po-771',line:'1',locationId:'loc',bay:'W4-01'}),e=>e.status===409&&/For a customer’s job/.test(e.message));
}finally{x.close();}});
test('the stock figure moved under us: read again and add it once',async()=>{const x=setup();try{x.staleOnce();
 const r=await x.api.receiveForJob(warehouse,body);assert.equal(r.state,'received');assert.equal(x.writes.length,1);assert.equal(x.writes[0].changeFromQuantity,1);assert.equal(x.stock.reserved,9);
}finally{x.close();}});
test('Shopify refuses or does not answer: kept for the shop to finish, the job is not marked ready, nothing is added twice',async()=>{const x=setup();try{
 x.set('refuse');const refused=await x.api.receiveForJob(warehouse,body);assert.equal(refused.state,'office');assert.match(refused.error,/nothing was added/);
 let rec=Object.values(x.order('p1').lines.a1.recs)[0];assert.equal(rec.shop,'error');assert.notEqual(rec.applied,true);assert.equal(x.job('j1').lines.l1.state,'ordered');assert.equal(x.stock.reserved,0);
 assert.equal(x.api.expected(warehouse).some(q=>q.jobRef==='M-J1'),false,'it is not offered again: the shop finishes it from the delivery');
 x.set('lost');const lost=await x.api.receiveForJob(warehouse,{deliveryId:'p2',line:'a1',quantity:3.1,bay:'W4-01',key:'carpet_receipt_9'});assert.equal(lost.state,'office');
 rec=Object.values(x.order('p2').lines.a1.recs)[0];assert.equal(rec.shop,'pending');assert.equal(typeof rec.from,'number');assert.equal(x.job('j2').lines.l1.state,'ordered');assert.equal(L.deliveryTrouble(x.order('p2')),1);
}finally{x.close();}});
test('a low-stock reorder arrives: the warehouse books the real packs in as shop stock and the reorder ticks itself off',async()=>{const x=setup();try{
 const V1='gid://shopify/ProductVariant/1',reorder=(id,extra)=>x.st.setDoc(store.docPath('deliveries/'+id),{v:1,auto:true,supplier:'Kellars',orderRef:'IFD-PO-'+id.toUpperCase(),ref:'',expected:'',status:'open',lines:{a1:{n:1,variantId:'',title:'Kensington Oak 8mm Laminate',sub:'Low stock: 8 boxes left',unit:'pallets',qty:1,jobId:'',kind:'available',reorderKey:'1',reorderFor:V1,reorderProduct:'p1',reorderWidth:0}},...extra});
 reorder('sent',{placedAt:'2026-12-11T09:00:00Z',supplierSend:{state:'sent'}});reorder('unsent',{});
 const base={variantId:V1,quantity:48,supplier:'Kellars',line:'1',locationId:'loc',bay:'W4-01'};
 const r=await x.api.receive(warehouse,{...base,key:'pallet_receipt_1',reference:'ifd-po-sent'});assert.equal(r.state,'received','our own order number on their delivery note is fine for shop stock');assert.equal(x.stock.available,58,'the 48 packs go into Shopify, not "1"');
 const line=L.dLines(x.order('sent'))[0],rec=L.dRecs(line)[0];assert.equal(L.dOutstanding(line),0);assert.equal(L.deliveryState(x.order('sent')),'received');assert.deepEqual([rec.qty,rec.bay,rec.shop,rec.applied,rec.note],[1,'W4-01','skip',true,'Booked in at the warehouse: 48 packs']);
 assert.equal(L.dRecs(L.dLines(x.order('unsent'))[0]).length,0,'an order nobody sent is left for the low-stock check to withdraw');
 await x.api.receive(warehouse,{...base,key:'pallet_receipt_2',reference:'DN-2',line:'1'});assert.equal(L.dRecs(L.dLines(x.order('sent'))[0]).length,1,'a later delivery does not tick it twice');
 await assert.rejects(x.api.receive(warehouse,{...base,key:'pallet_receipt_3',reference:'po-771',line:'9'}),e=>e.status===409,'a customer’s order still goes through the customers’ list');
}finally{x.close();}});
