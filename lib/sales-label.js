'use strict';
/* A5 sales labels for the shop floor, printed from stock search.
   Two kinds. A product label: the name, one selling line, the price per square metre against the RRP, and what that
   saves in three ordinary rooms. A carpet's rooms are upstairs ones; a hard floor's are downstairs, because that is
   where most people put it. A roll end label: one piece, its size, its RRP, its price now and its stock code, the
   code the shop searches to sell it. A roll end label is only ever made for a piece that is on the stock list.
   Design chosen by David, 12 Dec 2026: the shop window label (see below).
   Nothing here looks a price up: the screen sends what it found, and this lays it out. Sizes are in millimetres so
   the label prints at true A5. */
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>'£'+Number(n).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
const tidy=(s,max)=>String(s??'').replace(/[\u0000-\u001f<>]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const num=v=>{const n=Number(String(v??'').replace(/[£,\s]/g,''));return Number.isFinite(n)?Math.round(n*100)/100:0;};
const ROOMS=[['Bedroom','3 m × 4 m',12],['Living room','4 m × 5 m',20],['Whole upstairs','50 m²',50]];
const ROOMS_DOWN=[['Kitchen','3 m × 4 m',12],['Living room','4 m × 5 m',20],['Whole downstairs','50 m²',50]];
const fail=message=>{throw {status:400,code:'sales_label',message};};
/* what the screen sent, checked and tidied */
function read(q){
 const kind=q.kind==='rollend'?'rollend':'product',name=tidy(q.name,40);if(!name)fail('Put the name of the carpet or floor on the label.');
 const price=num(q.price),rrp=num(q.rrp);if(!(price>0)||price>100000)fail(kind==='rollend'?'Put in the price now for this piece.':'There is no price for this product, so a label cannot be made.');
 if(kind==='rollend'){
  const len=num(q.len),wid=num(q.wid),colour=tidy(q.colour,30),code=String(q.code||'').toUpperCase();
  if(!/^RE-\d{6}$/.test(code))fail('A roll end label needs its stock code. Make it with Roll end label in stock search, so the piece goes on shop stock.');
  if(!(len>=0.3&&len<=40)||!(wid>=0.3&&wid<=6))fail('Put in the size of the piece in metres: its length and its width.');
  if(!(rrp>price))fail('The RRP has to be more than the price now.');
  return {kind,code,name,colour,len,wid,price,rrp,save:Math.round((rrp-price)*100)/100,pct:Math.floor((rrp-price)/rrp*100)};
 }
 const saving=rrp>price;
 return {kind,name,line:tidy(q.line,70),details:tidy(q.details,150),price,rrp:saving?rrp:0,save:saving?Math.round((rrp-price)*100)/100:0,pct:saving?Math.floor((rrp-price)/rrp*100):0,
  rooms:(q.where==='down'?ROOMS_DOWN:ROOMS).map(([n,s,a])=>({n,s,ours:Math.round(a*price*100)/100,rrp:saving?Math.round(a*rrp*100)/100:0,save:saving?Math.round(a*(rrp-price)*100)/100:0}))};
}
/* ---------- the look: David's "shop window" label, chosen 12 Dec 2026 ----------
   A black frame with a red edge, the shop's name and details across the top, a yellow sash on the corner, the price in
   a yellow starburst with the saving beside it, and a red footer. A long name is set smaller so it still fits. */
const nameSize=(name,max,width)=>Math.max(9,Math.min(max,width/(Math.max(1,name.length)*0.5))).toFixed(1);
const STAR='polygon(50% 0%,59% 12%,73% 5%,76% 20%,91% 18%,87% 33%,100% 40%,90% 51%,100% 61%,86% 67%,90% 82%,75% 80%,72% 95%,59% 87%,50% 100%,41% 87%,28% 95%,25% 80%,10% 82%,14% 67%,0% 61%,10% 51%,0% 40%,13% 33%,9% 18%,24% 20%,27% 5%,41% 12%)';
/* the price inside the star: pounds big, pence raised */
function starPrice(n){const [a,b]=Number(n).toFixed(2).split('.'),w=Number(a).toLocaleString('en-GB'),s=w.length>4?11:w.length>3?13:w.length>2?16:19;
 return '<div class="anton price" style="font-size:'+s+'mm">£'+w+'<span style="font-size:'+(s*0.47).toFixed(1)+'mm;vertical-align:top;margin-left:.3mm">.'+b+'</span></div>';}
const top_='<div class="top"><div class="anton word">Innovation <span>Flooring Direct</span></div><div class="info">Clydebank G81 1XP &nbsp;|&nbsp; Open 7 days &nbsp;|&nbsp; 0141 952 5200</div></div>';
const foot_='<div class="foot"><span>Measuring, delivery and fitting</span><span>innovationflooringdirect.com</span></div>';
const sash=t=>'<div class="sash anton">'+esc(t)+'</div>';
const star=(over,n,under)=>'<div class="star">'+(over?'<div style="font-size:3.6mm;font-weight:700">'+over+'</div>':'')+starPrice(n)+'<div style="font-size:3.2mm;font-weight:700">'+under+'</div></div>';
const saving=(save,under,pct)=>'<div class="saving"><div style="font-size:4mm;font-weight:700">You save</div><div class="anton" style="font-size:'+(money(save).length>8?12:15)+'mm;color:#DA181C;margin-top:1mm">'+money(save)+'</div>'
 +(under?'<div style="font-size:3.8mm;font-weight:700;margin-top:1mm">'+under+'</div>':'')+'<div class="anton off">'+pct+'% off</div></div>';
function product(d){
 const rows=d.rooms.map(r=>'<div class="room"><b>'+esc(r.n)+' <span>'+esc(r.s)+'</span></b>'
  +(d.save?'<span class="ours">'+money(r.ours)+'</span><span class="anton red">Save '+money(r.save)+'</span>':'<span></span><span class="anton">'+money(r.ours)+'</span>')+'</div>').join('');
 return '<div class="a5" id="label">'+top_+(d.save?sash('Sale'):'')
  +'<div class="body"><div class="anton" style="font-size:'+nameSize(d.name,30,d.save?96:124)+'mm;color:#DA181C">'+esc(d.name)+'</div>'
  +(d.line?'<div id="line" style="font-size:5.2mm;font-weight:800;margin-top:2mm;line-height:1.25;max-width:112mm">'+esc(d.line)+'</div>':'')
  +(d.details?'<div id="details" style="font-size:3.4mm;color:#444;margin-top:1.6mm;line-height:1.35;max-width:120mm">'+esc(d.details)+'</div>':'')+'</div>'
  +'<div class="deal">'+(d.save?star('Was <span class="strike">'+money(d.rrp)+'</span>',d.price,'per m²')+saving(d.save,'every square metre',d.pct)
   :star('Our price',d.price,'per m²')+'<div class="saving"><div style="font-size:4.4mm;font-weight:800">per square metre</div><div style="font-size:3.6mm;margin-top:2mm;color:#444">Measured, delivered and fitted by us.</div></div>')+'</div>'
  +'<div class="rooms"><div class="rhead">'+(d.save?'What that saves in your home':'What it costs in your home')+'</div>'+rows+'</div>'
  +'<div class="small">Room examples are for the floor only. Your price comes from your own measure.</div>'+foot_+'</div>';
}
function rollEnd(d){
 const what=d.name+(d.colour?', '+d.colour:''),size=d.len.toFixed(2)+' m × '+d.wid.toFixed(2)+' m';
 return '<div class="a5" id="label">'+top_+sash('Roll end')
  +'<div class="body"><div class="anton" style="font-size:22mm;color:#DA181C">One piece only</div>'
  +'<div class="anton" id="line" style="font-size:'+nameSize(what,11,124)+'mm;margin-top:2mm">'+esc(what)+'</div>'
  +'<div class="sizerow"><div><div style="font-size:3.4mm;font-weight:700">Size</div><div class="anton" id="size" style="font-size:'+(size.length>16?10:12)+'mm;white-space:nowrap">'+size+'</div></div>'
  +'<div style="text-align:right"><div style="font-size:3.4mm;font-weight:700">Stock code</div><div class="anton" id="code" style="font-size:8mm;color:#DA181C;white-space:nowrap">'+esc(d.code)+'</div></div></div></div>'
  +'<div class="deal">'+star('Was <span class="strike">'+money(d.rrp)+'</span>',d.price,'the whole piece')+saving(d.save,'',d.pct)+'</div>'
  +'<div style="padding:0 8mm;font-size:4mm;font-weight:800">Take it away today.</div>'
  +'<div class="small" style="margin-top:auto">Sold as seen. Check the size against your room before you buy.</div>'+foot_+'</div>';
}
const CSS=`*{box-sizing:border-box;margin:0;padding:0}body{background:#d9d9d9;font-family:Poppins,Inter,Arial,Helvetica,sans-serif;color:#000}
.tools{padding:14px 20px;background:#111;color:#fff;display:flex;gap:16px;align-items:center;flex-wrap:wrap}.tools button{font:600 15px Poppins,Arial,sans-serif;padding:12px 22px;border:0;border-radius:6px;background:#DA181C;color:#fff;cursor:pointer}.tools span{color:#d1d5db;font-size:13px}
.a5{width:148mm;height:210mm;margin:18px auto;background:#fff;display:flex;flex-direction:column;overflow:hidden;position:relative;border:5mm solid #000;outline:1.4mm solid #DA181C;outline-offset:-6.5mm;box-shadow:0 2px 14px rgba(0,0,0,.2)}
.anton{font-family:Anton,Impact,'Arial Narrow',sans-serif;font-weight:400;line-height:.92;text-transform:uppercase}
.strike{position:relative;display:inline-block}.strike:after{content:'';position:absolute;left:-3%;right:-3%;top:52%;height:.09em;background:currentColor;transform:rotate(-8deg)}
.top{background:#000;color:#fff;padding:3mm 6mm 3.4mm;flex:none}.word{font-size:6mm;letter-spacing:.3mm;white-space:nowrap}.word span{color:#DA181C}.info{font-size:2.9mm;font-weight:600;color:#ccc;margin-top:.8mm}
.sash{position:absolute;right:-27mm;top:12mm;width:84mm;transform:rotate(38deg);background:#FFD400;text-align:center;padding:1.6mm 0;font-size:8mm;box-shadow:0 1mm 0 #000;z-index:2}
.body{padding:6mm 8mm 0;flex:none}.sizerow{margin-top:5mm;display:flex;justify-content:space-between;align-items:flex-end;border-top:.6mm solid #000;border-bottom:.6mm solid #000;padding:2.6mm 0}
.deal{display:flex;align-items:center;gap:5mm;padding:4mm 6mm 2mm;flex:none}
.star{width:56mm;height:56mm;flex:none;background:#FFD400;clip-path:${STAR};display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}.star .price{white-space:nowrap;margin:.6mm 0}
.saving{flex:1}.off{display:inline-block;margin-top:3mm;background:#000;color:#FFD400;font-size:7mm;padding:1.4mm 3mm}
.rooms{margin:auto 8mm 0;flex:none}.rhead{font-weight:800;font-size:4mm;padding-bottom:1.6mm}
.room{display:grid;grid-template-columns:1fr auto auto;gap:4mm;align-items:baseline;border-top:.4mm solid #000;padding:2mm 0}.room b{font-size:4.2mm}.room b span{font-weight:400;color:#666;font-size:3.4mm}.room .ours{font-size:3.6mm}.room .anton{font-size:6.4mm;text-align:right;white-space:nowrap}.red{color:#DA181C}
.small{padding:1.6mm 8mm 3mm;font-size:2.9mm;color:#555;flex:none}
.foot{background:#DA181C;color:#fff;padding:3.2mm 6mm;font-size:3.5mm;font-weight:700;display:flex;justify-content:space-between;flex:none}
@page{size:A5 portrait;margin:0}@media print{body{background:#fff}.tools{display:none}.a5{margin:0;box-shadow:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}`;
function render(q){
 const d=read(q||{}),title=(d.kind==='rollend'?'Roll end label':'Sales label')+' · '+d.name;
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title>'
  +'<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&family=Poppins:wght@400;600;700;800&display=swap"><style>'+CSS+'</style></head><body>'
  +(q&&q.preview==='1'?'<style>body{background:transparent;zoom:.5}.a5{margin:0;box-shadow:none}</style>':'<nav class="tools"><button onclick="window.print()">Print the label</button><span>A5 portrait. Choose A5 paper in the print box, or print on A4 at actual size and trim it.</span></nav>')
  +(d.kind==='rollend'?rollEnd(d):product(d))+'</body></html>';
}
module.exports={render,read,ROOMS,ROOMS_DOWN,money};
