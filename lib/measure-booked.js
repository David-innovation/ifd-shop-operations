'use strict';
/* The customer's "your measure is booked" email. It goes the moment the measure is put in the diary, once per visit.
   The day-before reminder and the estimator's time-slot text carry on as before. */
const crypto=require('node:crypto'),{day,dateOf}=require('./fitting-reminder');
const prefix='measure-booked:',textPrefix='measure-booked-text:',WINDOW=6*3600000,OWNER_TEST='david@innovationflooringdirect.com';
const isDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||'');
function visits(j){return Object.entries(j.pre||{}).filter(([,v])=>['measure','both'].includes(v.kind)&&v.status==='booked'&&isDate(v.date));}
/* due: an open job with a measure whose day is set, booked in the last few hours and not already past. A booking waiting on
   the owner's travel approval has no measure yet. Practice jobs only ever email the owner's own test address. */
function eligible(j,visitId,now){
 const v=j.pre?.[visitId];if(j.status!=='open'||!v||!['measure','both'].includes(v.kind)||v.status!=='booked'||!isDate(v.date)||j.travelReview?.state==='pending')return false;
 if(require('./fitter-performance').testJob(j)&&String(j.customer?.email||'').trim().toLowerCase()!==OWNER_TEST)return false;
 const at=Date.parse(v.movedAt||v.arrangedAt||v.at||'');return Number.isFinite(at)&&now-at>=-60000&&now-at<=WINDOW&&v.date>=day(now);
}
/* one email for the booking, and one more each time the visit is moved to a new day */
function rev(visitId,v){return prefix+crypto.createHash('sha256').update(String(visitId)+(v&&v.movedAt?'|moved|'+v.date:'')).digest('hex').slice(0,24);}
const moved=v=>!!(v&&v.movedAt);
function text(j,visitId){const v=j.pre[visitId],date=new Date(v.date+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'Europe/London',weekday:'long',day:'numeric',month:'long',year:'numeric'});
 return 'Hello '+(j.customer?.name||'there')+',\n\n'+(moved(v)?'Your measure has been moved. It is now booked for '+date+'.':'Thank you for choosing Innovation Flooring Direct. Your measure is booked for '+date+'.')+'\nReference: '+(j.ref||j.id)
  +'\n\nYour arrival time\nYour estimator will text you an arrival time slot by 12 noon the day before your visit.'
  +'\n\nAt the visit\nAccurate measuring is what keeps your price down. Our estimator will measure every area, and our state-of-the-art planning system then works your job out to the last 10cm. You pay only for the flooring your home needs, which saves our customers hundreds of pounds. All product advice is given in our showroom, so the visit itself is for measuring only. Please make sure someone is in to let us in and that we can get to the rooms being measured.'
  +'\n\nIf the day does not suit\nCall the shop on 0141 952 5200 and we will find you another day.'
  +'\n\nWe look forward to seeing you.\nInnovation Flooring Direct\n0141 952 5200\nsales@innovationflooringdirect.com\n2 South Elgin Place, Clydebank G81 1XP';
}
/* the wee text that goes with it, so the email is not left sitting in a junk folder */
function greet(name){const words=String(name||'').trim().split(/\s+/).map(w=>w.replace(/[^A-Za-z'-]/g,'')).filter(Boolean);if(!words.length)return '';
 const title=/^(mr|mrs|ms|miss|dr)$/i.test(words[0])?words[0][0].toUpperCase()+words[0].slice(1).toLowerCase():'';
 const out=title?(words.length>1?title+' '+words[words.length-1]:''):words[0];return out.length>18?'':out;}   /* a very long name is left off, not cut short, so it stays one text */
function textRev(visitId,v){return textPrefix+rev(visitId,v).slice(prefix.length);}
function sms(j,visitId){const v=j.pre[visitId],who=greet(j.customer?.name),date=new Date(v.date+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short'});
 return 'Hi'+(who?' '+who:'')+', your measure is booked for '+date+'. We have emailed the details. Please check your inbox and junk folder. Innovation Flooring Direct';}
function html(body){
 const B=require('./email-brand'),paras=String(body||'').split(/\n\n+/).map(x=>x.trim()).filter(Boolean);
 const greeting=paras[0]&&/^(Hello|Hi)\b/.test(paras[0])?paras.shift():'';
 const signAt=paras.findIndex(x=>/^We look forward/.test(x)),sign=signAt<0?'':paras.splice(signAt).join('\n').split('\n')[0];
 const isHead=x=>{const first=x.split('\n')[0];return x.includes('\n')&&first.length<40&&!/[.!?:]$/.test(first);};
 const intro=[],sections=[];paras.forEach(x=>{if(isHead(x)){const [h,...rest]=x.split('\n');sections.push([h,rest.join(' ')]);}else intro.push(x);});
 const ref=(String(body).match(/Reference:\s*([^\n]+)/)||[])[1]||'',date=dateOf(body);
 const introText=intro.map(x=>x.split('\n').filter(l=>!/^Reference:/.test(l)).join(' ')).filter(Boolean);
 const hasMoved=/^Your measure has been moved\./.test(introText[0]||''),head=hasMoved?'Your measure has moved':'Your measure is booked';
 return B.open({title:head+' | Innovation Flooring Direct',preheader:hasMoved?'Your measure has moved. Here is the new day.':'Your measure is booked. Here is what happens next.'})
  +B.tracker(0)
  +B.headline(B.esc(head),{label:'YOUR MEASURE'})
  +B.row((greeting?B.p(greeting,{size:16}):'')+introText.map(t=>B.p(t,{size:16})).join(''),'16px 24px 0')
  +(date||ref?B.dateBox(date,[['Your visit','Measure'],['Arrival time','By text, the day before'],['Reference',ref]]):'')
  +B.row(sections.filter(s=>!/arrival time/i.test(s[0])).map(([h,t])=>B.h2(h,26)+B.p(t)).join('')+(sign?B.p(sign,{size:16}):'')+B.button('Call the shop','tel:01419525200',{style:'outline',top:20}),'4px 24px 28px')
  +B.footer();
}
module.exports={moved,prefix,textPrefix,visits,eligible,rev,textRev,text,sms,greet,html,WINDOW};
