'use strict';
// Supplier-sheet prices must also apply to matching website catalogue colours.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../app/ifd-shop-operations.html'),'utf8'),L=require('../lib/rules').load(html);
function harness(){class N{constructor(tag,p={},kids=[]){this.tag=tag;this.p=p;Object.assign(this,p);this.value=p.value||'';this.checked=!!p.checked;this.kids=kids.flat(Infinity).filter(Boolean);}append(...x){this.kids.push(...x.flat(Infinity).filter(Boolean));}replaceChildren(...x){this.kids=x.flat(Infinity).filter(Boolean);}}
 const h=(tag,p,...kids)=>new N(tag,p||{},kids),walk=n=>[n,...(n.kids||[]).filter(x=>typeof x==='object').flatMap(walk)],saved=[];let modal,review;
 const box={setTimeout,clearTimeout,sayer:()=>({box:h('p'),say(){}}),fetch:async()=>({ok:true,json:async()=>({rows:require('../lib/supplier-ranges').list()})}),window:{IFDMeasures:require("../lib/walkin-measures"),IFDStairs:{...require("../lib/walkin-stairs")}},L,VIEWS:{},S:{ui:{},prices:{fitLaminate:5,fitStraightMin:0},me:{id:'owner'}},PRODUCT_FIELDS:'id',Q_SEARCH:'search',h,btn:(text,onclick)=>h('button',{text,onclick}),field:(text,node)=>h('label',{text},node),variantTitle:(p,v)=>p.title,openModal:n=>{modal=n;},dlg:(title,body,buttons)=>h('dialog',{text:title},body,buttons),closeModal(){},sq:async()=>({products:{nodes:[]}}),uid:()=> 'fixture',nowISO:()=> '2026-11-11T12:00:00Z',createJob:async(id,j)=>saved.push(j),quoteDialog:j=>review=j,explain:e=>e.message};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/walkin-stairs.js'),'utf8'),box);
 vm.runInNewContext(html.slice(html.indexOf('function supplierRangePicker('),html.indexOf('VIEWS.supplierRanges=')),box);
 vm.runInNewContext(html.slice(html.indexOf('function premiumBarPicker('),html.indexOf('function specChips(')),box);
 vm.runInNewContext(html.slice(html.indexOf('/* Catalogue: Shopify remains'),html.indexOf('/* ---------- Jobs ---------- */')),box);
 return {box,saved,get review(){return review;},nodes:()=>walk(modal),input:(label,value)=>{const n=walk(modal).find(n=>n.p['aria-label']===label||n.p.id===label);assert.ok(n,label);n.value=value;n.p.oninput?.({target:n});},text:()=>walk(modal).map(n=>n.text||'').join(' '),button:label=>walk(modal).find(n=>n.tag==='button'&&n.text===label)};
}
test('catalogue calculator rounds whole packs, recalculates changed sizes and saves unverified lead for review',async()=>{const x=harness(),p={title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},v={id:'gid://shopify/ProductVariant/1',title:'Default Title',price:'20'};x.box.catalogueQuote(p,v);x.input('Length value for room 1','3');x.input('Width value for room 1','4');assert.match(x.text(),/7 packs/);assert.match(x.text(),/Estimated total: £243.00/);x.input('Length value for room 1','4');assert.match(x.text(),/9 packs/);assert.match(x.text(),/Estimated total: £309.00/);await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,0);x.input('catalogueCustomer','ZZ TEST calculator');x.input('cataloguePhone','07700900555');await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,1);assert.equal(x.saved[0].rooms.r0.status,'unverified');assert.equal(x.saved[0].diary,false);assert.ok(L.toPrice(x.saved[0]));assert.equal(x.review.source,'catalogue');});
test('missing pack coverage is flagged and cannot create a calculator job',async()=>{const x=harness();x.box.catalogueQuote({title:'Oak laminate',productType:'laminate'},{id:'v',price:'20'});x.input('Length value for room 1','3');x.input('Width value for room 1','4');assert.match(x.text(),/Pack coverage is missing/);assert.doesNotMatch(x.text(),/Estimated total:/);x.input('catalogueCustomer','Test');x.input('cataloguePhone','07700900555');await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,0);});
test('engineered estimate includes website fitting, glue and preparation allowance',()=>{const x=harness();x.box.catalogueQuote({title:'Engineered herringbone oak',productType:'wood',coverage:{value:'2'}},{id:'v',price:'40'});x.input('Length value for room 1','3');x.input('Width value for room 1','4');assert.match(x.text(),/Fitting: £360.00/);assert.match(x.text(),/Full-spread glue: £132.00 12.00 m² engineered × £11.00 per m²/);assert.match(x.text(),/Floor preparation: £168.00/);assert.match(x.text(),/Estimated total/);});
test('catalogue API queries are read-only allowlisted',()=>{const {allowed}=require('../lib/shopify');assert.ok(allowed('query OpsCatalogue{products{nodes{id}}}','query'));assert.ok(allowed('query OpsCatalogueVariants{product{id}}','query'));assert.equal(allowed('mutation OpsCatalogue{productCreate{id}}','mutation'),null);});
test('supplier ordering names stay separate from customer quote product names',()=>{const x=harness(),p={title:'Riverstone Oak',productType:'laminate',actualName:{value:'AGT Effect Elvaris'},supplierCode:{value:'ABC123'}};assert.equal(x.box.catalogueOrdering(p).text,'Order as: AGT Effect Elvaris · Supplier code: ABC123');assert.equal(x.box.catalogueChoice(p,{id:'v'}).title,'Riverstone Oak');assert.equal(x.box.catalogueGoods(p,{price:'20'}).title,'Riverstone Oak');assert.equal(x.box.catalogueOrdering({actualName:{value:'ted todd'}}).incomplete,true);assert.equal(x.box.catalogueOrdering({}).incomplete,true);assert.equal(x.box.catalogueOrdering({supplierFloor:{value:'EGGER EL202F'}}).name,'EGGER EL202F');});
test('catalogue waits for connection then loads automatically on direct navigation',async()=>{const x=harness();let ready=false,calls=0;x.box.shopOK=()=>ready;x.box.sq=async()=>{calls++;return {products:{nodes:[],pageInfo:{hasNextPage:false,endCursor:null}}};};const view=x.box.VIEWS.catalogue();view.refresh();assert.equal(calls,0);ready=true;view.refresh();await Promise.resolve();assert.equal(calls,1);view.refresh();assert.equal(calls,1);});

test('website fitting rates distinguish pattern, printed effect and click vinyl, with one minimum per job',()=>{
 const calc=(title,area=6)=>L.catalogue({rooms:{a:{k:'a',name:'Room',len:area,wid:1,area,want:'c',spec:{floor:'flooring'}}},brief:{choices:[{k:'c',title,unit:'packs'}]}},{},{c:{cov:2,pack:20}},{});
 assert.equal(calc('Oak straight laminate').fitting.amount,120);
 assert.equal(calc('Oak herringbone laminate').fitting.amount,200);
 assert.equal(calc('Oak herringbone laminate',20).fitting.amount,440);
 assert.equal(calc('EGGER Rillington herringbone effect laminate').fitting.amount,120);
 assert.equal(calc('Oak SPC herringbone').fitting.amount,200);
 assert.equal(calc('Straight glue-down LVT').fitting.amount,200);
 assert.equal(L.priceList({fitLaminate:0,fitLvt:0}).fitLaminate,10);
});

test('glue-down LVT uses website pattern rates, per-job minimums and five-pound adhesive',()=>{
 const make=(tags,area=20)=>({rooms:{a:{name:'Room',area,want:'c',spec:{floor:'flooring'}}},brief:{choices:[{k:'c',title:'Natural Oak',unit:'packs',type:'LVT Flooring method:glue '+tags,variantId:'v'}]}});
 for(const [tag,price] of [['',360],['format_herringbone',500],['format_chevron',500],['format_tile_effect',400],['format_basket_weave',700]]){
  const j=make(tag),cat=L.catalogue(j,{}, {c:{cov:2,pack:40}},{});
  assert.equal(cat.fitting.amount,price);assert.equal(cat.glue.amount,100);assert.equal(cat.prep.amount,280);assert.equal(cat.glue.needQty,20);
  assert.equal(L.quoteRows(j).filter(r=>r.must).length,2);
 }
 const small=make('',3),cat=L.catalogue(small,{}, {c:{cov:2,pack:40}},{});
 assert.equal(cat.fitting.amount,200);assert.equal(cat.prep.amount,150);assert.equal(cat.glue.amount,15);
 small.rooms.b={name:'Second',area:3,want:'c',spec:{floor:'flooring'}};
 const two=L.catalogue(small,{}, {c:{cov:2,pack:40}},{});assert.equal(two.fitting.amount,200);assert.equal(two.prep.amount,150);assert.equal(two.glue.amount,30);
 assert.equal(L.catalogue(make('format_herringbone'),{}, {c:{cov:2,pack:40}},{lvtBorder:true}).fitting.amount,600);
 assert.equal(L.catalogue(make('format_basket_weave'),{}, {c:{cov:2,pack:40}},{lvtBorder:true}).fitting.amount,700);
 assert.equal(L.floorKind('Oak SPC','click vinyl').glueDown,false);
 assert.equal(L.floorKind('Engineered Oak','method:glue').glueDown,false);
 const x=harness();x.box.catalogueQuote({title:'Natural Oak',productType:'LVT',fittingMethod:{value:'glue down'},tags:['format_herringbone'],coverage:{value:'2'}},{id:'v',price:'40'});x.input('Length value for room 1','4');x.input('Width value for room 1','5');assert.match(x.text(),/Fitting: £500.00/);assert.match(x.text(),/Full-spread glue: £100.00/);assert.match(x.text(),/Floor preparation: £280.00/);
});
test('customer arrival wording never infers a time from the internal AM/PM booking',()=>{
 for(const slot of ['AM','PM','']){const j={status:'open',type:'Fitting',diary:true,date:'2026-11-20',slot,ref:'ZZ-TIME',customer:{name:'Test'},total:0};assert.match(L.arrivalLine(j),/fitter will text/);assert.doesNotMatch(L.arrivalLine(j),/morning|afternoon/);assert.doesNotMatch(L.confirmText(j,{name:'Innovation',phone:'01419525200'}),/morning|afternoon/);}
 const confirmed={status:'open',type:'Fitting',diary:true,date:'2026-11-20',arrival:{slot:'2-4pm',forDate:'2026-11-20'}};assert.match(L.arrivalLine(confirmed),/2-4pm/);
});

test('walk-in mixed units preserve customer inputs and convert before pricing',async()=>{const x=harness();x.box.catalogueQuote({title:'Oak laminate',productType:'laminate',coverage:{value:'2'}},{id:'v',price:'20'});const unit=(label,value)=>x.nodes().find(n=>n.p['aria-label']===label).p.onchange({target:{value}});unit('Length unit for room 1','ftin');x.input('Length value for room 1','12');x.input('Length inches for room 1','6');unit('Width unit for room 1','cm');x.input('Width value for room 1','300');x.input('catalogueCustomer','ZZ TEST mixed units');x.input('cataloguePhone','07700900555');await x.button('Save customer and quote').onclick();const j=x.saved[0];assert.equal(j.rooms.r0.len,3.81);assert.equal(j.rooms.r0.wid,3);assert.equal(j.rooms.r0.area,11.43);assert.equal(j.rooms.r0.inputMeasurements.length.unit,'ftin');assert.equal(j.rooms.r0.inputMeasurements.width.value,'300');assert.equal(j.walkin,true);assert.equal(j.diary,false);});

test('walk-in stair form saves combined measurement and landing without re-entry',async()=>{const x=harness();x.box.catalogueQuote({title:'Test carpet',productType:'carpet',ppm:{value:'22'}},{id:'v',title:'4m wide · per 10cm',price:'8.8',rollWidth:{value:'4'},unit:{value:'m'}});x.button('Add stairs & landing').onclick();x.input('Straight steps 2','13');x.input('Stair width 2','90');x.input('Over tread and down riser 2','45');x.input('Length value for room 1','2');x.input('Width value for room 1','1');x.input('Room name 1','Landing');x.nodes().find(n=>n.p['aria-label']==='Stairs only 2').p.onchange({target:{checked:true}});x.input('catalogueCustomer','ZZ TEST stairs');x.input('cataloguePhone','07700900555');await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,1);assert.equal(x.saved[0].rooms.r1.walkinStairs.count,13);assert.equal(x.saved[0].rooms.r1.len,5.85);assert.equal(x.saved[0].rooms.r0.name,'Landing');});

test('each walk-in room keeps its selected product, extras, prices and fitter details',async()=>{
 const x=harness(),first={title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},v={id:'oak',price:'20'};
 x.box.catalogueQuote(first,v);x.input('Length value for room 1','3');x.input('Width value for room 1','4');x.button('Add room').onclick();
 const second={title:'Bedroom carpet',productType:'carpet',ppm:{value:'22'},status:'ACTIVE',variants:{nodes:[{id:'carpet',title:'4m wide per 10cm',price:'8.8',rollWidth:{value:'4'}}],pageInfo:{hasNextPage:false}}};
 x.box.sq=async()=>({products:{nodes:[second],pageInfo:{hasNextPage:false}}});x.button('Different floor').onclick();await x.button('Search products for room 2').onclick();await x.button('Use Bedroom carpet · £22.00 / m²').onclick();
 x.input('Length value for room 2','3');x.input('Width value for room 2','3');x.input('Room name 2','Bedroom');
 x.nodes().find(n=>n.p['aria-label']==='Beading required room 1').p.onchange({target:{checked:true}});
 x.nodes().find(n=>n.p['aria-label']==='Gripper required room 2').p.onchange({target:{checked:true}});
 x.input('catalogueCustomer','ZZ TEST mixed products');x.input('cataloguePhone','07700900555');await x.button('Save customer and quote').onclick();
 const j=x.saved[0];assert.equal(j.brief.choices.length,2);assert.notEqual(j.rooms.r0.want,j.rooms.r1.want);assert.equal(j.rooms.r0.spec.floor,'flooring');assert.equal(j.rooms.r1.spec.floor,'carpet');assert.equal(j.rooms.r0.spec.beading,true);assert.equal(j.rooms.r1.spec.gripper,true);assert.equal(j.rooms.r0.len,3);assert.equal(j.rooms.r0.wid,4);
 const g={catalogue:{cov:2,pack:20},catalogue1:{ppm:22}},cat=L.catalogue(j,{},g,{});assert.equal(cat.flooring.amount,140);assert.equal(cat.carpet.amount,264);assert.equal(L.packPlan(j,g).groups[0].variantId,'oak');assert.equal(L.supplyPlan(j).groups[0].choice,'catalogue1');
 const details=require('../lib/fitter-details').details(j,L);assert.equal(details.rooms[0].product,'Oak laminate');assert.equal(details.rooms[1].product,'Bedroom carpet');assert.equal(j.brief.rooms[1].want,j.rooms.r1.want);
});

test('reusing one product combines packs and changing a room drops unused products',async()=>{
 const x=harness(),first={title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},v={id:'oak',price:'20'};x.box.catalogueQuote(first,v);x.input('Length value for room 1','2');x.input('Width value for room 1','2');x.button('Add room').onclick();x.input('Length value for room 2','2');x.input('Width value for room 2','2');
 x.box.sq=async()=>({products:{nodes:[{...first,variants:{nodes:[v],pageInfo:{hasNextPage:false}}},{title:'Second laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE',variants:{nodes:[{id:'second',price:'40'}],pageInfo:{hasNextPage:false}}}],pageInfo:{hasNextPage:false}}});x.button('Different floor').onclick();await x.button('Search products for room 2').onclick();await x.button('Use Second laminate · £40.00 / pack').onclick();
 x.box.sq=async()=>({products:{nodes:[{...first,variants:{nodes:[v],pageInfo:{hasNextPage:false}}}],pageInfo:{hasNextPage:false}}});x.button('Change floor for room 2').onclick();await x.button('Search products for room 2').onclick();x.button('Use Oak laminate · £20.00 / pack').onclick();x.input('catalogueCustomer','Test');x.input('cataloguePhone','07700900555');await x.button('Save customer and quote').onclick();const j=x.saved[0];assert.equal(j.brief.choices.length,1);assert.equal(j.rooms.r0.want,j.rooms.r1.want);assert.equal(L.catalogue(j,{}, {catalogue:{cov:2,pack:20}},{}).flooring.amount,100);
});

test('stairs and landing controls are only available after choosing carpet',()=>{const x=harness();x.box.catalogueQuote({title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},{id:'oak',price:'20'});assert.equal(x.button('Add stairs & landing').hidden,true);assert.ok(!x.button('Add landing'));x.button('Add stairs & landing').onclick();assert.ok(!x.nodes().some(n=>n.p['aria-label']==='Straight steps 2'));});

test('room-specific underlays stay separate through pricing and acceptance, and fitting can be omitted per room',()=>{const j={rooms:{a:{name:'Living',len:3,wid:4,area:12,want:'floor',spec:{floor:'flooring',underlay:true,fitting:true},underlayProduct:{id:'fibre',title:'Fibreboard',cov:7,pack:31.5}},b:{name:'Bedroom',len:3,wid:3,area:9,want:'floor',spec:{floor:'flooring',underlay:true,fitting:false},underlayProduct:{id:'foam',title:'Foam',cov:15,pack:45}}},brief:{choices:[{k:'floor',title:'Oak laminate',type:'laminate',unit:'packs',variantId:'oak'}]}};const cat=L.catalogue(j,{}, {floor:{cov:2,pack:20}},{});assert.equal(cat.underlay.amount,108);assert.equal(cat.fitting.amount,120);const needs=L.quoteNeeds(j,{lines:[{label:'Underlay',price:108}],options:{}});assert.deepEqual(Array.from(needs,n=>n.pickId),['fibre','foam']);assert.deepEqual(Array.from(needs,n=>n.qty),[12,9]);assert.equal(needs.reduce((a,n)=>a+n.price,0),108);assert.equal(needs[1].rooms,'Bedroom');j.rooms.b.underlayProduct=j.rooms.a.underlayProduct;assert.equal(L.catalogue(j,{}, {floor:{cov:2,pack:20}},{}).underlay.amount,94.5);j.rooms.a.spec.fitting=false;assert.equal(L.catalogue(j,{}, {floor:{cov:2,pack:20}},{}).fitting,undefined);assert.ok(!L.quoteRows(j).some(r=>r.key==='fitting'));});
test('new room has no automatic flooring and explicitly reuses the last room',()=>{const x=harness();x.box.catalogueQuote({title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},{id:'oak',price:'20'});x.button('Add room').onclick();assert.ok(x.button('Same as last room'));assert.ok(x.button('Different floor'));assert.match(x.text(),/Choose flooring/);x.button('Same as last room').onclick();assert.ok(x.button('Change floor for room 2'));assert.ok(x.nodes().find(n=>n.p['aria-label']==='Fitting required room 2'));assert.equal(x.nodes().filter(n=>n.p['aria-label']==='Underlay product').length,0);});

test('new room browses the full catalogue immediately and displays prices before dimensions',async()=>{const x=harness();x.box.catalogueQuote({title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},{id:'oak',price:'20'});x.input('Length value for room 1','3');x.input('Width value for room 1','4');x.button('Add room').onclick();let searches=[];x.box.sq=async(q,args)=>{searches.push(args.q);return {products:{nodes:[{title:'Other brand laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE',variants:{nodes:[{id:'other',price:'40'}],pageInfo:{hasNextPage:false}}}],pageInfo:{hasNextPage:false}}};};x.button('Different floor').onclick();await new Promise(resolve=>setImmediate(resolve));assert.equal(searches[0],'status:active');assert.ok(x.button('Use Other brand laminate · £40.00 / pack'),x.text()+JSON.stringify(x.nodes().filter(n=>n.p.role==='status').map(n=>n.textContent)));x.button('Use Other brand laminate · £40.00 / pack').onclick();assert.match(x.text(),/£20.00 \/ m²/);assert.match(x.text(),/£40.00 \/ pack/);assert.match(x.text(),/Subtotal for completed areas: £243.00/);assert.ok(x.button('Change floor for room 1'));});

test('walk-in collection and delivery carry through without fitting charges or a diary booking',async()=>{for(const type of ['Collection','Delivery']){const x=harness();x.box.catalogueQuote({title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},{id:'oak',price:'20'});x.input('Length value for room 1','3');x.input('Width value for room 1','4');x.button(type).onclick();assert.match(x.text(),type==='Collection'?/Estimated total: £140.00/:/Estimated total: £165.00/);assert.equal(x.nodes().find(n=>n.p['aria-label']==='Fitting required room 1').disabled,true);x.input('catalogueCustomer','TEST fulfilment');x.input('cataloguePhone','07700900555');await x.button('Save customer and quote').onclick();assert.equal(x.saved[0].type,type);assert.equal(x.saved[0].rooms.r0.spec.fitting,false);assert.equal(x.saved[0].diary,false);assert.equal(x.saved[0].date,'');}});
test('changing back to fitting restores room fitting selections and price',()=>{const x=harness();x.box.catalogueQuote({title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},{id:'oak',price:'20'});x.input('Length value for room 1','3');x.input('Width value for room 1','4');x.button('Collection').onclick();x.button('Book fitting').onclick();assert.match(x.text(),/Estimated total: £243.00/);assert.equal(x.nodes().find(n=>n.p['aria-label']==='Fitting required room 1').checked,true);});

test('area breakdown preserves different product prices and shares packs and minimums only once',()=>{const x=harness(),room=(name,want,area)=>({name,len:area,wid:1,area,want,spec:{floor:'flooring',fitting:true,underlay:true},underlayProduct:{id:'foam',title:'Foam',cov:15,pack:45}}),j={type:'Fitting',walkin:true,rooms:{a:room('Living','a',12),b:room('Bed','b',9)},brief:{choices:[{k:'a',title:'Oak laminate',type:'laminate',unit:'packs'},{k:'b',title:'Other laminate',type:'laminate',unit:'packs'}]}},goods={a:{cov:2,pack:20},b:{cov:2,pack:40}},prices={fitLaminate:5,fitStraightMin:150},whole=L.catalogue(j,prices,goods,{}),areas=x.box.catalogueAreaCosts(j,prices,goods,whole);assert.equal(areas.a.lines.find(x=>x.label==='Flooring').amount,140);assert.equal(areas.b.lines.find(x=>x.label==='Flooring').amount,200);for(const line of L.quoteRows(j,goods)){assert.equal(L.round2(Object.values(areas).reduce((n,a)=>n+(a.lines.find(x=>x.label===line.label)?.amount||0),0)),whole[line.key].amount);}assert.equal(areas.a.total+areas.b.total,636.5);assert.ok(areas.a.lines.some(x=>/Allocated share/.test(x.text)));});

test('room catalogue searches product and colour as staff type without repeated network requests',async()=>{const x=harness(),queries=[];x.box.sq=async(q,a)=>{queries.push(a.q);return {products:{nodes:[{title:'Graphite carpet',productType:'Carpet',status:'ACTIVE',ppm:{value:JSON.stringify({amount:20})},variants:{nodes:[{id:'g4',title:'Silver / 4m',price:8}],pageInfo:{hasNextPage:false}}},{title:'Other carpet',productType:'Carpet',status:'ACTIVE',ppm:{value:JSON.stringify({amount:20})},variants:{nodes:[{id:'o4',title:'Gold / 4m',price:8}],pageInfo:{hasNextPage:false}}}],pageInfo:{hasNextPage:false}}};};x.box.catalogueQuote({title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},{id:'oak',price:'20'});x.button('Change floor for room 1').onclick();x.input('Find product for room 1','Gr');x.input('Find product for room 1','Graph sil');await new Promise(r=>setTimeout(r,350));assert.ok(x.button('Use Graphite carpet · £20.00 / m²'),x.text());assert.ok(!x.button('Use Other carpet · £20.00 / m²'));assert.equal(queries.filter(q=>q==='status:active').length,1);});

test('Cormar width is chosen with measurements and retained separately for each room',async()=>{
 const x=harness();x.box.catalogueQuote({title:'Cormar Apollo Plus — Test',productType:'Carpet roll',supplierWidths:[4,5],internalId:'cormar-apollo-plus',internalKey:'cormar-apollo-plus|test',ppm:{value:JSON.stringify({amount:21.38})}},{id:'',price:0});
 x.input('Length value for room 1','3');x.input('Width value for room 1','3');x.input('catalogueCustomer','ZZ TEST');x.input('cataloguePhone','07700900998');
 const width=(i,w)=>x.nodes().find(n=>n.p['aria-label']==='Carpet roll width room '+i).p.onchange({target:{value:w}});
 width(1,'4');assert.match(x.text(),/Carpet: £256.56/);x.button('Add room').onclick();x.button('Same as last room').onclick();width(2,'5');x.input('Length value for room 2','3');x.input('Width value for room 2','3');await x.button('Save customer and quote').onclick();
 assert.equal(x.saved.length,1);const j=x.saved[0];assert.deepEqual(Array.from(L.roomWidths(j,j.rooms.r0)),[4]);assert.deepEqual(Array.from(L.roomWidths(j,j.rooms.r1)),[5]);
});


test('carpet extras are limited to underlay gripper and door bars while fitting follows fulfilment',()=>{
 const x=harness();x.box.catalogueQuote({title:'Carpet',productType:'Carpet roll',ppm:{value:JSON.stringify({amount:22})}},{id:'carpet',rollWidth:{value:'4'},price:8.8});
 const labels=x.nodes().filter(n=>n.tag==='input'&&n.type==='checkbox').map(n=>n.p['aria-label']).filter(Boolean);
 /* skirting remove-and-refit is offered on any fitted room, carpet included (David's skirting practice uses a carpet bedroom) */
  /* accessories first (underlay, gripper, door bars), then the fitting questions (concrete floor, skirting) */
 assert.deepEqual(labels,['Underlay required room 1','Gripper required room 1','Door bars required room 1','Concrete floor (Gripfill visit before fitting) room 1','Remove and refit existing skirting — £5 per metre room 1']);
 assert.ok(!x.nodes().some(n=>n.p['aria-label']==='Flooring to flooring room 1'));
 x.input('Length value for room 1','3');x.input('Width value for room 1','3');assert.match(x.text(),/Fitting: £120.00/);x.button('Collection').onclick();assert.doesNotMatch(x.text(),/Fitting: £120.00/);
});

test('carpet uses full 4m or 5m roll widths and blocks a too-narrow roll',async()=>{
 const x=harness();x.box.catalogueQuote({title:'Cormar test',productType:'Carpet roll',supplierWidths:[4,5],internalId:'test',internalKey:'test|colour',ppm:{value:JSON.stringify({amount:20})}},{id:'',rollWidth:{value:'4'},price:8});
 x.input('Length value for room 1','6');x.input('Width value for room 1','3.9');assert.match(x.nodes().map(n=>n.textContent||'').join(' '),/Carpet charged: 6.00 × 4.00 m = 24.00 m²/);assert.match(x.nodes().map(n=>n.textContent||'').join(' '),/23.4 m² \(underlay\)/);assert.match(x.text(),/Carpet: £480.00/);
 x.nodes().find(n=>n.p['aria-label']==='Carpet roll width room 1').p.onchange({target:{value:'4'}});x.input('Width value for room 1','4.1');x.input('catalogueCustomer','ZZ TEST');x.input('cataloguePhone','07700900998');await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,0);
 x.nodes().find(n=>n.p['aria-label']==='Carpet roll width room 1').p.onchange({target:{value:'5'}});assert.match(x.nodes().map(n=>n.textContent||'').join(' '),/Carpet charged: 6.00 × 5.00 m = 30.00 m²/);assert.match(x.text(),/Carpet: £600.00/);await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,1);assert.equal(x.saved[0].rooms.r0.wid,4.1);
});


test('actual Shopify Zenith Carpet record prices full cuts and shows carpet-only extras',async()=>{
 const x=harness(),p={title:'Zenith Easy-Clean Twist Carpet — Cormar',productType:'Carpet',status:'ACTIVE'},v={id:'zenith-caribou-4',title:'Caribou / 4m',price:'0.00'};
 assert.equal(L.isRoll(v,p),true);assert.equal(x.box.catalogueChoice(p,v).w,4);assert.equal(x.box.catalogueGoods(p,v).ppm,24.22);x.box.catalogueQuote(p,v);x.input('Length value for room 1','5.3');x.input('Width value for room 1','4');
 assert.match(x.text(),/Carpet: £513.46/);assert.doesNotMatch(x.text(),/Beading required|Underlay for this room|Uplift and disposal|Move furniture/);
 x.nodes().find(n=>n.p['aria-label']==='Underlay required room 1').p.onchange({target:{checked:true}});assert.ok(x.nodes().some(n=>n.p['aria-label']==='Carpet underlay room 1'));x.input('catalogueCustomer','ZZ TEST Zenith');x.input('cataloguePhone','07700900998');await x.button('Save customer and quote').onclick();assert.equal(x.saved[0].brief.choices[0].unit,'m');assert.equal(x.saved[0].rooms.r0.spec.floor,'carpet');assert.equal(x.saved[0].rooms.r0.area,21.2);
 const laminate={title:'Zenith Plank 8mm Waterproof Straight Laminate',productType:'laminate flooring',coverage:{value:'2.55'}};assert.equal(L.isRoll(v,laminate),false);assert.equal(x.box.catalogueGoods(laminate,{id:'lam',price:60.69}).ppm,0);
 for(const row of require('../lib/supplier-ranges').list().filter(r=>r.supplier==='Cormar'))assert.equal(x.box.catalogueCormarPrice({title:row.name+' Carpet — Cormar',productType:'Carpet'}),row.sellingPrice);
});

test('carpet colours appear once and measured widths resolve to correct Shopify variants',async()=>{
 const x=harness(),p={title:'Zenith Carpet — Cormar',productType:'Carpet',status:'ACTIVE',variants:{nodes:[{id:'caribou4',title:'Caribou / 4m',price:0},{id:'caribou5',title:'Caribou / 5m',price:0},{id:'white4',title:'Chalk White / 4m',price:0},{id:'white5',title:'Chalk White / 5m',price:0}]}};
 const choices=x.box.catalogueColourOptions(p);assert.equal(choices.length,2);assert.equal(choices[0].title,'Caribou');x.box.catalogueQuote(p,choices[0]);x.input('Length value for room 1','6');x.input('Width value for room 1','3.9');assert.match(x.text(),/Carpet: £581.28/);
 x.button('Add room').onclick();x.button('Same as last room').onclick();x.input('Length value for room 2','6');x.input('Width value for room 2','4.1');x.input('catalogueCustomer','ZZ TEST colours');x.input('cataloguePhone','07700900998');await x.button('Save customer and quote').onclick();const j=x.saved[0];assert.equal(j.brief.choices.find(c=>c.k===j.rooms.r0.want).variantId,'caribou4');assert.equal(j.brief.choices.find(c=>c.k===j.rooms.r1.want).variantId,'caribou5');assert.equal(j.rooms.r0.area,23.4);assert.equal(j.rooms.r1.area,24.6);
});


test('walk-in price and discount are agreed before customer details and survive save',async()=>{
 const x=harness();x.box.catalogueQuote({title:'Oak laminate',productType:'laminate',coverage:{value:'2'},status:'ACTIVE'},{id:'oak',price:'20'});assert.equal(x.button('Save customer and quote').hidden,true);assert.ok(x.button('10%'));x.input('Length value for room 1','3');x.input('Width value for room 1','4');x.button('10%').onclick();assert.match(x.text(),/Estimated total: £229.00/);x.button('Agree price \/ continue').onclick();assert.equal(x.button('Save customer and quote').hidden,false);assert.equal(x.saved.length,0);x.input('catalogueCustomer','ZZ TEST price first');x.input('cataloguePhone','07700900998');await x.button('Save customer and quote').onclick();assert.equal(x.saved[0].walkinDiscount,10);assert.equal(x.saved[0].walkinAgreedTotal,229);assert.equal(x.review.walkinDiscount,10);
});


test('carpet door-bar checkbox opens choices and removal clears its price',()=>{
 const x=harness();x.box.catalogueQuote({title:'Test carpet',productType:'Carpet roll',ppm:{value:JSON.stringify({amount:20})}},{id:'test',rollWidth:{value:'4'},price:8});x.input('Length value for room 1','3');x.input('Width value for room 1','3');
 const toggle=value=>x.nodes().find(n=>n.p['aria-label']==='Door bars required room 1').p.onchange({target:{checked:value}});toggle(true);
 const detail=x.nodes().find(n=>n.tag==='details'&&n.kids.some(k=>k.text==='Door bars for this room'));assert.equal(detail.hidden,false);assert.equal(detail.open,true);
 for(const [label,value] of [['Premium bar type','217'],['Premium bar colour','BDB'],['Premium bar size','9']])x.nodes().find(n=>n.p['aria-label']===label).value=value; x.button('Add premium bar').onclick();assert.match(x.text(),/Door bars: £16.99/);toggle(false);assert.doesNotMatch(x.text(),/Door bars: £16.99/);
});


test('stairs and landing inherit carpet and save one combined measured package',async()=>{
 const x=harness();x.box.catalogueQuote({title:'Velvet carpet',productType:'Carpet roll',ppm:{value:JSON.stringify({amount:22})}},{id:'velvet4',rollWidth:{value:'4'},price:8.8});x.input('Length value for room 1','3');x.input('Width value for room 1','3');x.button('Add stairs & landing').onclick();assert.ok(!x.button('Different floor'));assert.ok(!x.button('Change floor for room 2'));x.input('Straight steps 2','13');x.input('Stair width 2','90');x.input('Over tread and down riser 2','45');assert.ok(!x.button('Change floor for room 3'));x.input('Landing length 2','2');x.input('Landing width 2','1');assert.match(x.text(),/Combined carpet requirement/);x.input('catalogueCustomer','ZZ TEST stair flow');x.input('cataloguePhone','07700900998');await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,1);const j=x.saved[0];assert.equal(j.rooms.r1.want,j.rooms.r0.want);assert.equal(j.rooms.r2.want,j.rooms.r0.want);assert.equal(j.rooms.r1.walkinStairs.count,13);assert.equal(j.rooms.r2.area,2);assert.equal(L.supplyPlan(j).problems.length,0);assert.ok(L.supplyPlan(j).plan.bins.some(b=>b.pieces.some(p=>p.name.includes('Landing'))));
});

test('stairs can change carpet without changing bedroom or losing sizes and landing can match stairs',async()=>{
 const x=harness();x.box.catalogueQuote({title:'Thick bedroom carpet',productType:'Carpet roll',ppm:{value:JSON.stringify({amount:25})}},{id:'bed4',rollWidth:{value:'4'},price:10});x.input('Length value for room 1','3');x.input('Width value for room 1','3');x.button('Add stairs & landing').onclick();x.input('Straight steps 2','13');x.input('Stair width 2','90');x.input('Over tread and down riser 2','45');
 x.box.sq=async()=>({products:{nodes:[{title:'Loop pile carpet',status:'ACTIVE',productType:'Carpet',ppm:{value:JSON.stringify({amount:22})},variants:{nodes:[{id:'loop4',title:'Natural / 4m',rollWidth:{value:'4'},price:8.8}],pageInfo:{hasNextPage:false}}},{title:'Oak laminate',status:'ACTIVE',productType:'laminate',coverage:{value:'2'},variants:{nodes:[{id:'oak',title:'Default Title',price:20}],pageInfo:{hasNextPage:false}}}],pageInfo:{hasNextPage:false}}});
 x.button('Change carpet').onclick();await x.button('Search products for room 2').onclick();assert.ok(!x.button('Use Oak laminate · £20.00 / pack'));x.button('Use Loop pile carpet · £22.00 / m²').onclick();assert.equal(x.nodes().find(n=>n.p['aria-label']==='Straight steps 2').value,13);x.input('Landing length 2','2');x.input('Landing width 2','1');x.input('catalogueCustomer','ZZ TEST different stairs');x.input('cataloguePhone','07700900998');await x.button('Save customer and quote').onclick();const j=x.saved[0];assert.equal(L.choiceOf(j,j.rooms.r0).variantId,'bed4');assert.equal(L.choiceOf(j,j.rooms.r1).variantId,'loop4');assert.equal(L.choiceOf(j,j.rooms.r2).variantId,'loop4');assert.equal(j.rooms.r1.walkinStairs.count,13);assert.equal(L.supplyPlan(j).groups.length,2);
});


test('single stairs and landing panel toggles landing without losing sizes or duplicating extras',async()=>{
 const x=harness();x.box.catalogueQuote({title:'Bedroom carpet',productType:'Carpet',ppm:{value:JSON.stringify({amount:22})}},{id:'bed4',title:'4m',rollWidth:{value:'4'},price:8.8});x.input('Length value for room 1','3');x.input('Width value for room 1','3');x.button('Add stairs & landing').onclick();x.input('Straight steps 2','13');x.input('Stair width 2','90');x.input('Over tread and down riser 2','45');x.input('Landing length 2','2');x.input('Landing width 2','1');assert.equal(x.nodes().filter(n=>n.tag==='details'&&n.class==='card walkin-room').length,2);assert.ok(!x.button('Add landing'));assert.ok(!x.nodes().find(n=>n.p['aria-label']==='Room name 3'));
 const toggle=c=>x.nodes().find(n=>n.p['aria-label']==='Stairs only 2').p.onchange({target:{checked:c}});toggle(true);assert.ok(!x.nodes().find(n=>n.p['aria-label']==='Landing length 2'));toggle(false);assert.equal(x.nodes().find(n=>n.p['aria-label']==='Landing length 2').value,'2');
 x.nodes().find(n=>n.p['aria-label']==='Underlay required room 2').p.onchange({target:{checked:true}});x.nodes().find(n=>n.p['aria-label']==='Gripper required room 2').p.onchange({target:{checked:true}});x.input('catalogueCustomer','ZZ TEST combined');x.input('cataloguePhone','07700900998');await x.button('Save customer and quote').onclick();const j=x.saved[0];assert.equal(Object.keys(j.rooms).length,3);assert.equal(j.rooms.r1.name,'Stairs');assert.equal(j.rooms.r2.name,'Landing');assert.equal(j.rooms.r1.want,j.rooms.r2.want);assert.equal(j.rooms.r1.spec.underlay,true);assert.equal(j.rooms.r2.spec.underlay,true);assert.equal(j.rooms.r2.area,2);assert.equal(j.rooms.r2.spec.gripper,true);assert.equal(L.supplyPlan(j).problems.length,0);
});

function furlongFixture(name,colour='Test colour'){
 const r=require('../lib/furlong-ranges').list().find(r=>r.name===name);assert.ok(r);
 return {r,p:{title:'Furlong '+r.displayName+' — '+colour,productType:r.type,internalId:r.id,internalKey:r.id+'|'+colour,supplierWidths:r.widths,coverage:{value:String(r.coverage||0)},ppm:{value:JSON.stringify({amount:r.sellingPrice})},supplier:{value:'Furlong'},integratedUnderlay:r.integratedUnderlay},v:{id:'',title:'',price:r.roll?0:L.round2(r.sellingPrice*(r.coverage||0))}};
}
test('Furlong carpet selects a valid width and retains colour, dimensions and exact underlay through the saved job',async()=>{
 const x=harness(),{p,v,r}=furlongFixture('Avondale Plains','Silver 123');x.box.catalogueQuote(p,v);
 x.input('Length value for room 1','5.3');x.input('Width value for room 1','3.9');
 assert.match(x.text(),/Carpet: £471.70/);assert.doesNotMatch(x.text(),/Beading required|Underlay for this room/);
 x.nodes().find(n=>n.p['aria-label']==='Underlay required room 1').p.onchange({target:{checked:true}});
 x.input('catalogueCustomer','ZZ TEST Furlong');x.input('cataloguePhone','07700900001');await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,1);
 const j=JSON.parse(JSON.stringify(x.saved[0])),c=j.brief.choices[0],plan=L.supplyPlan(j);assert.equal(c.w,4);assert.deepEqual(c.widths,[4]);assert.match(c.title,/Silver 123/);assert.equal(plan.groups[0].sq,21.2);assert.equal(L.underlayArea(j.rooms.r0),20.67);
 const details=require('../lib/fitter-details').details({...j,lines:{cut:{title:c.title,unit:'m',qty:53,w:4,hold:'ordered',rooms:'Living room',cuts:plan.groups[0].cuts}}},L);assert.match(details.rooms[0].product,/Silver 123/);assert.equal(details.items[0].width,4);assert.equal(details.items[0].cutLength,5.3);assert.equal(details.rooms[0].takeoff.underlayM2,20.67);
});
test('4m-only range cannot silently use a 5m roll',async()=>{const x=harness(),{p,v}=furlongFixture('Gobi');x.box.catalogueQuote(p,v);x.input('Length value for room 1','4.5');x.input('Width value for room 1','4.6');assert.doesNotMatch(x.text(),/Estimated total:/);x.input('catalogueCustomer','ZZ TEST');x.input('cataloguePhone','07700900001');await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,0);});
test('sheet vinyl selects 2m width, has no gripper, and cannot substitute carpet fitting rate',async()=>{const x=harness(),{p,v}=furlongFixture('Essential II Vinyl');x.box.catalogueQuote(p,v);x.input('Length value for room 1','3.4');x.input('Width value for room 1','1.8');assert.match(x.text(),/Sheet vinyl: £121.58/);assert.doesNotMatch(x.text(),/Gripper required|Carpet fitting,/);/* the default price list has a sheet vinyl rate (£6/m², least £120); vinyl never borrows the carpet rate */
 assert.match(x.text(),/Fitting: £120.00 Sheet vinyl fitting, 6.12 m² = £120.00/);assert.match(x.text(),/Spray glue: £10.00/);await x.button('Collection').onclick();assert.match(x.text(),/Estimated total: £131.58/);x.input('catalogueCustomer','ZZ TEST vinyl');x.input('cataloguePhone','07700900001');await x.button('Save customer and quote').onclick();assert.equal(x.saved[0].brief.choices[0].w,2);assert.equal(x.saved[0].rooms.r0.spec.underlay,false);});
test('supplier pack quantity survives quote and fitter projection without a fabricated Shopify variant',async()=>{const x=harness(),{p,v,r}=furlongFixture('Neptune Laminate','Arctic Oak NL101');x.box.catalogueQuote(p,v);x.input('Length value for room 1','4');x.input('Width value for room 1','3');x.input('catalogueCustomer','ZZ TEST packs');x.input('cataloguePhone','07700900001');await x.button('Save customer and quote').onclick();assert.equal(x.saved.length,1);const j=JSON.parse(JSON.stringify(x.saved[0])),c=j.brief.choices[0],goods={[c.k]:x.box.catalogueGoods(p,v)},plan=L.packPlan(j,goods,{});assert.equal(plan.problems.length,0);assert.equal(plan.groups[0].packs,7);assert.equal(plan.groups[0].cov,2.179);assert.equal(plan.groups[0].variantId,'');assert.equal(plan.groups[0].internalId,r.id);assert.equal(L.catalogue(j,{},goods,{}).flooring.amount,L.round2(7*L.round2(r.sellingPrice*2.179)));const detail=require('../lib/fitter-details').details(j,L);assert.match(detail.rooms[0].product,/Arctic Oak NL101/);});
test('supplier picker searches both suppliers and blocks unknown widths',async()=>{const x=harness();let picked=null;const panel=x.box.supplierRangePicker((p,v)=>picked={p,v});x.box.openModal(panel);await new Promise(r=>setImmediate(r));x.input('Search supplier product','Gobi');x.nodes().find(n=>n.p['aria-label']==='Search supplier product').oninput();assert.ok(x.text().includes('Furlong Gobi'));await x.nodes().find(n=>n.tag==='button'&&n.text.startsWith('Furlong Gobi')).onclick();x.input('Supplier colour','Charcoal');await x.button('Use this product').onclick();assert.equal(picked.p.supplierWidths.join(','),'4');assert.match(picked.p.title,/Charcoal/);});


test('staff dead cuts persist but estimator measurements retain allowance',()=>{const j={rooms:{a:{len:5.3,wid:3.9,source:'customer',cutAllowance:0,want:'c',spec:{floor:'carpet',dir:'len'}}},brief:{choices:[{k:'c',title:'Test carpet',w:4,widths:[4],unit:'m'}]}};assert.equal(L.planFor(j,j.rooms.a).best.cut,5.3);assert.equal(L.supplyPlan(j).groups[0].cut,5.3);j.rooms.a.source='estimator';assert.equal(L.planFor(j,j.rooms.a).best.cut,5.4);assert.equal(L.supplyPlan(j).groups[0].cut,5.4);});


test('Furlong catalogue colours use supplied sheet prices and retain exact range',async()=>{
 const x=harness(),p={title:'Avondale Twist Carpet — Furlong Flooring',productType:'Carpet',actualName:{value:'Furlong Flooring Avondale'}},v={id:'website-zero',title:'Plains / Nimbus',price:'0'};
 assert.equal(x.box.catalogueGoods(p,v).ppm,22.25);
 x.box.catalogueQuote(p,v);x.input('Length value for room 1','5.3');x.input('Width value for room 1','3.9');assert.match(x.text(),/Carpet: £471.70/);
 x.input('catalogueCustomer','ZZ TEST Furlong matched');x.input('cataloguePhone','07700900001');await x.button('Save customer and quote').onclick();
 const j=x.saved[0],c=j.brief.choices[0];assert.match(c.internalId,/avondale-plains/);assert.match(c.title,/Nimbus/);assert.equal(c.variantId,'');assert.equal(L.supplyPlan(j).groups[0].sq,21.2);
});
test('Furlong tiers match colour qualifiers and discontinued ranges disappear',()=>{
 const x=harness(),p={title:'Bliss Saxony Carpet — Furlong Flooring',productType:'Carpet',actualName:{value:'Furlong Flooring Bliss'}};
 assert.equal(x.box.catalogueFurlongRange(p,{title:'Bliss / Foggy Night'}).name,'Bliss');
 assert.equal(x.box.catalogueFurlongRange(p,{title:'Bliss Comfort / Foggy Night'}).name,'Bliss Comfort');
 const q={title:'Carefree Twist & Ultra Carpet — Furlong Flooring',productType:'Carpet',actualName:{value:'Furlong Flooring Carefree'}};
 assert.equal(x.box.catalogueFurlongRange(q,{title:'Twist / Husky'}).name,'Carefree Twist');
 assert.equal(x.box.catalogueFurlongRange(q,{title:'Ultra / Husky'}).name,'Carefree Ultra');
 const gone={title:'Amesbury Contract Carpet — Furlong Flooring',productType:'Carpet',variants:{nodes:[{title:'Stone',price:0}]}};
 assert.equal(x.box.catalogueColourOptions(gone).length,0);
 const tiles={title:'Bedford Carpet Tiles — Furlong Flooring',productType:'Carpet Tiles'};
 assert.equal(x.box.catalogueFurlongRange(tiles,{title:'Beige'}),null);
});

test('a new quote starts with the room: size, then the floor chosen inside it, and the next room offers the same floor',async()=>{
 const x=harness(),oak={id:'p1',title:'Oak laminate',productType:'laminate',status:'ACTIVE',coverage:{value:'2'},variants:{nodes:[{id:'v1',title:'Default Title',price:'20'}],pageInfo:{hasNextPage:false}}};
 x.box.sq=async()=>({products:{nodes:[oak],pageInfo:{hasNextPage:false}}});
 x.box.catalogueQuote();
 assert.match(x.text(),/One room at a time/);assert.ok(!x.button('Different floor'),'nothing to copy, so the search is already open');
 assert.ok(x.button('Living room')&&x.button('Bedroom'),'room names are one tap');
 x.input('Length value for room 1','3');x.input('Width value for room 1','4');assert.doesNotMatch(x.text(),/Estimated total/);
 await x.button('Search products for room 1').onclick();await x.button('Use Oak laminate · £20.00 / pack').onclick();
 assert.match(x.text(),/Estimated total: £243\.00/);assert.ok(x.button('Change floor for room 1'));
 x.button('Bedroom').onclick();assert.equal(x.nodes().find(n=>n.p['aria-label']==='Room name 1').value,'Bedroom');
 x.button('Next room').onclick();assert.ok(x.button('Same as last room'));assert.ok(x.button('Different floor'));
 x.button('Same as last room').onclick();x.input('Length value for room 2','2');x.input('Width value for room 2','2');
 x.input('catalogueCustomer','ZZ TEST sheet');x.input('cataloguePhone','07700900555');await x.button('Save customer and quote').onclick();
 assert.equal(x.saved.length,1);assert.deepEqual(Object.values(x.saved[0].rooms).map(r=>r.name+' '+r.area),['Bedroom 12','Room 2 4']);assert.equal(new Set(Object.values(x.saved[0].rooms).map(r=>r.want)).size,1);
});
