// playfix r2b F36: click-to-walk works when the camera is zoomed out to village scale: an NPC about 20 m away, tapped on
// screen at a zoomed-out camera, is walked to. Live loop, desktop viewport. Fails (exit 1) when the player does not move toward him.
import { withMobileGame, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('tap-walk');

await withMobileGame(Number(process.env.PORT || 8929), DESKTOP, async ({ page, ev }) => {
  const npcId = await ev(() => window.__TAO_RPG__.npcSys.actors.find((a) => a.def.role !== 'passerby' && a.interactId).def.id);
  await ev((id) => {
    const g = window.__TAO_RPG__;
    g.closeAll();
    const h = g.places.harbor;
    g.teleport(h.x + 2, h.z + 6);
    g.zoomTo(46);
  }, npcId);
  await sleep(1200);
  // put him 18 m away in the first compass direction where he is on screen
  const spot = await ev((id) => {
    const g = window.__TAO_RPG__;
    const me = g.playerPos();
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const p = g.placeNpc(id, me.x + Math.cos(a) * 18, me.z + Math.sin(a) * 18);
      g.npcSys.byId?.(id);
      const s = g.npcScreen(id);
      const free = s && document.elementFromPoint(s.x, s.y)?.tagName === 'CANVAS'; // not under the HUD
      if (p && s && free && Math.hypot(p.x - me.x, p.z - me.z) > 12.5) return { s, p, me };
    }
    return null;
  }, npcId);
  t.ok('an NPC beyond 12 m is on screen at the zoomed-out camera', !!spot);
  if (spot) {
    await page.waitForFunction((id) => window.__TAO_RPG__.npcHasSprite(id), { timeout: 15000 }, npcId).catch(() => {});
    await sleep(500);
    const s = await ev((id) => window.__TAO_RPG__.npcScreen(id), npcId);
    const d0 = Math.hypot(spot.p.x - spot.me.x, spot.p.z - spot.me.z);
    console.log('pre', JSON.stringify(await ev(([id, x, y]) => { const g = window.__TAO_RPG__; return { sprite: g.npcHasSprite(id), mode: g.mode(), el: document.elementFromPoint(x, y)?.tagName }; }, [npcId, s.x, s.y])), JSON.stringify(s));
    await page.mouse.click(s.x, s.y);
    await sleep(3500);
    const me = await ev(() => window.__TAO_RPG__.playerPos());
    console.log('toast:', await ev(() => document.querySelector('#unlock-toast')?.textContent ?? ''));
    const d1 = Math.hypot(spot.p.x - me.x, spot.p.z - me.z);
    t.ok('tapping him at village zoom walks the party toward him', d1 < d0 - 2.5, `${d0.toFixed(1)} -> ${d1.toFixed(1)} m`);
  }
  t.done();
});
