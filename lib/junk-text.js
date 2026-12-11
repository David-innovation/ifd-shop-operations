'use strict';
/* The "check your inbox and junk folder" text goes once: at the first email a customer is sent. After that their emails
   reach the inbox, so no further text follows any later email, on this job or on another job for the same mobile. */
const {normaliseMobile}=require('./sms');
const RE=/junk folder/i,went=m=>!!m&&m.channel==='sms'&&RE.test(String(m.body||''))&&['queued','sent','delivered','manual','unsure'].includes(m.state);
function told(st,L,jobId,mobile){
 const j=st.getDoc('jobs/'+jobId).data;if(j&&L.msgsOf(j).some(went))return true;
 const to=normaliseMobile(mobile||j?.customer?.phone);if(!to)return false;
 for(const row of st.list('jobs')){const d=row.data;if(row.id===jobId||!d||!d.msgs||normaliseMobile(d.customer?.phone)!==to)continue;if(L.msgsOf(d).some(went))return true;}
 return false;
}
module.exports={told,went};
