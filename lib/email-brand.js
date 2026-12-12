'use strict';
/* One look for every customer email: the shop's logo, red, white and black, big headings,
   a "Your job, start to finish" progress bar and the same footer. Table-based so it holds up in Gmail and Outlook. */
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const LOGO='https://cdn.shopify.com/s/files/1/0638/2092/3118/files/ifd-email-logo.png?v=1796931804';
const LOGO_WHITE='https://cdn.shopify.com/s/files/1/0638/2092/3118/files/ifd-email-logo-white.png?v=1796931804';
const RED='#DA181C',INK='#111111',GREY='#f4f4f4',LINE='#e3e3e3',MUTED='#555555';
const HEAD="Anton,Impact,'Arial Narrow Bold',sans-serif-black,'Helvetica Neue',Arial,sans-serif";
const BODY="Poppins,Arial,Helvetica,sans-serif";
const PHONE='0141 952 5200',ADDRESS='2 South Elgin Place, Clydebank G81 1XP';
const DIRECTIONS='https://www.google.com/maps/dir/?api=1&destination=2+South+Elgin+Place,+Clydebank,+G81+1XP';
const STEPS=['Measured','Quoted','Booked','Fitted','Signed off'];

function open({title='Innovation Flooring Direct',preheader=''}={}){
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>'+esc(title)+'</title>'
  +'<link href="https://fonts.googleapis.com/css2?family=Anton&family=Poppins:wght@400;600;700&display=swap" rel="stylesheet">'
  +'<style>:root{color-scheme:light only;supported-color-schemes:light}@media(max-width:480px){.pad{padding-left:20px!important;padding-right:20px!important}.hl{font-size:38px!important}.big{font-size:46px!important}.stepl{font-size:9px!important}}</style></head>'
  +'<body style="margin:0;background:#ffffff;color:'+INK+';font-family:'+BODY+'">'
  +(preheader?'<div style="display:none;max-height:0;overflow:hidden">'+esc(preheader)+'</div>':'')
  +'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff"><tr><td align="center" style="padding:0">'
  +'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border-collapse:collapse">'
  +'<tr><td align="center" style="padding:22px 24px 18px;border-bottom:4px solid '+RED+'"><img src="'+LOGO+'" width="230" alt="Innovation Flooring Direct" style="display:block;width:230px;max-width:70%;height:auto;border:0"></td></tr>';
}
/* step: 0 measure booked … 4 signed off; 5 = everything done */
/* the shop's awards and reviews, as on the old quote and thank-you emails */
function trust(){return '<tr><td align="center" style="background:#ffffff;padding:11px 16px;border-bottom:1px solid '+LINE+';font:700 12px/1.5 '+BODY+';letter-spacing:.6px;color:'+INK+'">Awarded Scotland’s Best Flooring Store &nbsp;|&nbsp; <span style="color:#d4a017">★★★★★</span> 400+ five-star reviews &nbsp;|&nbsp; 1-year fitting warranty</td></tr>';}
function tracker(step){
 const cells=STEPS.map((s,i)=>{const done=i<step,now=i===step;const bar=now?RED:done?INK:'#dddddd',col=now?RED:done?INK:'#9a9a9a';
  return '<td width="20%" style="padding:0 2px;vertical-align:top"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td height="6" bgcolor="'+bar+'" style="height:6px;line-height:6px;font-size:0;background-color:'+bar+'">&nbsp;</td></tr></table><div class="stepl" style="padding-top:7px;font:700 10.5px/1.2 '+BODY+';letter-spacing:.3px;text-transform:uppercase;color:'+col+';text-align:center">'+esc(s)+'</div></td>';}).join('');
 return '<tr><td class="pad" style="padding:20px 24px 0"><div style="font:700 11px/1 '+BODY+';letter-spacing:1.6px;color:'+INK+';margin:0 0 9px">YOUR JOB, START TO FINISH</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>'+cells+'</tr></table></td></tr>';
}
function headline(text,{label='',intro=''}={}){
 return '<tr><td class="pad" style="padding:24px 24px 4px">'+(label?'<div style="font:700 11px/1.4 '+BODY+';letter-spacing:1.6px;color:'+RED+';margin:0 0 8px">'+esc(label)+'</div>':'')
  +'<h1 class="hl" style="margin:0;font:46px/1.02 '+HEAD+';text-transform:uppercase;letter-spacing:.3px;color:'+INK+'">'+text+'</h1>'
  +(intro?'<p style="margin:14px 0 0;font:16px/1.6 '+BODY+';color:'+INK+'">'+intro+'</p>':'')+'</td></tr>';
}
function h2(text,top=28){return '<h2 style="margin:'+top+'px 0 14px;font:26px/1.05 '+HEAD+';text-transform:uppercase;letter-spacing:.3px;color:'+INK+'">'+esc(text)+'</h2>';}
function row(inner,pad='0 24px'){return '<tr><td class="pad" style="padding:'+pad+'">'+inner+'</td></tr>';}
function p(text,o={}){return '<p style="margin:0 0 '+(o.mb==null?12:o.mb)+'px;font:'+(o.size||15)+'px/1.6 '+BODY+';color:'+(o.color||INK)+'">'+(o.raw?text:esc(text))+'</p>';}
function small(text){return '<p style="margin:0 0 10px;font:12.5px/1.6 '+BODY+';color:#666666">'+esc(text)+'</p>';}
function button(label,href,{style='red',top=18}={}){
 const s=style==='red'?'background:'+RED+';color:#ffffff;border:2px solid '+RED:style==='black'?'background:#ffffff;color:'+INK+';border:2px solid '+INK:'background:#ffffff;color:'+INK+';border:2px solid '+INK;
 return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:'+top+'px"><tr><td align="center" style="'+s+'"><a href="'+esc(href)+'" style="display:block;padding:16px 10px;font:700 15px/1 '+BODY+';letter-spacing:1.2px;text-transform:uppercase;text-decoration:none;color:'+(style==='red'?'#ffffff':INK)+'">'+esc(label)+'</a></td></tr></table>';
}
function ticks(items){
 return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">'+items.map(t=>'<tr><td width="30" style="vertical-align:top;padding:2px 0 12px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="18" height="18" align="center" bgcolor="'+RED+'" style="width:18px;height:18px;line-height:18px;background-color:'+RED+';color:#ffffff;font:700 13px/18px Arial,sans-serif;text-align:center">&#10003;</td></tr></table></td><td style="padding:0 0 12px;font:15px/1.5 '+BODY+';color:'+INK+'">'+esc(t)+'</td></tr>').join('')+'</table>';
}
/* red date block beside a black details panel */
function dateBox(iso,rows){
 const d=new Date(String(iso||'')+'T12:00:00Z'),ok=!isNaN(d.getTime());
 const f=o=>ok?new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',...o}).format(d):'';
 const detail=rows.filter(r=>r&&r[1]).map(([k,v],i)=>'<div style="font:700 10.5px/1.3 '+BODY+';letter-spacing:1.2px;text-transform:uppercase;color:#666666">'+esc(k)+'</div><div style="font:'+(i===0?'700 17px':'14px')+'/1.35 '+BODY+';color:'+INK+';margin:2px 0 10px">'+esc(v)+'</div>').join('');
 return '<tr><td class="pad" style="padding:20px 24px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:2px solid '+INK+'"><tr>'
  +(ok?'<td width="118" align="center" style="background:'+RED+';padding:16px 10px;vertical-align:middle;color:#ffffff"><div style="font:700 12px/1.2 '+BODY+';letter-spacing:1.4px;text-transform:uppercase">'+esc(f({weekday:'long'}))+'</div><div class="big" style="font:60px/1.05 '+HEAD+';margin:4px 0 2px">'+esc(f({day:'numeric'}))+'</div><div style="font:700 13px/1.2 '+BODY+';letter-spacing:1.2px;text-transform:uppercase">'+esc(f({month:'short'})+' '+f({year:'numeric'}))+'</div></td>':'')
  +'<td style="padding:16px 16px 6px;vertical-align:middle">'+detail+'</td></tr></table></td></tr>';
}
/* the full terms keep their exact wording; they just move into a quiet section at the end */
function smallPrint(title,paras){if(!paras||!paras.filter(Boolean).length)return '';return row('<div style="border-top:1px solid '+LINE+';padding-top:18px"><div style="font:700 13px/1.4 '+BODY+';color:'+INK+';margin:0 0 8px">'+esc(title)+'</div>'+paras.filter(Boolean).map(small).join('')+'</div>','8px 24px 20px');}
function footer({email='sales@innovationflooringdirect.com',reply=true}={}){
 return '<!--ifd:footer--><tr><td class="pad" style="background:#ffffff;border-top:4px solid '+RED+';padding:26px 24px 28px;color:'+INK+'">'
  +'<img src="'+LOGO+'" width="180" alt="Innovation Flooring Direct" style="display:block;width:180px;height:auto;border:0;margin:0 0 16px">'
  +'<div style="font:14px/1.6 '+BODY+';color:'+INK+'">'+esc(ADDRESS)+'<br>Open 7 days &nbsp;|&nbsp; <a href="tel:01419525200" style="color:'+INK+'">'+PHONE+'</a>'+(email?'<br><a href="mailto:'+esc(email)+'" style="color:'+INK+'">'+esc(email)+'</a>':'')+'</div>'
  +'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px"><tr><td width="50%" style="padding-right:5px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="background:'+RED+'"><a href="'+DIRECTIONS+'" style="display:block;padding:13px 6px;font:700 13px/1 '+BODY+';letter-spacing:1px;text-transform:uppercase;color:#ffffff;text-decoration:none">Get directions</a></td></tr></table></td><td width="50%" style="padding-left:5px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="background:#ffffff;border:2px solid '+INK+'"><a href="tel:01419525200" style="display:block;padding:11px 6px;font:700 13px/1 '+BODY+';letter-spacing:1px;text-transform:uppercase;color:'+INK+';text-decoration:none">Call the shop</a></td></tr></table></td></tr></table>'
  +(reply?'<div style="font:12px/1.5 '+BODY+';color:#666666;margin-top:16px">Questions? Just reply to this email.</div>':'')
  +'<div style="font:12px/1.5 '+BODY+';color:#666666;margin-top:6px"><a href="https://innovationflooringdirect.com" style="color:#666666">innovationflooringdirect.com</a></div>'
  +'</td></tr></table></td></tr></table></body></html>';
}

/* Some mail apps (the Gmail app with non-Gmail accounts, Outlook) drop CSS backgrounds, which left white text on
   white. Every coloured cell also gets the old bgcolor attribute, and shorthand backgrounds become background-color. */
function harden(html){
 return String(html||'').replace(/<(body|table|tr|td|th)\b([^>]*?)\sstyle="([^"]*)"([^>]*)>/gi,(m,tag,pre,style,post)=>{
   const c=/background(?:-color)?\s*:\s*(#[0-9a-f]{3,6})\b/i.exec(style),has=/\sbgcolor=/i.test(pre+post);
   return '<'+tag+pre+(c&&!has?' bgcolor="'+c[1]+'"':'')+' style="'+style.replace(/background\s*:\s*(#[0-9a-f]{3,6})\b/gi,'background-color:$1')+'"'+post+'>';
 }).replace(/(\sstyle="[^"]*?)background\s*:\s*(#[0-9a-f]{3,6})\b/gi,'$1background-color:$2');
}
module.exports={harden,esc,open,trust,tracker,headline,h2,row,p,small,button,ticks,dateBox,smallPrint,footer,RED,INK,GREY,LINE,MUTED,HEAD,BODY,LOGO,LOGO_WHITE,PHONE,ADDRESS};
