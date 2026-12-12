'use strict';
/* A5 sales labels for the shop floor, printed from stock search.
   Two kinds. A product label: the name, one selling line, the price per square metre against the RRP, and what that
   saves in three ordinary rooms. A carpet's rooms are upstairs ones; a hard floor's are downstairs, because that is
   where most people put it. A roll end label: one piece, its size, its RRP, its price now and its stock code, the
   code the shop searches to sell it. A roll end label is only ever made for a piece that is on the stock list.
   Design chosen by David, 12 Dec 2026: red band, black price, yellow for the selling line and the saving.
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
/* a long name is set smaller so it still fits the band */
const nameSize=(name,max)=>Math.max(9,Math.min(max,124/(Math.max(1,name.length)*0.47))).toFixed(1);
function priceBig(n,size){const [a,b]=Number(n).toFixed(2).split('.'),s=a.length>3?size*0.7:a.length>2?size*0.85:size;return '<div class="anton" style="font-size:'+s.toFixed(1)+'mm;display:flex;align-items:flex-start">£'+Number(a).toLocaleString('en-GB')+'<span style="font-size:'+(s*0.47).toFixed(1)+'mm;margin-top:'+(s*0.055).toFixed(1)+'mm">.'+b+'</span></div>';}
const circle=(save,under)=>'<div class="save"><div style="font-size:3.9mm;font-weight:700">You save</div><div class="anton" style="font-size:'+(String(money(save)).length>7?9.6:11.6)+'mm;color:#FFD400;margin:1.2mm 0">'+money(save)+'</div><div style="font-size:3.6mm;font-weight:600">'+under+'</div></div>';
const footer=small=>'<div class="foot"><div><div class="anton" style="font-size:6mm">Innovation Flooring Direct</div><div style="font-size:3.5mm;font-weight:600">Measuring, delivery and professional fitting available</div></div><div style="font-size:2.9mm;color:#555;text-align:right;max-width:52mm">'+esc(small)+'</div></div>';
function product(d){
 const rows=d.rooms.map(r=>'<div class="room"><div style="font-size:4.2mm;line-height:1.2"><b>'+esc(r.n)+'</b><br><span style="font-size:3.5mm;color:#555">'+esc(r.s)+'</span></div>'
  +(d.save?'<div style="font-size:3.8mm;color:#555">RRP <span class="strike">'+money(r.rrp)+'</span></div><div style="font-size:4.4mm;font-weight:700">'+money(r.ours)+'</div><div class="anton" style="font-size:6.6mm;color:#DA181C;text-align:right;white-space:nowrap">Save '+money(r.save)+'</div>'
   :'<div></div><div></div><div class="anton" style="font-size:7.4mm;text-align:right;white-space:nowrap">'+money(r.ours)+'</div>')+'</div>').join('');
 return '<div class="a5" id="label">'
  +'<div class="band"><div class="anton" style="font-size:'+nameSize(d.name,22)+'mm;letter-spacing:.5px">'+esc(d.name)+'</div>'
  +(d.line?'<div class="anton" id="line" style="font-size:7.6mm;line-height:1.08;margin-top:2.6mm;color:#FFD400">'+esc(d.line)+'</div>':'')
  +(d.details?'<div id="details" style="font-size:3.8mm;font-weight:600;margin-top:2mm;line-height:1.35">'+esc(d.details)+'</div>':'')+'</div>'
  +'<div class="pricerow"><div>'+(d.save?'<div style="font-size:4.6mm;font-weight:600;color:#555">RRP <span class="strike">'+money(d.rrp)+'</span> per m²</div>':'<div style="font-size:4.6mm;font-weight:700">Our price</div>')
  +'<div style="margin-top:2mm">'+priceBig(d.price,34)+'</div><div style="font-size:5mm;font-weight:700;margin-top:1mm">per square metre</div></div>'+(d.save?circle(d.save,'a square metre'):'')+'</div>'
  +'<div class="rooms"><div style="font-size:4.8mm;font-weight:700;margin-bottom:1mm">'+(d.save?'What that saves in your home':'What it costs in your home')+'</div>'+rows+'</div>'
  +footer('Room examples are for the floor only. Your price comes from your own measure.')+'</div>';
}
function rollEnd(d){
 const size=d.len.toFixed(2)+' m × '+d.wid.toFixed(2)+' m';
 return '<div class="a5" id="label">'
  +'<div class="band"><div class="anton" style="font-size:25mm;letter-spacing:.5px">Roll end</div>'
  +'<div class="anton" id="line" style="font-size:'+Math.min(9.5,124/((d.name+(d.colour?', '+d.colour:'')).length*0.47)).toFixed(1)+'mm;line-height:1.08;margin-top:2.6mm;color:#FFD400">'+esc(d.name)+(d.colour?', '+esc(d.colour):'')+'</div>'
  +'<div style="font-size:3.9mm;font-weight:600;margin-top:2mm">One piece only. Take it away today.</div></div>'
  +'<div class="sizebox"><div><div style="font-size:3.8mm;font-weight:600;color:#d6d6d6">This piece is</div><div class="anton" id="size" style="font-size:13mm;margin-top:1.5mm;white-space:nowrap">'+size+'</div></div><div style="text-align:right"><div style="font-size:3.6mm;font-weight:600;color:#d6d6d6">Stock code</div><div class="anton" id="code" style="font-size:8.4mm;color:#FFD400;margin-top:1.5mm;white-space:nowrap">'+esc(d.code)+'</div></div></div>'
  +'<div class="pricerow" style="padding-top:6mm"><div><div style="font-size:4.8mm;font-weight:600;color:#555">RRP <span class="strike">'+money(d.rrp)+'</span></div>'
  +'<div style="font-size:5.4mm;font-weight:800;margin-top:3mm;color:#DA181C">Now</div><div style="margin-top:1mm">'+priceBig(d.price,40)+'</div><div style="font-size:4.6mm;font-weight:700;margin-top:1.5mm">for the whole piece</div></div>'+circle(d.save,d.pct+'% off')+'</div>'
  +footer('Sold as seen. Check the size against your room before you buy.')+'</div>';
}
const CSS=`*{box-sizing:border-box;margin:0;padding:0}body{background:#d9d9d9;font-family:Poppins,Inter,Arial,Helvetica,sans-serif;color:#000}
.tools{padding:14px 20px;background:#111;color:#fff;display:flex;gap:16px;align-items:center;flex-wrap:wrap}.tools button{font:600 15px Poppins,Arial,sans-serif;padding:12px 22px;border:0;border-radius:6px;background:#DA181C;color:#fff;cursor:pointer}.tools span{color:#d1d5db;font-size:13px}
.a5{width:148mm;height:210mm;margin:18px auto;background:#fff;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 2px 14px rgba(0,0,0,.2)}
.anton{font-family:Anton,Impact,'Arial Narrow',sans-serif;font-weight:400;line-height:.92;text-transform:uppercase}
.strike{position:relative;display:inline-block}.strike:after{content:'';position:absolute;left:-3%;right:-3%;top:52%;height:.09em;background:currentColor;transform:rotate(-7deg)}
.band{background:#DA181C;color:#fff;padding:7mm 10mm 5mm;flex:none}
.pricerow{padding:5mm 10mm 0;display:flex;align-items:flex-end;justify-content:space-between;flex:none}
.save{background:#000;color:#fff;border-radius:50%;width:37mm;height:37mm;flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;transform:rotate(-8deg);margin-bottom:6mm}
.rooms{margin:4mm 10mm 0;border-top:1.2mm solid #000;padding-top:2.6mm;flex:none}.room{display:grid;grid-template-columns:1.25fr .95fr .8fr 1.25fr;align-items:center;padding:2.1mm 0;border-bottom:.3mm solid #cfcfcf}
.sizebox{background:#000;color:#fff;padding:5mm 10mm;display:flex;justify-content:space-between;align-items:center;flex:none}
.foot{margin-top:auto;padding:0 10mm 6mm;display:flex;justify-content:space-between;align-items:flex-end;flex:none}
@page{size:A5 portrait;margin:0}@media print{body{background:#fff}.tools{display:none}.a5{margin:0;box-shadow:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}`;
function render(q){
 const d=read(q||{}),title=(d.kind==='rollend'?'Roll end label':'Sales label')+' · '+d.name;
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title>'
  +'<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&family=Poppins:wght@400;600;700;800&display=swap"><style>'+CSS+'</style></head><body>'
  +'<nav class="tools"><button onclick="window.print()">Print the label</button><span>A5 portrait. Choose A5 paper in the print box, or print on A4 at actual size and trim it.</span></nav>'
  +(d.kind==='rollend'?rollEnd(d):product(d))+'</body></html>';
}
module.exports={render,read,ROOMS,ROOMS_DOWN,money};
