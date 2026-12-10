'use strict';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function html(text,options={}){
 const headings=['Your job confirmation','Your flooring and agreed work','Payment','Before we arrive','Helpful fitting information','Please check your fitting before paying'];
 const parts={intro:[]};let section='intro';for(const line of String(text).split('\n')){if(headings.includes(line)){section=line;parts[section]=[];}else if(line.trim())parts[section].push(line);}
 const details=parts['Your job confirmation']||[],ref=details.find(x=>x.startsWith('Reference:'))||'';
 const care=parts['Helpful fitting information']||[],closing=care.findIndex(x=>x.startsWith('We look forward'));
 const notes=closing<0?care:care.slice(0,closing),tail=closing<0?[]:care.slice(closing);
 const email=tail.find(x=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x))||'',phone=tail.find(x=>/^0[\d ()]+$/.test(x))||'0141 952 5200',address=tail.find(x=>x.includes('South Elgin Place'))||'2 South Elgin Place, Clydebank G81 1XP';
 const B=require('./email-brand'),dateOf=require('./fitting-reminder').dateOf;
 const kv=x=>{const i=x.indexOf(':');return i<0?[x,'']:[x.slice(0,i).trim(),x.slice(i+1).trim()];};
 const det={};details.forEach(x=>{const [k,v]=kv(x);if(v)det[k]=v;});
 const refNo=ref.replace(/^Reference:\s*/,''),date=dateOf(det.Date||''),revised=(parts.intro||[]).some(x=>/details of your fitting have changed/i.test(x));
 const extra=details.filter(x=>!/^(Reference|Date|Fitter|Arrival):/.test(x));
 const infoRows=extra.map(x=>{const [k,v]=kv(x);return '<tr><td style="padding:11px 0;border-top:1px solid '+B.LINE+';font-size:14px;line-height:1.5;color:#666666;width:34%;vertical-align:top;font-family:'+B.BODY+'">'+B.esc(v?k:'')+'</td><td style="padding:11px 0;border-top:1px solid '+B.LINE+';font-size:14px;line-height:1.5;font-weight:700;vertical-align:top;font-family:'+B.BODY+'">'+B.esc(v||k)+'</td></tr>';}).join('');
 const items=(parts['Your flooring and agreed work']||[]).map(x=>x.replace(/^- /,''));
 const money=x=>(x.match(/£[\d,]+\.\d{2}/)||[''])[0];
 const pay=parts.Payment||[];
 const payRows=pay.map(x=>{
  if(/^Total:/.test(x))return '<tr><td style="background:'+B.RED+';color:#ffffff;padding:14px 16px;font:700 14px/1.3 '+B.BODY+';letter-spacing:1px">TOTAL</td><td align="right" style="background:'+B.RED+';color:#ffffff;padding:14px 16px;font:32px/1 '+B.HEAD+'">'+B.esc(money(x))+'</td></tr>';
  if(/Paid in full/i.test(x))return '<tr><td colspan="2" style="padding:14px 16px;border-top:1px solid '+B.LINE+';font:15px/1.5 '+B.BODY+'"><strong>Materials paid in full</strong><br><span style="color:#666666;font-size:14px">Thank you — your materials payment is complete.</span></td></tr>';
  if(x.startsWith('To pay your fitter directly:'))return '<tr><td style="padding:14px 16px;border-top:1px solid '+B.LINE+';font:15px/1.45 '+B.BODY+';vertical-align:top"><strong>Pay your fitter on completion</strong><br><span style="color:#555555;font-size:13.5px">'+B.esc(x.replace(/^To pay your fitter directly:\s*£[\d,]+\.\d{2},?\s*/,''))+'</span></td><td align="right" style="padding:14px 16px;border-top:1px solid '+B.LINE+';font:28px/1 '+B.HEAD+';vertical-align:top;white-space:nowrap">'+B.esc(money(x))+'</td></tr>';
  if(/^To pay /.test(x)){const label=x.split(':')[0];return '<tr><td style="padding:14px 16px;border-top:1px solid '+B.LINE+';font:15px/1.45 '+B.BODY+';vertical-align:top"><strong>'+B.esc(label)+'</strong><br><span style="color:#555555;font-size:13.5px">'+B.esc(x.slice(label.length+1).replace(/^\s*£[\d,]+\.\d{2}\.?\s*/,''))+'</span></td><td align="right" style="padding:14px 16px;border-top:1px solid '+B.LINE+';font:28px/1 '+B.HEAD+';vertical-align:top;white-space:nowrap">'+B.esc(money(x))+'</td></tr>';}
  return '<tr><td colspan="2" style="padding:12px 16px;border-top:1px solid '+B.LINE+';font:14px/1.5 '+B.BODY+'">'+B.esc(x)+'</td></tr>';
 });
 const totalRow=payRows.find(r=>r.includes('>TOTAL<')),otherRows=payRows.filter(r=>r!==totalRow);
 const prepAll=(parts['Before we arrive']||[]).map(x=>x.replace(/^- /,'')),prep=prepAll.filter(x=>x.length<=260),prepLong=prepAll.filter(x=>x.length>260);
 const check=parts['Please check your fitting before paying']||[];
 const closingRest=tail.filter(x=>!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)&&!/^0[\d ()]+$/.test(x)&&!x.includes('South Elgin Place')&&x!=='Innovation Flooring Direct');
 return B.open({title:'Your job confirmation | Innovation Flooring Direct',preheader:'Your booking details and everything you need for fitting day.'})
  +B.tracker(2)
  +B.headline(revised?'Your fitting<br>has changed':'Your fitting<br>is booked',{label:ref?B.esc(ref):''})
  +B.row((parts.intro||[]).map(t=>B.p(t,{size:16})).join(''),'14px 24px 0')
  +B.dateBox(date,[['Your fitter',det.Fitter||''],['Arrival time',(det.Arrival||'').replace(/^./,c=>c.toUpperCase())],['Reference',refNo]])
  +(infoRows?B.row('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px">'+infoRows+'</table>','10px 24px 0'):'')
  +(items.length||options.floorPlanUrl?B.row(B.h2('What we’re fitting')+(items.length?B.ticks(items):'')+(options.floorPlanUrl?B.p('Open your plan to see which flooring and colour will be fitted in each room. Please let us know if anything differs from your choices.')+B.button('View your flooring plan',options.floorPlanUrl,{style:'outline',top:8}):''),'0 24px'):'')
  +(pay.length?B.row(B.h2('Payment')+'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:2px solid '+B.INK+'">'+otherRows.join('').replace('border-top:1px solid '+B.LINE,'border-top:0')+(totalRow||'')+'</table>','0 24px'):'')
  +(check.length?B.row('<div style="background:#fff4d6;border-left:5px solid #e0a800;padding:14px 16px;margin-top:20px"><div style="font:700 14px/1.4 '+B.BODY+';margin:0 0 6px">Please check your fitting before paying</div>'+check.map(t=>B.p(t,{size:14,mb:6})).join('')+'</div>','0 24px'):'')
  +(prep.length?B.row(B.h2('Before we arrive')+B.ticks(prep),'0 24px'):'')
  +(prepLong.length?B.row('<div style="background:#fff8e6;border-left:5px solid #e0a800;padding:16px 16px 6px;margin-top:8px"><div style="font:22px/1.1 '+B.HEAD+';text-transform:uppercase;letter-spacing:.3px;margin:0 0 10px">Preparing your floor</div>'+prepLong.map(t=>B.p(t,{size:14})).join('')+'</div>','0 24px'):'')
  +B.row(B.h2('Thank you for choosing us',24)+closingRest.map(t=>B.p(t)).join('')+B.button('Call our shop','tel:'+phone.replace(/\D/g,''),{style:'red',top:10}),'0 24px 24px')
  +B.smallPrint('A few helpful fitting notes',notes)
  +B.footer({email:email||'sales@innovationflooringdirect.com'});
}
module.exports={html};
