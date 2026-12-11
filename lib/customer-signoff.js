'use strict';
const statement="I have gone through the checklist with my fitter and checked every item myself. I confirm that all agreed fitting work is finished, and I am happy to pay the agreed fitting charge. This confirmation does not affect my statutory rights.";
const issueStatement="The work is not finished, as recorded here. I will not pay the fitter until the fitter has been back and the job is 100% complete. Signing does not waive my statutory rights or cover defects that are not apparent today.";
const noPay="Do not pay the fitter. Under no circumstances pay the fitting charge until the fitter has been back and the job is 100% complete.";
const paymentNotice="Please check your fitting before paying\n\nYour fitter will go through a checklist with you before you sign. Check every item yourself.\n\nOnly pay your fitter once every item is finished. If anything at all is not finished, do not pay the fitter. Under no circumstances pay the fitting charge until the fitter has been back and the job is 100% complete.\n\nIf you have any concerns, please contact the shop before paying.";
function validate(b){
 const fail=m=>{throw {status:400,code:'signoff',message:m};};
 if(!['clear','issues'].includes(b.outcome))fail('Choose completed or issue needs attention.');
 const note=String(b.note||'').trim();if(note.length>2000)fail('Keep the issue details under 2,000 characters.');
 if(b.outcome==='issues'&&!note)fail('Explain what needs attention.');
 const name=String(b.name||'').trim(),reason=String(b.reason||'').trim();
 if(name.length>100||reason.length>500)fail('The name or reason is too long.');
 const strokes=b.strokes||[];
 if(!Array.isArray(strokes)||strokes.length>100||JSON.stringify(strokes).length>60000)fail('Please clear the signature and sign again.');
 let points=0;for(const s of strokes){if(!Array.isArray(s)||s.length<2||s.length>2000)fail('Please sign again.');for(const p of s){if(!Array.isArray(p)||p.length!==2||p.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0||n>1))fail('Invalid signature.');points++;}}
 if(points>5000)fail('Please clear the signature and sign again.');
 if(strokes.length){if(!name||b.agreed!==true)fail('The customer must enter their name and confirm the statement.');if(reason)fail('Choose a signature or a reason it is unavailable.');}
 else if(!reason)fail('Ask the customer to sign, or record why they cannot sign.');
 const ids=v=>{if(v==null)return [];if(!Array.isArray(v)||v.length>60||v.some(x=>typeof x!=='string'||!/^[a-z0-9_]{1,40}$/.test(x)))fail('Refresh and go through the checklist again.');return [...new Set(v)];};
 /* how the customer's screen was used, as the phone reports it: kept for the shop, never shown to the fitter */
 const ms=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?Math.min(Math.round(v),21600000):null,t=b.timing&&typeof b.timing==='object'&&!Array.isArray(b.timing)?b.timing:null;
 const timing=t&&strokes.length?{total:ms(t.total),answered:ms(t.answered),sign:ms(t.sign),taps:ms(t.taps)}:null;
 return {outcome:b.outcome,note,name,reason,strokes,statement:b.outcome==='clear'?statement:issueStatement,version:4,signed:strokes.length>0,confirmed:ids(b.confirmed),failed:ids(b.failed),timing};
}
const span=v=>{const sec=v<90000,n=sec?Math.max(1,Math.round(v/1000)):Math.round(v/60000);return n+(sec?' second':' minute')+(n===1?'':'s');};
/* Quiet checks on a signed record. Each line is something the shop may want to ask the customer about; none of them
   stops the sign-off or shows on the fitter's phone. */
function audit(rec,job,items,at){
 const flags=[],t=rec.timing||{};
 if(!rec.signed)return {flags,items};
 if(rec.outcome==='clear'){
  if(items>=3&&t.answered!=null&&t.answered<items*1500)flags.push('All '+items+' checklist items were answered in '+span(t.answered)+'.');
  if(t.total!=null&&t.total<Math.max(30000,items*2500))flags.push('The whole sign-off, from opening the screen to signing, took '+span(t.total)+'.');
 }
 const words=s=>String(s||'').toLowerCase().normalize('NFKD').match(/[a-z]{2,}/g)||[],title=new Set(['mr','mrs','ms','miss','dr','and','the']);
 const on=words(job.customer?.name).filter(w=>!title.has(w)),given=words(rec.name).filter(w=>!title.has(w));
 if(on.length&&!given.some(w=>on.includes(w)))flags.push('Signed in the name “'+rec.name+'”. The job is for '+String(job.customer.name).trim()+'.');
 const points=(rec.strokes||[]).reduce((n,s)=>n+s.length,0);
 if(points<10)flags.push('The signature is only a small mark.');
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'numeric',hour12:false}).format(new Date(at)));
 if(hour<7||hour>=21)flags.push('Signed outside normal hours, at '+new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(at))+'.');
 return {flags,items,points};
}
module.exports={statement,issueStatement,paymentNotice,noPay,validate,audit,span};
