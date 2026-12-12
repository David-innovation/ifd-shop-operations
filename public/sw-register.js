/* lets Floor Pilot be installed on a phone and show a "no signal" page instead of a blank screen */
if('serviceWorker' in navigator)window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});
