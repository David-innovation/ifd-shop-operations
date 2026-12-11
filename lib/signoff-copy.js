'use strict';
/* The customer's own copy of what they signed. A private link goes to the customer's phone and email the moment the
   sign-off is saved: the items they answered, the name given, the time, and the signature. If someone else signed in
   their name, this is how they find out. The link is long and random, and only its fingerprint is kept here. */
const crypto=require('node:crypto'),{docPath}=require('./store'),{esc}=require('./quote-email');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const SHOP='0141 952 5200';
const when=at=>{const d=new Date(at);if(!Number.isFinite(d.getTime()))return '';const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true}).formatToParts(d).map(x=>[x.type,x.value]));return p.hour+':'+p.minute+String(p.dayPeriod||'').replace(/\s|\./g,'').toLowerCase()+' on '+p.weekday+' '+p.day+' '+p.month+' '+p.year;};
/* what the customer said about each item on the list */
function answers(r){
 const yes=new Set(r.confirmed||[]),no=new Set(r.failed||[]);
 return (r.checklist||[]).map(c=>({label:c.label,note:c.note||'',answer:no.has(c.id)?'no':yes.has(c.id)?(c.state==='na'?'agreed':'yes'):c.state==='done'?'fitter-done':c.state==='na'?'fitter-na':'open'}));
}
function make({st,now,baseUrl}){
 const fail=(status,message)=>{throw {status,code:'signed_copy',message};};
 function issue(jobId,event){
  const j=st.getDoc('jobs/'+jobId).data,r=j?.customerSignoffs?.[event];
  if(!r?.signed)fail(409,'A copy is available once the customer has signed.');
  const token=crypto.randomBytes(32).toString('base64url');
  st.setDoc(docPath('signoffCopies/'+hash(token)),{jobId,event,expires:now()+730*86400000});
  return String(baseUrl||'').replace(/\/$/,'')+'/signed-copy/'+token;
 }
 function read(token){
  if(!/^[A-Za-z0-9_-]{43}$/.test(String(token||'')))fail(404,'This link is not available. Please call the shop on '+SHOP+'.');
  const link=st.getDoc('signoffCopies/'+hash(token)).data,j=link&&st.getDoc('jobs/'+link.jobId).data,r=j?.customerSignoffs?.[link.event];
  if(!r?.signed)fail(404,'This link is not available. Please call the shop on '+SHOP+'.');
  if(link.expires<now())fail(410,'This link has expired. Please call the shop on '+SHOP+' for a copy.');
  return {j,r};
 }
 function page(token){
  const {j,r}=read(token),done=r.outcome==='clear',list=answers(r);
  const mark={yes:['You confirmed: done','ok'],agreed:['You agreed this does not apply','ok'],no:['You said: not done','bad'],'fitter-done':['Fitter says: done','ok'],'fitter-na':['Fitter says this does not apply','ok'],open:['Not done yet','bad']};
  const rows=list.map(x=>'<li><span>'+esc(x.label)+(x.note&&/agreed|fitter-na/.test(x.answer)?'<small>'+esc(x.note)+'</small>':'')+'</span><b class="'+mark[x.answer][1]+'">'+mark[x.answer][0]+'</b></li>').join('');
  const sig='<svg viewBox="0 0 900 420" role="img" aria-label="The signature given">'+(r.strokes||[]).map(s=>'<polyline fill="none" stroke="#171717" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" points="'+s.map(p=>Math.round(p[0]*900)+','+Math.round(p[1]*420)).join(' ')+'"/>').join('')+'</svg>';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Your signed copy | Innovation Flooring Direct</title><style>'
   +'body{margin:0;background:#f4f4f5;color:#171717;font:17px/1.55 system-ui,-apple-system,Segoe UI,Arial,sans-serif}header{background:#111114;color:#fff;padding:22px 24px;border-top:4px solid #da181c}header b{display:block;font-size:24px;letter-spacing:1px}header span{font-size:11px;letter-spacing:4px}main{max-width:640px;margin:auto;padding:24px;background:#fff;min-height:70vh}h1{font-size:28px;line-height:1.2;margin:8px 0 4px}h2{font-size:19px;margin:28px 0 8px}p{margin:0 0 12px}.meta{border:2px solid #111114;padding:14px 16px;margin:18px 0}.meta div{margin:4px 0}.said{border-left:4px solid #111114;background:#f4f4f5;padding:12px 14px}ul{list-style:none;margin:0;padding:0}li{border-top:1px solid #e2e2e6;padding:12px 0}li span{display:block;font-weight:600}li small{display:block;font-weight:400;color:#555}.ok{color:#17663a}.bad{color:#b81830}.warn{border:2px solid #b81830;background:#fdeef0;border-radius:10px;padding:14px 16px;margin:18px 0}.warn strong{display:block;color:#b81830;font-size:20px;margin-bottom:6px}svg{display:block;width:100%;max-width:520px;height:auto;border:1px solid #c9c9cf;border-radius:8px;background:#fff}.check{border:2px solid #da181c;border-radius:10px;padding:14px 16px;margin:26px 0 8px}.check a{color:#b81830;font-weight:700}footer{max-width:640px;margin:auto;padding:18px 24px 40px;color:#555;font-size:14px}'
   +'</style></head><body><header><b>INNOVATION</b><span>FLOORING DIRECT</span></header><main>'
   +'<p style="color:#da181c;font-weight:700;letter-spacing:1px;font-size:12px;margin:0">YOUR COPY · '+esc(j.ref||'')+'</p><h1>'+(done?'Your fitting was signed off as finished.':'Your fitting was recorded as not finished.')+'</h1>'
   +'<div class="meta"><div><b>Signed:</b> '+esc(when(r.at))+'</div><div><b>Name given:</b> '+esc(r.name||'')+'</div>'+(r.fitter?'<div><b>Fitter:</b> '+esc(r.fitter)+'</div>':'')+'</div>'
   +(done?'':'<div class="warn"><strong>Do not pay the fitter.</strong>'+(r.note?'<p>'+esc(r.note)+'</p>':'')+'<p>Under no circumstances pay the fitting charge until the fitter has been back and the job is 100% complete.</p></div>')
   +'<h2>What was agreed</h2><p class="said">'+esc(r.statement||'')+'</p>'
   +(rows?'<h2>The checklist</h2><ul>'+rows+'</ul>':'')
   +'<h2>The signature</h2>'+sig
   +'<div class="check"><b>Did you check and sign this yourself?</b><p style="margin:6px 0 0">If you did not, or anything here is wrong, call the shop on <a href="tel:01419525200">'+SHOP+'</a> and quote '+esc(j.ref||'your job')+'.</p></div>'
   +'</main><footer>Innovation Flooring Direct, 2 South Elgin Place, Clydebank G81 1XP. This record does not affect your statutory rights.</footer></body></html>';
 }
 return {issue,page};
}
module.exports={make,when,answers};
