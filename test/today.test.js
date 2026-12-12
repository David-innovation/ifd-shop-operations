'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../app/ifd-shop-operations.html'),'utf8');
/* The start screen: four big buttons, one Needs doing list, and a full list that keeps every section and its buttons. */
function screen(role,busy=18,tweak){
 class N{constructor(tag,p={},kids=[]){this.tag=tag;this.p=p;this.kids=kids.flat(Infinity).filter(Boolean);}replaceChildren(...kids){this.kids=kids.flat(Infinity).filter(Boolean);}querySelector(){return {scrollIntoView(){}};}}
 const h=(t,p,...kids)=>new N(t,p||{},kids),row=j=>h('row',{id:j.id||j.job?.id});
 const job=(id,extra={})=>({id,status:'open',customer:{name:id},...extra});
 const real=job('real'),moved=job('moved'),plain=job('plain'),hidden=job('test',{customer:{name:'ZZ TEST sample'}}),ready=job('ready',{stock:true}),visit=job('visit',{pre:[{kind:'measure',who:'Sam',status:'booked',date:'2026-11-11'}]}),many=Array.from({length:busy},(_,i)=>job('attention'+i));
 const S={ui:{},me:{role},tasks:Array.from({length:11},(_,i)=>({id:'task'+i})),inbox:{state:'ok'}},called=[],asked=[];
 const box={VIEWS:{},S,h,window:{ifdToday:{inbox:5}},textCreditCache:null,add:(n,k)=>n.kids.push(...k.flat(Infinity).filter(Boolean)),btn:(label,fn)=>h('button',{text:label,onclick:fn}),L:{salesperson:j=>({name:(j&&j.salesperson&&j.salesperson.name)||''}),todayISO:()=> '2026-11-11',fmtDay:x=>x,quoteWait:j=>({state:j.state}),checksOutstanding:()=>[],stockLines:j=>j.stock?[1]:[],allAllocated:()=>true,linesOf:()=>[1],preOf:j=>j.pre||[],toPrice:()=>false,quoted:()=>false,balanceOf:j=>j.id==='real'?10:0,PRE_KINDS:{measure:'Measure'},supplierRisk:()=>false,stockAlarm:()=>null,orderNeeded:()=>[],supplierMissing:()=>[],roomsOf:()=>[],warningsOf:()=>[],quoteOf:()=>null,quoteTotal:()=>0,money:n=>'£'+n,addDays:(d,n)=>d+'+'+n},travelApprovalPanel:()=>null,dayCtx:()=>({}),openToPrice:id=>called.push('price:'+id),openJobs:()=>[real,moved,plain,hidden,ready,visit,...many],jobsArr:()=>[real,moved,plain,hidden,ready,visit,...many],toPriceJobs:()=>[plain,hidden],quotedJobs:()=>[job('unsent',{state:'unsent'}),job('chase',{state:'ring'}),job('waiting',{state:'waiting'})],confirmJobs:()=>[real],failedMsgs:()=>[{job:real}],actNowJobs:()=>[],attentionJobs:()=>many,inboxList:()=>[{id:'web'}],toOrderJobs:()=>[real],onOrderJobs:()=>[real],cutAll:()=>[{job:real}],contactItems:states=>{asked.push(states);return [{job:real,date:'2026-11-12',who:'Sam',label:'Fitting'}];},banners:()=>[h('warning',{text:'Stock unverified'})],listOf:x=>x,refreshInbox(){},measureDialog(){called.push('measure');},saleDialog(){called.push('quote');},stockSearchPage(){called.push('stock');},findCustomerDialog(){called.push('find');},openSheet:id=>called.push(id),go:x=>called.push(x)};
 for(const key of ['priceRow','quotedRow','confirmRow','failedRow','actRow','inboxRow','jobRow','checkRow','orderRow','onOrderRow','cutRow','taskRow','ringRow'])box[key]=row;
 moved.fitterWork={events:{move1:{byRole:'fitter',byName:'Trial fitter',from:'2026-11-10',date:'2026-11-13',slot:'8-10am',reason:'Customer requested a change'}}};
 const source=html.slice(html.indexOf('function fitterMoves(){'),html.indexOf('/* Catalogue: Shopify remains'));
 if(tweak)tweak(box,S,called);
 vm.runInNewContext(source,box);const view=box.VIEWS.today();view.refresh();
 const root=view.nodes[0],walk=n=>[n,...(n.kids||[]).filter(x=>typeof x==='object').flatMap(walk)],find=fn=>walk(root).filter(fn);
 return {view,find,called,asked,has:id=>find(n=>n.p?.id===id).length>0,button:text=>find(n=>n.tag==='button'&&(typeof text==='string'?n.p.text===text:text.test(n.p.text||n.p['aria-label']||'')))[0],todoRow:name=>find(n=>n.p?.class==='dz-row'&&walk(n).some(k=>k.p?.text===name))[0]};
}
test('Start screen: four buttons, one short list, and a full list that keeps every queue',()=>{
 const s=screen('owner');
 assert.equal(s.view.nodes.length,1,'no stock search block above the board');
 const tiles=s.find(n=>n.p?.class?.startsWith('dz-tile '));assert.deepEqual(tiles.map(n=>n.kids[0].p.text),['New quote','Book a measure','Find stock','Find a customer']);
 tiles.forEach(n=>n.p.onclick());assert.deepEqual(s.called.splice(0),['quote','measure','stock','find']);
 assert.equal(s.find(n=>n.p?.class==='dz-row').length,6,'the short list shows six');assert.equal(s.has('workList'),false);
 assert.ok(s.find(n=>n.p?.text==='Needs doing · 24').length,'every job counted once');
 const quiet=screen('owner',2);quiet.todoRow('plain').p.onclick();assert.deepEqual(quiet.called.splice(0),['price:plain'],'a job to price opens its pricing');
 s.todoRow('attention0').p.onclick();assert.deepEqual(s.called.splice(0),['attention0'],'an ordinary row opens the job');
 quiet.todoRow('moved').p.onclick();assert.ok(quiet.has('workList')&&quiet.has('fitterMovesSec'),'a diary change opens the full list, where it can be marked reviewed');
 quiet.button('Close list').p.onclick();assert.equal(quiet.has('workList'),false);
 s.button(/^Show all 24$/).p.onclick();
 for(const id of ['priceSec','quotedSec','confirmSec','chaseSec','ringSec','waitingSec','inboxSec','readySec','orderSec','onOrderSec','cutSec','owedSec','tasksSec','attentionFailedSec','fitterMovesSec'])assert.ok(s.has(id),id);
 assert.equal(s.has('failedSec'),false,'failed messages are listed once');
 assert.ok(s.find(n=>n.p?.text==='Reason: Customer requested a change').length);
 assert.equal(s.find(n=>n.tag==='row'&&/^attention/.test(n.p.id)).length,18);assert.equal(s.find(n=>n.tag==='row'&&/^task/.test(n.p.id)).length,11);
 assert.equal(s.find(n=>n.tag==='row'&&n.p.id==='test').length,0,'test jobs stay out');
 s.button(/^New from website/).p.onclick();assert.ok(s.has('inboxSec'));assert.equal(s.has('tasksSec'),false,'the website row opens only its own list');
 s.button(/^Tasks due/).p.onclick();assert.ok(s.has('tasksSec'));assert.equal(s.has('inboxSec'),false);
 assert.ok(s.button(/^Shop inbox: 5$/),'the shop inbox is one quiet row');
 s.find(n=>n.tag==='input')[0].p.onchange({target:{checked:true}});s.button(/^Show all/).p.onclick();assert.ok(s.find(n=>n.tag==='row'&&n.p.id==='test').length,'the owner can bring test jobs in');
 assert.ok(s.find(n=>n.tag==='warning').length,'warnings still show');
});
test('Time slots are the fitter’s and the estimator’s: the shop is not asked, the owner sees the overdue ones',()=>{
 const owner=screen('owner');assert.equal(owner.asked[0].join(),'overdue');owner.button(/^Show all/).p.onclick();assert.ok(owner.has('ringSec'));
 assert.ok(owner.find(n=>/has not sent the customer a time slot$/.test(n.p?.text||'')).length);
 const shop=screen('shop');assert.equal(shop.asked.length,0,'nothing about arrival times is looked up for the shop');shop.button(/^Show all/).p.onclick();assert.equal(shop.has('ringSec'),false);
 assert.equal(shop.find(n=>n.tag==='input').length,0,'the owner’s strip is the owner’s');assert.equal(shop.find(n=>n.p?.class==='dz-owner').length,0);
});
test('all embedded scripts parse',()=>{for(const m of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g))new vm.Script(m[1]);});

test('Start screen: stock for customers’ jobs shows what is still to come, worst first, and what arrived with its bay',()=>{
 const R=require('../lib/rules').load(html),line=(extra)=>({l1:{n:1,title:'Oak laminate',unit:'packs',qty:8,hold:'supplier',state:'ordered',...extra}});
 const j=(id,name,lines,extra={})=>({id,ref:'M-'+id.toUpperCase(),status:'open',type:'Fitting',customer:{name},lines,...extra});
 const jobs=[j('soon','Mrs Soon',line({supplier:'Acme',due:'2026-11-13',deliveryId:'p2'})),j('late','Mr Late',line({supplier:'Acme',due:'2026-11-09',deliveryId:'p1'})),j('none','Ms Unordered',line({state:'todo'})),
  j('part','Mrs Part',line({supplier:'Acme',due:'2026-11-20',deliveryId:'p3',state:'part',rx:{r1:{qty:5,bay:'W4-01',put:true,at:'2026-11-10T09:00:00Z'}}})),j('done','Mr Done',line({state:'allocated',bay:'W4-02',hold:'reserved',rx:{r1:{qty:8,bay:'W4-02',put:true}}})),j('zz','ZZ TEST sample',line({})),
  j('unsent','Mr Unsent',line({supplier:'Acme',deliveryId:'p5',autoOrder:true})),j('nodate','Mrs Nodate',line({supplier:'Cormar',deliveryId:'p6'})),j('risk','Mrs Risk',line({supplier:'Acme',due:'2026-11-16',deliveryId:'p7'}),{date:'2026-11-13',diary:true})];
 const s=screen('shop',2,(box,S,called)=>{Object.assign(box.L,{supplierMissing:R.supplierMissing,supplyOf:R.supplyOf,validISO:R.validISO,fmtQty:R.fmtQty,dLines:R.dLines,dRecs:R.dRecs,dOutstanding:R.dOutstanding,isFinalBay:R.isFinalBay,addDays:R.addDays,stockAlarm:R.stockAlarm,orderNeeded:R.orderNeeded});
  const all=box.openJobs();box.openJobs=()=>[...all,...jobs];S.jobs=new Map(jobs.map(x=>[x.id,x]));box.whenText=x=>String(x).slice(0,10);box.openDelivery=id=>called.push('delivery:'+id);box.chip=(text,tone)=>box.h('chip',{text,tone});box.orderDialog=()=>{};
  const order=(id,jobId,extra)=>[id,{id,status:'open',supplier:'Acme',lines:{a1:{n:1,title:'Oak laminate',unit:'packs',qty:8,jobId,jobName:S.jobs.get(jobId).customer.name}},...extra}];
  S.deliveries=new Map([['p3',{id:'p3',status:'open',placedAt:'2026-11-05T09:00:00Z',lines:{a1:{n:1,title:'Oak laminate',unit:'packs',qty:8,jobId:'part',recs:{r1:{qty:5,bay:'W4-01',put:true,at:'2026-11-10T09:00:00Z',shop:'ok'}}},a2:{n:2,title:'Shop stock',unit:'packs',qty:9,jobId:'',recs:{r1:{qty:9,bay:'W4-03',at:'2026-11-10T09:00:00Z',shop:'ok'}}}}}],
   ['p4',{id:'p4',status:'closed',lines:{a1:{n:1,title:'Grey carpet',unit:'m',qty:120,jobId:'done',recs:{old:{qty:60,bay:'W8-01',put:true,at:'2026-10-01T09:00:00Z',shop:'ok'},gi:{qty:40,bay:'GOODS-IN',at:'2026-11-11T08:00:00Z',shop:'ok'},stuck:{qty:20,bay:'W8-01',put:true,at:'2026-11-11T09:00:00Z',shop:'pending'}}}}}],
   order('p5','unsent',{auto:true,at:'2026-11-11T07:00:00Z'}),order('p6','nodate',{supplier:'Cormar',placedAt:'2026-11-10T09:00:00Z'}),order('p7','risk',{supplierSend:{state:'sent'}})]);});
 const words=n=>typeof n==='string'?[n]:[n.p?.text,...(n.kids||[]).flatMap(words)].filter(Boolean),box=id=>s.find(n=>n.p?.id===id)[0],rows=id=>box(id).kids.filter(k=>k.p?.class==='dz-row').map(k=>words(k).slice(0,3).join(' | '));
 assert.ok(s.has('stockPanel'),'shop staff see it too');assert.equal(words(box('stockWaiting'))[0],'Still to come · 7');
 const first=box('stockWaiting').kids.filter(k=>k.p?.class==='dz-row').slice(0,5).map(k=>words(k).slice(0,3).join(' | '));
 assert.deepEqual(first,['Job at risk | Oak laminate | 8 packs still to come for Mrs Risk, M-RISK · Acme · the fitting is on Fri 13 Nov · due 2026-11-16','Not ordered | Oak laminate | 8 packs still to come for Ms Unordered, M-NONE','Send order | Oak laminate | 8 packs still to come for Mr Unsent, M-UNSENT · Acme','Late | Oak laminate | 8 packs still to come for Mr Late, M-LATE · Acme · was due 2026-11-09','No date yet | Oak laminate | 8 packs still to come for Mrs Nodate, M-NODATE · Cormar']);
 s.button(/^Show all 7 still to come$/).p.onclick();assert.deepEqual(rows('stockWaiting').slice(5),['Due 2026-11-13 | Oak laminate | 8 packs still to come for Mrs Soon, M-SOON · Acme','Due 2026-11-20 | Oak laminate | 3 packs still to come for Mrs Part, M-PART · Acme']);
 assert.equal(words(box('stockArrived'))[0],'Arrived in the last week · 3','older arrivals and shop stock stay out');
 assert.deepEqual(rows('stockArrived'),['Shop to finish | Grey carpet | 2.0 m for Mr Done, M-DONE · 2026-11-11 · stock figure not confirmed','GOODS-IN | Grey carpet | 4.0 m for Mr Done, M-DONE · 2026-11-11 · not put away yet','Bay W4-01 | Oak laminate | 5 packs for Mrs Part, M-PART · 2026-11-10']);
 box('stockWaiting').kids.filter(k=>k.p?.class==='dz-row')[3].p.onclick();box('stockWaiting').kids.filter(k=>k.p?.class==='dz-row')[2].p.onclick();box('stockArrived').kids.filter(k=>k.p?.class==='dz-row')[2].p.onclick();s.button('Open deliveries').p.onclick();assert.deepEqual(s.called.splice(0),['late','delivery:p5','delivery:p3','deliveries'],'an unsent order opens the order, ready to send');
 /* Needs doing leads with the job at risk, then the order nobody has sent */
 const todo=s.find(n=>n.p?.class==='dz-row'&&!walkUp(s,n)).slice(0,2).map(k=>words(k).slice(0,3).join(' | '));
 assert.deepEqual(todo,['Stock not in | Mrs Risk, M-RISK | The fitting is on Fri 13 Nov. Check with the supplier, the job may need moved','Send order | Order for Acme | 1 item for Mr Unsent. Not sent to the supplier yet · no email saved']);
 s.find(n=>n.p?.class==='dz-row'&&!walkUp(s,n))[1].p.onclick();assert.deepEqual(s.called.splice(0),['delivery:p5']);
 s.find(n=>n.p?.class==='dz-row'&&!walkUp(s,n))[0].p.onclick();assert.ok(s.has('stockAlarmSec'),'the alarm row opens the full list at its section');assert.ok(s.has('sendOrderSec'));
 const quiet=screen('shop',2);assert.equal(quiet.find(n=>n.p?.id==='stockWaiting').length,0,'with nothing to show, no empty lists');assert.ok(words(quiet.find(n=>n.p?.id==='stockPanel')[0]).includes('Nothing outstanding. Every job has its stock.'));
});
/* is this row inside the stock panel (rather than the Needs doing list)? */
function walkUp(s,n){const inside=(root)=>root===n||(root.kids||[]).some(k=>typeof k==='object'&&inside(k));return s.find(x=>x.p?.id==='stockPanel').some(inside);}
