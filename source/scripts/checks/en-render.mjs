// r3d: English interface mode shows no Chinese anywhere. Boots with ?ui=en, seeds the save (album sets, rewards, stories, codex, achievements ...),
// opens every reachable view / overlay / tab at 390x844 and 1280x800 and collects every visible text node, ::before/::after text and
// title / aria-label / alt / placeholder attribute. FAILS on any CJK character outside the narrow allowlist below
// (Tao-language lines and words, native names). Prints every offender with its element path + text.
import { withGame } from './_lib.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VIEWPORTS = process.env.EN_VP ? [process.env.EN_VP.split('x').map(Number)] : [[390, 844, 2], [1280, 800, 1]];

/** Allowlist: an element (or an ancestor) matching one of these selectors may carry CJK. Reason per entry. */
const ALLOW = [
  // [selector the element (or an ancestor) matches, reason, kinds of finding it covers]
  // (Tao-language lines and words are written in Latin script, so they never reach this list; the 達悟 name is not shown by the UI)
  ['[data-ui-lang="zh"], [data-ui-lang="zhen"]', 'language button 中文 / 中文＋English: native names of the interface languages, never translated', ['text']],
  ['[role="radiogroup"][aria-label^="介面語言"]', 'label of the interface-language toggle: written in both languages on purpose (中文 / English picker)', ['@aria-label']],
  ['[data-dlg-lang="zh"]', 'dialogue-language button 繁中: native name of the language (like 中文)', ['text']],
];

const SCAN = () => {
  const CJK = /[　-〿㐀-鿿豈-﫿＀-￯]/;
  const path = (e) => {
    const out = [];
    for (let a = e; a && a !== document.body && out.length < 5; a = a.parentElement) out.push(a.tagName.toLowerCase() + (a.id ? '#' + a.id : '') + (a.classList.length ? '.' + [...a.classList].slice(0, 2).join('.') : ''));
    return out.reverse().join(' > ');
  };
  const visible = (e) => {
    for (let a = e; a && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    }
    return e.getClientRects().length > 0;
  };
  const hits = [];
  const root = document.getElementById('ui-root') ?? document.body;
  const add = (kind, e, text) => hits.push({ kind, path: path(e), text: text.replace(/\s+/g, ' ').trim().slice(0, 90), el: e });
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (!CJK.test(n.data)) continue;
    const e = n.parentElement;
    if (!e || ['SCRIPT', 'STYLE'].includes(e.tagName) || !visible(e)) continue;
    add('text', e, n.data);
  }
  for (const e of root.querySelectorAll('*')) {
    if (!visible(e)) continue;
    for (const a of ['title', 'aria-label', 'alt', 'placeholder']) { const v = e.getAttribute(a); if (v && CJK.test(v)) add('@' + a, e, v); }
    if (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') { if (CJK.test(e.value ?? '') && e.type !== 'hidden') add('value', e, e.value); }
    for (const ps of ['::before', '::after']) { const c = getComputedStyle(e, ps).content; if (c && c !== 'none' && c !== 'normal' && CJK.test(c)) add(ps, e, c); }
  }
  return hits;
};

/** views that must really have been on screen at least once (a check that never opened them proves nothing) */
const MUST_SEE = ['#title-screen', '#origin-screen', '#arrival-screen', '#hud', '#travel-sheet .travel-pin', '#help-sheet', '#dialogue', '#minigame', '#end-card', '#story-paper', '.tc-card', '#unlock-toast.show, #unlock-toast.on, #unlock-toast[data-open], #unlock-toast > *', '.alb-reward', '.alb-group-bar', '#nb-list .nb-cell', '.quest-tracker:not([hidden])', '.vf-root', '#nb-ap-music', '.nb-chip', '#interact-prompt.show', '#loot-layer > *'];
const state = { seen: new Set(), hits: new Map(), allowed: new Map(), steps: [], errors: [] };
async function scan(page, label, ev) {
  const RUN = (SCAN, ALLOW) => {
    const out = [];
    for (const h of SCAN()) {
      const why = ALLOW.find(([sel, , kinds]) => kinds.includes(h.kind) && h.el.closest(sel));
      delete h.el;
      out.push({ ...h, allow: why ? why[1] : null });
    }
    return out;
  };
  const hits = await page.evaluate(`(${RUN.toString()})(${SCAN.toString()}, ${JSON.stringify(ALLOW)})`);
  const seen = await page.evaluate((sels) => sels.filter((q) => [...document.querySelectorAll(q)].some((e) => { for (let a = e; a && a !== document.documentElement; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.display === 'none' || cs.visibility === 'hidden') return false; } return e.getClientRects().length > 0; })), MUST_SEE);
  for (const q of seen) state.seen.add(q);
  let n = 0;
  for (const h of hits) {
    const key = `${h.kind}|${h.path}|${h.text}`;
    if (h.allow) { if (!state.allowed.has(key)) state.allowed.set(key, { ...h, view: label }); continue; }
    n++;
    if (!state.hits.has(key)) state.hits.set(key, { ...h, view: label });
  }
  state.steps.push(`${label}: ${n}`);
}
const tryStep = async (label, fn) => { try { await fn(); } catch (e) { state.errors.push(`${label}: ${String(e).slice(0, 160)}`); } };

await withGame('en-render', 8914, async (page, ev) => {
  const vpSet = async (w, h, dpr) => { await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr, hasTouch: false, isMobile: false }); await sleep(250); };
  const clickAll = async (sel, label, { limit = 40, then } = {}) => {
    const n = await ev((s) => document.querySelectorAll(s).length, sel);
    for (let i = 0; i < Math.min(n, limit); i++) {
      const ok = await ev(({ s, i }) => { const e = document.querySelectorAll(s)[i]; if (!e) return false; e.click(); return true; }, { s: sel, i });
      if (!ok) break;
      await sleep(180);
      await scan(page, `${label}[${i}]`, ev);
      if (then) await then(i);
    }
    return n;
  };
  // --- seed
  await ev(() => {
    const g = window.__TAO_RPG__; g.skipArrival?.(); g.closeAll(); g.pauseSim?.(true);
  });
  const seeded = await ev(() => {
    const g = window.__TAO_RPG__; const out = {};
    try {
      const C = g.collections;
      for (const grp of C.snapshot().groups) for (const it of grp.items) { try { C.record(grp.kind, it.id); } catch {} }
      for (const grp of C.snapshot().groups) { try { C.claim(grp.id); } catch {} }
      for (const st of g.stories.defs.values()) g.stories.seen.add(st.id);
      out.collections = C.snapshot().groups.map((x) => `${x.id}:${x.found}/${x.total}`).join(' ');
    } catch (e) { out.collErr = String(e); }
    return out;
  });
  state.seed = seeded;
  await ev(() => {
    const g = window.__TAO_RPG__; const E = g.questEngine;
    // a mix: the first 60 % of the quests finished (their side / photo / language lines open up), the rest active or locked
    const defs = E.defs.filter((q) => q.line !== 'photo');
    for (const q of defs.slice(0, Math.ceil(defs.length * 0.6))) { try { g.completeQuest(q.id); } catch {} }
    // the word / recipe / item tabs: everything known
    for (const e of g.content ? [] : []) void e;
    for (let i = 0; i < 30 && g.mode() !== 'explore'; i++) { g.closeAll(); if (g.dialogueLeft() > 0) { g.finishTyping(); g.advanceDialogue(); } }
    g.closeAll();
  });
  state.seed2 = await ev(() => { const g = window.__TAO_RPG__; return { done: g.questCounts?.() , mode: g.mode(), glossary: g.state.glossary.length, recipes: g.state.recipes.length, album: g.state.album?.length, stories: g.stories.list().length }; });

  for (const [w, h, dpr] of VIEWPORTS) {
    const V = `${w}x${h}`;
    await vpSet(w, h, dpr);
    await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); });
    await scan(page, `${V} explore HUD`, ev);
    // journal tabs
    for (const tab of ['main', 'side', 'album', 'codex', 'stories', 'save']) {
      await tryStep(`${V} journal ${tab}`, async () => {
        await ev((t) => { window.__TAO_RPG__.closeAll(); window.__TAO_UI__.openJournalTab(t); }, tab);
        await sleep(500);
        await scan(page, `${V} journal:${tab}`, ev);
        // chips / group strips
        const chipSel = '#nb-list .nb-chip, #nb-list .nb-giver-chip, #journal .nb-chip, #journal .nb-giver-chip';
        await clickAll(chipSel, `${V} ${tab} chip`, { limit: 30, then: async () => {
          await clickAll('#nb-list .nb-cell', `${V} ${tab} chip-cell`, { limit: 6 });
        } });
        await clickAll('#nb-list .nb-cell', `${V} ${tab} cell`, { limit: 30 });
        // pages
        for (let p = 0; p < 6; p++) {
          const moved = await ev(() => { const b = document.querySelector('.nb-pg.next:not([disabled])'); if (!b) return false; b.click(); return true; });
          if (!moved) break;
          await sleep(500);
          await scan(page, `${V} ${tab} page+${p + 1}`, ev);
          await clickAll('#nb-list .nb-cell', `${V} ${tab} p${p + 1}-cell`, { limit: 12 });
        }
        // buttons inside the detail pane (reward, story, ...)
        await clickAll('#nb-detail button:not([data-ui-lang]), #nb-detail .nb-cell', `${V} ${tab} detail-btn`, { limit: 12 });
      });
    }

    // --- everything else (HUD states, help, travel map, dialogue, toasts, minigames, photos, end card ...)
    await tryStep(`${V} tracker`, async () => {
      await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); const E = g.questEngine; const act = [...E.active.keys()]; if (act[0]) E.track(act[0]); g.refreshQuestUi(); });
      await sleep(300);
      await scan(page, `${V} tracker main`, ev);
      await clickAll('.qt-card, #quest-tracker button', `${V} tracker btn`, { limit: 6 });
      await ev(() => window.__TAO_RPG__.closeAll());
    });
    await tryStep(`${V} help`, async () => {
      await ev(() => window.__TAO_RPG__.showHelp(false)); await sleep(400);
      await scan(page, `${V} help`, ev);
      await clickAll('#help-sheet button, #help-sheet [role="tab"]', `${V} help btn`, { limit: 10 });
      await ev(() => window.__TAO_RPG__.closeAll());
    });
    await tryStep(`${V} travel`, async () => {
      await ev(() => { document.getElementById('btn-travel').click(); }); await sleep(800);
      await scan(page, `${V} travel map`, ev);
      await ev(() => { document.getElementById('travel-close').click(); }); await sleep(300);
    });
    await tryStep(`${V} settings tabs`, async () => {
      await ev(() => { window.__TAO_RPG__.closeAll(); window.__TAO_UI__.openJournalTab('save'); }); await sleep(500);
      await clickAll('#nb-detail button:not([data-ui-lang]), #nb-list button:not([data-ui-lang])', `${V} settings btn`, { limit: 40 });
      await scan(page, `${V} settings`, ev);
      await ev(() => window.__TAO_RPG__.closeAll());
    });
    await tryStep(`${V} toast`, async () => {
      await ev(() => { window.__TAO_UI__.toast('Test', 'A toast body'); }); await sleep(300);
      await scan(page, `${V} toast`, ev);
      await ev(() => { const g = window.__TAO_RPG__; g.cardsAuto?.(true); for (const id of ['rc-boiled-taro']) g.unlockRecipe?.(id); }); await sleep(600);
      await scan(page, `${V} card/postcard`, ev);
      for (let i = 0; i < 6; i++) { await ev(() => window.__TAO_RPG__.cardTap?.()); await sleep(250); await scan(page, `${V} card tap ${i}`, ev); }
      await ev(() => { const g = window.__TAO_RPG__; g.cardsAuto?.(false); g.closeAll(); });
    });
    await tryStep(`${V} minigames`, async () => {
      // r4: an earlier step taps every settings button (incl. 採集時機綠區 關); the panels need the window ON
      await ev(() => localStorage.removeItem('tao-timing-window'));
      for (const k of ['taro', 'fish', 'reef', 'clear', 'plant', 'mend']) {
        await ev((k) => { const g = window.__TAO_RPG__; g.closeAll(); g.minigameStart(k); }, k); await sleep(500);
        await scan(page, `${V} minigame ${k}`, ev);
        await ev(() => { const g = window.__TAO_RPG__; g.minigameHit?.(); }); await sleep(400);
        await scan(page, `${V} minigame ${k} after hit`, ev);
        await ev(() => { const g = window.__TAO_RPG__; g.closeMinigame?.(); g.closeAll(); }); await sleep(200);
      }
    });
    await tryStep(`${V} end card`, async () => {
      await ev(() => window.__TAO_RPG__.openEndCard()); await sleep(900);
      await scan(page, `${V} end card`, ev);
      await clickAll('.end-card button, #end-card button', `${V} end btn`, { limit: 6 });
      await ev(() => { const g = window.__TAO_RPG__; g.closeEndCard?.(); g.closeAll(); });
    });
    await tryStep(`${V} viewfinder`, async () => {
      for (const sp of ['ps_p01', 'ps_p10']) {
        const ok = await ev(async (sp) => window.__TAO_RPG__.viewfinder.open(sp), sp); await sleep(700);
        await scan(page, `${V} viewfinder ${sp}`, ev);
        await ev(() => { const g = window.__TAO_RPG__; g.viewfinder.shutter(); }); await sleep(600);
        await scan(page, `${V} viewfinder shutter ${sp}`, ev);
        await ev(() => { const g = window.__TAO_RPG__; g.viewfinder.close(); g.closeAll(); }); await sleep(200);
        void ok;
      }
    });
    await tryStep(`${V} prompts`, async () => {
      // the interact prompt next to every kind of target: NPCs (one per role), gather / observe nodes, world objects
      const pts = await ev(() => {
        const g = window.__TAO_RPG__; const out = [];
        const seen = new Set();
        for (const a of g.npcSys.actors) { const k = a.def.role ?? a.def.kind ?? ''; if (seen.has(k)) continue; seen.add(k); out.push({ x: a.x, z: a.z, what: `npc:${a.def.id}` }); }
        for (const n of g.gatherSpots().slice(0, 30)) out.push({ x: n.x, z: n.z, what: `gather:${n.id}` });
        const ik = new Set();
        for (const it of g.interactables()) { if (ik.has(it.kind)) continue; ik.add(it.kind); out.push({ x: it.x, z: it.z, what: `it:${it.kind}` }); }
        return out;
      });
      for (const p of pts) {
        const label = await ev(({ x, z }) => { const g = window.__TAO_RPG__; g.closeAll(); g.teleport(x + 0.9, z + 0.4); return g.promptInfo().label; }, p);
        await ev((l) => window.__TAO_UI__.setPrompt(l), label); await sleep(60);
        await scan(page, `${V} prompt ${p.what}`, ev);
      }
      await ev(() => window.__TAO_UI__.setPrompt(null));
      // gather / loot popup
      await ev(() => { const g = window.__TAO_RPG__; g.popLoot('+1 Test'); const n = g.gatherSpots()[0]; if (n) g.gather(n.id); }); await sleep(300);
      await scan(page, `${V} loot popup`, ev);
      await ev(() => window.__TAO_RPG__.closeAll());
    });
    await tryStep(`${V} collection toasts`, async () => {
      // a group completing (toast + reward), as the player would see it
      await ev(() => { const g = window.__TAO_RPG__; const C = g.collections; C.load(undefined); g.closeAll(); for (const grp of C.snapshot().groups.slice(0, 3)) for (const it of grp.items) C.record(grp.kind, it.id); g.saveNow(); });
      for (let i = 0; i < 5; i++) { await sleep(500); await scan(page, `${V} collection complete ${i}`, ev); await ev(() => { window.__TAO_RPG__.cardTap?.(); }); }
      await ev(() => { const g = window.__TAO_RPG__; g.closeAll(); });
    });
    await tryStep(`${V} dialogues`, async () => {
      const npcs = await ev(() => window.__TAO_RPG__.npcSys.actors.map((a) => ({ id: a.def.id, role: a.def.role ?? a.def.kind ?? '', village: a.def.village ?? '' })));
      const seen = new Set(); const pick = [];
      for (const n of npcs) { const k = `${n.role}|${n.village}`; if (!seen.has(k)) { seen.add(k); pick.push(n); } }
      for (const n of pick.slice(0, 40)) {
        await tryStep(`${V} dialogue ${n.id}`, async () => {
          await ev((id) => { const g = window.__TAO_RPG__; g.closeAll(); g.talkTo(id); }, n.id); await sleep(400);
          await scan(page, `${V} npc-prompt/dialogue ${n.id}(${n.role})`, ev);
          for (let i = 0; i < 8; i++) {
            const left = await ev(() => { const g = window.__TAO_RPG__; g.finishTyping(); return g.dialogueLeft(); });
            await sleep(120);
            await scan(page, `${V} dialogue ${n.id} line ${i}`, ev);
            if (left <= 0) break;
            await ev(() => window.__TAO_RPG__.advanceDialogue());
            await sleep(150);
          }
          await ev(() => window.__TAO_RPG__.closeAll());
        });
      }
    });
    await ev(() => { window.__TAO_RPG__.closeAll(); });
  }
  state.done = true;
  return { offenders: state.hits.size, stepErrors: state.errors.length, viewsOpened: state.seen.size, allowlistReasons: [...new Set([...state.allowed.values()].map((a) => a.allow))].sort() };
}, { query: `ui=${process.env.EN_UI ?? 'en'}`, pre: async (page, ev) => {
  // the opening screens: title → party / origin → arrival (ways of getting to the island)
  for (const [name, fn] of [
    ['title', () => window.__TAO_UI__.showTitle()],
    ['origin', () => window.__TAO_UI__.showOrigin()],
    ['arrival', () => window.__TAO_UI__.showArrival()],
  ]) {
    for (const [w, h, dpr] of VIEWPORTS) {
      await tryStep(`screen ${name}`, async () => {
        await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr, hasTouch: false, isMobile: false });
        await ev(fn); await sleep(400);
        await scan(page, `${w}x${h} screen:${name}`, ev);
      });
    }
  }
} });

const rows = [...state.hits.values()];
console.log(`steps: ${state.steps.length}`);
if (process.env.EN_STEPS) console.log(state.steps.join('\n'));
console.log(`seed: ${JSON.stringify(state.seed)} ${JSON.stringify(state.seed2)}`);
if (state.errors.length) console.log('STEP ERRORS:\n  ' + state.errors.join('\n  '));
const unseen = MUST_SEE.filter((q) => !state.seen.has(q));
console.log(`views opened: ${state.seen.size}/${MUST_SEE.length}${unseen.length ? ' NOT SEEN: ' + unseen.join(' ; ') : ''}`);
console.log(`allowlisted: ${state.allowed.size}`);
for (const a of state.allowed.values()) console.log(`  ok [${a.allow}] ${a.kind} ${a.text}`);
console.log(`OFFENDERS: ${rows.length}`);
for (const r of rows) console.log(`  ${r.view} | ${r.kind} | ${r.path} | ${r.text}`);
const bad = rows.length || unseen.length || state.errors.length;
console.log(bad ? 'FAIL en-render' : 'PASS en-render');
if (bad) process.exitCode = 1;
