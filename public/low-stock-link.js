'use strict';
/* The start screen shows a quiet Low stock row while any stocked product is running low. */
document.addEventListener('DOMContentLoaded',()=>{async function update(){try{const r=await fetch('/api/low-stock');if(!r.ok)return;const d=await r.json(),o=window.ifdToday=window.ifdToday||{};if(o.low!==d.count){o.low=d.count;window.dispatchEvent(new CustomEvent('ifd-today-refresh'));}}catch(e){}}update();setInterval(update,300000);});
