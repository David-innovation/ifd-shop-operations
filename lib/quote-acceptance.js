'use strict';
const crypto=require('node:crypto'),{docPath}=require('./store'),template=require('./quote-email');
const digest=v=>crypto.createHash('sha256').update(typeof v==='string'?v:JSON.stringify(v)).digest('hex');
const notification=require('./acceptance-email');
function make({st,L,now,broadcast,baseUrl}){
 function issue(job,q){
  if(!q||q.k!==L.quoteOf(job)?.k)throw {status:409,code:'old_quote',message:'Use the latest saved quote.'};
  const token=crypto.randomBytes(32).toString('base64url');
  st.setDoc(docPath('quoteLinks/'+digest(token)),{jobId:job.id,rev:q.k,signature:digest(q),expires:now()+30*86400000});
  return baseUrl.replace(/\/$/,'')+'/quote/'+token;
 }
 function read(token){
  if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw {status:404,message:'This quote link is not available. Please contact the shop.'};
  const link=st.getDoc('quoteLinks/'+digest(token)).data,job=link&&st.getDoc('jobs/'+link.jobId).data;
  if(!job||link.expires<now())throw {status:410,message:'This quote link has expired. Please ask the shop for a new quote email.'};
  const q=L.quoteOf(job);require('./distant-measures').assertQuote(job,q);
  if(job.status!=='open'||!q||q.k!==link.rev||digest(q)!==link.signature)throw {status:409,message:'This quote has been updated or is no longer available. Please contact the shop for the latest version.'};
  if(L.roomsOf(job).some(r=>r.spec?.floor==='carpet')&&!L.cuttingApproved(job))throw {status:409,message:'The shop is reviewing this quote. Please contact us before accepting.'};
  return {link,job:{...job,id:link.jobId},q};
 }
 function accepted(job,q){return job.customerAcceptance?.rev===q.k||job.accepted?.q===q.k;}
 function accept(token){
  const {link,job,q}=read(token);
  if(accepted(job,q))return {duplicate:true};
  // Synchronous read/write: repeated taps create one event, with no booking, money or stock mutation.
  const at=new Date(now()).toISOString(),id='online_'+digest(job.id+'|'+q.k).slice(0,24),p=L.quoteParts(q);
  st.updateDoc(docPath('jobs/'+job.id),{acceptanceNotifications:{[notification.eventId(job.id,q.k)]:notification.snapshot(job,q,L,at)},customerAcceptance:{at,rev:q.k,signature:link.signature,total:p.total,source:'email',pending:true},chase:{[id]:{at,outcome:'yes',by:'customer',byName:'Customer online',note:'Customer accepted quote '+L.quoteRef(job,q)+' online. Shop to confirm order, materials payment and fitting arrangements.',quoteRev:q.k}},log:{[id]:{at,by:'customer',text:'Customer accepted '+L.quoteRef(job,q)+' online. Sales follow-up required. No payment or diary booking created.'}}});
  st.audit('customer','quote accepted',job.id+' / '+q.k);broadcast('jobs');return {duplicate:false};
 }
 function page(token){
  const {job,q}=read(token),done=accepted(job,q);
  /* what happens next, said plainly: the shop knows, and someone will be in touch */
  const parts=L.quoteParts(q),next=parts.fit.length?'with your fitting dates':q.charges?.orderType==='Delivery'?'to arrange your delivery':q.charges?.orderType==='Collection'?'to arrange your collection':'to arrange your order';
  const B=require('./email-brand'),banner=done?'<tr><td class="pad" style="padding:18px 24px 0"><div role="status" id="acceptedNotice" style="border:3px solid '+B.INK+';border-left:10px solid '+B.RED+';background:#ffffff;padding:20px 20px 16px"><div style="font:700 12px/1.3 '+B.BODY+';letter-spacing:1.6px;color:'+B.RED+';margin:0 0 8px">&#10003; QUOTE ACCEPTED</div><p style="font:700 22px/1.3 '+B.BODY+';color:'+B.INK+';margin:0 0 10px">Thank you. The shop has been notified.</p><p style="font:17px/1.6 '+B.BODY+';color:'+B.INK+';margin:0 0 10px">One of our team will be in touch soon '+next+'.</p><p style="font:14px/1.6 '+B.BODY+';color:#555555;margin:0">Your reference is '+template.esc(L.quoteRef(job,q))+'. Nothing has been charged. Any questions, call us on 0141 952 5200.</p></div></td></tr>':'';
  const action=done?'<p style="text-align:center;font-size:18px;line-height:1.6">Thank you. Your quote is accepted and the shop has been notified. One of our team will be in touch soon '+next+'.'+(parts.fit.length?' Your fitting date is confirmed once the materials are paid and the shop has agreed the booking with you.':'')+'</p>':`<form method="post" action="/quote/${template.esc(token)}"><label style="display:block;font-size:15px;line-height:1.7;margin:0 0 20px"><input type="checkbox" name="confirm" value="yes" required> I would like to go ahead with quote ${template.esc(L.quoteRef(job,q))} for ${template.esc(L.money(L.quoteParts(q).total))}. I understand this does not take payment or confirm a fitting date.</label><button type="submit" style="width:100%;border:0;background:#ac1020;color:white;padding:19px;font-size:16px;letter-spacing:1px;cursor:pointer">CONFIRM ACCEPTANCE</button></form>`;
  const body=L.quoteMessage(job,q,{name:'Innovation Flooring Direct',email:'sales@innovationflooringdirect.com',phone:'0141 952 5200'});
  return require('./salesperson-note').html(template.html({job,q,L,body,action,banner,heading:done?'Thank you.<br>Quote accepted':'',notice:done?'':'Please review your quote below before confirming.'}),require('./salesperson-note').nameFor(L,job,''));
 }
 return {issue,read,accept,page};
}
module.exports={make,digest};

