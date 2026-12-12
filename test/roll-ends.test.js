'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),{open,docPath}=require('../lib/store'),{make}=require('../lib/roll-ends');
test('roll ends retain stock, unique codes, original roll and bay; double clicks reuse code; reservations and mismatches block',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rollends-')),st=open(dir);let available=41,hand=41,mutations=0;
 const shop={graphql:async(q,b)=>{if(q.includes('mutation'))mutations++;return {data:{productVariant:{id:b.id,title:'Roll R-TEST',product:{id:'gid://shopify/Product/1',title:'ZZ TEST Carpet'},rollWidth:{value:'4'},rollNumber:{value:'R-TEST'},inventoryItem:{tracked:true,inventoryLevels:{nodes:[{location:{id:'loc',name:'Warehouse'},quantities:[{name:'available',quantity:available},{name:'on_hand',quantity:hand}]}]}}}}};}};
 st.setDoc(docPath('settings/main'),{bays:['A1']});const api=make({st,shop,now:()=>0,broadcast:()=>{}}),u={role:'warehouse',name:'Warehouse',id:'w'},b={variantId:'gid://shopify/ProductVariant/1',length:4.1,bay:'A1'};
 try{
  await assert.rejects(api.create({role:'fitter'},b),e=>e.status===403);
  await assert.rejects(api.create(u,{...b,length:4}),e=>/does not match/.test(e.message));
  hand=45;await assert.rejects(api.create(u,b),e=>/reserved/.test(e.message));hand=41;
  const results=await Promise.all([api.create(u,b),api.create(u,b)]);assert.equal(results[0].code,'RE-000001');assert.equal(results[1].code,'RE-000001');assert.ok(results.some(r=>r.duplicate));assert.equal(mutations,0);assert.equal(available,41);
  assert.equal((await api.list(u)).rows.length,1);assert.equal(st.getDoc('bays/1').data.bay,'A1');assert.equal(results[0].originalRoll,'R-TEST');
  const enriched=api.decorate({data:{nodes:[{id:b.variantId,title:'Original',rollStatus:{value:'Available'}}]}});assert.match(enriched.data.nodes[0].title,/RE-000001/);assert.equal(enriched.data.nodes[0].rollStatus.value,'Remnant');assert.equal(api.query('OpsSearch',{q:'RE-000001 status:active'}).q,'id:1');
  available=0;hand=0;const sold=(await api.list(u)).rows[0];assert.equal(sold.available,0);assert.equal(sold.status,'No free stock');assert.equal(sold.code,'RE-000001');
 }finally{st.close();fs.rmSync(dir,{recursive:true,force:true});}
});
/* Roll end pieces: typed in for a sale label (12 Dec 2026). David: every roll end label needs a code; the shop searches
   the code to sell it and it comes off shop stock; the money in roll ends counts in the shop's stock. */
test('a roll end piece is on shop stock with its own code from the moment its label is made',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rollpieces-')),st=open(dir),shop={graphql:async(q,b)=>({data:{productVariant:{id:b.id,title:'Roll R-TEST',product:{id:'gid://shopify/Product/1',title:'ZZ TEST Carpet'},rollWidth:{value:'4'},rollNumber:{value:'R-TEST'},inventoryItem:{tracked:true,inventoryLevels:{nodes:[{location:{id:'loc',name:'Warehouse'},quantities:[{name:'available',quantity:41},{name:'on_hand',quantity:41}]}]}}}}})};
 st.setDoc(docPath('settings/main'),{bays:['A1']});
 const ranges=()=>[{name:'SIRIUS',supplier:'Associated Weavers',roll:true,cost:14.74,rollCost:11.19},{name:'Apollo Plus',supplier:'Cormar',roll:true,cost:9.48},{name:'Sirius Oak',supplier:'X',roll:false,cost:30}];
 const api=make({st,shop,now:()=>Date.UTC(2026,11,12,12),broadcast:()=>{},ranges}),owner={role:'owner',name:'David',id:'o'},staff={role:'shop',name:'Libby',id:'s'},ware={role:'warehouse',name:'Warehouse',id:'w'};
 const b={key:'key-0001-abcd',name:'Sirius',colour:'Linen',length:'2.3',width:'4',rrp:'367.90',price:'150'};
 try{
  /* who can, and what has to be typed */
  assert.throws(()=>api.createPiece(ware,b),e=>e.status===403);assert.throws(()=>api.createPiece({role:'fitter'},b),e=>e.status===403);
  for(const [bad,re] of [[{name:''},/what the piece is/],[{length:0},/size of the piece/],[{width:7},/size of the piece/],[{price:0},/price now/],[{rrp:150},/RRP has to be more/],[{key:'x'},/Reload/]])assert.throws(()=>api.createPiece(staff,{...b,...bad}),e=>e.code==='roll_end'&&re.test(e.message));
  /* a marked roll and a typed piece share one run of codes, and a second press reuses the first code */
  const marked=await api.create(ware,{variantId:'gid://shopify/ProductVariant/1',length:4.1,bay:'A1'});assert.equal(marked.code,'RE-000001');
  const made=api.createPiece(staff,b),again=api.createPiece(staff,b);
  assert.deepEqual({code:made.code,name:made.name,colour:made.colour,length:made.length,width:made.width,rrp:made.rrp,price:made.price,status:made.status,by:made.by},{code:'RE-000002',name:'Sirius',colour:'Linen',length:2.3,width:4,rrp:367.9,price:150,status:'stock',by:'Libby'});
  assert.equal(again.code,'RE-000002');assert.ok(again.duplicate);
  const second=api.createPiece(owner,{...b,key:'key-0002-abcd',name:'Apollo Plus',colour:'Dove',length:3,width:5,rrp:300,price:120}),third=api.createPiece(owner,{...b,key:'key-0003-abcd',name:'Mystery Twist',colour:'',length:1.5,width:4,rrp:90,price:40});
  assert.equal(second.code,'RE-000003');assert.equal(third.code,'RE-000004');
  /* found by its code however it is typed, or by its name or colour; the marked roll is not a piece */
  for(const q of ['RE-000002','re-000002','re2','RE 2','sirius','linen','roll end sirius'])assert.deepEqual(api.find(staff,q,true).map(r=>r.code),['RE-000002'],q);
  assert.deepEqual(api.find(ware,'',true).map(r=>r.code).sort(),['RE-000002','RE-000003','RE-000004']);assert.deepEqual(api.find(staff,'RE-000001'),[]);assert.deepEqual(api.find(staff,'oak'),[]);assert.throws(()=>api.find({role:'fitter'},''),e=>e.status===403);
  /* the old search and the old page still see only the marked roll, and a typed piece never renames anything in Shopify's answers */
  assert.equal(api.query('OpsSearch',{q:'RE-000001 status:active'}).q,'id:1');assert.equal(api.query('OpsSearch',{q:'RE-000002 status:active'}).q,'RE-000002 status:active');
  assert.equal(api.decorate({data:{nodes:[{title:'A line with no id'}]}}).data.nodes[0].title,'A line with no id');
  const page=await api.list(ware);assert.equal(page.rows.length,1);assert.equal(page.pieces.length,3);assert.deepEqual(page.summary,{count:3,atPrice:310,atRrp:757.9});assert.equal(page.canPrice,false);assert.equal((await api.list(staff)).canPrice,true);
  /* the label is printed from the stock list */
  assert.equal(api.label(staff,'re2').price,150);assert.throws(()=>api.label(staff,'RE-000099'),e=>e.status===404);assert.throws(()=>api.label(ware,'RE-000002'),e=>e.status===403);
  /* selling: a job that carries the code takes the piece off stock; nobody else can then sell it */
  const line={n:1,title:'Roll end RE-000002: Sirius, Linen',qty:1,price:150,hold:'pick',rollEnd:'RE-000002'},job={status:'open',ref:'#D12',customer:{name:'Mrs Test'},lines:{l1:line}};
  api.guardJob('j1',null,job);st.setDoc(docPath('jobs/j1'),job);
  assert.equal(api.find(staff,'RE-000002')[0].status,'sold');assert.deepEqual(api.find(staff,'RE-000002')[0].sold,{jobId:'j1',ref:'#D12',customer:'Mrs Test'});assert.deepEqual(api.find(staff,'sirius',true),[]);
  assert.throws(()=>api.guardJob('j2',null,{status:'open',lines:{a:{...line}}}),e=>e.code==='roll_end'&&/already been sold on #D12/.test(e.message));
  api.guardJob('j1',job,{...job,notes:'changed'});                      /* the job that holds it can still be saved */
  assert.throws(()=>api.guardJob('j3',null,{status:'open',lines:{a:{...line,rollEnd:'RE-000003'},b:{...line,rollEnd:'RE-000003'}}}),e=>/twice/.test(e.message));
  assert.throws(()=>api.guardJob('j3',null,{status:'open',lines:{a:{...line,rollEnd:'RE-000077'}}}),e=>/not on the stock list/.test(e.message));
  assert.throws(()=>api.removePiece(staff,{code:'RE-000002',reason:'damaged'}),e=>/is sold on #D12/.test(e.message));
  /* what is still in stock is valued: at cost where the price list knows the range, and at the label prices */
  assert.throws(()=>api.value(staff),e=>e.status===403);
  let v=api.value(owner);assert.deepEqual({count:v.count,area:v.area,atPrice:v.atPrice,atRrp:v.atRrp,knownCost:v.knownCost,noCost:v.noCost},{count:2,area:21,atPrice:160,atRrp:390,knownCost:142.2,noCost:1});
  assert.equal(v.rows.find(r=>r.code==='RE-000003').costFrom,'Cormar Apollo Plus');assert.equal(v.rows.find(r=>r.code==='RE-000004').cost,null);
  /* cancelling the sale puts the piece back, with nothing to undo by hand */
  st.setDoc(docPath('jobs/j1'),{...job,status:'cancelled'});assert.equal(api.find(staff,'RE-000002')[0].status,'stock');
  v=api.value(owner);assert.equal(v.count,3);assert.equal(v.knownCost,245.15,'Sirius is valued at its roll cost: 9.2 m² × £11.19');
  /* a practice job never takes real stock, and a line taken off a job gives the piece back */
  st.setDoc(docPath('jobs/j4'),{status:'open',test:true,lines:{a:{...line}}});st.setDoc(docPath('jobs/j5'),{status:'open',lines:{a:{...line,gone:true}}});assert.equal(api.find(staff,'RE-000002')[0].status,'stock');
  /* off stock without a sale needs a reason, and the record stays */
  assert.throws(()=>api.removePiece(ware,{code:'RE-000004',reason:'binned'}),e=>e.status===403);assert.throws(()=>api.removePiece(staff,{code:'RE-000004',reason:''}),e=>/Say why/.test(e.message));
  const off=api.removePiece(staff,{code:'re4',reason:'Water damaged, binned'});assert.equal(off.status,'removed');assert.equal(off.removed.reason,'Water damaged, binned');assert.equal(off.removed.by,'Libby');
  assert.deepEqual(api.find(staff,'',true).map(r=>r.code).sort(),['RE-000002','RE-000003']);assert.equal(api.find(staff,'mystery')[0].status,'removed');
  assert.throws(()=>api.guardJob('j6',null,{status:'open',lines:{a:{...line,rollEnd:'RE-000004'}}}),e=>/taken off stock/.test(e.message));assert.throws(()=>api.label(staff,'RE-000004'),e=>/taken off stock/.test(e.message));
  assert.equal(api.value(owner).count,2);
  /* a name that starts ZZ TEST is practice: it is never counted in the stock value */
  api.createPiece(owner,{...b,key:'key-0005-abcd',name:'ZZ TEST carpet'});assert.equal(api.value(owner).count,2);assert.equal((await api.list(owner)).summary.count,2);
 }finally{st.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('saving a job is where a roll end comes off stock: the server refuses a second sale of the same piece',()=>{
 const {create}=require('../server'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'rollsale-')),app=create({env:{DATA_DIR:dir,AUTO_ORDERS:'off'},now:()=>Date.parse('2026-12-12T12:00:00Z'),log:()=>{}}),owner={id:'u1',name:'David',role:'owner'};
 try{
  const piece=app.rollEnds.createPiece(owner,{key:'key-0001-abcd',name:'Sirius',colour:'Linen',length:2.3,width:4,rrp:367.9,price:150}),line=app.rules.rollEndLine(piece);
  assert.equal(line.rollEnd,'RE-000001');
  const sale=ref=>({status:'open',type:'Collection',ref,customer:{name:'Mrs Test',phone:'07700 900123'},rooms:{},quotes:{},log:{},pre:{},lines:{l1:{n:1,title:line.title,sub:line.sub,unit:'items',qty:1,price:150,hold:'pick',state:'todo',picked:false,checked:false,rollEnd:line.rollEnd}},total:150});
  const a=docPath('jobs/a'),b=docPath('jobs/b'),first=sale('#D1');app.commands.guardJobWrite(a,first,true,owner);app.store.setDoc(a,first);
  assert.equal(app.rollEnds.find(owner,'RE-000001')[0].status,'sold');
  assert.throws(()=>app.commands.guardJobWrite(b,sale('#D2'),true,owner),e=>e.status===409&&e.code==='roll_end'&&/already been sold on #D1/.test(e.message));
  /* the job that has it can be changed freely; cancelling it frees the piece for the next sale */
  app.commands.guardJobWrite(a,{notes:'Collecting Saturday'},false,owner);app.store.updateDoc(a,{notes:'Collecting Saturday'});
  app.store.updateDoc(a,{status:'cancelled'});assert.equal(app.rollEnds.find(owner,'RE-000001')[0].status,'stock');
  const second=sale('#D2');app.commands.guardJobWrite(b,second,true,owner);app.store.setDoc(b,second);assert.equal(app.rollEnds.find(owner,'RE-000001')[0].sold.ref,'#D2');
  /* reopening the cancelled one would sell the piece twice */
  assert.throws(()=>app.commands.guardJobWrite(a,{status:'open'},false,owner),e=>e.code==='roll_end');
 }finally{app.close();fs.rmSync(dir,{recursive:true,force:true});}
});
/* The … menu on a roll end (12 Dec 2026). David: move stock, send it back to the supplier if faulty with an email when
   collected for a refund or replacement, and delete, which needs a six-number management code only he knows. */
test('a roll end can be moved, sent back with an email when collected, and deleted only with the management code',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rollmenu-')),st=open(dir),mails=[];let t=Date.parse('2026-12-12T14:00:00Z');
 const manage=require('../lib/management-code').make({st,now:()=>t});
 st.setDoc(docPath('settings/supplierContacts'),{rows:{a:{name:'Cormar',email:'orders@cormar.example'},b:{name:'Nobody Ltd',email:''}}});
 const api=make({st,shop:{},now:()=>t,broadcast:()=>{},manage,mailer:{ready:true,send:async m=>{mails.push(m);return {ref:'M1'};}}}),shopU={role:'shop',name:'Libby',id:'s'},owner={role:'owner',name:'David',id:'o'};
 try{
  const a=api.createPiece(shopU,{key:'piece-aaaa-0001',name:'Sirius',colour:'Cream',length:5,width:4,rrp:380,price:200}),b=api.createPiece(shopU,{key:'piece-aaaa-0002',name:'Apollo',colour:'Dove',length:2,width:4,rrp:200,price:90});
  /* move */
  assert.throws(()=>api.moveTo(shopU,{code:a.code,bay:''}),e=>/Say where/.test(e.message));
  assert.equal(api.moveTo(shopU,{code:a.code,bay:'Shop floor'}).bay,'Shop floor');assert.equal(api.find(shopU,a.code)[0].status,'stock');
  /* send back: a supplier with an email, a fault, refund or replacement; it leaves the stock list for selling */
  assert.throws(()=>api.sendBack(shopU,{code:b.code,supplier:'Nobody Ltd',fault:'Backing split'}),e=>/no email address/.test(e.message));
  assert.throws(()=>api.sendBack(shopU,{code:b.code,supplier:'Cormar',fault:''}),e=>/what is wrong/i.test(e.message));
  const back=api.sendBack(shopU,{code:b.code,supplier:'cormar',fault:'Backing split along one edge',want:'replacement'});assert.equal(back.status,'returning');assert.equal(back.back.supplier,'Cormar');
  assert.deepEqual(api.find(shopU,'',true).map(r=>r.code),[a.code]);assert.throws(()=>api.moveTo(shopU,{code:b.code,bay:'A1'}),e=>/not in shop stock/.test(e.message));
  /* collected: the email is shown first, then goes only when sent, with any change to the wording */
  const draft=api.collectedEmail(shopU,b.code);assert.equal(draft.to,'orders@cormar.example');assert.match(draft.subject,/Faulty roll end collected: Apollo, Dove \(our ref RE-000002\)/);assert.match(draft.body,/Backing split along one edge/);assert.match(draft.body,/arrange a replacement/);
  assert.equal(mails.length,0);const done=await api.collected(shopU,{code:b.code,body:draft.body+'\nPS thanks'});assert.equal(done.status,'returned');assert.equal(mails.length,1);assert.equal(mails[0].to,'orders@cormar.example');assert.match(mails[0].text,/PS thanks/);
  assert.equal((await api.collected(shopU,{code:b.code})).duplicate,true);assert.equal(mails.length,1,'not sent twice');
  /* delete: no code set, then the wrong code, then the right one */
  assert.throws(()=>api.deletePiece(shopU,{code:a.code,pin:'123456'}),e=>/No management code has been set/.test(e.message));
  assert.throws(()=>manage.set(shopU,{code:'482915'}),e=>e.status===403);assert.throws(()=>manage.set(owner,{code:'12345'}),e=>/six numbers/.test(e.message));assert.throws(()=>manage.set(owner,{code:'111111'}),e=>/harder to guess/.test(e.message));
  manage.set(owner,{code:'482915'});assert.equal(JSON.stringify(st.getDoc('settings/main').data||{}).includes('482915'),false);
  assert.throws(()=>api.deletePiece(shopU,{code:a.code,pin:'482914'}),e=>/not right/.test(e.message));assert.equal(api.find(shopU,a.code).length,1);
  assert.deepEqual(api.deletePiece(shopU,{code:a.code,pin:'482915'}),{deleted:a.code});assert.equal(api.find(shopU,a.code).length,0);
  /* five wrong tries lock it */
  for(let i=0;i<4;i++)assert.throws(()=>api.deletePiece(shopU,{code:b.code,pin:'000001'}),e=>/not right/.test(e.message));
  assert.throws(()=>api.deletePiece(shopU,{code:b.code,pin:'000001'}),e=>/locked for 15 minutes/.test(e.message));assert.throws(()=>api.deletePiece(shopU,{code:b.code,pin:'482915'}),e=>/locked until/.test(e.message));
  t+=16*60000;assert.deepEqual(api.deletePiece(shopU,{code:b.code,pin:'482915'}),{deleted:b.code});
 }finally{st.close();fs.rmSync(dir,{recursive:true,force:true});}
});
