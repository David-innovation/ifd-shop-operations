'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const store=require('../lib/store'),L=require('../lib/rules').load(fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'));
/* Stocked products running low are reordered: boxed flooring at 10 boxes or fewer (a pallet), a carpet or vinyl roll at
   its last 5 m (a new roll). Clearance and discontinued products never are. Nothing is sent without a person. */
const pid=n=>'gid://shopify/Product/'+n,vid=n=>'gid://shopify/ProductVariant/'+n,owner={id:'o',name:'David',role:'owner'},shopUser={id:'s',name:'Trish',role:'shop'};
function setup(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'low-stock-')),st=store.open(dir),calls=[];let clock=Date.parse('2026-12-11T19:00:00Z'),down=false;
 const prod=(n,title,type,o={})=>({id:pid(n),title,productType:type,status:'ACTIVE',tags:o.tags||[],clearanceRef:o.clearance?{value:o.clearance}:null,coverage:o.coverage?{value:String(o.coverage)}:null,supplier:o.supplier?{value:o.supplier}:null,actualName:o.name?{value:o.name}:null,variants:o.variants});
 const v=(n,qty,o={})=>({id:vid(n),title:o.title||'Default Title',inventoryQuantity:qty,rollWidth:o.w?{value:String(o.w)}:null});
 const catalogue=[
  prod(1,'Sandbar Oak 7mm Straight Laminate','laminate flooring',{coverage:2.4,supplier:'Kellars',name:'Kellars StepClick Smooth 7mm laminate, Meltem (SMT006)',variants:[v(11,8)]}),
  prod(2,'Barley Oak 7mm Straight Laminate','laminate flooring',{coverage:2.4,supplier:'Kellars',variants:[v(21,30)]}),
  prod(3,'Cedar Oak Click Vinyl','Waterproof Click Vinyl',{coverage:1.9,variants:[v(31,4)]}),
  prod(4,'Grey Oak 8mm Laminate','laminate flooring',{coverage:2,supplier:'Kellars',clearance:'CL-1',variants:[v(41,3)]}),
  prod(5,'Velvet Dreams carpet in Mist (clearance roll)','Carpet roll',{supplier:'Abingdon Flooring',variants:[v(51,20,{w:4,title:'Roll R-1 · 4m wide'})]}),
  prod(6,'Apollo twist carpet in Dove','Carpet roll',{supplier:'Cormar',name:'Cormar Apollo Plus Dove. Cost 9.48/m2 ex VAT',variants:[v(61,30,{w:4,title:'Roll A · 4m wide'}),v(62,200,{w:4,title:'Roll B · 4m wide'}),v(63,45,{w:5,title:'Roll C · 5m wide'}),v(64,0,{w:5,title:'Old roll'})]}),
  prod(7,'5.5mm Fibreboard Underlay','accessories',{coverage:7,supplier:'Kellars',variants:[v(71,6)]}),
  prod(8,'ZZ TEST Floor Pilot laminate','laminate flooring',{coverage:2,supplier:'Kellars',variants:[v(81,2)]}),
  prod(9,'Website only oak, ordered in','laminate flooring',{coverage:2,supplier:'Kellars',variants:[v(91,0)]}),
  /* numbers Shopify holds that are not stock running low: a runner made to order, and a website carpet listing sold by the cut */
  prod(10,'Glencoe Stair Runner','stair runner',{variants:[v(101,2)]}),
  prod(12,'Seduction Deep Saxony Carpet — Abingdon Flooring','Carpet',{supplier:'Abingdon Flooring',variants:[v(121,1,{title:'Cashmere / 4m'}),v(122,0,{title:'Dust / 4m'})]})];
 const qty=n=>catalogue.flatMap(p=>p.variants).find(x=>x.id===vid(n));
 const shop={graphql:async(q,vars)=>{const op=/query (\w+)/.exec(q)[1];calls.push(op);if(down)throw Error('Shopify is down');
  if(op==='LowStockScan'){const stockedNow=catalogue.filter(p=>p.status==='ACTIVE'&&p.variants.reduce((t,x)=>t+x.inventoryQuantity,0)>0),at=Number(vars.after||0),page=stockedNow.slice(at,at+4);return {data:{products:{pageInfo:{hasNextPage:at+4<stockedNow.length,endCursor:String(at+4)},nodes:page.map(p=>({...p,variants:{nodes:p.variants}}))}}};}
  if(op==='LowStockVariants')return {data:{nodes:vars.ids.map(id=>{const p=catalogue.find(x=>x.variants.some(y=>y.id===id));return p?{...p.variants.find(y=>y.id===id),product:{...p,variants:undefined}}:null;})}};
  throw Error('unexpected Shopify call '+op);}};
 st.setDoc(store.docPath('settings/supplierContacts'),{rows:{k:{id:'k',name:'Kellars',email:'orders@kellars.example'}}});
 const autoOrders=require('../lib/auto-orders').make({st,L,shop,now:()=>clock,broadcast:()=>{}}),api=require('../lib/low-stock').make({st,L,shop,now:()=>clock,broadcast:()=>{},autoOrders,pauseMs:0,sleep:async()=>{}});
 const orders=()=>st.list('deliveries').map(r=>({id:r.id,...r.data})),lines=()=>orders().flatMap(o=>Array.from(L.dLines(o)).map(l=>[o.supplier,L.fmtQty(l.qty,l.unit),l.title,l.sub,l.orderingName||'',l.nameNeeded===true].join(' | ')));
 return {st,api,autoOrders,catalogue,qty,calls,orders,lines,shopGraphql:()=>shop.graphql,setGraphql:f=>{shop.graphql=f;},rows:()=>Object.fromEntries(api.list(owner).rows.map(r=>[r.title,r.status+' · '+r.leftText])),tick:ms=>{clock+=ms;},fail:x=>{down=x;},close:()=>{api.stop();st.close?.();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('10 boxes or the last 5 m: the reorder is made, clearance and accessories are not ordered, and nothing is made twice',async()=>{const x=setup();try{
 assert.deepEqual(await x.api.scan(),{ok:true,low:4});
 assert.deepEqual(x.rows(),{'5.5mm Fibreboard Underlay':'manual · 6 left','Apollo twist carpet in Dove · 5 m wide':'tosend · 4.5 m','Cedar Oak Click Vinyl':'nosupplier · 4 boxes','Sandbar Oak 7mm Straight Laminate':'tosend · 8 boxes'});
 assert.deepEqual(x.lines().sort(),['Cormar | 1 roll | Apollo twist carpet in Dove · 5 m wide | Low stock: 4.5 m left |  | true','Kellars | 1 pallet | Sandbar Oak 7mm Straight Laminate | Low stock: 8 boxes left | Kellars StepClick Smooth 7mm laminate, Meltem (SMT006) | false'],'a pallet and a roll; cost notes are not offered as the supplier’s name');
 const kellars=x.orders().find(o=>o.supplier==='Kellars');assert.deepEqual([kellars.auto,kellars.supplierEmail,kellars.status,!!kellars.placedAt],[true,'orders@kellars.example','open',false],'made ready, not sent');
 assert.equal(L.dLines(kellars)[0].variantId,'','a pallet is never booked in as "1" in Shopify');assert.equal(L.dLines(kellars)[0].reorderFor,vid(11));
 await x.api.scan();await x.api.scan();assert.equal(x.lines().length,2,'checked every hour, ordered once');
 assert.equal(x.api.list(shopUser).count,4);assert.throws(()=>x.api.list({role:'fitter'}),e=>e.status===403);assert.throws(()=>x.api.list({role:'warehouse'}),e=>e.status===403);
 /* the email reads as an order for stock */
 const mail=require('../lib/supplier-mail').make({st:x.st,L,env:{},now:()=>Date.parse('2026-12-11T19:05:00Z'),broadcast:()=>{}}),cormar=x.orders().find(o=>o.supplier==='Cormar');
 assert.match(mail.draft({id:kellars.id},shopUser).body,/1 pallet — Kellars StepClick Smooth 7mm laminate, Meltem \(SMT006\) — for our stock/);
 assert.throws(()=>mail.draft({id:cormar.id,email:'orders@cormar.example'},shopUser),e=>/Type the supplier’s own product name/.test(e.message));
 assert.match(mail.draft({id:cormar.id,email:'orders@cormar.example',names:{[L.dLines(cormar)[0].k]:'Apollo Plus Dove'}},shopUser).body,/1 roll — Apollo Plus Dove — 5 m wide — for our stock/);
}finally{x.close();}});
test('a product that sells right out is still caught, and one that was never stocked never is',async()=>{const x=setup();try{
 await x.api.scan();x.qty(21).inventoryQuantity=0;await x.api.scan();
 assert.equal(x.rows()['Barley Oak 7mm Straight Laminate'],'tosend · 0 boxes','it was in stock an hour ago, so nil means it has run out');assert.ok(x.calls.includes('LowStockVariants'));
 assert.equal(Object.keys(x.rows()).some(t=>/Website only/.test(t)),false);
 assert.equal(x.lines().filter(l=>/Barley/.test(l)).length,1);
 /* archived in Shopify: it is no longer sold, so it drops off the list and its unsent pallet is withdrawn */
 x.catalogue.find(p=>p.id===pid(2)).status='ARCHIVED';x.qty(11).inventoryQuantity=0;await x.api.scan();assert.equal(x.rows()['Barley Oak 7mm Straight Laminate'],undefined);assert.equal(x.lines().some(l=>/Barley/.test(l)),false);
 assert.equal(x.rows()['Sandbar Oak 7mm Straight Laminate'],'tosend · 0 boxes');assert.equal(x.lines().filter(l=>/Sandbar/.test(l)).length,1);
}finally{x.close();}});
test('stock back above the level before the order is sent: the reorder is withdrawn; once sent it stays until it arrives',async()=>{const x=setup();try{
 await x.api.scan();x.qty(11).inventoryQuantity=40;await x.api.scan();
 assert.deepEqual(x.lines(),['Cormar | 1 roll | Apollo twist carpet in Dove · 5 m wide | Low stock: 4.5 m left |  | true']);assert.equal(x.orders().length,1,'an order left empty is removed');
 const cormar=x.orders()[0];x.st.updateDoc(store.docPath('deliveries/'+cormar.id),{placedAt:'2026-12-11T19:30:00Z',supplierSend:{state:'sent'}});x.qty(63).inventoryQuantity=300;
 await x.api.scan();assert.equal(x.lines().length,1,'a sent order is never altered');x.qty(63).inventoryQuantity=40;await x.api.scan();assert.equal(x.rows()['Apollo twist carpet in Dove · 5 m wide'],'ordered · 4.0 m');assert.equal(x.orders().length,1,'and no second roll is ordered while one is on its way');
}finally{x.close();}});
test('discontinued, brought back, and a supplier named on the page',async()=>{const x=setup();try{
 await x.api.scan();const sandbar=x.api.list(owner).rows.find(r=>/Sandbar/.test(r.title)),cedar=x.api.list(owner).rows.find(r=>/Cedar/.test(r.title)),scans=x.calls.length;
 let out=await x.api.act(shopUser,{action:'discontinue',productId:sandbar.productId,title:sandbar.title});
 assert.equal(out.rows.find(r=>/Sandbar/.test(r.title)).status,'discontinued');assert.equal(out.count,3);assert.deepEqual(out.discontinued.map(d=>d.title),['Sandbar Oak 7mm Straight Laminate']);
 assert.equal(x.lines().some(l=>/Sandbar/.test(l)),false,'its pallet comes off the unsent order');assert.equal(x.calls.length,scans,'worked out from the last reading: nobody waits on Shopify');
 await x.api.scan();assert.equal(x.lines().some(l=>/Sandbar/.test(l)),false,'and stays off');
 out=await x.api.act(owner,{action:'restore',productId:sandbar.productId,title:sandbar.title});assert.equal(out.rows.find(r=>/Sandbar/.test(r.title)).status,'tosend');assert.equal(x.lines().filter(l=>/Sandbar/.test(l)).length,1);
 out=await x.api.act(shopUser,{action:'supplier',productId:cedar.productId,title:cedar.title,supplier:'kellars',name:'Kellars Cedar Click 1220'});
 assert.equal(out.rows.find(r=>/Cedar/.test(r.title)).status,'tosend');assert.ok(x.lines().includes('Kellars | 1 pallet | Cedar Oak Click Vinyl | Low stock: 4 boxes left | Kellars Cedar Click 1220 | false'),x.lines().join('\n'));assert.equal(x.orders().filter(o=>o.supplier==='Kellars').length,1,'it joins the Kellars order already waiting');
 await assert.rejects(x.api.act(shopUser,{action:'supplier',productId:cedar.productId,supplier:''}),e=>e.status===400);await assert.rejects(x.api.act({role:'fitter'},{action:'discontinue',productId:cedar.productId}),e=>e.status===403);
 /* a customer's order for the same product now knows the supplier too */
 const ask={graphql:async()=>({data:{nodes:[{id:vid(31),product:{id:pid(3),supplier:null,actualName:null,supplierFloor:null}}]}})},auto=require('../lib/auto-orders').make({st:x.st,L,shop:ask,now:()=>Date.parse('2026-12-11T20:00:00Z'),broadcast:()=>{}});
 x.st.setDoc(store.docPath('jobs/j1'),{status:'open',type:'Fitting',ref:'M-J1',customer:{name:'Mrs Campbell'},lines:{a:{n:1,title:'Cedar Oak Click Vinyl',unit:'packs',qty:9,hold:'supplier',supplier:'',due:'',state:'todo',variantId:vid(31)}}});
 assert.deepEqual(await auto.ensure('j1'),{made:1});assert.equal(x.st.getDoc('jobs/j1').data.lines.a.supplier,'Kellars');
}finally{x.close();}});
test('Shopify cannot be read: the list keeps what it had and says so',async()=>{const x=setup();try{
 /* busy is not broken: it waits and asks again */
 const real=x.shopGraphql();let busy=2;x.setGraphql(async(q,v)=>busy-->0?{errors:[{message:'Throttled',extensions:{code:'THROTTLED'}}]}:real(q,v));assert.deepEqual(await x.api.scan(),{ok:true,low:4});x.setGraphql(real);
 await x.api.scan();x.fail(true);assert.deepEqual(await x.api.scan(),{ok:false});const list=x.api.list(owner);assert.equal(list.ok,false);assert.match(list.error,/Could not read stock from Shopify/);assert.equal(list.rows.length,4);assert.equal(x.lines().length,2);
 x.fail(false);assert.deepEqual(await x.api.scan(),{ok:true,low:4});assert.equal(x.api.list(owner).ok,true);
}finally{x.close();}});
