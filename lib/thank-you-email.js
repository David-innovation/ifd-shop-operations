'use strict';
const {esc}=require('./quote-email');
function html(body){
 const lines=String(body||'').split(/\n/),greeting=lines.find(x=>/^Hello /.test(x))||'Hello,',ref=(lines.find(x=>x.startsWith('Job reference:'))||'').replace('Job reference: ','');
 const completed=lines.some(x=>x.startsWith('Your visit has been signed off.'));
 const reviewAt=lines.findIndex(x=>x.startsWith('We welcome your honest feedback'));
 const review=reviewAt<0?'':lines.slice(reviewAt).join('\n').split('Thank you again for your business.')[0].trim();
 const safeUrl=(review.match(/https:\/\/[^\s]+/)||[])[0]||'';
 const privateUrl=(lines.find(x=>x.startsWith('Rate your fitter privately: '))||'').slice('Rate your fitter privately: '.length);
 const privateBlock=/^https:\/\/[^\s]+\/feedback\/[A-Za-z0-9_-]{43}$/.test(privateUrl)?'<tr><td class="pad" style="padding:28px 32px;border-top:2px solid #b69b61"><h2 style="font:italic 28px Georgia,serif">How did your fitter do?</h2>'+pFeedback('Please rate your fitter from 1 to 5 and tell us what went well or what we could improve. Your comments go privately to our shop team.')+'<a href="'+esc(privateUrl)+'" style="display:block;text-align:center;padding:17px;background:#b81830;color:white;text-decoration:none;font-weight:bold">RATE YOUR FITTER</a></td></tr>':'';
 function pFeedback(t){return '<p style="font:15px/1.75 Arial;color:#454545">'+esc(t)+'</p>';}
 const status=completed?'Your fitting is signed off.':'We’re here to help.';
 const followStart=lines.findIndex(x=>/^We have recorded the following|^Your fitter has recorded/.test(x));
 const follow=followStart<0?'':lines.slice(followStart).join('\n').split('If there is anything else')[0].trim();
 const noticeAt=lines.findIndex(x=>x==='Please check your fitting before paying'),notice=noticeAt<0?'':lines.slice(noticeAt+1).filter(Boolean);
 const B=require('./email-brand'),p=t=>B.p(t,{size:15});
 const copyUrl=(lines.find(x=>x.startsWith('View your signed copy: '))||'').slice('View your signed copy: '.length),copyAt=lines.indexOf('Your signed copy'),copyLine=copyAt<0?'':lines[copyAt+1]||'';
 const copy=/^https:\/\/[^\s]+\/signed-copy\/[A-Za-z0-9_-]{43}$/.test(copyUrl)?B.row(B.h2('Your signed copy',24)+p(copyLine)+B.button('VIEW YOUR SIGNED COPY',copyUrl,{style:'black',top:6})+p('If you did not check and sign this yourself, call the shop on 0141 952 5200.'),'0 24px 8px'):'';
 const PHOTO='https://cdn.shopify.com/s/files/1/0638/2092/3118/files/ifd-fitted-08-herringbone-living-room.jpg?v=1796903720&width=1240&height=640&crop=center';
 const rate=privateBlock?B.row(B.h2('How did your fitter do?',8)+p('Please rate your fitter from 1 to 5 and tell us what went well or what we could improve. Your comments go privately to our shop team.')+B.button('RATE YOUR FITTER',privateUrl,{style:'black',top:6}),'0 24px 8px'):'';
 return B.open({title:'Thank you | Innovation Flooring Direct',preheader:'Thank you for welcoming Innovation Flooring Direct into your home.'})
  +'<tr><td style="padding:0;line-height:0"><img src="'+PHOTO+'" width="620" alt="A herringbone floor fitted by Innovation Flooring Direct" style="display:block;width:100%;max-width:620px;height:auto;border:0"></td></tr>'
  +B.trust()+B.tracker(completed?4:3)
  +B.headline(completed?'Enjoy your<br>new floor':'We’re here<br>to help',{label:'WITH OUR THANKS'})
  +B.row(p(greeting)+p('Thank you for choosing Innovation Flooring Direct and welcoming our fitter into your home. It has been a pleasure to be part of your project.')+(completed?p('We hope you love your new flooring and enjoy it for many years to come.'):p('Your visit has been recorded. Our shop team is here to help with the next steps.')),'14px 24px 0')
  +B.row('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:2px solid #111111"><tr><td style="padding:18px 18px 8px;color:#111111"><div style="font:700 11px/1.3 '+B.BODY+';letter-spacing:1.4px;color:#DA181C">YOUR JOB · '+esc(ref)+'</div><h2 style="font:26px/1.1 '+B.HEAD+';text-transform:uppercase;letter-spacing:.3px;color:#111111;margin:8px 0 10px">'+esc(status)+'</h2>'+(completed?'<p style="margin:0 0 10px;font:14.5px/1.6 '+B.BODY+';color:#333333">Your customer sign-off has been saved with your job record. Thank you for taking the time to check everything with your fitter.</p>':'<p style="margin:0 0 10px;font:14.5px/1.6 '+B.BODY+';color:#333333">'+esc(follow)+'</p>')+'</td></tr></table>','16px 24px 0')
  +copy
  +B.row(B.h2('Your experience matters')+p(review||'We welcome your honest feedback. Please find Innovation Flooring Direct on Google or Facebook to leave a review or recommendation.')+(safeUrl?B.button('LEAVE A REVIEW',safeUrl,{style:'red',top:6}):''),'0 24px 8px')
  +rate
  +B.row(B.h2('We’re still here for you')+p('If you have a question about your flooring or need any help after your visit, simply reply to this email or call our shop. Please quote '+ref+'.')+B.button('CONTACT OUR TEAM','mailto:sales@innovationflooringdirect.com',{style:'outline',top:6}),'0 24px 24px')
  +(notice.length?B.smallPrint('Please check your fitting before paying',notice):'')
  +B.footer();
}
module.exports={html};
