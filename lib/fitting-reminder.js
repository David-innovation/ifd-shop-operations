'use strict';
const {esc}=require('./quote-email');
function day(t){return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));}
function trial(j){return j.test===true&&/^ZZ-REMINDER-OWNER-/.test(j.id||'')&&j.reminderTrial===true&&j.total===0&&Object.keys(j.lines||{}).length===0&&String(j.customer?.email||'').toLowerCase()==='david@innovationflooringdirect.com';}
function eligible(j,now){return j.status==='open'&&j.type==='Fitting'&&j.diary===true&&(!require('./fitter-performance').testJob(j)||trial(j))&&j.date===new Date(Date.parse(day(now)+'T12:00:00Z')+3*86400000).toISOString().slice(0,10);}
function text(j,notes=[]){const date=new Date(j.date+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'Europe/London',weekday:'long',day:'numeric',month:'long',year:'numeric'});return 'Hello '+(j.customer?.name||'there')+',\n\nYour new floor is nearly here! Thank you again for choosing Innovation Flooring Direct.\n\nYour fitting is booked for '+date+'.\nReference: '+(j.ref||j.id)+'\n\nYour arrival time\nYour fitter will send you a text with your arrival time slot by 12 noon the day before your fitting.\n\nIf plans change\nEvery home and job is different, and occasionally work takes longer than expected. If your fitting arrangements or arrival time change, we will send you a message with the updated details. Thank you for your understanding.\n\nGetting ready\nPlease check your booking confirmation and make sure the rooms are ready, following the arrangements agreed for furniture, uplifting and disposing of old flooring. Unless moving furniture or uplifting old flooring has already been agreed with the shop, these services are not included. If the fitter needs to carry out this extra work, there will be an additional charge for the extra time involved. The fitter will confirm the charge with you before starting any extra work. Please contact the shop before your fitting day if you need to arrange these services. If you have any questions or your plans have changed, please contact our shop team.\n\n'+notes.map(n=>n.title+'\n'+n.text+'\n\n').join('')+'We look forward to helping you enjoy your new floor.\nInnovation Flooring Direct\n0141 952 5200\nsales@innovationflooringdirect.com\n2 South Elgin Place, Clydebank G81 1XP';}
function dateOf(text){const m=String(text).match(/(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/);if(!m)return '';const mo=['January','February','March','April','May','June','July','August','September','October','November','December'].indexOf(m[2])+1;return m[3]+'-'+String(mo).padStart(2,'0')+'-'+String(m[1]).padStart(2,'0');}
function html(body,options={}){
 const B=require('./email-brand'),paras=String(body||'').split(/\n\n+/).map(x=>x.trim()).filter(Boolean);
 const greeting=paras[0]&&/^(Hello|Hi)\b/.test(paras[0])?paras.shift():'';
 const signAt=paras.findIndex(x=>/^We look forward/.test(x)),sign=signAt<0?'':paras.splice(signAt).join('\n').split('\n')[0];
 const isHead=x=>{const first=x.split('\n')[0];return x.includes('\n')&&first.length<40&&!/[.!?:]$/.test(first);};
 const intro=[],sections=[];paras.forEach(x=>{if(isHead(x)){const [h,...rest]=x.split('\n');sections.push([h,rest.join(' ')]);}else intro.push(x);});
 const ref=(String(body).match(/Reference:\s*([^\n]+)/)||[])[1]||'',arrival=(sections.find(s=>/arrival time/i.test(s[0]))||[])[1]||'',date=dateOf(body);
 const estimator=/ESTIMATOR/i.test(options.label||'');
 const introText=intro.map(x=>x.split('\n').filter(l=>!/^Reference:/.test(l)).join(' ')).filter(Boolean);
 return B.open({title:(estimator?'Your estimator visit':'Your fitting')+' | Innovation Flooring Direct',preheader:estimator?'A reminder about your estimator visit.':'Your fitting is coming up. Here is what to expect.'})
  +B.tracker(estimator?0:3)
  +B.headline(B.esc(options.title||'Your fitting is coming up'),{label:options.label||'YOUR FITTING IS COMING UP'})
  +B.row((greeting?B.p(greeting,{size:16}):'')+introText.map(t=>B.p(t,{size:16})).join(''),'16px 24px 0')
  +(date||ref?B.dateBox(date,[[estimator?'Your visit':'Your fitting',estimator?'Estimator visit':'Fitting day'],['Arrival time',arrival?arrival.replace(/\.$/,''):''],['Reference',ref]]):'')
  +B.row(sections.filter(s=>!/arrival time/i.test(s[0])).map(([h,t])=>B.h2(h,26)+B.p(t)).join('')+(sign?B.p(sign,{size:16}):'')+B.button('Call the shop','tel:01419525200',{style:'outline',top:20}),'4px 24px 28px')
  +B.footer();
}
module.exports={day,eligible,text,html,dateOf};
