// r6-toast A: notices live in ONE stack, upper right under the top-right buttons; they never cover the top-left HUD, the dialogue
// panel + its buttons, the bottom controls or the open menu drawer; identical notices are one card; the walk / ride hints show once
// ever (a localStorage flag that survives a reload). Phones 390x844, 360x740, 740x360 landscape, and a 1280x800 desktop.
import { withMobileGame, IPHONE, DESKTOP, sleep, makeChecker } from './_mobile.mjs';

const t = makeChecker('toast-layout');
const VIEWS = [
  ['phone 390x844', IPHONE, null],
  ['phone 360x740', IPHONE, { width: 360, height: 740, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ['landscape 740x360', IPHONE, { width: 740, height: 360, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: true }],
  ['desktop 1280x800', DESKTOP, null],
];

const AVOID = ['.hud-brand', '#clock-chip', '#clock-pop', '#party-bar .pm', '.party-split', '.tide-pill', '.quest-trackers > *', '.quest-trackers button', '.quest-trackers', '#dialogue', '#dialogue button', '#cam-btns', '#cam-drawer', '#btn-cam-toggle', '#btn-act', '.vpad', '#minimap'];

const measure = (avoid) => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && cs.display !== 'none' && cs.visibility !== 'hidden'; };
  const cards = [...document.querySelectorAll('#unlock-toast .toast-card')].filter(vis).map((e) => e.getBoundingClientRect());
  const btns = [...document.querySelectorAll('.hud-right button')].filter(vis).map((e) => e.getBoundingClientRect());
  const hit = [];
  for (const sel of avoid) {
    for (const e of document.querySelectorAll(sel)) {
      if (!vis(e)) continue;
      const b = e.getBoundingClientRect();
      for (const c of cards) if (c.left < b.right - 1 && c.right > b.left + 1 && c.top < b.bottom - 1 && c.bottom > b.top + 1) hit.push(sel);
    }
  }
  const box = document.getElementById('unlock-toast');
  return {
    n: cards.length,
    right: Math.max(...cards.map((c) => c.right)), left: Math.min(...cards.map((c) => c.left)), top: Math.min(...cards.map((c) => c.top)), bottom: Math.max(...cards.map((c) => c.bottom)),
    btnBottom: Math.max(...btns.map((b) => b.bottom)), vw: innerWidth, vh: innerHeight,
    pe: getComputedStyle(box).pointerEvents, cardPe: [...document.querySelectorAll('#unlock-toast .toast-card')].map((e) => getComputedStyle(e).pointerEvents),
    hit: [...new Set(hit)],
  };
};

for (const [label, device, vp] of VIEWS) {
  await withMobileGame(8941, device, async ({ page, ev }) => {
    if (vp) { await page.setViewport(vp); await sleep(400); }
    const max = vp && vp.height < 460 ? 1 : 3;
    await ev(() => {
      const g = window.__TAO_RPG__; g.closeAll(); window.__TAO_UI__.setTrackerCollapsed?.(false); g.talkTo('elder_yayo');
      // the English clock chip ("Day · Flying fish season") is the widest the chip gets: the stack must clear it too
      const per = document.getElementById('cc-per'); const sea = document.getElementById('cc-sea');
      if (per) per.textContent = 'Day'; if (sea) sea.textContent = 'Flying fish season';
    });
    await sleep(500);
    await ev(() => {
      const g = window.__TAO_RPG__;
      g.toast('新任務', '族語詞卡收集 20 個詞 等 2 項');
      g.toast('族語詞卡', '學會新詞：一二三');
      g.toast('下車步行', '現在用走的。想再騎，按 M 或再點一次「步行｜機車」。');
      g.toast('另一則', '很長很長的提示文字要換行而不是撐滿整個畫面的寬度，真的很長很長很長很長');
    });
    await sleep(500);
    for (const drawer of [false, true]) {
      if (drawer) { await ev(() => document.getElementById('btn-cam-toggle')?.click()); await sleep(400); }
      const m = await ev(measure, AVOID);
      const tag = `${label}${drawer ? ' + menu open' : ''} (dialogue open)`;
      t.ok(`${tag}: stack shows, at most ${max} cards`, m.n >= 1 && m.n <= max, JSON.stringify({ n: m.n }));
      t.ok(`${tag}: upper right, under the top-right buttons`, m.right >= m.vw - (max === 1 ? 120 : 20) && m.top >= m.btnBottom - 1 && m.bottom < m.vh * 0.6 && m.left >= m.vw * 0.25, JSON.stringify(m));
      t.ok(`${tag}: width capped (wraps, never spans the screen)`, m.right - m.left <= Math.min(260, m.vw - 16), `${Math.round(m.right - m.left)}px`);
      t.ok(`${tag}: no tap taken (pointer-events none)`, m.pe === 'none' && m.cardPe.every((p) => p === 'none'), JSON.stringify(m.cardPe));
      t.ok(`${tag}: covers no HUD / dialogue / controls`, m.hit.length === 0, JSON.stringify(m.hit));
    }
    // dedupe: the same notice twice (and again) is one card; a repeated 新任務 rewrites its card
    await ev(() => { window.__TAO_RPG__.closeAll(); });
    await sleep(3800);
    const d = await ev(() => {
      const g = window.__TAO_RPG__;
      const n = () => document.querySelectorAll('#unlock-toast .toast-card').length;
      const out = { start: n() };
      g.toast('測試', '內容一'); g.toast('測試', '內容一'); g.toast('測試', '內容一');
      out.same = n();
      g.toast('新任務', 'A 任務'); g.toast('新任務', 'B 任務 等 2 項');
      out.quest = [...document.querySelectorAll('#unlock-toast .toast-card')].filter((e) => e.textContent.includes('新任務')).length;
      out.questText = [...document.querySelectorAll('#unlock-toast .toast-card')].map((e) => e.textContent).join('|');
      return out;
    });
    t.ok(`${label}: identical toasts -> one card`, d.start === 0 && d.same === 1, JSON.stringify(d));
    t.ok(`${label}: repeated 新任務 -> one card, newest text`, d.quest === 1 && d.questText.includes('B 任務') && !d.questText.includes('A 任務'), JSON.stringify(d));
  });
}

// hint-once: toggle walk / ride twice -> each hint shown once; flag survives a reload
await withMobileGame(8941, DESKTOP, async ({ page, ev }) => {
  await ev(() => {
    try { for (const k of Object.keys(localStorage)) if (k.startsWith('tao-hint-seen-')) localStorage.removeItem(k); } catch { /* ignore */ }
    const g = window.__TAO_RPG__; g.setFlag('has_scooter'); g.setFlag('scooter_ridden');
  });
  const cards = () => ev(() => [...document.querySelectorAll('#unlock-toast .toast-card')].map((e) => e.textContent));
  const toggle = async () => { await ev(() => window.__TAO_RPG__.toggleScooter()); await sleep(250); };
  const walkHint = (cs) => cs.filter((c) => c.includes('下車步行')).length;
  const rideHint = (cs) => cs.filter((c) => /騎|機車/.test(c) && !c.includes('下車步行')).length;
  await toggle(); const c1 = await cards(); await sleep(3800); // ride
  await toggle(); const c2 = await cards(); await sleep(3800); // walk
  await toggle(); const c3 = await cards(); await sleep(3800); // ride again
  await toggle(); const c4 = await cards(); await sleep(3800); // walk again
  const onFoot = await ev(() => window.__TAO_RPG__.playerPos().scooter === false);
  t.ok('first ride hint shows once', rideHint(c1) === 1 && rideHint(c3) === 0, JSON.stringify({ c1, c3 }));
  t.ok('first walk hint (下車步行) shows once, not the second time', walkHint(c2) === 1 && walkHint(c4) === 0, JSON.stringify({ c2, c4 }));
  t.ok('the toggle itself still works (4 taps = back on foot)', onFoot);
  await toggle();
  t.ok('toggle still flips to the scooter', (await ev(() => window.__TAO_RPG__.playerPos().scooter)) === true);
  const flags = await ev(() => Object.keys(localStorage).filter((k) => k.startsWith('tao-hint-seen-')).sort());
  t.ok('seen flags stored', flags.includes('tao-hint-seen-scooter-off') && flags.includes('tao-hint-seen-scooter-on'), JSON.stringify(flags));
  // reload: still never shown
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__TAO_RPG__?.ready, { timeout: 240000, polling: 250 });
  await ev(() => { const g = window.__TAO_RPG__; g.clearSave?.(); g.selectOrigin?.('yayo', 'm', 'boat'); });
  await page.waitForFunction(() => window.__TAO_RPG__.state.started, { timeout: 60000, polling: 250 });
  await ev(() => {
    const g = window.__TAO_RPG__; g.skipArrival?.();
    for (let i = 0; i < 40 && g.mode() !== 'explore'; i++) { g.closeAll(); if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); } }
    g.setFlag('has_scooter'); g.setFlag('scooter_ridden');
  });
  await sleep(3800);
  await toggle(); const r1 = await cards(); await sleep(3800);
  await toggle(); const r2 = await cards();
  t.ok('after reload: no ride / walk hint again', walkHint(r1) + walkHint(r2) + rideHint(r1) + rideHint(r2) === 0, JSON.stringify({ r1, r2 }));
});
t.done();
