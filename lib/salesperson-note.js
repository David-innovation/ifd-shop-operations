'use strict';
/* The customer's own salesperson, named on everything the customer is sent, so they know one person is looking after
   them from start to finish. Wording chosen by David, 12 Dec 2026. A job with no salesperson yet gets nothing added. */
const B=require('./email-brand'),SHOP='Innovation Flooring Direct',PHONE='0141 952 5200',MARK='<!--ifd:footer-->';
const SHOP_ONLY=/^(shop-accepted|late-delivery):/;   /* these go to the shop, not the customer */
const tidy=s=>String(s||'').replace(/[\r\n<>]+/g,' ').replace(/\s+/g,' ').trim().slice(0,40);
/* who to name on a message for this job, or '' when it is not the customer's or nobody is their salesperson yet */
function nameFor(L,job,rev){return !job||SHOP_ONLY.test(String(rev||''))?'':tidy(L.salesperson(job).name);}
const line=name=>name+' is looking after you personally at '+SHOP+'. If you need anything at all, call '+PHONE+' and ask for '+name+'.';
function block(name){const n=B.esc(name);
 return '<tr><td class="pad" style="padding:6px 24px 26px;background:#ffffff"><div id="lookingAfterYou" style="border:2px solid '+B.INK+';border-left:10px solid '+B.RED+';background:#ffffff;padding:16px 18px">'
  +'<div style="font:700 12px/1.3 '+B.BODY+';letter-spacing:1.6px;color:'+B.RED+';margin:0 0 6px">LOOKING AFTER YOU</div>'
  +'<p style="font:700 18px/1.4 '+B.BODY+';color:'+B.INK+';margin:0 0 6px">'+n+' is looking after you personally at '+SHOP+'.</p>'
  +'<p style="font:15px/1.6 '+B.BODY+';color:'+B.INK+';margin:0">If you need anything at all, call <a href="tel:01419525200" style="color:'+B.INK+';font-weight:700">'+PHONE+'</a> and ask for '+n+'.</p></div></td></tr>';}
/* into a finished email or page: just above its footer, wherever that is */
function html(doc,name){
 name=tidy(name);if(!doc||!name||String(doc).includes('id="lookingAfterYou"'))return doc;doc=String(doc);
 let i=doc.lastIndexOf(MARK);if(i<0)i=doc.lastIndexOf('<tr><td style="background:#111;color:#cfb87d;text-align:center;padding:24px">');
 if(i>=0)return doc.slice(0,i)+block(name)+doc.slice(i);
 i=doc.lastIndexOf('</body>');return i<0?doc:doc.slice(0,i)+'<table role="presentation" width="100%" style="max-width:640px;margin:0 auto">'+block(name)+'</table>'+doc.slice(i);
}
function text(body,name){name=tidy(name);return name&&!String(body||'').includes(line(name))?String(body||'')+'\n\n'+line(name):String(body||'');}
/* a text is signed with their name where it already ends with the shop's, and only when it still fits one text */
function signText(body,name){name=tidy(name);const t=String(body||'');if(!name||!t.endsWith(SHOP)||t.endsWith(name+', '+SHOP))return t;const out=t.slice(0,-SHOP.length)+name+', '+SHOP;return out.length<=160||t.length>160?out:t;}
module.exports={nameFor,line,block,html,text,signText,MARK};
