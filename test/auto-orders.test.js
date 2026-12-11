'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const store=require('../lib/store'),{make,supplierKey,orderingName}=require('../lib/auto-orders'),M=require('../lib/supplier-mail'),L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
/* A sale that leaves something to order in makes its own supplier order, so nobody has to remember to. Three days before
   a fitting, delivery or collection, stock that has not arrived raises a to-do for the shop. */
const V1='gid://shopify/ProductVariant/1',V2='gid://shopify/ProductVariant/2',V9='gid://shopify/ProductVariant/9';
function setup(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'auto-order-')),st=store.open(dir),asked=[];let clock=Date.parse('2026-12-11T10:00:00Z'),down=false;
 const known={[V1]:{supplier:'Acme Floors',name:'Royal Oak HB 12mm'},[V2]:{supplier:'acme floors',name:''}};
 const shop={graphql:async(q,v)=>{if(!q.includes('query AutoOrderSuppliers'))throw Error('unexpected Shopify call');asked.push(v.ids);if(down)throw Error('Shopify is down');
  return {data:{nodes:v.ids.map(id=>known[id]?{id,product:{supplier:{value:known[id].supplier},actualName:known[id].name?{value:known[id].name}:null,supplierFloor:null}}:{id,product:{supplier:null,actualName:null,supplierFloor:null}})}};}};
 st.setDoc(store.docPath('settings/supplierContacts'),{rows:{a:{id:'a',name:'Acme Floors',email:'orders@acme.example'}}});
 const api=make({st,L,shop,now:()=>clock,broadcast:()=>{}});
 const line=(n,extra)=>({n,title:'Floor '+n,sub:'',unit:'packs',qty:10,price:100,hold:'supplier',holdRef:'',supplier:'',due:'',state:'todo',picked:false,checked:false,...extra});
 const job=(id,name,lines,extra)=>st.setDoc(store.docPath('jobs/'+id),{status:'open',type:'Fitting',ref:'M-'+id.toUpperCase(),customer:{name},date:'',diary:false,lines,...extra});
 return {st,api,asked,line,job,get:id=>st.getDoc('jobs/'+id).data,orders:()=>st.list('deliveries').map(r=>({id:r.id,...r.data})),tasks:()=>st.list('tasks').map(r=>({id:r.id,...r.data})),tick:ms=>{clock+=ms;},fail:x=>{down=x;},close:()=>{st.close?.();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('a sale makes its own supplier orders: one per supplier, addressed, and nothing made twice',async()=>{const x=setup();try{
 x.job('j1','Mrs Campbell',{stock:x.line(1,{hold:'draft',holdRef:'#D1',variantId:V9}),typed:x.line(2,{supplier:'Acme Floors',state:'ordered',variantId:V9}),shopify:x.line(3,{variantId:V1,title:'Royale Oak 12mm Herringbone'}),range:x.line(4,{internalId:'cormar-apollo-plus',internalKey:'cormar-apollo-plus|dove',title:'Apollo Plus Dove',unit:'m',qty:65})});
 assert.deepEqual(await x.api.ensure('j1'),{made:3});
 const orders=x.orders().sort((a,b)=>a.supplier.localeCompare(b.supplier));assert.deepEqual(orders.map(o=>[o.supplier,o.supplierEmail,o.auto,o.status,o.expected,Object.keys(o.lines).length]),[['Acme Floors','orders@acme.example',true,'open','',2],['Cormar','',true,'open','',1]]);
 assert.match(orders[0].orderRef,/^IFD-PO-[0-9A-F]{10}$/);assert.equal(orders[0].placedAt,undefined,'made, not sent');
 const acme=Array.from(L.dLines(orders[0]));assert.deepEqual(acme.map(l=>[l.title,l.qty,l.unit,l.jobId,l.jobRef,l.jobName,l.kind,l.orderingName||'']),[['Floor 2',10,'packs','j1','M-J1','Mrs Campbell','reserved',''],['Royale Oak 12mm Herringbone',10,'packs','j1','M-J1','Mrs Campbell','reserved','Royal Oak HB 12mm']]);
 assert.deepEqual(Array.from(L.dLines(orders[1])).map(l=>[l.title,l.qty,l.unit,l.variantId]),[['Apollo Plus Dove',65,'m','']]);
 const j=x.get('j1');assert.deepEqual(['typed','shopify','range'].map(k=>[j.lines[k].state,j.lines[k].supplier,j.lines[k].deliveryId===(k==='range'?orders[1].id:orders[0].id),j.lines[k].autoOrder]),[['ordered','Acme Floors',true,true],['ordered','Acme Floors',true,true],['ordered','Cormar',true,true]]);
 assert.equal(j.lines.stock.deliveryId,undefined,'stock from the shop is not ordered');assert.equal(Object.values(j.log).filter(l=>/made automatically.*not been sent/.test(l.text)).length,3);
 assert.deepEqual(x.asked,[[V1]],'Shopify is asked only for the product whose supplier is not already known');
 assert.deepEqual(await x.api.ensure('j1'),{made:0});await x.api.sweep();assert.equal(x.orders().length,2,'nothing is made twice');
 /* the email preview works on it straight away */
 const mail=M.make({st:x.st,L,env:{},now:()=>Date.parse('2026-12-11T10:05:00Z'),broadcast:()=>{}}),typedKey=acme.find(l=>l.nameNeeded).k;assert.throws(()=>mail.draft({id:orders[0].id},{id:'s',role:'shop'}),e=>/Type the supplier’s own product name for Floor 2/.test(e.message),'our own name for a product never goes to a supplier unchecked');
 const draft=mail.draft({id:orders[0].id,names:{[typedKey]:'Acme Classic Oak 8mm'}},{id:'s',role:'shop'});
 assert.equal(draft.to,'orders@acme.example');assert.match(draft.body,/10 packs — Acme Classic Oak 8mm — job M-J1\n10 packs — Royal Oak HB 12mm — job M-J1/);assert.equal(draft.ref,orders[0].orderRef);
}finally{x.close();}});
test('later sales join the order until it is sent; after that a new order starts',async()=>{const x=setup();try{
 x.job('j1','Mrs Campbell',{a:x.line(1,{variantId:V1})});await x.api.ensure('j1');x.job('j2','Mr Reid',{a:x.line(1,{variantId:V2,qty:4})});await x.api.ensure('j2');
 let orders=x.orders();assert.equal(orders.length,1,'same supplier, whatever the capitals');assert.deepEqual(Array.from(L.dLines(orders[0])).map(l=>[l.jobRef,l.qty,l.n]),[['M-J1',10,1],['M-J2',4,2]]);assert.equal(x.get('j2').lines.a.supplier,'Acme Floors');
 x.st.updateDoc(store.docPath('deliveries/'+orders[0].id),{placedAt:'2026-12-11T11:00:00Z',supplierSend:{state:'sent'}});
 x.job('j3','Ms Third',{a:x.line(1,{variantId:V1,qty:6})});await x.api.ensure('j3');orders=x.orders();assert.equal(orders.length,2);assert.deepEqual(Array.from(L.dLines(orders.find(o=>!o.placedAt))).map(l=>[l.jobRef,l.qty]),[['M-J3',6]]);
}finally{x.close();}});
test('left alone: a supplier nobody knows, anything already ordered by hand, quotes and closed jobs',async()=>{const x=setup();try{
 x.job('j1','Mrs Unknown',{a:x.line(1,{variantId:V9})});assert.deepEqual(await x.api.ensure('j1'),{made:0});assert.equal(x.get('j1').lines.a.deliveryId,undefined);assert.equal(x.get('j1').lines.a.state,'todo','still under Waiting to be ordered');
 await x.api.sweep();await x.api.sweep();assert.equal(x.asked.length,1,'not asked again every two minutes');x.tick(7*3600000);await x.api.sweep();assert.equal(x.asked.length,2,'asked again later in the day');
 x.st.updateDoc(store.docPath('jobs/j1'),{lines:{a:{supplier:'Acme Floors'}}});await x.api.jobSaved('j1');assert.equal(x.orders().length,1,'once the shop names the supplier on the job, the order is made');
 x.job('hand1','By phone',{a:x.line(1,{supplier:'Acme Floors',due:'2026-12-18',state:'ordered'})});x.job('hand2','Recorded',{a:x.line(1,{supplier:'Acme Floors',state:'ordered',orderRef:'PH-1',orderedAt:'2026-12-10T09:00:00Z'})});
 x.job('q1','A quote',{a:x.line(1,{supplier:'Acme Floors'})},{type:'Quote'});x.job('c1','Cancelled',{a:x.line(1,{supplier:'Acme Floors'})},{status:'cancelled'});x.job('got','Arrived',{a:x.line(1,{supplier:'Acme Floors',state:'part',rx:{r:{qty:4,bay:'W4-01',put:true}}})});
 x.job('once','Taken off',{a:x.line(1,{supplier:'Acme Floors',autoOrder:true})});
 for(const id of ['hand1','hand2','q1','c1','got','once'])assert.deepEqual(await x.api.ensure(id),{made:0},id);assert.equal(x.orders().length,1);
 x.fail(true);x.job('down','Shopify down',{a:x.line(1,{variantId:V1})});assert.deepEqual(await x.api.ensure('down'),{made:0},'no order is guessed when Shopify cannot say who the supplier is');
}finally{x.close();}});
test('two saves of the same job at the same moment make one order',async()=>{const x=setup();try{
 x.job('j1','Mrs Campbell',{a:x.line(1,{variantId:V1})});await Promise.all([x.api.jobSaved('j1'),x.api.jobSaved('j1'),x.api.queue('j1')]);await x.api.idle();
 assert.equal(x.orders().length,1);assert.equal(L.dLines(x.orders()[0]).length,1);
}finally{x.close();}});
test('three days to go and the stock is not in: the shop gets a to-do, once, and it clears itself',()=>{const x=setup();try{
 const waiting=extra=>({a:x.line(1,{supplier:'Acme Floors',due:'2026-12-16',state:'ordered',deliveryId:'p1',title:'Royale Oak 12mm Herringbone',qty:12,...extra})});
 x.job('fit','Mr Reid',waiting(),{date:'2026-12-14'});x.job('far','Mrs Far',waiting(),{date:'2026-12-15'});x.job('del','Mr Delivery',waiting(),{type:'Delivery',date:'2026-12-12'});x.job('col','Ms Collect',waiting(),{type:'Collection',date:'2026-12-11'});
 x.job('zz','ZZ TEST practice',waiting(),{date:'2026-12-12'});x.job('in','Mrs In',waiting({state:'allocated',bay:'W4-01',hold:'reserved',rx:{r:{qty:12,bay:'W4-01',put:true}}}),{date:'2026-12-12'});x.job('gi','Mr Goodsin',waiting({state:'part',rx:{r:{qty:12,bay:'GOODS-IN',put:false}}}),{date:'2026-12-12'});
 assert.equal(L.stockAlarm(x.get('fit'),'2026-12-11').days,3);assert.equal(L.stockAlarm(x.get('far'),'2026-12-11'),null,'four days out is not yet an alarm');assert.equal(L.stockAlarm(x.get('gi'),'2026-12-11'),null,'in GOODS-IN is in');
 assert.match(L.warningsOf(x.get('fit'),'2026-12-11',{},{}).map(w=>w.text).join(' | '),/Stock is not in and the fitting is on Mon 14 Dec\. Check with the supplier today\. The job may need moved\./);
 assert.equal(x.api.alarms(),true);const tasks=x.tasks();assert.deepEqual(tasks.map(t=>t.jobId).sort(),['col','del','fit']);assert.equal(x.api.alarms(),false,'one to-do per job, not one every two minutes');
 const fit=tasks.find(t=>t.jobId==='fit');assert.equal(fit.text,'Stock not in for Mr Reid M-FIT. The fitting is on Mon 14 Dec. Still to come: 12 packs of Royale Oak 12mm Herringbone (Acme Floors). Check with the supplier today. The job may need moved.');assert.deepEqual([fit.due,fit.done,fit.by,fit.auto],['2026-12-11',false,'system','stock']);
 assert.match(tasks.find(t=>t.jobId==='del').text,/The delivery is tomorrow\./);assert.match(tasks.find(t=>t.jobId==='col').text,/The collection is today\./);
 /* the stock arrives for one, another job is moved back a week */
 x.st.updateDoc(store.docPath('jobs/del'),{lines:{a:{state:'allocated',bay:'W4-02',rx:{r:{qty:12,bay:'W4-02',put:true}}}}});x.st.updateDoc(store.docPath('jobs/fit'),{date:'2026-12-21'});
 assert.equal(x.api.alarms(),true);const after=Object.fromEntries(x.tasks().map(t=>[t.jobId,[t.done,t.doneBy||'']]));assert.deepEqual(after,{col:[false,''],del:[true,'system'],fit:[true,'system']});
 x.tick(7*86400000);x.api.alarms();assert.equal(x.tasks().filter(t=>t.jobId==='fit').length,2,'the moved job is flagged again three days before its new date');
}finally{x.close();}});
test('a supplier’s reply in their own words: the number and date are picked out for the shop to confirm, never applied on their own',()=>{const x=setup();try{
 assert.deepEqual(M.replyHint('Hi David,\nThanks for your order. Allocation number: AL-448213. Delivery will be Thursday 17th December.\nRegards','2026-12-11'),{ref:'AL-448213',date:'2026-12-17'});
 assert.deepEqual(M.replyHint('Order received, your allocation no 5567123 delivery 14/12/26','2026-12-11'),{ref:'5567123',date:'2026-12-14'});assert.deepEqual(M.replyHint('Sales order ref SO/99812. On the van 6 Jan.','2026-12-11'),{ref:'SO/99812',date:'2027-01-06'});
 assert.equal(M.replyHint('Thanks, we will be in touch.','2026-12-11'),null);assert.equal(M.replyHint('Our order has been received and is being processed','2026-12-11'),null);
 assert.deepEqual(M.replyHint('Allocation 778120 due 2026-12-18\n\nOn Fri wrote:\n> Delivery date: 2026-12-01','2026-12-11'),{ref:'778120',date:'2026-12-18'},'the quoted original is ignored');
 const mail=M.make({st:x.st,L,env:{},now:()=>Date.parse('2026-12-11T12:00:00Z'),broadcast:()=>{}}),u={id:'s',role:'shop'};
 x.job('j1','Mrs Campbell',{a:x.line(1,{supplier:'Acme Floors',state:'ordered',deliveryId:'o1'})});x.st.setDoc(store.docPath('deliveries/o1'),{supplier:'Acme Floors',supplierEmail:'orders@acme.example',orderRef:'IFD-PO-TEST',status:'open',expected:'',lines:{a1:{n:1,title:'Floor 1',unit:'packs',qty:10,jobId:'j1',jobLine:'a',jobRef:'M-J1'}}});
 mail.ingest({key:'k1',orderId:'o1',from:'orders@acme.example',subject:'RE: Supplier order IFD-PO-TEST',authenticated:true,text:'Thanks David. Allocation number AL-448213, delivering Thursday 17th December.'});
 let d=x.st.getDoc('deliveries/o1').data;assert.equal(d.replyNeedsReview,true);assert.equal(d.expected,'','nothing is applied until the shop confirms');assert.deepEqual(d.mailReplies.k1.hint,{ref:'AL-448213',date:'2026-12-17'});assert.equal(x.get('j1').lines.a.due,'');
 mail.record({action:'eta',id:'o1',byName:'Trish',ref:'AL-448213',expected:'2026-12-17',reason:'Supplier reply'},u);
 d=x.st.getDoc('deliveries/o1').data;assert.deepEqual([d.replyNeedsReview,d.ref,d.expected,d.mailReplies.k1.state],[false,'AL-448213','2026-12-17','reviewed'],'saving the number and date is the review');assert.deepEqual([x.get('j1').lines.a.due,x.get('j1').lines.a.supplierReference],['2026-12-17','AL-448213']);
}finally{x.close();}});
test('one supplier under its different spellings is one order, and shop notes never become a supplier product name',async()=>{const x=setup();try{
 assert.deepEqual(['Furlong','Furlong Flooring','Abingdon Flooring','Invictus / Associated Weavers','Associated Weavers','PlusFloor','Lifestyle Floors (Headlam)'].map(supplierKey),['furlong','furlong','abingdon','associated weavers','associated weavers','plusfloor','lifestyle']);
 assert.equal(orderingName('Abingdon Velvet Dreams Cashmere'),'Abingdon Velvet Dreams Cashmere');assert.equal(orderingName('Kellars StepClick Smooth 7mm laminate, Meltem (SMT006)'),'Kellars StepClick Smooth 7mm laminate, Meltem (SMT006)');
 for(const notes of ['Furlong Renaissance 2022 Combi Andromeda (1570). Invoice 8193288, cost 3.58/m2 ex VAT. 1 roll 5m x 11.2m (56m2).','Jupiter Twist Elite Carpet, Cosmic (5m rolls). Retail elsewhere about £28.99/m²','Kellars StepClick Smooth 7mm laminate, listed as Nile Oak, probably Akita (SMT011), check carton','Abingdon Euphoria Graphite. Shop stock from 10 Dec 2026: 1 roll 4m x 30m'])assert.equal(orderingName(notes),'',notes);
 x.st.setDoc(store.docPath('settings/supplierContacts'),{rows:{f:{id:'f',name:'Furlong Flooring',email:'orders@furlong.example'}}});
 const furlong=require('../lib/supplier-ranges').list().find(r=>r.supplier==='Furlong');
 x.job('j1','Mrs Campbell',{a:x.line(1,{supplier:'furlong'}),b:x.line(2,{internalId:furlong.id})});await x.api.ensure('j1');
 const orders=x.orders();assert.equal(orders.length,1);assert.deepEqual([orders[0].supplier,orders[0].supplierEmail],['Furlong Flooring','orders@furlong.example'],'the order carries the name the email is saved under');
 assert.deepEqual(Array.from(L.dLines(orders[0])).map(l=>[l.orderingName||'',l.nameNeeded===true]),[['',true],['',true]],'with no clean supplier name on file, the shop is made to type it');
}finally{x.close();}});
test('a supplier range carpet sold from the quote sheet names its supplier in its title, and that is enough',async()=>{const x=setup();try{
 x.job('j1','David Woodcock',{carpet:x.line(1,{title:'Zenith Easy-Clean Twist Carpet — Cormar · Caribou · 4m wide',unit:'m',qty:50,variantId:''}),awx:x.line(2,{title:'Invictus Maximus — Invictus / Associated Weavers · Desert',variantId:''}),
  plain:x.line(3,{title:'Cormar style twist in Dove',variantId:''}),other:x.line(4,{title:'Mystery Oak — Unknown Mills · Natural',variantId:''})});
 assert.deepEqual(await x.api.ensure('j1'),{made:2});const orders=x.orders().sort((a,b)=>a.supplier.localeCompare(b.supplier));
 assert.deepEqual(orders.map(o=>[o.supplier,Array.from(L.dLines(o)).map(l=>L.fmtQty(l.qty,l.unit)+' '+l.title+(l.nameNeeded?' [name to type]':'')).join('; ')]),[['Associated Weavers','10 packs Invictus Maximus — Invictus / Associated Weavers · Desert [name to type]'],['Cormar','5.0 m Zenith Easy-Clean Twist Carpet — Cormar · Caribou · 4m wide [name to type]']]);
 assert.equal(x.get('j1').lines.plain.deliveryId,undefined,'a supplier’s name loose in a product title is not taken as the supplier');assert.equal(x.get('j1').lines.other.deliveryId,undefined,'nor is a name the shop does not know');
 assert.deepEqual(x.asked,[],'Shopify is not asked about products that are not in Shopify');
}finally{x.close();}});
