'use strict';
/* Every moved booking tells the customer its new day, by itself: an email where there is an address and a text where
   there is a mobile. It does not matter who moved it or from which screen. A move is told once, only while it is still
   the booking's current day, and never for a day already past.

   Three moves already tell the customer in their own way, and are not told twice:
   - a fitting rescheduled from the diary or a fitter's page (text and email at the time);
   - a visit an estimator moved from their own page (text at the time; the email is added here);
   - a measure moved in the shop gets the full "Your measure has moved" email (measure-booked); the text is added here;
   - a fitting already in the diary gets its job confirmation again with the new day; the text is added here. */
const crypto=require('node:crypto'),B=require('./email-brand'),{day,dateOf}=require('./fitting-reminder'),{greet}=require('./measure-booked');
const prefix='moved:',textPrefix='moved-text:',WINDOW=6*3600000,OWNER_TEST='david@innovationflooringdirect.com',PHONE='0141 952 5200';
const isDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||'');
/* what the customer calls it */
const WORD={'Measure':'measure','Measure and subfloor inspection':'measure','Measure / size check':'measure','Subfloor inspection':'floor inspection','Runner template visit':'stair runner template visit','Gripfill visit':'preparation visit','Fitting':'fitting','Delivery':'delivery','Collection':'collection','Return visit':'return visit','Floor preparation':'floor preparation visit','Visit':'visit'};
const word=m=>WORD[m.what]||'booking';
const window=s=>/\d\s*(am|pm)/i.test(String(s||''))?String(s):'';   /* a real arrival window, not just AM or PM */
const hash=s=>crypto.createHash('sha256').update(String(s)).digest('hex').slice(0,24);
const rev=m=>prefix+hash(m.k+'|'+m.to),textRev=m=>textPrefix+hash(m.k+'|'+m.to);
/* the moves the customer is owed word of, and by which way */
function due(L,j,now){
 if(!j||j.status!=='open')return [];
 const test=require('./fitter-performance').testJob(j)&&String(j.customer?.email||'').trim().toLowerCase()!==OWNER_TEST,today=day(now),out=[];
 if(test)return out;   /* practice jobs only ever reach the owner's own test address */
 for(const m of L.movesOf(j)){
  if(m.kind!=='move'||!isDate(m.to)||m.from===m.to||m.to<today||m.source==='fitting')continue;
  const at=Date.parse(m.at||'');if(!Number.isFinite(at)||now-at<-60000||now-at>WINDOW)continue;
  const v=m.visitId?j.pre?.[m.visitId]:null;
  if(m.visitId?!(v&&v.status==='booked'&&v.date===m.to):j.date!==m.to)continue;   /* moved again since: only the newest day is told */
  if(m.visitId&&j.travelReview?.state==='pending')continue;
  const measureEmail=!!(v&&['measure','both'].includes(v.kind)&&v.movedAt&&m.source==='shop');
  const sheetEmail=!m.visitId&&j.type==='Fitting'&&j.diary===true&&j.fittingSheetRequired===true;
  out.push({m,email:!!m.short||!measureEmail&&!sheetEmail,text:m.source!=='estimator'});   /* a short job's apology always goes by email */
 }
 return out;
}
const long=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'Europe/London',weekday:'long',day:'numeric',month:'long',year:'numeric'});
const short=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short'});
/* a job that came up short on materials and is booked back: an apology with the new day, never the reason, never a time
   (David's wording, 12 Dec 2026). The fitter gives the time as usual. */
function subject(j,m){return (m.short?'Finishing your floor':'Your '+word(m)+' has moved')+' · '+(j.ref||j.id||'');}
function shortText(j,m,now){const back=dayOf(m.from)===day(now||Date.now())?'today':'on '+long(m.from).replace(/ \d{4}$/,'');
 return 'Hello '+(greet(j.customer?.name)||'there')+',\n\nI\'m sorry we weren\'t able to finish your floor '+back+', as more materials were needed. We\'ve treated it as a priority: the materials are sorted and your fitter is booked to come back on '+long(m.to)+' to finish off. They\'ll let you know the time.\nReference: '+(j.ref||j.id||'')
  +'\n\nIf the day does not suit\nCall the shop on '+PHONE+' and we will find you another day.'
  +'\n\nThank you for your patience.\nInnovation Flooring Direct\n'+PHONE+'\nsales@innovationflooringdirect.com\n2 South Elgin Place, Clydebank G81 1XP';}
const dayOf=d=>isDate(d)?d:'';
function text(j,m,now){
 if(m.short)return shortText(j,m,now);
 const w=word(m),slot=window(m.toSlot),visit=!!m.visitId||/visit|preparation/i.test(m.what||'');
 const arrival=slot?'Your arrival time\nWe will arrive between '+slot.replace(/\s*-\s*/,' and ')+'.'
  :w==='delivery'?'':w==='collection'?'':'Your arrival time\n'+(w==='measure'?'Your estimator will text you an arrival time slot by 12 noon the day before your visit.':visit?'You will be sent an arrival time slot before the visit.':'Your fitter will text you an arrival time slot before the visit.');
 return 'Hello '+(j.customer?.name||'there')+',\n\nYour '+w+' has been moved. It is now booked for '+long(m.to)+'.\nReference: '+(j.ref||j.id||'')
  +(arrival?'\n\n'+arrival:'')
  +'\n\nIf the day does not suit\nCall the shop on '+PHONE+' and we will find you another day.'
  +'\n\nThank you for your patience.\nInnovation Flooring Direct\n'+PHONE+'\nsales@innovationflooringdirect.com\n2 South Elgin Place, Clydebank G81 1XP';
}
function sms(j,m){const who=greet(j.customer?.name),slot=window(m.toSlot);
 if(m.short)return 'Hi'+(who?' '+who:'')+', sorry we couldn\'t finish your floor. Your fitter is booked back on '+short(m.to)+' to finish off and will let you know the time. Any questions, call '+PHONE+'. Innovation Flooring Direct';
 return 'Hi'+(who?' '+who:'')+', your '+word(m)+' has moved to '+short(m.to)+(slot?', '+slot:'')+'. If the new day does not suit, call '+PHONE+'. Innovation Flooring Direct';}
function html(body){
 const paras=String(body||'').split(/\n\n+/).map(x=>x.trim()).filter(Boolean);
 const greeting=paras[0]&&/^(Hello|Hi)\b/.test(paras[0])?paras.shift():'';
 const signAt=paras.findIndex(x=>/^Thank you for your patience/.test(x)),sign=signAt<0?'':paras.splice(signAt).join('\n').split('\n')[0];
 const isHead=x=>{const first=x.split('\n')[0];return x.includes('\n')&&first.length<40&&!/[.!?:]$/.test(first);};
 const intro=[],sections=[];paras.forEach(x=>{if(isHead(x)){const [h,...rest]=x.split('\n');sections.push([h,rest.join(' ')]);}else intro.push(x);});
 const ref=(String(body).match(/Reference:\s*([^\n]+)/)||[])[1]||'',date=dateOf(body),back=/more materials were needed/.test(String(body)),what=back?'return visit':(String(body).match(/Your ([a-z ]+) has been moved/)||[])[1]||'booking',head=back?'We will be back to finish your floor':'Your '+what+' has moved';
 const introText=intro.map(x=>x.split('\n').filter(l=>!/^Reference:/.test(l)).join(' ')).filter(Boolean);
 return B.open({title:head+' | Innovation Flooring Direct',preheader:head+'. Here is the new day.'})
  +B.headline(B.esc(head),{label:'YOUR BOOKING'})
  +B.row((greeting?B.p(greeting,{size:16}):'')+introText.map(t=>B.p(t,{size:16})).join(''),'16px 24px 0')
  +(date||ref?B.dateBox(date,[['Now booked for',what.charAt(0).toUpperCase()+what.slice(1)],['Reference',ref]]):'')
  +B.row(sections.map(([h,t])=>B.h2(h,26)+B.p(t)).join('')+(sign?B.p(sign,{size:16}):'')+B.button('Call the shop','tel:01419525200',{style:'outline',top:20}),'4px 24px 28px')
  +B.footer();
}
module.exports={prefix,textPrefix,due,rev,textRev,subject,text,sms,html,word,WINDOW};
