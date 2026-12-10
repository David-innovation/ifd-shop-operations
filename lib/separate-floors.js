'use strict';
// Retire cross-floor geometry without moving or duplicating measured areas.
// Existing combined landing/stair records retain their quantities and history.
function separate(input) {
 const rooms=structuredClone(input);
 for(const [key,r] of Object.entries(rooms)) {
  const p=r.drawing;if(!p)continue;
  for(const d of p.doors||[]) {
   const target=d.partner?.split(':')[0]||d.toRoom,other=rooms[target]?.drawing;
   if(other&&((p.level&&other.level&&p.level!==other.level)||p.stairTo===target||other.stairTo===key)) {
    d.partner='';d.toRoom='';
   }
  }
 }
 for(const r of Object.values(rooms))if(r.drawing){r.drawing.stairTo='';r.drawing.stairDirection='';}
 return rooms;
}
/* Doorways only join rooms on the same floor. Staircase links between floors are kept. */
function separateDoors(input){
 const rooms=structuredClone(input);
 for(const r of Object.values(rooms)){const p=r.drawing;if(!p)continue;for(const d of p.doors||[]){const target=d.partner?.split(':')[0]||d.toRoom,other=rooms[target]?.drawing;if(other&&p.level&&other.level&&p.level!==other.level){d.partner='';d.toRoom='';}}}
 return rooms;
}
module.exports={separate,separateDoors};
