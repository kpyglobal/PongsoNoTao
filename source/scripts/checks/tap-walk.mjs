// playfix r2b F36: click-to-walk works when the camera is zoomed out to village scale: an NPC beyond 12 m, tapped on
// screen at a zoomed-out camera, is walked to. Tries 16 compass directions at 15 / 18 / 22 m around the player (some spots are not
// reachable on foot) and needs at least one tap on a person farther than 12.5 m to start a walk and close the distance.
// The opening dialogue is replayed until every line is finished. Complete it normally before testing free walking.
import { withMobileGame, DESKTOP, makeChecker } from './_mobile.mjs';

const t = makeChecker('tap-walk');

await withMobileGame(Number(process.env.PORT || 8929), DESKTOP, async ({ page, ev, clock }) => {
  const sleep = (ms) => clock.sleep(ms);
  const finishOpening = async () => {
    // Quest checks run every 500 ms; require two clear intervals so delayed opening lines cannot return.
    let clear = 0;
    for (let i = 0; i < 40; i++) {
      await ev(() => {
        const g = window.__TAO_RPG__;
        for (let n = 0; n < 100 && g.mode() === 'dialogue' && g.dialogueLeft() > 0; n++) {
          g.finishTyping();
          g.advanceDialogue();
        }
      });
      await sleep(500);
      const isClear = await ev(() => window.__TAO_RPG__.mode() === 'explore' && window.__TAO_RPG__.openModals().length === 0);
      clear = isClear ? clear + 1 : 0;
      if (clear >= 2) return true;
    }
    return false;
  };
  const npcId = await ev(() => window.__TAO_RPG__.npcSys.actors.find((a) => a.def.role !== 'passerby' && a.interactId).def.id);
  const openingDone = await finishOpening();
  t.ok('the opening dialogue is finished and the player can walk freely', openingDone);
  if (!openingDone) { t.done(); return; }
  await ev(() => {
    const g = window.__TAO_RPG__;
    const h = g.places.harbor;
    g.teleport(h.x + 2, h.z + 6);
    g.zoomTo(46);
  });
  await sleep(1200);
  let won = null;
  let tried = 0;
  for (let k = 0; k < 48 && !won; k++) {
    const spot = await ev(([id, k]) => {
      const g = window.__TAO_RPG__;
      g.zoomTo(46);
      const me = g.playerPos();
      const a = ((k % 16) / 16) * Math.PI * 2;
      const R = [18, 15, 22][Math.floor(k / 16)];
      const p = g.placeNpc(id, me.x + Math.cos(a) * R, me.z + Math.sin(a) * R);
      const s = g.npcScreen(id);
      const free = s && document.elementFromPoint(s.x, s.y)?.tagName === 'CANVAS'; // not under the HUD
      if (p && s && free && Math.hypot(p.x - me.x, p.z - me.z) > 12.5) return { p, me };
      return null;
    }, [npcId, k]);
    if (!spot) continue;
    await page.waitForFunction((id) => window.__TAO_RPG__.npcHasSprite(id), { timeout: 8000 }, npcId).catch(() => {});
    await sleep(400);
    const s = await ev((id) => window.__TAO_RPG__.npcScreen(id), npcId);
    if (!s) continue;
    tried++;
    await ev(() => window.__TAO_RPG__.zoomTo(46)); // the village camera resets the zoom on entering / leaving a village: hold the wide view
    await page.mouse.click(s.x, s.y);
    await sleep(500);
    const st = await ev(() => window.__TAO_RPG__.autoState());
    if (!st.goal) {
      console.log('no walk from direction', k, JSON.stringify(await ev((id) => { const g = window.__TAO_RPG__; const a = g.npcSys.byId(id); return { mode: g.mode(), vis: a.visible, spr: !!a.sprite, meshVis: a.sprite?.mesh.visible, toast: document.querySelector('#unlock-toast')?.textContent ?? '' }; }, npcId)));
      continue; // no path from this side: try another direction
    }
    await sleep(3000);
    const me = await ev(() => window.__TAO_RPG__.playerPos());
    const d0 = Math.hypot(spot.p.x - spot.me.x, spot.p.z - spot.me.z);
    const d1 = Math.hypot(spot.p.x - me.x, spot.p.z - me.z);
    won = { d0, d1 };
  }
  t.ok('a person beyond 12 m was tapped at the zoomed-out camera', tried > 0, `tried ${tried}`);
  t.ok('the tap started a walk toward him and the distance shrank', !!won && won.d1 < won.d0 - 2.5, won ? `${won.d0.toFixed(1)} -> ${won.d1.toFixed(1)} m` : 'no direction produced a walk');
  t.done();
}, { controlled: true });
