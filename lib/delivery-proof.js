'use strict';
/* Proof of delivery: when a delivery is dropped off, the driver takes a photo of the goods where they were left, the
   customer prints their name and signs, and the job is completed. The customer is then sent a thank-you email.
   The photos and the signature are stored pictures; their ids are checked before anything is saved. */
const fail=m=>{throw {status:400,code:'delivery',message:m};};
const ID=/^[0-9a-f]{32}$/;
function validate(b,assetExists){
 const photos=[...new Set((Array.isArray(b?.photos)?b.photos:[]).map(String))];
 if(!photos.length)fail('Take at least one photo of the delivery where it was left.');if(photos.length>6)fail('Six photos at most.');
 if(photos.some(id=>!ID.test(id)||!assetExists(id)))fail('A photo did not upload. Take it again.');
 const name=String(b?.name||'').replace(/[\u0000-\u001f<>]+/g,' ').replace(/\s+/g,' ').trim().slice(0,60);if(name.length<2)fail('The customer prints their name.');
 const signature=String(b?.signature||'');if(!ID.test(signature)||!assetExists(signature))fail('The customer signs in the box.');
 const note=String(b?.note||'').replace(/[\u0000-\u0009\u000b-\u001f<>]+/g,' ').trim().slice(0,300);
 return {photos,name,signature,note};
}
function thanks(job,rec,review){
 const first=String(job.customer?.name||'').trim().split(/\s+/)[0]||'there';
 return 'Hello '+first+',\n\nThank you for choosing Innovation Flooring Direct. Your delivery arrived today and was signed for by '+rec.name+'.\n\nReference: '+(job.ref||'')
  +'\n\nIf anything is not right with your order, call the shop on 0141 952 5200 and we will sort it out.'
  +(review?'\n\nIf you are happy with us, a review would mean a lot: '+review:'')
  +'\n\nThank you again.\nInnovation Flooring Direct\n2 South Elgin Place, Clydebank G81 1XP\n0141 952 5200';
}
module.exports={validate,thanks};
