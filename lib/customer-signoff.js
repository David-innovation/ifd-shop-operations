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
 return {outcome:b.outcome,note,name,reason,strokes,statement:b.outcome==='clear'?statement:issueStatement,version:3,signed:strokes.length>0,confirmed:ids(b.confirmed),failed:ids(b.failed)};
}
module.exports={statement,issueStatement,paymentNotice,noPay,validate};
