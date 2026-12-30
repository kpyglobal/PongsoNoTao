// Run movement checks in fixed game-time steps, independent of the host's frame rate.
// Loading and the start menu still run in real time.
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

function install(){
 const rn=performance.now.bind(performance),rd=Date.now.bind(Date);
 const raf=window.requestAnimationFrame.bind(window),caf=window.cancelAnimationFrame.bind(window);
 let manual=false,now=0,date=0,nid=0,skip=false,count=0;
 const pending=new Map(),ids=new Map();
 performance.now=()=>manual?now:rn();
 Date.now=()=>manual?nowDate():rd();
 function nowDate(){return date;}
 window.requestAnimationFrame=cb=>{
   const id=++nid;
   if(manual)pending.set(id,cb);
   else ids.set(id,raf(t=>{ids.delete(id);if(manual)pending.set(id,cb);else cb(t);}));
   return id;
 };
 window.cancelAnimationFrame=id=>{
   pending.delete(id);
   if(ids.has(id)){caf(ids.get(id));ids.delete(id);}
 };
 for(const C of [window.WebGLRenderingContext,window.WebGL2RenderingContext]){
   if(!C)continue;
   for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']){
     if(!C.prototype[name])continue;
     const f=C.prototype[name];
     C.prototype[name]=function(...a){if(!skip)return f.apply(this,a);};
   }
   const ext=C.prototype.getExtension;
   C.prototype.getExtension=function(name){
     const e=ext.call(this,name);
     if(e&&name==='ANGLE_instanced_arrays'&&!e.__ctl){
       e.__ctl=true;
       for(const n of ['drawArraysInstancedANGLE','drawElementsInstancedANGLE']){
         const f=e[n].bind(e);e[n]=(...a)=>{if(!skip)return f(...a);};
       }
     }
     return e;
   };
 }
 window.__ctl={
   async start(){
     const g=window.__TAO_RPG__;
     now=rn();date=rd();manual=true;
     // Other UI callbacks may arrive first. Wait until every callback queued before
     // manual time, especially the game loop, has been transferred to pending.
     for(let i=0;i<1200&&ids.size>0;i++)await new Promise(r=>setTimeout(r,50));
     if(ids.size>0)throw new Error('controlled time: browser animation callbacks did not arrive');
     return !!g;
   },
   async advance(ms,render=false){
     for(let i=0;i<100&&pending.size===0;i++)await new Promise(r=>setTimeout(r,50));
     let left=ms;
     if(left<=0)left=1;
     const steps=Math.ceil(left/50),step=left/steps;
     while(left>0.0001){
       const d=Math.min(left,step);left-=d;
       now+=d;date+=d;count++;
       const cbs=[...pending.values()];pending.clear();
       skip=!(render&&left<=0.0001);
       try{for(const cb of cbs)cb(now);}finally{skip=false;}
     }
   }
 };
}


export async function controlledTime(page) {
  await page.evaluateOnNewDocument(install);
  let active = false;
  let virtual = Date.now();
  const shot = page.screenshot.bind(page);
  page.screenshot = async (...args) => {
    if (active) await page.evaluate(() => window.__ctl.advance(1, true));
    return shot(...args);
  };
  return {
    async start() {
      await page.waitForFunction(() => window.__TAO_RPG__?.state.started, { timeout: 240000, polling: 100 });
      await page.evaluate(() => window.__ctl.start());
      virtual = Date.now();
      active = true;
    },
    now: () => (active ? virtual : Date.now()),
    async sleep(ms) {
      if (!active) return realSleep(ms);
      virtual += ms;
      await page.evaluate((ms) => window.__ctl.advance(ms, false), ms);
    },
    async frames(n) {
      for (let i = 0; i < n; i++) await this.sleep(50);
    },
  };
}

// Find room for a complete turn near the current position.
export async function facingAnchor(page) {
  return page.evaluate(async () => {
    const g = window.__TAO_RPG__;
    const p = g.playerPos();
    if (p.mode === 'canoe') {
      const water = async (x, z) => {
        if (g.canStandAt(x, z)) return false;
        const ok = await g.setCanoe(true, x, z);
        const q = g.playerPos();
        return ok && Math.abs(q.x - x) < 0.01 && Math.abs(q.z - z) < 0.01;
      };
      let found = null;
      for (const rad of [0, 5, 10, 15, 20, 25, 30, 40]) {
        const count = rad ? 16 : 1;
        for (let k = 0; k < count && !found; k++) {
          const a = k / count * Math.PI * 2;
          const x = p.x + Math.sin(a) * rad, z = p.z + Math.cos(a) * rad;
          if (!await water(x, z)) continue;
          let open = true;
          outer: for (const d of [2, 4, 6]) {
            for (let j = 0; j < 8; j++) {
              const b = j / 8 * Math.PI * 2;
              if (!await water(x + Math.sin(b) * d, z + Math.cos(b) * d)) { open = false; break outer; }
            }
          }
          if (open) found = { x, z };
        }
        if (found) break;
      }
      const result = found ?? { x: p.x, z: p.z };
      await g.setCanoe(true, result.x, result.z);
      return result;
    }
    let best = { x: p.x, z: p.z }, bestOpen = -1;
    for (let rad = 0; rad <= 30; rad += 3) {
      const count = rad ? 16 : 1;
      for (let k = 0; k < count; k++) {
        const a = k / count * Math.PI * 2;
        const x = p.x + Math.sin(a) * rad, z = p.z + Math.cos(a) * rad;
        let open = 0;
        for (let d = 0; d <= 6; d++) {
          let all = true;
          for (let j = 0; j < 16; j++) {
            const b = j / 16 * Math.PI * 2;
            if (!g.canStandAt(x + Math.sin(b) * d, z + Math.cos(b) * d)) { all = false; break; }
          }
          if (!all) break;
          open = d;
        }
        if (open > bestOpen) { best = { x, z }; bestOpen = open; }
        if (bestOpen >= 6) return best;
      }
      if (bestOpen >= 4) break;
    }
    return best;
  });
}

export async function resetFacing(page, anchor, cameraYaw) {
  await page.evaluate(async ({ anchor, cameraYaw }) => {
    const g = window.__TAO_RPG__;
    if (g.playerPos().mode === 'canoe') await g.setCanoe(true, anchor.x, anchor.z);
    else g.teleport(anchor.x, anchor.z);
    g.setCamera({ yaw: cameraYaw, snap: true });
  }, { anchor, cameraYaw });
}

// Hold the requested keys for a fixed game time, independent of the sprite shown.
// The follow camera rotates during this time. Afterwards, view the settled sprite
// from the camera angle at which the input began, and check that exact sheet row.
export async function settledFacing(page, clock, keys, anchor, cameraYaw) {
  await resetFacing(page, anchor, cameraYaw);
  await clock.frames(1);
  await page.evaluate((yaw) => window.__TAO_RPG__.setCamera({ yaw, snap: true }), cameraYaw);
  const start = await page.evaluate(() => window.__TAO_RPG__.playerPos());
  for (const k of keys) await page.keyboard.down(k);
  const duration = start.mode === 'canoe' ? 1100 : start.mode === 'scooter' ? 900 : 450;
  await clock.sleep(duration - 50);
  const before = await page.evaluate(() => window.__TAO_RPG__.playerPos());
  await clock.frames(1);
  const moving = await page.evaluate(() => ({
    p: window.__TAO_RPG__.playerPos(),
    f: window.__TAO_RPG__.facing(),
  }));
  for (const k of keys) await page.keyboard.up(k);
  await resetFacing(page, anchor, cameraYaw);
  await clock.frames(1);
  const f = await page.evaluate(() => window.__TAO_RPG__.facing());
  const moved = Math.hypot(moving.p.x - start.x, moving.p.z - start.z);
  const last = Math.hypot(moving.p.x - before.x, moving.p.z - before.z);
  const movement = last > 1e-5 ? Math.atan2(moving.p.x - before.x, moving.p.z - before.z) : NaN;
  return { ...f, moved, movement, cameraYaw };
}

export function correctFacing(f, want) {
  const dirs = ['s', 'se', 'e', 'ne', 'n', 'nw', 'w', 'sw'];
  const rel = Math.atan2(Math.sin(f.movement - f.cameraYaw), Math.cos(f.movement - f.cameraYaw));
  const k = Math.round(rel * 180 / Math.PI / 45);
  const movementDir = Number.isFinite(k) ? dirs[(k % 8 + 8) % 8] : null;
  // Require the actual movement to point at the requested direction as well.
  const target = dirs.indexOf(want) * Math.PI / 4;
  const error = Math.abs(Math.atan2(Math.sin(rel - target), Math.cos(rel - target)));
  return f.moved > 0.15 && movementDir === want && error < 0.12 && f.dir === want;
}
