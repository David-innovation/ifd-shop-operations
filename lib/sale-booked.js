'use strict';
/* The customer's "your order is booked in" email. It goes the moment the shop saves that the customer said yes, once per
   sale, with a wee text telling them to look for it. It says what they bought into, the day if there is one, and what
   happens next. No sizes, no plans, no stock or supplier detail. */
const crypto=require('node:crypto'),{day}=require('./fitting-reminder');
const prefix='sale-booked:',textPrefix='sale-booked-text:',WINDOW=6*3600000,OWNER_TEST='david@innovationflooringdirect.com';
const isDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||''),money=n=>'£'+(Math.round((Number(n)||0)*100)/100).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
const longDay=iso=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'Europe/London',weekday:'long',day:'numeric',month:'long',year:'numeric'});
const shortDay=iso=>new Date(iso+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short'});
const TYPES=['Fitting','Delivery','Collection'];
/* due: an open job the shop has just marked as accepted. An old sale is never emailed late, a practice run of the system
   is never emailed at all, and a practice job only ever emails the owner's own test address. */
function eligible(j,now){
 const a=j&&j.accepted;if(!j||j.status!=='open'||!a||!a.at||a.practice||!TYPES.includes(j.type))return false;
 if(require('./fitter-performance').testJob(j)&&String(j.customer?.email||'').trim().toLowerCase()!==OWNER_TEST)return false;
 const at=Date.parse(a.at);return Number.isFinite(at)&&now-at>=-60000&&now-at<=WINDOW;
}
function rev(j){return prefix+crypto.createHash('sha256').update(String(j.accepted.at)+'|'+String(j.accepted.q||'')).digest('hex').slice(0,24);}
function textRev(j){return textPrefix+rev(j).slice(prefix.length);}
/* the day the customer is told: only a day that is really set, and never one already past */
function dayOf(j,now){return j.type!=='Collection'&&isDate(j.date)&&j.date>=day(now)?j.date:'';}
function text(j,now){
 const total=Number(j.total)||0,fitter=j.type==='Fitting'?Math.min(Number(j.fitterDue)||0,total):0,date=dayOf(j,now),out=[];
 out.push('Hello '+(j.customer?.name||'there')+',');
 out.push('Thank you for your order with Innovation Flooring Direct. It is booked in.\nReference: '+(j.ref||j.id));
 if(j.type==='Fitting')out.push('Your fitting\n'+(date?'Your fitting is booked for '+longDay(date)+'. Your fitter will text you an arrival time before the day.':'We will be in touch to book your fitting day as soon as your flooring has its arrival date.'));
 else if(j.type==='Delivery')out.push('Your delivery\n'+(date?'Your delivery is booked for '+longDay(date)+'.':'We will be in touch to arrange your delivery day as soon as your flooring has its arrival date.'));
 else out.push('Collecting your order\nWe will let you know as soon as your order is ready to collect from the shop at 2 South Elgin Place, Clydebank G81 1XP.');
 if(total>0)out.push('Your order total\n'+money(total)+(fitter>0?'. '+money(fitter)+' of this is the fitting, paid to your fitter when the job is finished.':'.'));
 out.push('Any questions\nCall the shop on 0141 952 5200 and give your reference.');
 out.push('Thank you for your business.\nInnovation Flooring Direct\n0141 952 5200\nsales@innovationflooringdirect.com\n2 South Elgin Place, Clydebank G81 1XP');
 return out.join('\n\n');
}
/* the wee text that goes with it, so the email is not left sitting in a junk folder */
function sms(j,now){const who=require('./measure-booked').greet(j.customer?.name),date=dayOf(j,now);
 const what=j.type==='Fitting'&&date?' Fitting '+shortDay(date)+'.':j.type==='Delivery'&&date?' Delivery '+shortDay(date)+'.':'';
 const full='Hi'+(who?' '+who:'')+', your order is booked in.'+what+' We have emailed the details. Please check your inbox and junk folder. Innovation Flooring Direct';
 return full.length<=160?full:'Hi, your order is booked in.'+what+' We have emailed the details. Please check your inbox and junk folder. Innovation Flooring Direct';}
function html(body){
 const B=require('./email-brand'),PAY='Please check your fitting before paying',cut=String(body||'').indexOf('\n\n'+PAY+'\n\n');
 const main=cut<0?String(body||''):String(body).slice(0,cut),pay=cut<0?[]:String(body).slice(cut+PAY.length+4).split(/\n\n+/).map(x=>x.trim()).filter(Boolean);
 const paras=main.split(/\n\n+/).map(x=>x.trim()).filter(Boolean),greeting=paras[0]&&/^(Hello|Hi)\b/.test(paras[0])?paras.shift():'';
 const signAt=paras.findIndex(x=>/^Thank you for your business/.test(x)),sign=signAt<0?'':paras.splice(signAt).join('\n').split('\n')[0];
 const isHead=x=>{const first=x.split('\n')[0];return x.includes('\n')&&first.length<40&&!/[.!?:]$/.test(first);};
 const intro=[],sections=[];paras.forEach(x=>{if(isHead(x)){const [h,...rest]=x.split('\n');sections.push([h,rest.join(' ')]);}else intro.push(x);});
 const ref=(main.match(/Reference:\s*([^\n]+)/)||[])[1]||'',date=require('./fitting-reminder').dateOf(main);
 const kind=sections.some(s=>/fitting/i.test(s[0]))?'Fitting':sections.some(s=>/delivery/i.test(s[0]))?'Delivery':'Collection';
 const introText=intro.map(x=>x.split('\n').filter(l=>!/^Reference:/.test(l)).join(' ')).filter(Boolean);
 return B.open({title:'Your order is booked in | Innovation Flooring Direct',preheader:'Your order is booked in. Here is what happens next.'})
  +B.tracker(2)
  +B.headline(B.esc('Your order is booked in'),{label:'YOUR ORDER'})
  +B.row((greeting?B.p(greeting,{size:16}):'')+introText.map(t=>B.p(t,{size:16})).join(''),'16px 24px 0')
  +B.dateBox(date,[['Your order',kind],date?null:['Your day',kind==='Collection'?'':'We will be in touch'],['Reference',ref]])
  +B.row(sections.map(([h,t])=>B.h2(h,26)+B.p(t)).join('')+(sign?B.p(sign,{size:16}):'')+B.button('Call the shop','tel:01419525200',{style:'outline',top:20}),'4px 24px 28px')
  +(pay.length?B.smallPrint(PAY,pay):'')
  +B.footer();
}
module.exports={prefix,textPrefix,eligible,rev,textRev,dayOf,text,sms,html,WINDOW};
