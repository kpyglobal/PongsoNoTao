import type { Typewriter } from './typewriter';
import { DialogueBox, type DlgViewLang } from './dialogueBox';
import { sfxShutter } from '../systems/audio/sfx';
import { menuSfx } from './menuSound';
import { assetUrl } from '../core/paths';
import { portraitUrl } from '../systems/ceremonial';
import type { Gender, GameState, LangMode } from '../core/state';
import { PERIODS, SEASONS, type Period, type Season } from '../core/timeSeason';
import type { GlossaryEntry, MilestoneEntry, PlayableOrigin, UiContent } from '../core/content';
import type { ItemDef, RecipeDef } from '../content/types';
import type { CodexVM } from './codex';
import { fxOn, zoomButton } from './fly';
import { TERRAIN_BOX } from '../world/height';
import {
  NotebookV2,
  MAIN_CHAPTERS,
  chapterForQuest,
  giverForQuest,
  giverPortraitKey,
  resolvePortrait,
  h,
  nbTitle,
  nbMore,
  type NbCell,
  type NbChip,
  type NbItem,
  type NotebookTabId,
} from './notebookV2';
import { buildEncyclopediaPage, type CodexCategoryId } from './encyclopedia';
import { buildAlbumPage } from './albumView';
import { adaptLogicSnapshot, type CollectionsSnapshot } from './collectionsContract';
import {
  buildSideQuestPage,
  normalizeSideQuestApi,
  probeGlobalSideApi,
  resolveActiveSideId,
  writeStoredActiveSide,
  type SideQuestApi,
} from './sidePicker';
import { runPageFlip } from './pageFlip';
import { getCapturedAlbumVM } from './phase1b';
import { onLangPick, syncLangToggles } from './lang';
import { english, isBi, isEn, uiLang } from './i18n';
import { CARD_ART, cardTapGuard } from './cards';
import { QuestTrackers, trackersHtml, type TrackerExtra, type TrackerVM } from './trackers';
import { isTrailMode, readTrailMode, writeTrailMode, type TrailMode } from './trailPref';
import { StoryPaper } from './storyPaper';
import { EndCard, type EndCardData } from './endCard';
import { BackGuard, closeButton, onBackdropTap } from './panelClose';
import type { StoriesApi, StoryEntry } from './storyContract';
import { buildStoriesPage } from './storyCollection';
export type { TrackerExtra, TrackerVM, TrailMode };
export type { CollectionsSnapshot, CollectionGroupVM, CollectionItemVM, CollectionRewardVM } from './collectionsContract';
export type { SideQuestApi } from './sidePicker';
export type { StoriesApi, StoryEntry, StoryIllustration, StoryText } from './storyContract';

/** Modal layers drawn over the world; Game owns which one is open (at most one at a time). */

type TextSize = 's' | 'm' | 'l';
const TEXT_SIZE_KEY = 'tao-rpg:textSize';
/** 中 (default) is a touch smaller than the original 1.0 UI text */
const TEXT_SCALE: Record<TextSize, number> = { s: 0.84, m: 0.92, l: 1.06 };
function readTextSize(): TextSize {
  try {
    const v = localStorage.getItem(TEXT_SIZE_KEY);
    if (v === 's' || v === 'm' || v === 'l') return v;
  } catch { /* storage blocked */ }
  return 'm';
}

export type Overlay = 'journal' | 'travel' | 'help';

export interface UiHooks {
  /** 0.1.5: 族男's village (= the 主人家), 族女's village, traveller 男生／女生 */
  onOrigin: (id: PlayableOrigin, idF: PlayableOrigin, gender: Gender) => void;
  onPeriod: (p: Period) => void;
  onSeason: (s: Season) => void;
  /** r6-wait: the card's requirement label was tapped: fit the clock to the card quest */
  onFitWait: () => void;
  onLang: (m: LangMode) => void;
  /** a UI control asked to open / close an overlay (Game decides and calls renderOverlay) */
  onOverlay: (kind: Overlay, open: boolean) => void;
  /** the journal tab changed: Game re-renders the pages */
  onJournalTab: () => void;
  /** r6-p1: the journal page showed these (new) quests: they count as seen */
  onQuestsSeen?: (ids: string[]) => void;
  onInteract: () => void;
  onDialogueNext: () => void;
  onMinigameHit: (at?: number) => void;
  onMinigameClose: () => void;
  /** the 「這個時機太難？」 link on the mini-game panel */
  onMinigameEase: () => void;
  onPad: (x: number, z: number, active: boolean) => void;
  /** a short tap inside the floating-stick area still walks / interacts like a tap on the island */
  onWorldTap?: (x: number, y: number) => void;
  onCamBtn: (dir: -1 | 1 | 0) => void;
  onCamReset: () => void;
  onZoom: (dir: -1 | 1) => void;
  onScooter: () => void;
  /** 0.1.6: the guide arrow on / off (menu + notebook settings) */
  onGuide?: (on: boolean) => void;
  /** S2 2.4: three-way ground-trail mode ('auto' | 'on' | 'off'); independent from edge guide arrow */
  onTrailMode?: (mode: TrailMode) => void;
  /** 0.1.6: title screen 繼續上次的旅程 (straight to the island) */
  onTitleContinue?: () => void;
  onFastTravel: (id: string) => void;
  /** party bar: control this member */
  onSwitch: (role: 'm' | 'f' | 't') => void;
  /** party split: the solo member gives up (放棄出海) and regroups */
  onSoloAbort?: () => void;
  /** origin screen: resume the autosave */
  onContinue: () => void;
  /** 0.1.4 arrival screen: 搭飛機 or 搭船 picked */
  onArrival: (way: 'plane' | 'boat') => void;
  /** one-tap start from the title: default party, arrive by boat at 開元港 */
  onQuickStart?: () => void;
  /** skip the remaining arrival dialogue (the cultural statement is always shown first) */
  onDialogueSkip?: () => void;
  /** 0.1.4 arrival screen: back to the party screen */
  onArrivalBack: () => void;
  /** 0.1.4 arrival cut-scene: skip (tap / key) */
  onArrivalSkip: () => void;
}

/** One party member button (HUD, top-left). */
export interface PartyChipVM {
  role: 'm' | 'f' | 't';
  label: string;
  portrait: string;
  active: boolean;
  /** party split: 在隊上 / 離隊：… / 在…等 (shown under the name) */
  status?: string;
  /** away or waiting somewhere (not with the group) */
  away?: boolean;
  /** cannot be switched to right now (busy / solo) */
  locked?: boolean;
}

/** One card in the 任務 page (Game builds these from the quest engine; the UI only draws). */
export interface QuestCardVM {
  id: string;
  line: 'main' | 'side' | 'photo';
  status: 'active' | 'done' | 'locked';
  /** engine phase: `available` = unlocked but not started (a side quest to accept in the journal), `started` = in progress */
  phase?: 'done' | 'started' | 'available' | 'locked';
  name: string;
  roles: string[];
  coop: string;
  objective: string;
  progress: string;
  blocks: string[];
  hint: { tier: 'direct' | 'vague' | 'tao'; from: string; text: string; tao?: string; state?: 'unheard' | 'heard' | 'translated' } | null;
  placeholder: boolean;
  tracked: boolean;
  /** where the current step happens (person or place name), for 更多提示 */
  where?: string;
  /** batch 1b: 漁場（族男）／潛點（誰都能去） chip */
  ground?: string;
  /** 分工: 女耆老／男耆老 交辦、驗收 chip */
  giver?: string;
  /** batch 1b: activity song (first line, text only) + ⓘ source */
  song?: { title: string; tao: string; zh: string; source: string } | null;
  /** S3 optional metadata (logic agent can populate; UI falls back to quest id/hint mapping) */
  giverPortrait?: string;
  giverNpcName?: string;
  arc?: string;
  /** S3 5.4 / S4 item 0: collection-item quests (P-quests) stay in album, hidden from quest log */
  isCollectionItem?: boolean;
  /** locked main quest that waits only on a side quest / flag: what is missing, in player words (no quest codes) */
  needs?: string[];
  /** r6-p0 C4: season / time label generated from the quest's seasons / time ('' = all year, any time) */
  when?: string;
  /** r6-p0 C4: badge when the quest cannot run right now ("夜晚再來", "冬季再來"); '' = doable now */
  wait?: string;
  /** side quest that the next main chapter waits for (the picker marks it) */
  gatesMain?: boolean;
  /** an extra now: the quest it fed (Q05, any four of K1–K6) is already done → greyed in the journal */
  optional?: boolean;
  /** r6-p1: unlocked but the player has not looked at it yet (engine isNew): a 新 mark until the journal page was viewed */
  isNew?: boolean;
}



export interface TrackAdvanceOpts {
  name: string;
  objective: string;
  /** existing portrait id (e.g. 'elder_yayo') or asset URL */
  portraitUrl?: string;
  /** optional small tag label (defaults to '主線') */
  label?: string;
}

interface ToastItem {
  title: string;
  body: string;
  portraitUrl?: string;
  label?: string;
}

function resolvePortraitUrl(p?: string): string | null {
  if (!p) return null;
  const v = p.trim();
  if (!v) return null;
  if (v.startsWith('ceremonial:')) return portraitUrl(v);
  if (v.includes('/') || v.includes('.') || v.includes(':')) return v;
  return assetUrl(`assets/portraits/${v}.webp`);
}

/** last button activated by a pointer (ghost-click guard in bindActivate) */
let lastPointerActivate: { at: number; el: HTMLElement | null } = { at: 0, el: null };

export class UI {
  root: HTMLElement;
  hooks!: UiHooks;
  /** 0.1.5: each Tao member's village on the party screen (default 隨機) */
  private selM: UiContent['origins'][number]['id'] = 'random';
  private selF: UiContent['origins'][number]['id'] = 'random';
  private gender: Gender = 'm';
  private content: UiContent | null = null;
  private overlay: Overlay | null = null;
  /** element focused before a dialog layer took focus (restored when it closes) */
  private returnFocus: HTMLElement | null = null;
  private journalTab: NotebookTabId = 'main';
  /** batch 1b: pages drawn outside this file (相簿與水下, 存檔) */
  tabRenderers: Record<string, (pages: HTMLElement) => void> = {};
  /** 背包／圖鑑 page data (Game sets it) */
  codexVM: (() => CodexVM) | null = null;
  private questFilter: 'all' | 'active' | 'done' | 'locked' = 'all';
  private mainChapter = 'all';
  private mainIncludeAllLines = false;
  private sideGiver = 'all';
  private sideShowAll = false;
  private codexCat: CodexCategoryId = 'all';
  private albumGroupId = '';
  private storyFilter = 'all';
  private collectionsSnap: CollectionsSnapshot | null = null;
  /** S3 3.4: optional logic hook for single-active side quest (quests/engine.ts post-merge) */
  sideQuestApi: SideQuestApi | null = null;
  private lastJournalState: GameState | null = null;
  private lastJournalData: {
    glossary: GlossaryEntry[];
    ingredients: ItemDef[];
    recipes: RecipeDef[];
    milestones: MilestoneEntry[];
  } | null = null;
  private lastQuests: QuestCardVM[] = [];
  /** Game hook: track a quest in the HUD */
  onTrack: ((id: string) => void) | null = null;
  private helpTimer: number | null = null;
  private helpUnbind: (() => void) | null = null;
  private camDrawerOpen = false;
  private promptText: string | null | undefined = undefined;
  private mmLast = { x: NaN, z: NaN, yaw: NaN };
  private elCache = new Map<string, HTMLElement>();
  private storyPaper!: StoryPaper;
  private endCard!: EndCard;
  /** 尾聲 on the end card (the Game starts the epilogue quest) */
  onEndCardEpilogue?: () => void;
  /** iOS / browser back gesture closes the topmost overlay instead of leaving the game page (src/ui/panelClose.ts) */
  private backGuard = new BackGuard(() => this.closeTopLayer());

  constructor(root: HTMLElement) {
    this.root = root;
    document.documentElement.classList.toggle('fx', fxOn());
    this.root.innerHTML = `
      <div class="overlay-screen is-boot" id="boot-screen">
        <div class="cover-card boot-card">
          <div class="masthead">
            <div class="kicker">蘭嶼達悟 · 島嶼文化探索 RPG</div>
            <h1 class="game-title"><span class="t-tao">Pongso no Tao</span><span class="t-bar">｜</span><span class="t-zh">蘭嶼食物島</span></h1>
          </div>
          <p class="lede">正在把島嶼、海色與手札準備好……</p>
          <div class="loading-bar"><i id="load-fill"></i></div>
          <p class="load-label" id="load-label"></p>
        </div>
      </div>
      <div class="overlay-screen is-cover is-title" id="title-screen" style="display:none">
        <div class="title-block">
          <div class="masthead">
            <div class="kicker">蘭嶼達悟 · 島嶼文化探索 RPG</div>
            <h1 class="game-title"><span class="t-tao">Pongso no Tao</span><span class="t-bar">｜</span><span class="t-zh">蘭嶼食物島</span></h1>
          </div>
          <button type="button" class="btn-primary title-start" id="btn-title-start">點一下開始</button>
          <div class="title-continue" id="title-continue" hidden>
            <button type="button" class="btn-ghost title-cont-btn" id="btn-title-continue">繼續上次的旅程</button>
            <span class="tc-meta" id="title-continue-meta"></span>
          </div>
          <div class="title-more"><button type="button" class="btn-ghost title-cont-btn" id="btn-title-custom">自訂隊伍與交通</button></div>
          <p class="title-note">會播放音樂，可以在遊戲裡按 ♪ 調整音量。</p>
          <div class="title-lang" id="title-lang" role="group" aria-label="${uiLang() === 'en' ? 'Language' : '語言'}" data-keep-lang>
            <button type="button" data-ui-lang="zh" lang="zh-Hant" class="${uiLang() !== 'en' ? 'on' : ''}" aria-pressed="${uiLang() !== 'en'}">中文</button>
            <button type="button" data-ui-lang="en" lang="en" class="${uiLang() === 'en' ? 'on' : ''}" aria-pressed="${uiLang() === 'en'}">English</button>
          </div>
        </div>
        <p class="cover-foot">族語拼寫採教育部原住民族語言書寫系統；文化、食譜、營養與歌謠內容為教學原型，各部落與各家做法不同，細節仍待族人與社群審閱。<span class="app-ver" id="app-ver">　版本 ${__APP_VERSION__}</span></p>
      </div>
      <div class="overlay-screen is-cover" id="arrival-screen" style="display:none">
        <div class="cover-card arrival-card">
          <div class="masthead">
            <div class="kicker">出發</div>
            <h1 class="game-title"><span class="t-tao">Pongso no Tao</span><span class="t-bar">｜</span><span class="t-zh">蘭嶼食物島</span></h1>
            <p class="subtitle" id="arrival-q">要怎麼前往蘭嶼？</p>
          </div>
          <div class="arrival-grid" role="group" aria-labelledby="arrival-q">
            <button type="button" class="arrival-pick" id="btn-arrive-plane" data-way="plane">
              <span class="ap-ico" aria-hidden="true"><svg viewBox="0 0 48 32" width="48" height="32"><path d="M4 18h30l8-6h3l-4 7 4 1-1 2H6z" fill="currentColor" opacity=".18"/><path d="M4 18h30l8-6h3l-4 7m0 0 4 1-1 2H6l-2-4zM14 18l4-8h4l-2 8M15 21l3 6h4l-1-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg></span>
              <span class="ap-name">搭飛機</span>
              <span class="ap-hint">從臺東搭小飛機，降落在島西岸的蘭嶼機場。</span>
            </button>
            <button type="button" class="arrival-pick" id="btn-arrive-boat" data-way="boat">
              <span class="ap-ico" aria-hidden="true"><svg viewBox="0 0 48 32" width="48" height="32"><path d="M5 20h38l-5 7H10z" fill="currentColor" opacity=".18"/><path d="M5 20h38l-5 7H10zM12 20v-6h22v6M16 14v-4h12v4M30 10V6h3v4M2 30q4-2 8 0t8 0 8 0 8 0 8 0 6 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg></span>
              <span class="ap-name">搭船</span>
              <span class="ap-hint">從臺東出海，搭一艘小遊艇乘風破浪，駛進開元港。</span>
            </button>
          </div>
          <div class="arrival-actions">
            <button type="button" class="btn-ghost" id="btn-arrive-back">← 回上一步</button>
          </div>
        </div>
      </div>
      <div class="arrival-fade" id="arrival-fade" aria-hidden="true"></div>
      <div class="arrival-intro" id="arrival-intro" style="display:none" role="dialog" aria-label="抵達蘭嶼的開場動畫">
        <div class="ai-wash" id="ai-wash"></div>
        <div class="ai-bar ai-top"></div>
        <div class="ai-bar ai-bottom"></div>
        <div class="ai-logo" aria-hidden="true"><b>Pongso no Tao</b><span>蘭嶼食物島</span></div>
        <p class="ai-caption" id="ai-caption"></p>
        <button type="button" class="ai-skip" id="btn-arrival-skip">點一下或按任意鍵略過 ›</button>
        <div class="ai-progress" aria-hidden="true"><i id="ai-progress"></i></div>
        <div class="ai-load" id="ai-load" role="status" aria-live="polite"><span id="ai-load-label">正在載入島嶼……</span><div class="ai-load-track"><i id="ai-load-fill"></i></div></div>
      </div>
      <div class="overlay-screen is-cover" id="origin-screen" style="display:none">
        <div class="cover-card">
          <div class="masthead">
            <div class="kicker">手繪田野手札 · 圖鑑</div>
            <h1 class="game-title"><span class="t-tao">Pongso no Tao</span><span class="t-bar">｜</span><span class="t-zh">蘭嶼食物島</span></h1>
            <p class="subtitle">兩位族人同學放假回島，帶著一位朋友一起來。</p>
          </div>
          <div class="origin-continue" id="origin-continue" hidden>
            <button type="button" class="btn-primary" id="btn-continue">繼續上次的旅程</button>
            <span class="oc-meta" id="continue-meta"></span>
          </div>
          <p class="lede cs-lede">三個人一起旅行，各有各的目的。</p>
          <div class="cs-party" id="cs-party">
            <div class="cs-member" id="cs-member-m">
              <figure class="cs-face" aria-hidden="true"><img alt="" decoding="async" /></figure>
              <b class="cs-name">族男</b>
              <span class="cs-goal">回家學造船、出海</span>
              <label class="cs-tribe"><span class="cs-tribe-k">部落</span><select id="sel-origin-m" aria-label="族男的部落"></select></label>
            </div>
            <div class="cs-member" id="cs-member-f">
              <figure class="cs-face" aria-hidden="true"><img alt="" decoding="async" /></figure>
              <b class="cs-name">族女</b>
              <span class="cs-goal">回家學芋田、織布</span>
              <label class="cs-tribe"><span class="cs-tribe-k">部落</span><select id="sel-origin-f" aria-label="族女的部落"></select></label>
            </div>
            <div class="cs-member is-pick">
              <button type="button" class="cs-face cs-face-btn" id="cs-traveller" aria-label="旅人：點一下換男生或女生"><img alt="" decoding="async" /><i class="cs-swap" aria-hidden="true">⇄</i></button>
              <b class="cs-name">旅人</b>
              <span class="cs-goal">第一次來，跟著學</span>
              <div class="gender-pick cs-gender" id="gender-pick" role="radiogroup" aria-label="旅人是男生或女生">
                <button type="button" class="gender-card selected" id="btn-gender-m" data-g="m" role="radio" aria-checked="true"><span class="gp-name">男生</span></button>
                <button type="button" class="gender-card" id="btn-gender-f" data-g="f" role="radio" aria-checked="false"><span class="gp-name">女生</span></button>
              </div>
            </div>
          </div>
          <p class="cs-note" id="cs-note">大家住在族男的家（主人家）。</p>
          <div class="origin-actions">
            <button type="button" class="btn-primary" id="origin-go">踏上 Pongso no Tao</button>
          </div>
        </div>
        <p class="cover-foot">族語拼寫採教育部原住民族語言書寫系統；文化、食譜、營養與歌謠內容為教學原型，各部落與各家做法不同，細節仍待族人與社群審閱。　版本 ${__APP_VERSION__}</p>
      </div>
      <div class="hud-top" id="hud" style="display:none">
        <div class="hud-left">
          <div class="hud-brand" aria-hidden="true"><b>Pongso no Tao</b><span>蘭嶼食物島</span></div>
          <div class="clock-wrap" id="clock-wrap">
            <button type="button" class="clock-chip" id="clock-chip" aria-haspopup="true" aria-expanded="false" aria-controls="clock-pop" aria-label="切換時段／季節" title="切換時段／季節">
              <i class="cc-ico" id="cc-ico" aria-hidden="true"></i><span class="cc-per" id="cc-per"></span><span class="cc-sea" id="cc-sea"></span><span class="cc-car" aria-hidden="true">▾</span>
            </button>
            <div class="chipbar clock-pop" id="clock-pop" role="group" aria-label="切換時段／季節" hidden>
              <span class="chip-cue">時段</span>
              <div class="chip-row" id="time-chips" role="group" aria-label="切換時段"></div>
              <span class="chip-cue">季節</span>
              <div class="chip-row" id="season-chips" role="group" aria-label="切換歲時"></div>
            </div>
          </div>
          <div class="party-row">
            <div class="party-bar" id="party-bar" role="group" aria-label="隊伍：點頭像切換操控的隊員"></div>
            <span class="tide-pill" id="tide-pill" hidden></span>
          </div>
          <div class="party-split" id="party-split" hidden>
            <span class="ps-text" id="ps-text"></span>
            <button type="button" class="ps-abort" id="btn-solo-abort" hidden>放棄出海</button>
          </div>
          ${trackersHtml()}
        </div>
        <div class="hud-right">
          <button type="button" class="journal-btn" id="btn-journal"><span class="ico">✎</span>圖鑑手札</button>
          <button class="icon-btn" id="btn-help" aria-label="操作說明">?</button>
        </div>
      </div>
      <div class="vpad-zone" id="vpad-zone" style="display:none" aria-hidden="true"></div>
      <div class="minimap" id="minimap" style="display:none" aria-label="島嶼地圖">
        <button type="button" class="minimap-toggle" id="minimap-toggle" aria-expanded="true" aria-controls="minimap-canvas" aria-label="收合小地圖"><span class="mm-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg></span><span class="mm-txt">地圖</span></button>
        <canvas id="minimap-canvas" width="200" height="256"></canvas>
        <div class="minimap-pins" id="minimap-pins"></div>
        <button type="button" class="minimap-badge" id="btn-travel">環島傳送</button>
      </div>
      <div class="travel-sheet" id="travel-sheet" style="display:none" role="dialog" aria-modal="true" aria-labelledby="travel-title">
        <header>
          <h3 id="travel-title">環島傳送</h3>
          ${closeButton('travel-close')}
        </header>
        <p class="travel-lead">點地圖上的地點就能前往：六大部落、開元港、機場、衛生所與青青草原。</p>
        <div class="travel-map" id="travel-map">
          <canvas id="travel-canvas" width="4" height="4" aria-hidden="true"></canvas>
          <div class="travel-you" id="travel-you" aria-hidden="true"></div>
          <div class="travel-quest" id="travel-quest" style="display:none" role="img"><i class="tq-mark" aria-hidden="true"></i><span class="tq-label" id="travel-quest-label"></span></div>
        </div>
      </div>
      <div class="help-toast" id="help-toast" style="display:none">
        <span class="help-toast-msg" id="help-toast-msg"></span>
        <button type="button" class="help-toast-close" id="help-toast-close" aria-label="關閉">×</button>
      </div>
      <div class="help-sheet-wrap" id="help-sheet" style="display:none">
        <div class="help-sheet" role="dialog" aria-modal="true" aria-labelledby="help-title">
          <header>
            <h3 id="help-title">操作說明</h3>
            <div class="help-head-btns"><a class="help-settings guide-link" id="help-guide" href="guide.html" target="_blank" rel="noopener">攻略</a><button type="button" class="help-settings" id="help-settings">設定</button>${closeButton('help-close')}</div>
          </header>
          <div class="help-rows" id="help-rows"></div>
          <div class="text-size" id="text-size" role="radiogroup" aria-label="文字大小">
            <span class="ts-label">文字大小</span>
            <button type="button" data-ts="s" role="radio" aria-checked="false">小</button>
            <button type="button" data-ts="m" role="radio" aria-checked="true">中</button>
            <button type="button" data-ts="l" role="radio" aria-checked="false">大</button>
          </div>
          <div class="text-size trail-setting" id="help-trail-mode" role="radiogroup" aria-label="地面導引">
            <span class="ts-label has-ico"><img class="hud-inline-ico" src="${CARD_ART.hud('hud_footprints')}" alt="" decoding="async" draggable="false" /><span>地面導引</span></span>
            <button type="button" data-trail-mode="auto" role="radio" aria-checked="true" class="on">自動</button>
            <button type="button" data-trail-mode="on" role="radio" aria-checked="false">永遠開</button>
            <button type="button" data-trail-mode="off" role="radio" aria-checked="false">關</button>
          </div>
        </div>
      </div>
      <button type="button" class="interact-prompt" id="interact-prompt"><kbd>E</kbd><span id="interact-label">交談</span><span class="prompt-go" aria-hidden="true">›</span></button>
      <div class="vpad" id="vpad" style="display:none"><div class="vpad-knob" id="vpad-knob"></div></div>
      <button type="button" class="ride-btn" id="btn-ride" hidden aria-pressed="false"></button>
      <div class="cam-btns" id="cam-btns" style="display:none">
        <div class="cam-drawer qm-panel is-collapsed" id="cam-drawer" role="group" aria-label="選單">
          <div class="qm-title">視角</div>
          <div class="cam-row">
            <button type="button" id="cam-left" aria-label="左轉">↺</button>
            <button type="button" class="cam-wide" id="cam-reset">重置</button>
            <button type="button" id="cam-right" aria-label="右轉">↻</button>
          </div>
          <div class="cam-row">
            <button type="button" id="cam-in" aria-label="拉近">＋</button>
            <button type="button" id="cam-out" aria-label="拉遠">－</button>
          </div>
          <div class="qm-title">移動</div>
          <button type="button" class="mode-toggle" id="btn-scooter" aria-pressed="false" aria-label="切換步行或機車">
            <span class="seg on" data-mode="walk">步行</span>
            <span class="seg" data-mode="scooter">機車</span>
          </button>
          <button type="button" class="cam-wide qm-guide on" id="btn-guide" aria-pressed="true">導引箭頭</button>
        </div>
        <div class="qm-bar">
          <button type="button" class="qm-btn" id="btn-cam-toggle" aria-expanded="false" aria-controls="cam-drawer" aria-label="選單：視角、步行或機車、導引箭頭"><span class="qm-ico" aria-hidden="true"><i></i><i></i><i></i></span><span class="qm-label">選單</span></button>
          <button type="button" class="act idle" id="btn-act" disabled>互動</button>
        </div>
      </div>
      <div class="guide-arrow" id="guide-arrow" hidden aria-hidden="true"><i class="ga-head"></i><span class="ga-dist" id="guide-dist"></span></div>
      <div class="target-name-pop" id="target-name-pop" hidden role="status" aria-live="polite"><i class="tn-dot has-art" aria-hidden="true"><img class="tn-ico" src="${CARD_ART.hud('hud_target')}" alt="" decoding="async" draggable="false" /></i><span class="tn-text" id="target-name-text"></span></div>
      <div class="bg-load" id="bg-load" hidden role="status" aria-live="off"><i class="bg-load-ring"></i><span id="bg-load-label">背景下載</span></div>
      <div class="dialogue" id="dialogue" role="dialog" aria-modal="false" aria-labelledby="dlg-who" aria-describedby="dlg-zh">
        <figure class="dlg-art" id="dlg-art" aria-hidden="true"><img alt="" decoding="async" /></figure>
        <figure class="dlg-portrait" id="dlg-portrait" aria-hidden="true"><img alt="" decoding="async" /></figure>
        <div class="dlg-body">
        <div class="who" id="dlg-who"></div>
        <div class="line-zh" id="dlg-zh"></div>
        <div class="line-en hidden" id="dlg-en" lang="en"></div>
        <div class="line-tao" id="dlg-tao" lang="tao"></div>
        <div class="dlg-note" id="dlg-note" role="status" hidden></div>
        <div class="dialogue-bar">
          <div class="dlg-lang-toggle" id="dlg-lang-toggle" role="radiogroup" aria-label="${isEn() ? 'Dialogue language' : '對話語言'}" data-keep-lang>
            <button type="button" data-dlg-lang="tao" role="radio" aria-checked="false" lang="tao">${isEn() ? 'Tao' : '族語'}</button>
            <button type="button" data-dlg-lang="zh" role="radio" aria-checked="true" lang="zh-Hant">繁中</button>
            <button type="button" data-dlg-lang="en" role="radio" aria-checked="false" lang="en">EN</button>
          </div>
          <button type="button" class="dlg-skip" id="dlg-skip" hidden>跳過開場對話</button>
          <button type="button" class="next" id="dlg-next">繼續</button>
        </div>
        </div>
      </div>
      <div class="unlock-toast" id="unlock-toast" role="status" aria-live="polite"></div>
      <div id="loot-layer" aria-live="polite"></div>
      <div class="journal-backdrop" id="journal-backdrop">
        <div class="journal notebook" id="journal" role="dialog" aria-modal="true" aria-labelledby="journal-title">
          <nav class="nb-ribbons" id="journal-tabs" role="tablist" aria-label="手札分頁">
            <button type="button" data-tab="main" role="tab" aria-selected="true" class="on r1">主線</button>
            <button type="button" data-tab="side" role="tab" aria-selected="false" class="r2">支線</button>
            <button type="button" data-tab="album" role="tab" aria-selected="false" class="r4">相簿</button>
            <button type="button" data-tab="codex" role="tab" aria-selected="false" class="r3">圖鑑</button>
          </nav>
          <div class="nb-spread">
            <section class="nb-page nb-left">
              <header class="nb-top">
                <h2 id="journal-title">圖鑑手札</h2>
                <div class="nb-top-actions">
                  <button type="button" class="nb-stories-btn" id="nb-stories-btn" data-tab="stories" aria-label="故事集" title="故事集">故事集</button>
                  <button type="button" class="nb-gear" id="nb-settings-btn" data-tab="save" aria-label="設定與存檔" title="設定與存檔">⚙ 設定</button>
                </div>
              </header>
              <div class="nb-head" id="nb-head"></div>
              <div class="nb-list" id="nb-list"></div>
              <div class="nb-pager" id="nb-pager"></div>
            </section>
            <div class="nb-binding" aria-hidden="true"></div>
            <section class="nb-page nb-right">
              <button type="button" class="nb-back" id="nb-back" aria-label="回到清單">← 清單</button>
              <div class="nb-detail" id="nb-detail" aria-live="polite"></div>
            </section>
          </div>
          ${closeButton('journal-close', { cls: 'nb-close' })}
          <div class="pages" id="journal-pages" hidden></div>
        </div>
      </div>
      <div class="minigame" id="minigame" role="dialog" aria-modal="true" aria-labelledby="mg-title" aria-describedby="mg-desc">
        ${closeButton('mg-close', { cls: 'mg-close', label: '關閉', iconOnly: true })}
        <h3 id="mg-title"></h3>
        <p id="mg-desc"></p>
        <div class="timing-track" id="mg-track">
          <div class="timing-sweet" id="mg-sweet"></div>
          <div class="timing-needle" id="mg-needle"></div>
        </div>
        <p class="mg-msg" id="mg-msg" role="status" aria-live="polite" hidden></p>
        <button type="button" class="btn-primary go" id="mg-hit">把握時機</button>
        <button type="button" class="mg-ease" id="mg-ease" hidden>這個時機太難？關閉時機綠區</button>
      </div>
      <div class="confirm-backdrop" id="confirm-backdrop" hidden>
        <div class="confirm-dialog" id="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-msg">
          <h3 id="confirm-title">確認</h3>
          <p class="confirm-msg" id="confirm-msg"></p>
          <div class="confirm-actions">
            <button type="button" class="btn-ghost" id="confirm-cancel">取消</button>
            <button type="button" class="btn-primary" id="confirm-ok">確定</button>
          </div>
        </div>
      </div>
    `;
    this.storyPaper = new StoryPaper({
      root: this.root,
      taoText,
      rememberFocus: () => this.rememberFocus(),
      restoreFocus: () => this.restoreFocus(),
      onVisibilityChange: (open) => {
        if (open) this.backGuard.opened();
        if (!open && this.overlay === 'journal' && this.journalTab === 'stories' && this.lastJournalState && this.lastJournalData) {
          this.renderJournal(this.lastJournalState, this.lastJournalData);
        }
      },
    });
    this.endCard = new EndCard({
      root: this.root,
      onVisibilityChange: (open) => {
        if (open) this.backGuard.opened();
        else if (!this.overlay && !this.storyPaper.isOpen) this.backGuard.closed();
      },
      onEpilogue: () => this.onEndCardEpilogue?.(),
    });
    this.storyPaper.onClosed = () => {
      if (!this.overlay) this.backGuard.closed();
      if (this.popupQ) this.flushPopups();
    };
    this.bindStatic();
    this.setOverlayOpen(true);
    if (new URLSearchParams(location.search).has('debug')) (window as { __TAO_UI__?: UI }).__TAO_UI__ = this;
  }

  private bindStatic(): void {
    const tnIco = this.root.querySelector<HTMLImageElement>('#target-name-pop .tn-ico');
    if (tnIco) {
      tnIco.addEventListener('error', () => {
        tnIco.parentElement?.classList.remove('has-art');
        tnIco.remove();
      }, { once: true });
    }
    const helpTrailIco = this.root.querySelector<HTMLImageElement>('#help-trail-mode .hud-inline-ico');
    if (helpTrailIco) {
      helpTrailIco.addEventListener('error', () => helpTrailIco.remove(), { once: true });
    }
    this.bindActivate(this.el('#origin-go'), () => {
      if (!this.content) return;
      // 隨機 is drawn separately for each member (the two may land in the same village)
      const pool = this.content.origins.filter((o) => o.spawn && o.id !== 'visitor').map((o) => o.id);
      const draw = (id: string): PlayableOrigin => (id === 'random' ? pool[Math.floor(Math.random() * pool.length)] : id) as PlayableOrigin;
      this.hooks.onOrigin(draw(this.selM), draw(this.selF), this.gender);
    });
    for (const g of ['m', 'f'] as const) {
      this.bindActivate(this.el(`#btn-gender-${g}`), () => this.setGender(g));
    }
    // the traveller's portrait itself switches 男生／女生
    this.bindActivate(this.el('#cs-traveller'), () => this.setGender(this.gender === 'm' ? 'f' : 'm'));
    for (const r of ['m', 'f'] as const) {
      const sel = this.el(`#sel-origin-${r}`) as HTMLSelectElement;
      sel.addEventListener('change', () => {
        const v = sel.value as UiContent['origins'][number]['id'];
        if (r === 'm') this.selM = v;
        else this.selF = v;
        this.refreshPartyNote();
      });
    }
    this.refreshGenderPreview();
    this.bindActivate(this.el('#btn-continue'), () => this.hooks.onContinue());
    // 0.1.4 opening: title → (party) → arrival choice → cut-scene
    this.bindActivate(this.el('#btn-title-start'), () => this.quickStart());
    this.bindActivate(this.el('#btn-title-custom'), () => this.leaveTitle());
    this.bindActivate(this.el('#btn-title-continue'), () => this.hooks.onTitleContinue?.());
    this.el('#title-screen').addEventListener('pointerup', (e) => {
      if ((e.target as HTMLElement).closest('button, #title-lang')) return;
      this.quickStart();
    });
    for (const w of ['plane', 'boat'] as const) this.bindActivate(this.el(`#btn-arrive-${w}`), () => this.hooks.onArrival(w));
    this.bindActivate(this.el('#btn-arrive-back'), () => this.hooks.onArrivalBack());
    this.el('#arrival-intro').addEventListener('pointerup', () => this.hooks.onArrivalSkip());
    this.trackers.bind();

    const times = this.el('#time-chips');
    for (const p of PERIODS) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.id = `time-${p.id}`;
      b.type = 'button';
      const icon = document.createElement('i');
      icon.textContent = p.icon;
      b.append(icon, p.zh);
      b.title = `切換時段：${p.zh}`;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => { this.hooks.onPeriod(p.id); this.setClockPop(false); });
      times.appendChild(b);
    }
    const seas = this.el('#season-chips');
    for (const s of SEASONS) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.id = `season-${s.id}`;
      b.type = 'button';
      const dot = document.createElement('i');
      dot.className = 'dot';
      b.append(dot, s.zh);
      b.title = s.tao ? `切換歲時：${s.zh} ${s.tao}` : `切換歲時：${s.zh}`;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => { this.hooks.onSeason(s.id); this.setClockPop(false); });
      seas.appendChild(b);
    }
    this.bindClockPop();
    this.el('#btn-journal').addEventListener('click', () => this.hooks.onOverlay('journal', true));
    this.el('#journal-close').addEventListener('click', () => this.hooks.onOverlay('journal', false));
    onBackdropTap(this.el('#journal-backdrop'), (t) => t === this.el('#journal-backdrop'), () => this.hooks.onOverlay('journal', false));
    this.el('#journal-tabs').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest?.('button[data-tab]') as HTMLElement | null;
      const t = btn?.dataset.tab;
      if (!t) return;
      this.selectJournalTab(t);
      this.hooks.onJournalTab();
    });
    this.el('#nb-stories-btn').addEventListener('click', () => {
      this.selectJournalTab('stories');
      this.hooks.onJournalTab();
    });
    this.el('#nb-settings-btn').addEventListener('click', () => {
      this.selectJournalTab('save');
      this.hooks.onJournalTab();
    });
    this.el('#btn-help').addEventListener('click', () => {
      this.dismissHelpToast();
      this.hooks.onOverlay('help', this.overlay !== 'help');
    });
    this.el('#help-toast-close').addEventListener('click', (e) => {
      e.stopPropagation();
      this.dismissHelpToast();
    });
    this.el('#help-close').addEventListener('click', () => this.hooks.onOverlay('help', false));
    this.el('#help-settings').addEventListener('click', () => { this.hooks.onOverlay('help', false); this.openJournalTab('save'); });
    onBackdropTap(this.el('#help-sheet'), (t) => t === this.el('#help-sheet'), () => this.hooks.onOverlay('help', false));
    let lastDlgPointerAt = -Infinity;
    const advanceDialogueUi = (): void => {
      if (cardTapGuard()) return; // 0.9: card tap must not fire 繼續
      if (!this.el('#dialogue').classList.contains('open')) return;
      if (!this.typer.finish()) this.hooks.onDialogueNext(); // 1.1: first tap finishes typing, next tap advances
    };
    const dlgEl = this.el('#dialogue');
    dlgEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if ((e.target as HTMLElement | null)?.closest?.('#dlg-lang-toggle, #dlg-skip')) return;
      if (cardTapGuard()) return;
      e.stopPropagation();
      lastDlgPointerAt = performance.now();
      advanceDialogueUi();
    });
    this.el('#dlg-skip').addEventListener('click', (e) => {
      e.stopPropagation();
      if (cardTapGuard()) return;
      this.hooks.onDialogueSkip?.();
    });
    this.el('#dlg-next').addEventListener('click', (e) => {
      if (cardTapGuard()) return;
      e.stopPropagation();
      if (performance.now() - lastDlgPointerAt < 400) return; // already handled on pointerdown
      advanceDialogueUi();
    });
    // 1.1: handle dialogue advance directly on keydown (instead of waiting for per-frame input polling)
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code !== 'Space' && e.code !== 'Enter' && e.code !== 'KeyE' && e.code !== 'KeyF') return;
      if (!dlgEl.classList.contains('open') || this.overlay || cardTapGuard()) return;
      if (this.storyPaper?.isOpen) return;
      if (this.el('#minigame').classList.contains('open')) return;
      if (document.querySelector('.confirm-backdrop.open')) return;
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return;
      if (target?.closest?.('#dlg-lang-toggle')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (this.helpTimer !== null) this.dismissHelpToast();
      advanceDialogueUi();
    }, true);
    const dlgLangToggle = this.el('#dlg-lang-toggle');
    for (const ev of ['pointerdown', 'pointerup'] as const) {
      dlgLangToggle.addEventListener(ev, (e) => e.stopPropagation());
    }
    dlgLangToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = (e.target as HTMLElement).closest?.('button[data-dlg-lang]') as HTMLButtonElement | null;
      if (!b || b.disabled) return;
      const v = b.dataset.dlgLang as DlgViewLang | undefined;
      if (v === 'tao' || v === 'zh' || v === 'en') this.dlg.setViewLang(v);
      // the chip must not keep the keyboard: Space / Enter go back to advancing the dialogue
      b.blur();
      (this.el('#dlg-next') as HTMLElement).focus({ preventScroll: true });
    });
    this.el('#text-size').addEventListener('click', (e) => {
      const ts = (e.target as HTMLElement).dataset.ts;
      if (ts === 's' || ts === 'm' || ts === 'l') this.setTextSize(ts, true);
    });
    this.setTextSize(readTextSize(), false);
    this.setTrailMode(readTrailMode(), false);
    onLangPick((m) => { this.hooks.onLang(m); requestAnimationFrame(() => this.fitTravelMap()); });
    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest?.('.lang-toggle [data-lang]') as HTMLElement | null;
      if (!btn) return;
      const lang = btn.dataset.lang as LangMode | undefined;
      if (lang) { this.hooks.onLang(lang); requestAnimationFrame(() => this.fitTravelMap()); }
    });
    this.el('#btn-act').addEventListener('click', () => this.hooks.onInteract());
    this.el('#interact-prompt').addEventListener('click', () => this.hooks.onInteract());
    this.el('#btn-cam-toggle').addEventListener('click', () => this.setCamDrawer(!this.camDrawerOpen));
    const holdRotate = (btn: HTMLElement, dir: -1 | 1): void => {
      const stop = (): void => this.hooks.onCamBtn(0);
      btn.addEventListener('pointerdown', (e: PointerEvent) => {
        // capture so releasing outside the button still delivers pointerup here
        try { btn.setPointerCapture?.(e.pointerId); } catch { /* synthetic pointer */ }
        this.hooks.onCamBtn(dir);
      });
      btn.addEventListener('pointerup', stop);
      btn.addEventListener('pointercancel', stop);
      btn.addEventListener('lostpointercapture', stop);
      btn.addEventListener('pointerleave', (e: PointerEvent) => {
        if (!btn.hasPointerCapture?.(e.pointerId)) stop();
      });
    };
    holdRotate(this.el('#cam-left'), -1);
    holdRotate(this.el('#cam-right'), 1);
    this.el('#cam-in').addEventListener('click', () => this.hooks.onZoom(-1));
    this.el('#cam-out').addEventListener('click', () => this.hooks.onZoom(1));
    this.el('#cam-reset').addEventListener('click', () => this.hooks.onCamReset());
    this.el('#btn-scooter').addEventListener('click', () => {
      this.hooks.onScooter();
      if (this.isCompactUi()) window.setTimeout(() => this.setCamDrawer(false), 250);
    });
    this.el('#btn-ride').addEventListener('click', () => this.hooks.onScooter());
    this.el('#btn-guide').addEventListener('click', () => this.hooks.onGuide?.(!this.guideOn));
    this.root.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest?.('[data-guide-toggle]');
      if (b) this.hooks.onGuide?.(!this.guideOn);
      const t = (e.target as HTMLElement).closest?.('[data-trail-mode]') as HTMLElement | null;
      if (t && isTrailMode(t.dataset.trailMode)) this.setTrailMode(t.dataset.trailMode, true);
    });
    // a tap on the island folds the menu again
    // the 選單 panel folds on any tap outside it (canvas, HUD, other buttons), on a second tap of 選單, and on Esc
    document.addEventListener('pointerdown', (e) => {
      if (this.camDrawerOpen && !(e.target as HTMLElement | null)?.closest?.('#cam-btns')) this.setCamDrawer(false);
    }, true);
    this.el('#btn-solo-abort').addEventListener('click', () => this.hooks.onSoloAbort?.());
    this.el('#btn-travel').addEventListener('click', (e) => {
      e.stopPropagation();
      this.hooks.onOverlay('travel', true);
    });
    this.el('#minimap').addEventListener('click', () => {
      // collapsed: the tap opens the minimap again instead of the travel sheet
      if (this.el('#minimap').classList.contains('is-collapsed')) { this.setMinimapCollapsed(false); return; }
      this.hooks.onOverlay('travel', true);
    });
    this.el('#minimap-toggle').addEventListener('click', (e) => {
      e.stopPropagation();
      const mm = this.el('#minimap');
      this.setMinimapCollapsed(!mm.classList.contains('is-collapsed'));
    });
    // phones and tablets: the minimap starts folded to a small 地圖 button so it never sits over the joystick area
    if (this.isCompactUi()) this.setMinimapCollapsed(true);
    this.el('#travel-close').addEventListener('click', () => this.hooks.onOverlay('travel', false));
    // the travel sheet has no dim layer of its own: a tap anywhere outside it (and outside the buttons that open it) closes it
    onBackdropTap(document, (t) => this.overlay === 'travel' && !(t as HTMLElement | null)?.closest?.('#travel-sheet, #btn-travel, #minimap, #confirm-backdrop'), () => this.hooks.onOverlay('travel', false));
    window.addEventListener('resize', () => this.fitTravelMap());
    window.visualViewport?.addEventListener('resize', () => this.fitTravelMap());
    this.el('#mg-hit').addEventListener('click', (e) => this.hooks.onMinigameHit(e.timeStamp));
    this.el('#mg-close').addEventListener('click', () => this.hooks.onMinigameClose());
    this.el('#mg-ease').addEventListener('click', () => this.hooks.onMinigameEase());
    this.setupPad();
  }

  /** true while a finger / mouse really holds the virtual stick (Input polls this each frame as a safety net) */
  padHeld(): boolean {
    return this.padHeldFn();
  }
  private padHeldFn: () => boolean = () => false;
  private padReleaseFn: () => void = () => undefined;
  /** drop the stick right now (knob back to centre, movement 0) */
  releasePad(): void {
    this.padReleaseFn();
  }

  private setupPad(): void {
    const pad = this.el('#vpad');
    const knob = this.el('#vpad-knob');
    const zone = this.el('#vpad-zone');
    let pid: number | null = null;
    let kind = '';
    let downAt = 0;
    // fingers currently on the screen (any element): iOS can drop the pad's own pointerup, but window touchend still arrives
    let liveTouches = 0;
    // the pad never moves while a finger is on it: measure once per touch, not per pointermove
    let c = { x: 0, y: 0, s: 1, hx: 35, hy: 35 };
    const measure = () => {
      const r = pad.getBoundingClientRect();
      c = {
        x: r.left + r.width / 2, y: r.top + r.height / 2, s: r.width / 2 || 1,
        hx: (pad.clientWidth - knob.offsetWidth) / 2,
        hy: (pad.clientHeight - knob.offsetHeight) / 2,
      };
    };
    const apply = (cx: number, cy: number) => {
      let dx = (cx - c.x) / c.s;
      let dy = (cy - c.y) / c.s;
      const len = Math.hypot(dx, dy) || 1;
      if (len > 1) {
        dx /= len;
        dy /= len;
      }
      knob.style.left = `${c.hx + dx * 32}px`;
      knob.style.top = `${c.hy + dy * 32}px`;
      this.hooks.onPad(dx, dy, true);
    };
    // window-level fallbacks while a finger is down: pointer capture can fail on iOS, then pointerup lands elsewhere
    const wMove = (e: PointerEvent) => {
      if (pid === e.pointerId && !pad.hasPointerCapture?.(e.pointerId)) apply(e.clientX, e.clientY);
    };
    const wUp = (e: PointerEvent) => {
      if (pid === e.pointerId) end();
    };
    let bound = false;
    const bindWindow = () => {
      if (bound) return;
      bound = true;
      window.addEventListener('pointermove', wMove, { passive: true });
      window.addEventListener('pointerup', wUp, { passive: true });
      window.addEventListener('pointercancel', wUp, { passive: true });
    };
    const unbindWindow = () => {
      if (!bound) return;
      bound = false;
      window.removeEventListener('pointermove', wMove);
      window.removeEventListener('pointerup', wUp);
      window.removeEventListener('pointercancel', wUp);
    };
    const end = (): void => {
      pid = null;
      kind = '';
      knob.style.left = '';
      knob.style.top = '';
      unbindWindow();
      goHome();
      this.hooks.onPad(0, 0, false);
    };
    const wTouch = (e: TouchEvent) => {
      liveTouches = e.touches.length;
      if (liveTouches === 0 && pid !== null) end();
    };
    const wGone = () => end();
    const wHidden = () => {
      if (document.visibilityState !== 'visible') end();
    };
    // WD-66 floating stick: remember the resting spot (CSS position) so the pad can go back there after a floating touch
    let floating = false;
    const floatTo = (cx: number, cy: number) => {
      const size = pad.offsetWidth || 126;
      const half = size / 2;
      const x = Math.max(2, Math.min(window.innerWidth - size - 2, cx - half));
      const y = Math.max(2, Math.min(window.innerHeight - size - 2, cy - half));
      pad.style.left = x + 'px';
      pad.style.top = y + 'px';
      pad.style.bottom = 'auto';
      floating = true;
      pad.classList.add('is-floating');
    };
    const goHome = () => {
      if (!floating) return;
      floating = false;
      pad.style.left = '';
      pad.style.top = '';
      pad.style.bottom = '';
      pad.classList.remove('is-floating');
    };
    const zoneDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      floatTo(e.clientX, e.clientY);
      down(e);
    };
    let zoneTap: { id: number; x: number; y: number; t: number; moved: boolean } | null = null;
    zone.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // second fingers don't steal the stick from the thumb that is already holding it
      if (pid !== null && pid !== e.pointerId && this.padHeldFn()) return;
      zoneDown(e);
      zoneTap = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
    });
    window.addEventListener('pointermove', (e) => {
      if (zoneTap && e.pointerId === zoneTap.id && Math.hypot(e.clientX - zoneTap.x, e.clientY - zoneTap.y) >= 10) zoneTap.moved = true;
    }, { passive: true });
    window.addEventListener('pointerup', (e) => {
      const t = zoneTap;
      if (!t || e.pointerId !== t.id) return;
      zoneTap = null;
      if (!t.moved && performance.now() - t.t < 450 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 10) this.hooks.onWorldTap?.(t.x, t.y);
    }, { passive: true, capture: true });
    window.addEventListener('pointercancel', (e) => { if (zoneTap && e.pointerId === zoneTap.id) zoneTap = null; }, { passive: true });
    const down = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      // a new press on the pad while an old id is still "held" means the old finger is gone: take over
      pid = e.pointerId;
      kind = e.pointerType;
      downAt = performance.now();
      try { pad.setPointerCapture?.(e.pointerId); } catch { /* synthetic / iOS capture miss: window listeners cover it */ }
      bindWindow();
      measure();
      apply(e.clientX, e.clientY);
    };
    const move = (e: PointerEvent) => {
      if (pid !== e.pointerId) return;
      e.preventDefault();
      apply(e.clientX, e.clientY);
    };
    const up = (e: PointerEvent) => {
      if (pid === null || e.pointerId !== pid) return;
      end();
    };
    pad.addEventListener('pointerdown', (e) => { zoneTap = null; down(e); });
    pad.addEventListener('pointermove', move);
    pad.addEventListener('pointerup', up);
    pad.addEventListener('pointercancel', up);
    pad.addEventListener('lostpointercapture', (e) => {
      if (pid !== null && e.pointerId === pid) end();
    });
    window.addEventListener('touchstart', (e) => { liveTouches = e.touches.length; }, { passive: true, capture: true });
    window.addEventListener('touchend', wTouch, { passive: true, capture: true });
    window.addEventListener('touchcancel', wTouch, { passive: true, capture: true });
    window.addEventListener('blur', wGone);
    window.addEventListener('pagehide', wGone);
    document.addEventListener('visibilitychange', wHidden);
    // a long press on the pad must never open the callout / selection / context menu
    const stop = (e: Event) => e.preventDefault();
    pad.addEventListener('contextmenu', stop);
    pad.addEventListener('selectstart', stop);
    pad.addEventListener('dragstart', stop);
    this.padReleaseFn = end;
    this.padHeldFn = () => {
      if (pid === null) return false;
      // a touch pointer with no finger left on the screen is a ghost (its touchend was lost)
      if (kind === 'touch' && liveTouches === 0 && performance.now() - downAt > 400) return false;
      return true;
    };
  }

  /** click plus pointerup — iOS Safari sometimes drops click inside a scrollable overlay. */
  private bindActivate(el: HTMLElement, fn: () => void): void {
    let armed: { id: number; x: number; y: number } | null = null;
    let handledAt = 0;
    const run = (fromClick = false) => {
      if ((el as HTMLButtonElement).disabled) return;
      const now = performance.now();
      if (now - handledAt < 400) return;
      // a tap that switched screens must not also "click" the button that appears under the finger (iPhone)
      if (fromClick && now - lastPointerActivate.at < 500 && lastPointerActivate.el !== el) return;
      handledAt = now;
      if (!fromClick) lastPointerActivate = { at: now, el };
      fn();
    };
    el.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button && e.button !== 0) return;
      armed = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointerup', (e: PointerEvent) => {
      if (!armed || armed.id !== e.pointerId) return;
      const dx = e.clientX - armed.x;
      const dy = e.clientY - armed.y;
      armed = null;
      if (Math.hypot(dx, dy) > 14) return;
      run();
    });
    el.addEventListener('pointercancel', () => { armed = null; });
    el.addEventListener('click', (e) => {
      e.preventDefault();
      run(true);
    });
  }

  /** Static UI nodes are built once in the constructor, so refs are cached (hot per-frame paths call this). */
  el(sel: string): HTMLElement {
    const hit = this.elCache.get(sel);
    if (hit && hit.isConnected) return hit;
    const n = this.root.querySelector(sel);
    if (!n) throw new Error(sel);
    this.elCache.set(sel, n as HTMLElement);
    return n as HTMLElement;
  }

  setLoad(p: number, label: string): void {
    this.el('#load-fill').style.width = `${Math.round(p * 100)}%`;
    this.el('#load-label').textContent = label;
  }

  setOverlayOpen(open: boolean): void {
    this.root.classList.toggle('overlay-open', open);
  }

  /** 男生／女生 toggle on the origin screen (radio-group semantics, previews follow the origin's outfit) */
  setGender(g: Gender): void {
    this.gender = g;
    for (const k of ['m', 'f'] as const) {
      const b = this.el(`#btn-gender-${k}`);
      b.classList.toggle('selected', k === g);
      b.setAttribute('aria-checked', k === g ? 'true' : 'false');
    }
    this.refreshGenderPreview();
  }

  /** party screen: one line under the portraits (who stays where) */
  private refreshPartyNote(): void {
    const differ = this.selM !== 'random' && this.selF !== 'random' && this.selM !== this.selF;
    this.el('#cs-note').textContent = differ ? '兩人不同部落：先各自回家報到，大家住在族男的家（主人家）。' : '大家住在族男的家（主人家）。';
  }

  /** 文字大小 小／中／大 → CSS variable --ts on <html>; saved in localStorage */
  setTextSize(ts: TextSize, save: boolean): void {
    const sheet = document.querySelector<HTMLElement>('.help-sheet');
    const keep = sheet?.scrollTop ?? 0; // resizing the text must not throw the reader to another row
    document.documentElement.style.setProperty('--ts', String(TEXT_SCALE[ts]));
    document.documentElement.style.setProperty('--ts-root', String(TEXT_SCALE[ts])); // en.css scales English boxes from it
    document.documentElement.dataset.textSize = ts;
    this.el('#text-size').querySelectorAll('button').forEach((b) => {
      const on = b.dataset.ts === ts;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if (sheet) requestAnimationFrame(() => { sheet.scrollTop = keep; });
    if (this.travelBox) requestAnimationFrame(() => this.fitTravelMap()); // r3b: map + its labels re-fit to the new text size
    if (save) {
      try { localStorage.setItem(TEXT_SIZE_KEY, ts); } catch { /* private mode: keep for this session only */ }
    }
  }

  /** party screen portraits (v7 painted portraits: 族男 local, 族女 local_f, traveller visitor_m / visitor) */
  private refreshGenderPreview(): void {
    const set = (sel: string, name: string): void => {
      const img = this.el(sel).querySelector('img') as HTMLImageElement;
      const src = assetUrl(`assets/portraits/${name}.webp`);
      if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    };
    set('#cs-member-m', 'local');
    set('#cs-member-f', 'local_f');
    set('#cs-traveller', this.gender === 'f' ? 'visitor' : 'visitor_m');
    this.el('#cs-traveller').setAttribute('aria-label', `旅人（${this.gender === 'f' ? '女生' : '男生'}）：點一下換成${this.gender === 'f' ? '男生' : '女生'}`);
  }

  /** 0.1.4: the title screen (logo over the island; the tap also lets the browser start the title music) */
  showTitle(): void {
    this.setOverlayOpen(true);
    this.el('#boot-screen').style.display = 'none';
    this.el('#title-screen').style.display = 'flex';
    this.focusIn('#btn-title-start');
  }

  private refreshTitleStart(): void {
    const custom = this.root.querySelector<HTMLElement>('#btn-title-custom');
    if (custom) custom.hidden = !this.el('#title-continue').hidden;
  }

  private quickStartBusy = false;
  private quickStart(): void {
    if (!this.screenShown('title') || this.quickStartBusy) return;
    // returning players keep the usual choice screen, so a stray tap never threatens a saved journey
    if (!this.hooks.onQuickStart || !this.el('#title-continue').hidden) { this.leaveTitle(); return; }
    this.quickStartBusy = true;
    menuSfx('menu_confirm');
    this.hooks.onQuickStart();
    window.setTimeout(() => { this.quickStartBusy = false; }, 1000);
  }

  private leaveTitle(): void {
    if (!this.screenShown('title')) return;
    menuSfx('menu_confirm');
    this.el('#title-screen').style.display = 'none';
    this.showOrigin();
  }

  /** which opening screen is up (tests) */
  screenShown(k: 'title' | 'origin' | 'arrival' | 'intro'): boolean {
    const id = k === 'intro' ? '#arrival-intro' : `#${k}-screen`;
    return this.el(id).style.display !== 'none';
  }

  /** 0.1.4: 搭飛機 or 搭船 */
  showArrival(): void {
    this.setOverlayOpen(true);
    this.el('#origin-screen').style.display = 'none';
    const a = this.el('#arrival-screen');
    a.style.display = 'flex';
    a.scrollTop = 0;
    this.focusIn('#btn-arrive-plane');
  }

  /** 0.1.4: the arrival cut-scene overlay (letterbox, logo, caption, skip) */
  showArrivalIntro(way: 'plane' | 'boat'): void {
    this.el('#arrival-screen').style.display = 'none';
    this.el('#origin-screen').style.display = 'none';
    this.el('#title-screen').style.display = 'none';
    this.el('#ai-caption').textContent = way === 'plane' ? '小飛機朝蘭嶼飛去，就快到了……' : '小艇切過浪頭，朝開元港前進……';
    this.el('#ai-progress').style.width = '0%';
    this.el('#ai-wash').style.opacity = way === 'plane' ? '1' : '0';
    const o = this.el('#arrival-intro');
    o.style.display = 'block';
    o.classList.remove('is-shown', 'logo-on', 'is-approach');
    void o.offsetWidth;
    o.classList.add('is-shown');
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  /** cut-scene frame: progress bar, the logo (with the title music), the cloud wash */
  setArrivalProgress(p: number, logo = true, wash = 0): void {
    this.el('#ai-progress').style.width = `${Math.round(p * 100)}%`;
    this.el('#arrival-intro').classList.toggle('logo-on', logo);
    this.el('#ai-wash').style.opacity = wash.toFixed(3);
  }

  /** 0.1.4: the island loading under the painted ride (lower-left bar) */
  setArrivalLoad(p: number, done: boolean, waiting = false): void {
    this.el('#ai-load-fill').style.width = `${Math.round(Math.min(1, p) * 100)}%`;
    const label = done ? '島嶼準備好了' : waiting ? '還在載入，好了就直接開始……' : '正在載入島嶼……';
    const l = this.el('#ai-load-label');
    if (l.textContent !== label) l.textContent = label;
    this.el('#ai-load').classList.toggle('is-done', done);
  }

  /** 0.1.4: the painted ride hands over to the in-world approach (soft cream cut; letterbox stays) */
  arrivalCut(): void {
    this.el('#arrival-intro').classList.add('is-approach');
    this.el('#arrival-intro').classList.remove('logo-on');
    this.el('#ai-wash').style.opacity = '0';
    const f = this.el('#arrival-fade');
    f.classList.remove('is-on');
    void f.offsetWidth;
    f.classList.add('is-on');
  }

  /** 0.1.4: 繼續旅程 before the island has loaded: the boot screen with its bar */
  showBootLoading(): void {
    for (const id of ['#title-screen', '#origin-screen', '#arrival-screen']) this.el(id).style.display = 'none';
    this.setOverlayOpen(true);
    this.el('#boot-screen').style.display = 'flex';
  }

  /** cut-scene over: a short soft fade into the game */
  hideArrivalIntro(): void {
    this.el('#arrival-intro').style.display = 'none';
    const f = this.el('#arrival-fade');
    f.classList.remove('is-on');
    void f.offsetWidth;
    f.classList.add('is-on');
  }

  showOrigin(): void {
    this.setOverlayOpen(true);
    this.el('#boot-screen').style.display = 'none';
    this.el('#title-screen').style.display = 'none';
    this.el('#arrival-screen').style.display = 'none';
    const origin = this.el('#origin-screen');
    origin.style.display = 'flex';
    origin.scrollTop = 0;
  }

  hideOverlaysStart(): void {
    this.el('#boot-screen').style.display = 'none';
    this.el('#origin-screen').style.display = 'none';
    this.el('#title-screen').style.display = 'none';
    this.el('#arrival-screen').style.display = 'none';
    this.el('#arrival-intro').style.display = 'none';
    this.setOverlayOpen(false);
    this.el('#hud').style.display = 'flex';
    this.el('#vpad').style.display = 'block';
    this.el('#vpad-zone').style.display = 'block';
    document.documentElement.dataset.started = '1';
    this.el('#cam-btns').style.display = 'flex';
    this.el('#minimap').style.display = 'block';
    this.setCamDrawer(false); // 0.1.6: folded into the 選單 button on every screen size
    this.showHelp(true);
  }

  private isCompactUi(): boolean {
    return window.matchMedia('(max-width: 640px), (pointer: coarse)').matches || window.innerWidth <= 640;
  }

  /** 0.1.6 guide arrow switch state (menu + settings buttons) */
  guideOn = true;
  setGuideButton(on: boolean): void {
    this.guideOn = on;
    for (const b of this.root.querySelectorAll<HTMLElement>('#btn-guide, [data-guide-toggle]')) {
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (b.matches('[data-guide-toggle]')) b.textContent = `導引箭頭：${on ? '開' : '關'}`;
    }
  }

  /** S2 2.4: ground-trail mode ('auto' | 'on' | 'off'); persisted in localStorage['tao-trail-mode'], never disables edge guide arrow */
  trailMode: TrailMode = readTrailMode();
  setTrailMode(mode: TrailMode, save = true): void {
    this.trailMode = mode;
    document.documentElement.dataset.trailMode = mode;
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-trail-mode]')) {
      const on = b.dataset.trailMode === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    if (save) {
      writeTrailMode(mode);
      this.hooks?.onTrailMode?.(mode);
      window.dispatchEvent(new CustomEvent('tao:trail-mode', { detail: mode }));
    }
  }

  private bgPct = 0;
  private bgOver = false;

  /**
   * 0.1.6: background download chip (hidden when nothing is loading). The percentage never goes backwards: each new
   * batch (a village's people, music) used to restart the count (75% → 19% → 79%). Once the game is playable
   * (html[data-started]) the chip stays hidden.
   */
  setBgLoad(done: number, total: number): void {
    const el = this.el('#bg-load');
    if (document.documentElement.dataset.started === '1') this.bgOver = true;
    if (this.bgOver) {
      el.hidden = true;
      return;
    }
    if (total <= 0 || done >= total) {
      // a finished batch resets the counters to 0; only hide once it really reached the end
      if (total > 0 || this.bgPct >= 100) el.hidden = true;
      return;
    }
    this.bgPct = Math.max(this.bgPct, Math.round((done / total) * 100));
    el.hidden = false;
    this.el('#bg-load-label').textContent = `背景下載 ${this.bgPct}%`;
  }

  /** fold / unfold the minimap (the 環島傳送 travel sheet still opens from the unfolded map) */
  setMinimapCollapsed(on: boolean): void {
    const mm = this.el('#minimap');
    mm.classList.toggle('is-collapsed', on);
    const t = this.el('#minimap-toggle');
    t.setAttribute('aria-expanded', String(!on));
    t.setAttribute('aria-label', on ? '展開小地圖' : '收合小地圖');
    this.placeHelpToast();
    if (this.toastCards.length) this.placeToastStack();
  }

  private explicitGuideDist = false;

  /** S2 2.2: show mid-range distance (in meters) on the tracked quest card; null hides it */
  setGuideDistance(meters: number | null): void {
    this.explicitGuideDist = meters !== null;
    this.trackers.setDistance(meters);
  }

  /** 0.1.6 guide arrow: screen position (px), angle (deg, 0 = up), distance text; null hides it */
  setGuideArrow(p: { x: number; y: number; deg: number; dist: string; near: boolean } | null): void {
    const el = this.el('#guide-arrow');
    if (!p) {
      el.hidden = true;
      if (!this.explicitGuideDist) this.trackers.setDistance(null);
      return;
    }
    el.hidden = false;
    el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
    el.style.setProperty('--ga', `${p.deg.toFixed(1)}deg`);
    el.classList.toggle('near', p.near);
    const d = this.el('#guide-dist');
    if (d.textContent !== p.dist) d.textContent = p.dist;
    if (!this.explicitGuideDist) {
      const mm2 = /(\d+(?:\.\d+)?)\s*m\s*$/.exec(p.dist);
      const m = mm2 ? Number(mm2[1]) : NaN;
      this.trackers.setDistance(Number.isFinite(m) ? m : null);
    }
  }

  private targetNameTimer: number | null = null;
  private targetNameFadeTimer: number | null = null;

  /** S2 2.3: brief auto-hiding name popup when approaching the tracked target */
  showTargetName(name: string, durationMs = 2400): void {
    const clean = name.trim();
    if (!clean) {
      this.hideTargetName();
      return;
    }
    if (this.targetNameTimer !== null) {
      window.clearTimeout(this.targetNameTimer);
      this.targetNameTimer = null;
    }
    if (this.targetNameFadeTimer !== null) {
      window.clearTimeout(this.targetNameFadeTimer);
      this.targetNameFadeTimer = null;
    }
    const el = this.el('#target-name-pop');
    this.el('#target-name-text').textContent = clean;
    el.hidden = false;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    const ms = Math.max(200, durationMs);
    this.targetNameTimer = window.setTimeout(() => {
      this.targetNameTimer = null;
      el.classList.remove('show');
      this.targetNameFadeTimer = window.setTimeout(() => {
        this.targetNameFadeTimer = null;
        el.hidden = true;
      }, 220);
    }, ms);
  }

  hideTargetName(): void {
    if (this.targetNameTimer !== null) {
      window.clearTimeout(this.targetNameTimer);
      this.targetNameTimer = null;
    }
    if (this.targetNameFadeTimer !== null) {
      window.clearTimeout(this.targetNameFadeTimer);
      this.targetNameFadeTimer = null;
    }
    const el = this.el('#target-name-pop');
    el.classList.remove('show');
    el.hidden = true;
  }

  isCamDrawerOpen(): boolean {
    return this.camDrawerOpen;
  }

  setCamDrawer(open: boolean): void {
    this.camDrawerOpen = open;
    this.el('#cam-drawer').classList.toggle('is-open', open);
    this.el('#cam-drawer').classList.toggle('is-collapsed', !open);
    const toggle = this.el('#btn-cam-toggle');
    toggle.classList.toggle('on', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /** Build the copy-driven parts of the UI (origin cards, travel sheet, help copy) from ui.json. */
  setContent(content: UiContent): void {
    this.content = content;
    // 0.1.5: one small dropdown per Tao member, 隨機 first and selected (the traveller is always in the party)
    const opts = [...content.origins.filter((o) => o.id === 'random'), ...content.origins.filter((o) => o.id !== 'random' && o.id !== 'visitor')];
    for (const r of ['m', 'f'] as const) {
      const sel = this.el(`#sel-origin-${r}`) as HTMLSelectElement;
      sel.replaceChildren(...opts.map((o) => {
        const op = document.createElement('option');
        op.value = o.id;
        op.textContent = o.tao && o.tao !== o.zh ? `${o.zh} ${o.tao}` : o.zh; // English: the village name is already the Tao name
        op.title = o.hint;
        return op;
      }));
      sel.value = r === 'm' ? this.selM : this.selF;
    }
    this.refreshPartyNote();
    // (0.1.5: the fast-travel destinations are pins on the big map, see bakeTravelMap)
  }

  /** First-entry hint strip (auto = true); auto = false is the 「?」 button: toggle the help sheet. */
  showHelp(auto = false): void {
    if (auto) {
      // the controls strip is a first-run hint: once per device (a resume, an import or a language switch must not replay it)
      try {
        if (localStorage.getItem('tao-help-seen') === '1') return;
        localStorage.setItem('tao-help-seen', '1');
      } catch { /* private mode: show it */ }
      this.hooks.onOverlay('help', false);
      const chips = this.isCompactUi() ? this.content?.help.toastTouch : this.content?.help.toastDesktop;
      this.el('#help-toast-msg').replaceChildren(...(chips ?? []).map((t) => span('k', t)));
      this.el('#help-toast').style.display = 'flex';
      this.placeHelpToast();
      requestAnimationFrame(() => this.placeHelpToast());
      this.armHelpToastDismiss();
      return;
    }
    this.dismissHelpToast();
    this.hooks.onOverlay('help', this.overlay !== 'help');
  }

  private fillHelpRows(): void {
    const rows = (this.isCompactUi() ? this.content?.help.touch : this.content?.help.desktop) ?? [];
    this.el('#help-rows').replaceChildren(
      ...rows.map((r) => {
        const sec = document.createElement('section');
        sec.className = 'help-row';
        const h = document.createElement('h4');
        h.textContent = r.title;
        const para = document.createElement('p');
        para.textContent = r.body;
        sec.append(h, para);
        return sec;
      }),
    );
  }

  /**
   * Draw the overlay Game says is open (null = none) and move focus into / out of it.
   * Only one overlay is shown at a time; the dialogue / mini-game are separate (see openDialogue).
   */
  renderOverlay(next: Overlay | null): void {
    const prev = this.overlay;
    if (prev === next) return;
    this.overlay = next;
    // 0.1.5: the notebook grows out of the 圖鑑手札 button and shrinks back into it (src/ui/fly.ts)
    const bd = this.el('#journal-backdrop');
    const jr = this.el('#journal');
    const nbBtn = this.root.querySelector<HTMLElement>('#btn-journal');
    if (next === 'journal') {
      this.nbAnim++;
      bd.classList.remove('closing');
      jr.getAnimations?.().forEach((a) => a.cancel());
      bd.classList.add('open');
      this.nbInst?.resetFlip(); // reopen on the list, not on the card that was last read (the tab is kept)
      void zoomButton(jr, nbBtn, 'open', 900);
    } else if (prev === 'journal') {
      this.newSession.clear();
      this.kOpen = false;
      const tok = ++this.nbAnim;
      bd.classList.remove('open');
      bd.classList.add('closing');
      void zoomButton(jr, nbBtn, 'close', 800).then(() => {
        if (tok !== this.nbAnim) return;
        bd.classList.remove('closing');
        jr.getAnimations?.().forEach((a) => a.cancel());
      });
    }
    this.el('#travel-sheet').style.display = next === 'travel' ? 'flex' : 'none';
    // r3d: while the travel map is open the HUD cards (chips, party, quest trackers) and the pop-up toast step aside
    this.root.classList.toggle('travel-open', next === 'travel');
    if (next === 'travel') this.showTravelMap();
    if (next === 'help') this.fillHelpRows();
    this.el('#help-sheet').style.display = next === 'help' ? 'flex' : 'none';
    if (next) this.backGuard.opened();
    else if (!this.storyPaper?.isOpen) this.backGuard.closed();
    if (next) {
      if (!prev) this.rememberFocus();
      const first = next === 'journal' ? '#journal-close' : next === 'travel' ? '#travel-close' : '#help-close';
      this.focusIn(first);
    } else {
      this.restoreFocus();
    }
  }

  /** back gesture: close the topmost layer (confirm box → story paper → overlay); true = a layer below is still open */
  private closeTopLayer(): boolean {
    if (this.confirmResolve) {
      (this.el('#confirm-cancel') as HTMLButtonElement).click();
      return !!this.overlay || this.storyPaper.isOpen;
    }
    if (this.endCard.isOpen) {
      this.endCard.close();
      return !!this.overlay || this.storyPaper.isOpen;
    }
    if (this.storyPaper.isOpen) {
      this.storyPaper.close();
      return !!this.overlay;
    }
    if (this.overlay) this.hooks.onOverlay(this.overlay, false);
    return false;
  }

  /** Called on any key press: the first-entry hint goes away like any other key hint. */
  onAnyKey(): void {
    if (this.helpTimer !== null) this.dismissHelpToast();
    // 0.1.4 opening: any key leaves the title / skips the arrival cut-scene (after this key's own handling)
    if (this.screenShown('intro')) window.setTimeout(() => this.hooks.onArrivalSkip(), 0);
    else if (this.screenShown('title')) {
      const focused = document.activeElement?.id;
      if (focused !== 'btn-title-custom' && focused !== 'btn-title-continue' && !document.activeElement?.closest('#title-lang')) window.setTimeout(() => this.quickStart(), 0);
    }
  }

  private confirmResolve: ((ok: boolean) => void) | null = null;
  private confirmCleanup: (() => void) | null = null;

  /** S1 0.14: in-game confirmation modal (replaces native window.confirm) */
  confirm(message: string, opts?: { title?: string; ok?: string; cancel?: string }): Promise<boolean> {
    if (this.confirmResolve) {
      const prev = this.confirmResolve;
      this.confirmResolve = null;
      this.confirmCleanup?.();
      this.confirmCleanup = null;
      prev(false);
    }
    const bd = this.el('#confirm-backdrop');
    const titleEl = this.el('#confirm-title');
    const msgEl = this.el('#confirm-msg');
    const okBtn = this.el('#confirm-ok') as HTMLButtonElement;
    const cancelBtn = this.el('#confirm-cancel') as HTMLButtonElement;
    titleEl.textContent = opts?.title ?? '確認';
    msgEl.textContent = message;
    okBtn.textContent = opts?.ok ?? '確定';
    cancelBtn.textContent = opts?.cancel ?? '取消';
    this.rememberFocus();
    bd.hidden = false;
    bd.classList.add('open');
    this.focusIn('#confirm-cancel');
    return new Promise<boolean>((resolve) => {
      const finish = (ok: boolean): void => {
        if (this.confirmResolve !== resolve) return;
        this.confirmResolve = null;
        this.confirmCleanup?.();
        this.confirmCleanup = null;
        bd.classList.remove('open');
        bd.hidden = true;
        this.restoreFocus();
        resolve(ok);
      };
      const stopPtr = (e: Event): void => e.stopPropagation();
      const onOk = (e: Event): void => { e.stopPropagation(); finish(true); };
      const onCancel = (e: Event): void => { e.stopPropagation(); finish(false); };
      const onBackdrop = (e: Event): void => { e.stopPropagation(); if (e.target === bd) finish(false); };
      const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          finish(false);
        }
      };
      bd.addEventListener('pointerdown', stopPtr);
      bd.addEventListener('pointerup', stopPtr);
      bd.addEventListener('click', onBackdrop);
      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      window.addEventListener('keydown', onKey, true);
      this.confirmResolve = resolve;
      this.confirmCleanup = () => {
        bd.removeEventListener('pointerdown', stopPtr);
        bd.removeEventListener('pointerup', stopPtr);
        bd.removeEventListener('click', onBackdrop);
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        window.removeEventListener('keydown', onKey, true);
      };
    });
  }

  private rememberFocus(): void {
    const a = document.activeElement as HTMLElement | null;
    // never "return" focus into a layer that is about to close
    this.returnFocus = a && a !== document.body && !a.closest?.('#dialogue, #minigame, #journal-backdrop, #travel-sheet, #help-sheet, #confirm-backdrop, #story-paper-backdrop') ? a : null;
  }

  private focusIn(sel: string): void {
    try { this.el(sel).focus({ preventScroll: true }); } catch { /* element hidden */ }
  }

  /** Put focus back where it was, or drop it, so Enter / Space never hit a hidden button. */
  private restoreFocus(): void {
    const back = this.returnFocus;
    this.returnFocus = null;
    const a = document.activeElement as HTMLElement | null;
    if (back && back.isConnected && getComputedStyle(back).display !== 'none') back.focus({ preventScroll: true });
    else if (a && a !== document.body) a.blur();
  }

  private armHelpToastDismiss(): void {
    this.disarmHelpToastDismiss();
    const expire = () => {
      if (this.el('#dialogue').classList.contains('open')) {
        this.helpTimer = window.setTimeout(expire, 1000);
        return;
      }
      this.dismissHelpToast();
    };
    this.helpTimer = window.setTimeout(expire, 4500);
    // key presses reach onAnyKey() through Input (single keyboard pipeline); pointers are handled here
    const onPointer = (e: Event): void => {
      const node = e.target as HTMLElement | null;
      if (node?.closest?.('#help-toast, #help-sheet, #btn-help, #hud, #cam-btns, #minimap, #travel-sheet, #dialogue, #journal-backdrop, .overlay-screen, #interact-prompt')) return;
      this.dismissHelpToast();
    };
    window.addEventListener('pointerdown', onPointer);
    this.helpUnbind = () => {
      window.removeEventListener('pointerdown', onPointer);
    };
  }

  private disarmHelpToastDismiss(): void {
    if (this.helpTimer !== null) {
      window.clearTimeout(this.helpTimer);
      this.helpTimer = null;
    }
    if (this.helpUnbind) {
      this.helpUnbind();
      this.helpUnbind = null;
    }
  }

  /** keep the first-entry controls hint clear of the party, quest card and minimap */
  private placeHelpToast(): void {
    const help = this.el('#help-toast');
    if (help.style.display === 'none') return;
    help.style.top = '';
    const blockers = ['#party-bar', '#clock-wrap', '#quest-tracker', '#minimap'];
    for (let pass = 0; pass < blockers.length; pass++) {
      let moved = false;
      for (const sel of blockers) {
        const el = this.root.querySelector<HTMLElement>(sel);
        if (!el || el.hidden || getComputedStyle(el).display === 'none') continue;
        const h = help.getBoundingClientRect();
        const q = el.getBoundingClientRect();
        if (q.width > 0 && q.height > 0 && q.right > h.left - 4 && q.left < h.right + 4 && q.bottom > h.top - 4 && q.top < h.bottom + 4) {
          const cur = parseFloat(help.style.top || getComputedStyle(help).top) || h.top;
          help.style.top = `${Math.ceil(cur + q.bottom + 6 - h.top)}px`;
          moved = true;
        }
      }
      if (!moved) break;
    }
    this.watchToastLayout();
  }

  dismissHelpToast(): void {
    this.disarmHelpToastDismiss();
    this.el('#help-toast').style.display = 'none';
  }

  /** one small clock chip opens the time / season popover (desktop and mobile alike) */
  setClockPop(open: boolean, focusBack = false): void {
    const pop = this.el('#clock-pop');
    const chip = this.el('#clock-chip');
    pop.hidden = !open;
    chip.setAttribute('aria-expanded', String(open));
    if (!open && focusBack) chip.focus();
  }

  private bindClockPop(): void {
    const chip = this.el('#clock-chip');
    chip.addEventListener('click', () => this.setClockPop(this.el('#clock-pop').hidden));
    document.addEventListener('pointerdown', (e) => {
      if (this.el('#clock-pop').hidden) return;
      if ((e.target as HTMLElement | null)?.closest?.('#clock-wrap')) return;
      this.setClockPop(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.el('#clock-pop').hidden) return;
      this.setClockPop(false, true);
    });
  }

  syncChips(period: Period, season: Season, lang: LangMode): void {
    PERIODS.forEach((p) => {
      const b = this.el(`#time-${p.id}`);
      const on = p.id === period;
      if (on) {
        this.el('#cc-ico').textContent = p.icon;
        this.el('#cc-per').textContent = p.zh;
      }
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    SEASONS.forEach((s) => {
      const b = this.el(`#season-${s.id}`);
      const on = s.id === season;
      if (on) this.el('#cc-sea').textContent = s.zh;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    this.syncLang(lang);
  }

  syncLang(lang: LangMode): void {
    syncLangToggles(this.root, lang);
    this.dlg.onHostLang(lang);
  }

  setPrompt(text: string | null, wait = false): void {
    const key = text === null ? null : `${wait ? '~' : ''}${text}`;
    if (key === this.promptText) return;
    this.promptText = key;
    const el = this.el('#interact-prompt');
    el.classList.toggle('wait', !!text && wait);
    const act = this.el('#btn-act') as HTMLButtonElement;
    if (text) {
      this.el('#interact-label').textContent = text;
      el.classList.add('show');
      act.disabled = false;
      act.classList.add('ready');
      act.classList.remove('idle');
    } else {
      el.classList.remove('show');
      act.disabled = true;
      act.classList.add('idle');
      act.classList.remove('ready');
    }
  }

  /** the dialogue box lives in ui/dialogueBox.ts (S0.4); these stay as the public surface */
  private readonly dlg = new DialogueBox({
    el: (sel) => this.el(sel),
    hasOverlay: () => !!this.overlay,
    rememberFocus: () => this.rememberFocus(),
    focusIn: (sel) => this.focusIn(sel),
    restoreFocus: () => this.restoreFocus(),
    taoText,
  });
  get typer(): Typewriter {
    return this.dlg.typer;
  }

  openDialogue(who: string, zh: string, tao: string, lang: LangMode, last: boolean, portrait?: string, art?: string): void {
    this.dlg.open(who, zh, tao, lang, last, portrait, art);
  }

  /** 0.1.4: a tap / key while a dialogue line is typing shows the rest instead of advancing */
  finishTyping(): boolean {
    return this.dlg.finishTyping();
  }

  closeDialogue(): void {
    this.setDialogueSkip(false);
    this.dlg.close();
    const help = this.root.querySelector<HTMLElement>('#help-toast');
    if (help && help.style.display !== 'none' && this.helpTimer !== null) {
      this.placeHelpToast();
      this.armHelpToastDismiss();
    }
  }

  setDialogueSkip(on: boolean): void {
    const el = this.el('#dlg-skip');
    if (el.hidden !== !on) el.hidden = !on;
  }

  private lastAdvance = { sig: '', at: 0 };
  private loots: { el: HTMLElement; x: number; z: number; y: number; t: number }[] = [];

  /**
   * Item-gain pop (食材＋1, …) above a world point. Shows immediately, never queues
   * behind a toast or dialogue, and several can be on screen at once.
   */
  popLoot(text: string, x: number, z: number, icon?: string): void {
    const el = document.createElement('div');
    el.className = 'loot-pop';
    if (icon) {
      // 0.1.5: gathered items show only a small icon with +1
      el.classList.add('has-ico');
      const i = document.createElement('img');
      i.className = 'loot-ico';
      i.alt = '';
      i.decoding = 'async';
      i.src = icon;
      el.append(i);
      if (text) el.append(text);
    } else el.textContent = text;
    this.el('#loot-layer').append(el);
    this.loots.push({ el, x, z, y: 1.75, t: 0 });
  }

  updateLoots(
    dt: number,
    project: (x: number, y: number, z: number) => { x: number; y: number; vis: boolean },
    heightAt: (x: number, z: number) => number,
  ): void {
    const keep: typeof this.loots = [];
    for (const L of this.loots) {
      L.t += dt;
      L.y += dt * 0.9;
      if (L.t >= 1.6) { L.el.remove(); continue; }
      const p = project(L.x, heightAt(L.x, L.z) + L.y, L.z);
      const fade = L.t < 0.12 ? L.t / 0.12 : Math.max(0, 1 - (L.t - 0.95) / 0.65);
      L.el.style.opacity = p.vis ? String(fade) : '0';
      L.el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
      keep.push(L);
    }
    this.loots = keep;
  }

  /** queued: several toasts in a row (quest done + new quests) each get their moment */
  toast(title: string, body: string): void {
    this.popup(() => this.enqueueToast({ title, body }));
  }

  /**
   * Quest popups (toasts, song card) of a story step must not cover the story paper: while a hold is active, or the
   * paper is still open with popups waiting, they queue in order and show when the paper closes.
   */
  private popupQ: (() => void)[] | null = null;
  popup(fn: () => void): void {
    if (this.popupQ) this.popupQ.push(fn);
    else fn();
  }
  /** start collecting popups (call right before a story step completes) */
  beginPopupHold(): void {
    this.popupQ ??= [];
  }
  /** stop collecting: nothing queued → done; paper closed → show now; paper open → show on close */
  endPopupHold(): void {
    if (!this.popupQ) return;
    if (!this.popupQ.length || !this.storyPaper.isOpen) this.flushPopups();
  }
  private flushPopups(): void {
    const q = this.popupQ;
    this.popupQ = null;
    for (const fn of q ?? []) fn();
  }
  /** debug: popups still waiting for the story paper */
  get pendingPopupCount(): number {
    return this.popupQ?.length ?? 0;
  }

  /** S2 3.3+5.2: short toast when main-line advances or assigns a new step, with optional existing giver portrait */
  showTrackAdvance(opts: TrackAdvanceOpts): void {
    const name = opts.name?.trim();
    const objective = opts.objective?.trim();
    if (!name && !objective) return;
    const sig = `${name}|${objective}`;
    const now = performance.now();
    if (sig === this.lastAdvance.sig && now - this.lastAdvance.at < 2500) return;
    this.lastAdvance = { sig, at: now };
    this.popup(() => this.enqueueToast({
      title: name || '主線',
      body: objective,
      portraitUrl: opts.portraitUrl,
      label: opts.label ?? '主線',
    }));
  }

  /**
   * r6-toast: every notice lands in ONE stack (#unlock-toast, upper right under the top-right buttons). An identical
   * title+body refreshes the card already there; a repeat of a "coalescing" title (新任務 …) rewrites that card in place;
   * the stack keeps at most `toastMax()` cards (oldest out, a finished quest outlasts plain notices).
   */
  private enqueueToast(item: ToastItem): void {
    this.showToast(item);
  }

  /** camera-shutter flash (photo quests) */
  flash(): void {
    sfxShutter(); // 0.1.4: digital camera click
    const f = document.createElement('div');
    f.className = 'shutter-flash';
    this.root.append(f);
    window.setTimeout(() => f.remove(), 420);
  }

  private static readonly TOAST_COALESCE = new Set(['新任務', '隱藏任務', '族語詞卡']);
  private toastCards: { key: string; title: string; el: HTMLElement; timer: number }[] = [];

  /** is a notice with this title still on screen (the stack evicts old cards when newer ones arrive) */
  hasToast(title: string): boolean {
    return this.toastCards.some((x) => x.title === title);
  }

  private toastMax(): number {
    return window.innerHeight < 460 ? 1 : 3;
  }

  /** short phones: keep only the newest notices that fit above the interaction prompt and touch controls */
  private fitToastsAboveControls(box: HTMLElement): void {
    if (!this.isCompactUi() || !box.classList.contains('show')) return;
    const area = box.getBoundingClientRect();
    let limit = window.innerHeight - 8;
    for (const sel of ['#interact-prompt', '#vpad', '#cam-btns', '#btn-ride']) {
      const el = this.root.querySelector<HTMLElement>(sel);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.hidden) continue;
      const q = el.getBoundingClientRect();
      if (q.width > 0 && q.height > 0 && q.right > area.left && q.left < area.right) limit = Math.min(limit, q.top - 6);
    }
    const extra = this.toastCards.findIndex((c, i) => i > 0 && c.el.getBoundingClientRect().bottom > limit);
    if (extra > 0) {
      for (const c of this.toastCards.slice(extra)) {
        window.clearTimeout(c.timer);
        c.el.remove();
      }
      this.toastCards = this.toastCards.slice(0, extra);
    }
    this.watchPromptForToasts();
  }

  private promptWatch = false;
  private watchPromptForToasts(): void {
    if (this.promptWatch || typeof MutationObserver === 'undefined') return;
    const p = this.root.querySelector('#interact-prompt');
    if (!p) return;
    this.promptWatch = true;
    new MutationObserver(() => {
      if (this.toastCards.length) this.placeToastStack();
    }).observe(p, { attributes: true, attributeFilter: ['class'] });
  }

  /** the stack sits right under the top-right buttons (圖鑑手札, ♪, ?), wherever the layout puts them */
  private placeToastStack(): void {
    const box = this.el('#unlock-toast');
    const r = this.root.querySelector<HTMLElement>('.hud-right')?.getBoundingClientRect();
    if (r && r.height > 0) box.style.top = `${Math.round(r.bottom + 6)}px`;
    // notices drop below the quest card and the minimap instead of covering either of them
    if (box.classList.contains('show')) {
      const blockers = ['#quest-tracker', '#minimap', '#clock-wrap', '#party-bar', '#help-toast']
        .map((sel) => this.root.querySelector<HTMLElement>(sel))
        .filter((el): el is HTMLElement => !!el && !el.hidden && getComputedStyle(el).display !== 'none');
      for (let pass = 0; pass < blockers.length; pass++) {
        let moved = false;
        for (const el of blockers) {
          const cards = [...box.children].map((c) => c.getBoundingClientRect()).filter((c) => c.width > 0 && c.height > 0);
          if (!cards.length) break;
          const left = Math.min(...cards.map((c) => c.left));
          const right = Math.max(...cards.map((c) => c.right));
          const top = Math.min(...cards.map((c) => c.top));
          const bottom = Math.max(...cards.map((c) => c.bottom));
          const q = el.getBoundingClientRect();
          if (q.width > 0 && q.height > 0 && q.right > left - 4 && q.left < right + 4 && q.bottom > top - 4 && q.top < bottom + 4) {
            const cur = parseFloat(box.style.top) || box.getBoundingClientRect().top;
            box.style.top = `${Math.ceil(cur + q.bottom + 6 - top)}px`;
            moved = true;
          }
        }
        if (!moved) break;
      }
    }
    this.fitToastsAboveControls(box);
    this.watchToastLayout();
  }

  private toastWatch = false;
  private watchToastLayout(): void {
    if (this.toastWatch || typeof ResizeObserver === 'undefined') return;
    this.toastWatch = true;
    const ro = new ResizeObserver(() => {
      if (this.toastCards.length) this.placeToastStack();
      this.placeHelpToast();
    });
    for (const sel of ['#quest-tracker', '#unlock-toast', '#minimap']) {
      const el = this.root.querySelector(sel);
      if (el) ro.observe(el);
    }
  }

  private buildToastCard(card: HTMLElement, item: ToastItem): boolean {
    const src = resolvePortraitUrl(item.portraitUrl);
    const hasRich = !!src || !!item.label;
    card.classList.toggle('has-portrait', !!src);
    card.classList.toggle('is-advance', hasRich);
    const en = isBi() ? [english(item.title), english(item.body)].filter(Boolean).join(' · ') : '';
    const enNode = (): HTMLElement => {
      const s = document.createElement('small');
      s.className = 'toast-en';
      s.lang = 'en';
      s.textContent = en;
      return s;
    };
    if (hasRich) {
      const nodes: HTMLElement[] = [];
      if (src) {
        const fig = document.createElement('figure');
        fig.className = 'ut-portrait';
        fig.setAttribute('aria-hidden', 'true');
        const img = document.createElement('img');
        img.alt = '';
        img.decoding = 'async';
        img.src = src;
        img.onerror = () => {
          fig.remove();
          card.classList.remove('has-portrait');
        };
        fig.append(img);
        nodes.push(fig);
      }
      const box = document.createElement('div');
      box.className = 'ut-body';
      if (item.label) box.append(span('ut-kicker', item.label));
      const b = document.createElement('b');
      b.textContent = item.title;
      box.append(b);
      if (item.body) box.append(span('ut-text', item.body));
      if (en) box.append(enNode());
      nodes.push(box);
      card.replaceChildren(...nodes);
    } else {
      const b = document.createElement('b');
      b.textContent = item.title;
      card.replaceChildren(b, item.body);
      if (en) card.append(enNode());
    }
    return hasRich;
  }

  private dropToastCard(c: { el: HTMLElement; timer: number }): void {
    window.clearTimeout(c.timer);
    c.el.remove();
    this.toastCards = this.toastCards.filter((x) => x !== c);
    if (!this.toastCards.length) this.syncToastBox();
  }

  private syncToastBox(): void {
    const box = this.el('#unlock-toast');
    const top = this.toastCards[0];
    box.classList.toggle('show', this.toastCards.length > 0);
    box.classList.toggle('has-portrait', !!top?.el.classList.contains('has-portrait'));
    box.classList.toggle('is-advance', !!top?.el.classList.contains('is-advance'));
  }

  private showToast(item: ToastItem): void {
    const box = this.el('#unlock-toast');
    const key = `${item.title}|${item.body}`;
    let c = this.toastCards.find((x) => x.key === key)
      ?? (UI.TOAST_COALESCE.has(item.title) ? this.toastCards.find((x) => x.title === item.title) : undefined);
    if (c) {
      window.clearTimeout(c.timer);
      c.key = key;
      c.el.classList.remove('bump');
      void c.el.offsetWidth;
      c.el.classList.add('bump');
    } else {
      const el = document.createElement('div');
      el.className = 'toast-card';
      c = { key, title: item.title, el, timer: 0 };
      this.toastCards.unshift(c);
      box.prepend(el);
      while (this.toastCards.length > this.toastMax()) {
        const old = [...this.toastCards].reverse();
        this.dropToastCard(old.find((x) => x !== c && x.title !== '任務完成') ?? old.find((x) => x !== c) ?? old[0]);
      }
    }
    const hasRich = this.buildToastCard(c.el, item);
    this.syncToastBox();
    this.placeToastStack();
    const card = c;
    card.timer = window.setTimeout(() => this.dropToastCard(card), hasRich ? 3400 : 3000);
  }

  private nbAnim = 0;
  private nbInst: NotebookV2 | null = null;
  private get nb(): NotebookV2 {
    if (!this.nbInst) {
      this.nbInst = new NotebookV2(this.el('#nb-list'), this.el('#nb-head'), this.el('#nb-detail'), this.el('#journal'), this.el('#nb-pager'));
      this.nbInst.setFlipHooks({ onFlip: runPageFlip });
    }
    return this.nbInst;
  }
  private filtersOpen = false;

  private normalizeJournalTab(raw: string): NotebookTabId {
    if (raw === 'main' || raw === 'quests') return 'main';
    if (raw === 'side') return 'side';
    if (raw === 'album') return 'album';
    if (raw === 'stories' || raw === 'story') return 'stories';
    if (raw === 'save') return 'save';
    if (raw === 'food' || raw === 'recipes' || raw === 'clinic') {
      this.codexCat = 'dish';
      return 'codex';
    }
    if (raw === 'glossary') {
      this.codexCat = 'glossary';
      return 'codex';
    }
    if (raw === 'milestones') {
      this.codexCat = 'milestone';
      return 'codex';
    }
    if (raw === 'bag' || raw === 'codex') return 'codex';
    return 'main';
  }

  private selectJournalTab(raw: string): void {
    const next = this.normalizeJournalTab(raw);
    this.journalTab = next;
    this.el('#journal-tabs').querySelectorAll('button[data-tab]').forEach((b) => {
      const on = (b as HTMLElement).dataset.tab === next;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    const storiesBtn = this.el('#nb-stories-btn');
    storiesBtn.classList.toggle('on', next === 'stories');
    storiesBtn.setAttribute('aria-pressed', String(next === 'stories'));
    const gear = this.el('#nb-settings-btn');
    gear.classList.toggle('on', next === 'save');
    gear.setAttribute('aria-pressed', String(next === 'save'));
  }

  /** S3 3.1: Four-tab visual notebook (主線 / 支線 / 相簿 / 圖鑑 + ⚙ 設定與存檔) */
  renderJournal(state: GameState, data: {
    glossary: GlossaryEntry[];
    ingredients: ItemDef[];
    recipes: RecipeDef[];
    milestones: MilestoneEntry[];
  }): void {
    this.lastJournalState = state;
    this.lastJournalData = data;
    const tab = this.journalTab;
    this.selectJournalTab(tab);

    if (tab === 'main') {
      this.renderMainQuests(this.lastQuests);
      return;
    }
    if (tab === 'side') {
      this.renderSideQuests(this.lastQuests);
      return;
    }
    if (tab === 'album') {
      const tmp = document.createElement('div');
      tmp.dataset.captureOnly = '1';
      this.tabRenderers.album?.(tmp);
      const spots = this.codexVM?.().card.spots ?? [];
      this.nb.showGrid(
        'album',
        buildAlbumPage({
          state,
          spots,
          albumVM: getCapturedAlbumVM(),
          snapshot: this.collectionsSnap,
          activeGroupId: this.albumGroupId,
          onSelectGroup: (gid) => {
            this.albumGroupId = gid;
            this.nb.resetPage('album');
            if (this.lastJournalState && this.lastJournalData) this.renderJournal(this.lastJournalState, this.lastJournalData);
          },
          onShowDetail: (render) => {
            const box = h('div', 'nb-detail-in alb-reward-detail');
            render(box);
            this.el('#nb-detail').replaceChildren(box);
            this.el('#nb-detail').scrollTop = 0;
            this.nb.flip(true, true);
          },
          onOpenStory: (storyOrId) => {
            if (typeof storyOrId === 'string') this.openStory(storyOrId);
            else if (storyOrId.id && this.storyPaper.get(storyOrId.id)) this.openStory(storyOrId.id);
            else this.openStory(storyOrId);
          },
        }),
      );
      return;
    }
    if (tab === 'stories') {
      this.nb.showGrid(
        'stories',
        buildStoriesPage({
          stories: this.getStoriesList(),
          activeFilter: this.storyFilter,
          onSelectFilter: (fid) => {
            this.storyFilter = fid;
            this.nb.resetPage('stories');
            if (this.lastJournalState && this.lastJournalData) this.renderJournal(this.lastJournalState, this.lastJournalData);
          },
          onOpenStory: (story) => {
            this.openStory(story.id || story);
          },
        }),
      );
      return;
    }
    if (tab === 'codex') {
      const codexVM = this.codexVM ? this.codexVM() : null;
      this.nb.showGrid(
        'codex',
        buildEncyclopediaPage({
          state,
          glossary: data.glossary,
          ingredients: data.ingredients,
          recipes: data.recipes,
          milestones: data.milestones,
          codexVM,
          activeCat: this.codexCat,
          onSelectCat: (cat) => {
            this.codexCat = cat;
            this.nb.resetPage('codex');
            if (this.lastJournalState && this.lastJournalData) this.renderJournal(this.lastJournalState, this.lastJournalData);
          },
        }),
      );
      return;
    }
    if (tab === 'save') {
      const tmp = document.createElement('div');
      this.tabRenderers.save?.(tmp);
      const secs = [...tmp.querySelectorAll<HTMLElement>('.save-sec')];
      const note = tmp.querySelector<HTMLElement>('.save-warn');
      const items: NbItem[] = secs.map((sec, i) => {
        const title = sec.querySelector('h3')?.textContent ?? `第 ${i + 1} 頁`;
        const saveKind = sec.dataset.save;
        return {
          key: `save:${i}`,
          title,
          mark: 'none',
          data: saveKind ? { save: saveKind } : undefined,
          render: (box) => {
            nbTitle(box, '存檔', title);
            box.append(sec);
          },
        };
      });
      this.nb.show('save', {
        heading: '存檔與設定',
        sub: '設定、匯出備份，或在別台裝置匯入',
        note,
        items,
        preferKey: items.find((i) => i.data?.save === 'settings')?.key,
      });
    }
  }

  /** arrival beat: mark 抵達蘭嶼 with an animated ✓ on the open quest-log page */
  stampQuestDone(id: string): void {
    const b = this.root.querySelector(`.nb-item[data-qid="${id}"]`) as HTMLElement | null;
    if (!b) return;
    b.classList.remove('st-active');
    b.classList.add('st-done', 'stamping');
    const m = b.querySelector('.nb-mark');
    if (m) {
      m.textContent = '✓';
      m.setAttribute('aria-label', '完成');
    }
    const detail = this.root.querySelector('#nb-detail');
    if (detail && (detail as HTMLElement).dataset.qid === id) {
      if (!detail.querySelector('.nd-stamped')) {
        const tag = document.createElement('p');
        tag.className = 'nd-stamped';
        tag.textContent = '✓ 完成';
        detail.insertBefore(tag, detail.firstChild);
      }
    }
  }

    /** open the journal straight on a tab (quest tracker, L key) */
  openJournalTab(tab: string): void {
    this.selectJournalTab(tab);
    this.hooks.onOverlay('journal', true);
    this.hooks.onJournalTab();
  }

  get currentJournalTab(): string {
    return this.journalTab;
  }

  /** S3 5.7: push a grouped collections snapshot (from systems/collections.ts post-merge) into the Album UI */
  setCollectionsSnapshot(snap: CollectionsSnapshot | { groups?: unknown[] } | null): void {
    const spots = this.codexVM?.().card.spots ?? [];
    this.collectionsSnap = snap ? adaptLogicSnapshot(snap, spots) : null;
    if (this.overlay === 'journal' && this.journalTab === 'album' && this.lastJournalState && this.lastJournalData) {
      this.renderJournal(this.lastJournalState, this.lastJournalData);
    }
  }

  getCollectionsSnapshot(): CollectionsSnapshot | null {
    return this.collectionsSnap;
  }

  /** S3 3.4: register logic-side single-active side-quest API (post-merge hook) */
  setSideQuestApi(api: SideQuestApi | null): void {
    this.sideQuestApi = normalizeSideQuestApi(api);
    if (this.overlay === 'journal' && this.journalTab === 'side') this.renderSideQuests(this.lastQuests);
  }

  /** S3 3.4: pick a single side quest as the active one (hooks logic API if present, else persists locally) */
  pickSideQuest(id: string): void {
    const q = this.lastQuests.find((x) => x.id === id && x.line === 'side');
    const api = this.sideQuestApi ?? probeGlobalSideApi();
    if (api?.pickSide) api.pickSide(id);
    else writeStoredActiveSide(id);
    if (q) {
      this.setSideTracker({ name: q.name });
    }
    this.onTrack?.(id);
    if (this.overlay === 'journal' && this.journalTab === 'side') this.renderSideQuests(this.lastQuests);
  }

  /** S3 3.4: pause / clear the current active side quest */
  clearActiveSideQuest(): void {
    const api = this.sideQuestApi ?? probeGlobalSideApi();
    if (api?.clearSide) api.clearSide();
    else writeStoredActiveSide(null);
    this.setSideTracker(null);
    if (this.overlay === 'journal' && this.journalTab === 'side') this.renderSideQuests(this.lastQuests);
  }

  getActiveSideQuestId(): string | null {
    return resolveActiveSideId(this.lastQuests.filter((q) => q.line === 'side'), this.sideQuestApi);
  }

  /** S4 7.1: register logic-side stories API (list / get / onOpen); falls back to window globals or UI stub */
  setStoriesApi(api: StoriesApi | null): void {
    this.storyPaper.setApi(api);
    if (this.overlay === 'journal' && this.journalTab === 'stories' && this.lastJournalState && this.lastJournalData) {
      this.renderJournal(this.lastJournalState, this.lastJournalData);
    }
  }

  /** S4 7.1: open the story paper view for a StoryEntry or story id */
  openStory(storyOrId: StoryEntry | string): boolean {
    return this.storyPaper.open(storyOrId);
  }

  closeStory(): void {
    this.storyPaper.close();
  }

  /** playfix r3 N7: the year-end card */
  openEndCard(data: EndCardData): void {
    this.endCard.open(data);
  }

  closeEndCard(): void {
    this.endCard.close();
  }

  get endCardShown(): EndCardData | null {
    return this.endCard.shown;
  }

  isEndCardOpen(): boolean {
    return this.endCard.isOpen;
  }

  /** S4 7.3: reveal all story text and illustrations at once */
  revealStoryAll(): boolean {
    return this.storyPaper.revealAll(true);
  }

  isStoryOpen(): boolean {
    return this.storyPaper.isOpen;
  }

  getStoriesList(): StoryEntry[] {
    return this.storyPaper.list();
  }

  syncStoriesSubscription(): void {
    this.storyPaper.syncSubscription();
  }

  private isCollectionQuestCard(q: QuestCardVM): boolean {
    if (q.isCollectionItem) return true;
    const rpg = (
      window as unknown as {
        __TAO_RPG__?: { quests?: { isCollectionItem?: (x: unknown) => boolean; get?: (id: string) => unknown } };
      }
    ).__TAO_RPG__;
    try {
      if (rpg?.quests?.isCollectionItem) {
        const raw = rpg.quests.get?.(q.id) ?? q;
        if (rpg.quests.isCollectionItem(raw)) return true;
      }
    } catch {
      /* ignore */
    }
    return q.line === 'photo' && /^P\d+/i.test(q.id);
  }

  /** quests that were new when the journal page showed them: the 新 mark stays while the journal is open, gone next time */
  private newSession = new Set<string>();
  /** 「之後還會出現 N 件」: quests the tiers still hold back (count only, never names) */
  private futureCount = 0;
  /** the K1–K6 key-person group row is expanded */
  private kOpen = false;

  /** these quests were drawn on a journal page: the new ones are remembered for this session and reported as seen */
  private noteSeen(cards: QuestCardVM[]): void {
    const fresh = cards.filter((q) => q.isNew).map((q) => q.id);
    if (!fresh.length) return;
    fresh.forEach((id) => this.newSession.add(id));
    this.hooks.onQuestsSeen?.(fresh);
  }

  setQuests(list: QuestCardVM[], future = 0): void {
    const visible = list.filter((q) => !this.isCollectionQuestCard(q));
    this.futureCount = future;
    this.lastQuests = visible;
    if (this.overlay === 'journal' && this.journalTab === 'main') this.renderMainQuests(visible);
    else if (this.overlay === 'journal' && this.journalTab === 'side') this.renderSideQuests(visible);
  }

  /** S3 3.1 Tab 1: Main-line chapters grid (6–9 cells/page, <= 1 line/cell, details on tap) */
  private renderMainQuests(list: QuestCardVM[]): void {
    const mainOnly = list.filter((q) => q.line === 'main');
    const source = this.mainIncludeAllLines ? list : mainOnly;
    const counts = { active: 0, done: 0, locked: 0 };
    for (const q of mainOnly) counts[q.status]++;
    const order = { active: 0, done: 1, locked: 2 } as const;

    const shown = source
      .filter((q) => {
        if (this.questFilter !== 'all' && q.status !== this.questFilter) return false;
        if (!this.mainIncludeAllLines && this.mainChapter !== 'all' && chapterForQuest(q).id !== this.mainChapter) return false;
        return true;
      })
      .map((q, i) => ({ q, i }))
      .sort((a, b) => Number(b.q.tracked) - Number(a.q.tracked) || order[a.q.status] - order[b.q.status] || a.i - b.i)
      .map((x) => x.q);

    const lineZh: Record<string, string> = { main: '主線', side: '支線', photo: '相簿水下' };
    const chips: NbChip[] = [
      {
        id: 'all',
        label: '全部章節',
        active: !this.mainIncludeAllLines && this.mainChapter === 'all',
        onClick: () => {
          this.mainIncludeAllLines = false;
          this.mainChapter = 'all';
          this.nb.resetPage('main');
          this.renderMainQuests(this.lastQuests);
        },
      },
      ...MAIN_CHAPTERS.map((ch) => ({
        id: ch.id,
        label: ch.label,
        active: !this.mainIncludeAllLines && this.mainChapter === ch.id,
        onClick: () => {
          this.mainIncludeAllLines = false;
          this.mainChapter = ch.id;
          this.nb.resetPage('main');
          this.renderMainQuests(this.lastQuests);
        },
      })),
    ];

    const tools = h('div', `nb-tools${this.filtersOpen ? ' open' : ''}`);
    const tg = h('button', 'nb-filter-btn', this.filtersOpen ? '收起篩選' : '篩選') as HTMLButtonElement;
    tg.type = 'button';
    tg.addEventListener('click', () => {
      this.filtersOpen = !this.filtersOpen;
      this.renderMainQuests(this.lastQuests);
    });
    const legend = h('span', 'nb-legend', '● 進行中　✓ 完成　？？？ 未解鎖');
    tools.append(legend, tg);
    if (this.filtersOpen) {
      const seg = h('div', 'qf-seg');
      const labels = { all: '全部', active: '進行中', done: '已完成', locked: '未解鎖' } as const;
      for (const k of ['all', 'active', 'done', 'locked'] as const) {
        const b = h('button', `qf ${this.questFilter === k ? 'on' : ''}`, labels[k]) as HTMLButtonElement;
        b.type = 'button';
        b.dataset.qf = k;
        b.addEventListener('click', () => {
          this.questFilter = k;
          this.mainIncludeAllLines = k === 'all';
          this.nb.resetPage('main');
          this.renderMainQuests(this.lastQuests);
        });
        seg.append(b);
      }
      tools.append(seg);
    }

    // r6-p1: K1–K6 (key people) sit under ONE row (Q05's name + n/6) that expands; the rest of the list stays short
    const isK = (q: QuestCardVM): boolean => /^K[1-6]$/.test(q.id);
    const kAll = mainOnly.filter(isK);
    const listed = shown.filter((q) => !isK(q) || this.kOpen);
    this.noteSeen(listed);
    const cur = listed.find((q) => q.tracked) ?? listed.find((q) => q.status === 'active');
    const cells: NbCell[] = listed.map((q) => {
      const ch = chapterForQuest(q);
      const gv = giverForQuest(q);
      const portraitKey = q.status === 'locked' ? (q.line === 'main' ? ch.portrait : gv.portrait) : giverPortraitKey(gv, false);
      return {
        key: q.id,
        title: q.name,
        mark: q.phase === 'available' ? 'none' : q.status,
        badge: this.newSession.has(q.id) ? '新' : q.optional ? '選填' : q.phase === 'available' ? '可接' : undefined,
        art: resolvePortrait(portraitKey),
        artStyle: q.status === 'locked' ? 'silhouette' : 'portrait',
        tracked: q.tracked,
        data: { qid: q.id, line: q.line, chapter: ch.id, ...(q.optional ? { optional: '1' } : {}) },
        render: (box) => this.questDetail(box, q, lineZh[q.line] ?? '主線'),
      };
    });

    if (this.futureCount > 0) tools.append(h('p', 'nb-future', `之後還會出現 ${this.futureCount} 件`));

    // banner: the 下一步 strip (the same quest as the HUD card) and the key-person group row
    const banner = h('div', 'nb-nextwrap');
    const next = mainOnly.find((q) => q.tracked) ?? this.lastQuests.find((q) => q.tracked);
    if (next) {
      const strip = h('div', 'nb-next');
      strip.dataset.qid = next.id;
      strip.append(h('span', 'qt-line', '下一步'), h('span', 'nb-next-name', next.name));
      const why = next.wait || next.blocks[0];
      strip.append(h('span', 'nb-next-obj', why ? why.replace(/^現在不行：/, '') : next.objective));
      banner.append(strip);
    }
    if (kAll.length) {
      const kName = mainOnly.find((q) => q.id === 'Q05')?.name ?? '各部落關鍵人物';
      const kDone = kAll.filter((q) => q.status === 'done').length;
      const row = h('button', `nb-kgroup${this.kOpen ? ' open' : ''}`) as HTMLButtonElement;
      row.type = 'button';
      row.setAttribute('aria-expanded', String(this.kOpen));
      row.append(h('span', 'nb-kg-name', `${kName}（${kDone}/6）`));
      if (!this.kOpen && kAll.some((q) => q.isNew || this.newSession.has(q.id))) row.append(h('span', 'nb-cell-badge nb-kg-new', '新'));
      row.append(h('span', 'nb-kg-car', '▾'));
      row.addEventListener('click', () => {
        this.kOpen = !this.kOpen;
        this.nb.resetPage('main');
        this.renderMainQuests(this.lastQuests);
      });
      banner.append(row);
    }

    this.nb.showGrid('main', {
      heading: '主線章節',
      sub: `進行中 ${counts.active}・完成 ${counts.done}・未解鎖 ${counts.locked}`,
      chips,
      chipsStyle: 'pills',
      cells,
      banner: banner.childElementCount ? banner : null,
      tools,
      preferKey: cur?.id,
      empty: this.questFilter === 'done' ? '還沒有完成的任務。' : this.questFilter === 'locked' ? '沒有未解鎖的任務。' : '目前沒有任務。',
    });
  }

  /** S3 3.1 + 3.4 Tab 2: Single-active side-quest picker grouped by giver portraits */
  private renderSideQuests(list: QuestCardVM[]): void {
    this.noteSeen(list.filter((q) => q.line === 'side' && q.status === 'active'));
    list = list.map((q) => (this.newSession.has(q.id) ? { ...q, isNew: true } : q));
    this.nb.showGrid(
      'side',
      buildSideQuestPage({
        quests: list,
        api: this.sideQuestApi,
        selectedGiver: this.sideGiver,
        showAllMode: this.sideShowAll,
        onSelectGiver: (gid) => {
          this.sideGiver = gid;
          this.nb.resetPage('side');
          this.renderSideQuests(this.lastQuests);
        },
        onToggleShowAll: () => {
          this.sideShowAll = !this.sideShowAll;
          if (!this.sideShowAll) this.sideGiver = 'all';
          this.nb.resetPage('side');
          this.renderSideQuests(this.lastQuests);
        },
        onPick: (q) => this.pickSideQuest(q.id),
        onClear: () => this.clearActiveSideQuest(),
        onFocusQuest: (id) => {
          this.nb.select('side', id);
          this.renderSideQuests(this.lastQuests);
          this.nb.flip(true, true);
        },
        renderDetail: (box, q, picked, hasOtherActive) => this.sideQuestDetail(box, q, picked, hasOtherActive),
      }),
    );
  }

  private sideQuestDetail(box: HTMLElement, q: QuestCardVM, picked: boolean, hasOtherActive: boolean): void {
    this.questDetail(box, q, '支線', true);
    if (q.status !== 'active' || q.placeholder) return;
    const actions = h('div', 'sp-detail-actions');
    if (picked) {
      actions.append(h('span', 'sp-picked-tag', '✓ 目前進行中'));
      const clearBtn = h('button', 'sp-clear-btn', '換別的支線') as HTMLButtonElement;
      clearBtn.type = 'button';
      clearBtn.dataset.sideClear = '1';
      clearBtn.addEventListener('click', () => this.clearActiveSideQuest());
      actions.append(clearBtn);
    } else {
      const pickBtn = h('button', 'btn-primary sp-pick-btn', hasOtherActive ? '先換別的支線，改做這個' : '接取這個支線') as HTMLButtonElement;
      pickBtn.type = 'button';
      pickBtn.dataset.sidePick = q.id;
      pickBtn.addEventListener('click', () => this.pickSideQuest(q.id));
      actions.append(pickBtn);
    }
    box.append(actions);
  }

  private questDetail(box: HTMLElement, q: QuestCardVM, lineZh: string, hideTrackBtn = false): void {
    box.dataset.qid = q.id;
    if (q.status === 'locked') {
      nbTitle(box, lineZh, '？？？');
      box.append(h('p', 'nd-body muted', '條件還沒達成。繼續在島上走走、和族人聊聊吧。'));
      if (q.needs?.length) {
        box.append(h('div', 'nd-label', '還缺'));
        for (const n of q.needs) box.append(h('p', 'nd-body nd-need', n));
      }
      return;
    }
    nbTitle(box, `${lineZh}${q.status === 'done' ? '｜✓ 完成' : ''}`, q.name);
    const chips = h('div', 'nd-chips');
    for (const r of q.roles) chips.append(h('span', 'qc-role', r));
    if (q.coop) chips.append(h('span', 'qc-coop', q.coop));
    if (q.status === 'active' && q.when) chips.append(h('span', `qc-when${q.wait ? ' is-wait' : ''}`, q.wait || q.when));
    if (q.ground) chips.append(h('span', `qc-ground g-${q.ground.startsWith('漁場') ? 'fish' : 'dive'}`, q.ground));
    if (q.giver) chips.append(h('span', `qc-giver g-${/^女|woman/i.test(q.giver) ? 'f' : 'm'}`, q.giver));
    box.append(chips);
    if (q.status === 'active') {
      box.append(h('div', 'nd-label', '目標'), h('p', 'nd-body nd-obj', q.objective + (q.progress ? `（${q.progress}）` : '')));
      for (const b of q.blocks) box.append(h('p', 'nd-block', b));
      if (q.hint) {
        box.append(h('div', 'nd-label', '提示'), h('p', 'nd-body nd-hint', q.hint.text));
        const more: HTMLElement[] = [];
        const tierZh = q.hint.tier === 'direct' ? '直接提示' : q.hint.tier === 'vague' ? '模糊提示' : '族語提示';
        if (q.where) more.push(h('p', 'nd-body', `這一步：${q.where}`));
        more.push(h('p', 'nd-body muted', `${tierZh}｜${q.hint.from}`));
        if (q.hint.tao) {
          const t = h('p', 'nd-tao', q.hint.tao);
          t.lang = 'tao';
          more.push(t);
        }
        box.append(nbMore('更多提示', more));
      }
    } else {
      if (q.objective) box.append(h('p', 'nd-body muted', `已完成：${q.objective}`));
    }
    if (q.song) box.append(songBlock(q.song));
    if (!hideTrackBtn && q.status === 'active' && !q.placeholder) {
      const tb = h('button', `qc-track nd-track${q.tracked ? ' on' : ''}`, q.tracked ? '✓ 追蹤中' : '在畫面上追蹤') as HTMLButtonElement;
      tb.type = 'button';
      tb.addEventListener('click', () => this.onTrack?.(q.id));
      box.append(tb);
    }
  }

  /** the wrong-member notice names who should do it: one tap switches to them (the offer folds after 9 s or once they are in control) */
  private switchOfferTimer = 0;
  offerSwitch(role: string, label: string): void {
    let b = document.getElementById('switch-offer') as HTMLButtonElement | null;
    if (!b) {
      b = document.createElement('button');
      b.id = 'switch-offer';
      b.type = 'button';
      b.className = 'switch-offer';
      this.el('#party-bar').after(b);
    }
    b.hidden = false;
    b.textContent = `換成${label}`;
    b.onclick = () => {
      this.hooks.onSwitch(role as never);
      if (b) b.hidden = true;
    };
    window.clearTimeout(this.switchOfferTimer);
    this.switchOfferTimer = window.setTimeout(() => { if (b) b.hidden = true; }, 9000);
  }

  /** HUD party bar (三個頭像) */
  setParty(list: PartyChipVM[]): void {
    const bar = this.el('#party-bar');
    if (bar.childElementCount !== list.length) {
      bar.replaceChildren(
        ...list.map((m) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'pm';
          b.dataset.role = m.role;
          const img = document.createElement('img');
          img.alt = '';
          img.decoding = 'async';
          b.append(img, span('pm-name', ''), span('pm-st', ''));
          b.addEventListener('click', () => this.hooks.onSwitch(m.role));
          return b;
        }),
      );
    }
    list.forEach((m, i) => {
      const b = bar.children[i] as HTMLElement;
      b.dataset.role = m.role;
      const img = b.querySelector('img') as HTMLImageElement;
      const src = portraitUrl(m.portrait);
      if (img.getAttribute('src') !== src) img.setAttribute('src', src);
      (b.querySelector('.pm-name') as HTMLElement).textContent = m.label;
      b.classList.toggle('on', m.active);
      b.classList.toggle('away', !!m.away);
      b.classList.toggle('locked', !!m.locked);
      (b.querySelector('.pm-st') as HTMLElement).textContent = m.away ? (m.status ?? '') : '';
      b.title = m.status ?? '';
      b.setAttribute('aria-pressed', m.active ? 'true' : 'false');
      b.setAttribute('aria-label', `${m.active ? '目前操控：' : '切換到'}${m.label}${m.status ? `（${m.status}）` : ''}`);
    });
  }

  /** party split banner (0.13): concise one-line summary (full details on hover/title) + 放棄出海 while solo */
  setSplit(text: string | null, canAbort: boolean): void {
    const box = this.el('#party-split');
    box.hidden = !text;
    if (text) {
      box.title = text;
      const parts = text.split('｜').map((s) => s.trim()).filter(Boolean);
      const meet = parts.find((p) => p.startsWith('集合點'));
      const short = parts.length <= 1 ? text : meet ? `${parts[0]}｜${meet}` : `${parts[0]}｜${parts[1].split('；')[0]}`;
      this.el('#ps-text').textContent = short;
    } else {
      box.title = '';
    }
    this.el('#btn-solo-abort').hidden = !canAbort;
  }

  setTide(text: string | null): void {
    const el = this.el('#tide-pill');
    el.hidden = !text;
    if (text) el.textContent = text;
  }

  private readonly trackers = new QuestTrackers({
    el: (sel) => this.el(sel),
    onOpenQuests: () => this.openJournalTab('main'),
    onFitWait: () => this.hooks.onFitWait(),
    onMainAdvance: (vm) => this.showTrackAdvance({ name: vm.name, objective: vm.objective, portraitUrl: vm.portrait, label: vm.line || '主線' }),
  });

  /** r6-p1 U2: the one next-step card (null = no card) with its extra rows */
  setTracker(vm: TrackerVM | null, extra?: TrackerExtra): void {
    this.trackers.setCard(vm, extra);
  }

  /** the journal just picked a side quest: only the 「進行中支線」 row follows, the card quest stays */
  setSideTracker(vm: { name: string } | null): void {
    this.trackers.setSideName(vm ? vm.name : null);
  }

  setTrackerCollapsed(collapsed: boolean): void {
    this.trackers.setCollapsed(collapsed);
  }

  isTrackerCollapsed(): boolean {
    return this.trackers.isCollapsed();
  }

  /** S2 5.6: show the requirement label (night/day/season text label on the tracker (null clears explicit override) */
  setTrackerWaiting(reason: string | null): void {
    this.trackers.setWaiting(reason);
  }

  showContinue(meta: string | null): void {
    this.el('#origin-continue').hidden = meta === null;
    this.el('#continue-meta').textContent = meta ?? '';
    // 0.1.6: also on the title screen — straight to the island at the saved spot (no party screen, no ride in)
    this.el('#title-continue').hidden = meta === null;
    this.refreshTitleStart();
    this.el('#title-continue-meta').textContent = meta ?? '';
  }

  openMinigame(title: string, desc: string): void {
    this.el('#minigame').classList.add('open');
    this.el('#mg-title').textContent = title;
    this.el('#mg-desc').textContent = desc;
    this.showMinigameEase(false);
    if (!this.overlay) {
      this.rememberFocus();
      this.focusIn('#mg-hit');
    }
  }
  closeMinigame(): void {
    const box = this.el('#minigame');
    if (!box.classList.contains('open')) return;
    box.classList.remove('open');
    if (box.contains(document.activeElement)) this.restoreFocus();
  }
  /** the line under the track (null hides it) and the label of the main button (把握時機 / 再試一次) */
  setMinigameState(msg: string | null, label: string): void {
    const m = this.el('#mg-msg');
    m.hidden = !msg;
    m.textContent = msg ?? '';
    this.el('#mg-hit').textContent = label;
  }
  /** the 「這個時機太難？關閉時機綠區」 link (after two misses in a row) */
  showMinigameEase(on: boolean): void {
    this.el('#mg-ease').hidden = !on;
  }
  setNeedle(t: number, sweet0: number, sweet1: number): void {
    this.el('#mg-needle').style.left = `${t * 100}%`;
    const s = this.el('#mg-sweet');
    s.style.left = `${sweet0 * 100}%`;
    s.style.width = `${(sweet1 - sweet0) * 100}%`;
  }

  private rideShown = '';
  /**
   * WD-66: on-screen walk / scooter switch, shown once the scooter is rented (hidden in a canoe or before the rental).
   * Shows what a tap switches TO: a scooter while walking, feet while riding.
   */
  setRideButton(show: boolean, riding: boolean): void {
    const key = show ? (riding ? 'r' : 'w') + (isEn() ? 'e' : 'z') : 'h';
    if (key === this.rideShown) return;
    this.rideShown = key;
    const b = this.el('#btn-ride');
    b.hidden = !show;
    b.setAttribute('aria-pressed', riding ? 'true' : 'false');
    const en = isEn();
    b.setAttribute('aria-label', riding ? (en ? 'Get off and walk' : '下車步行') : (en ? 'Ride the scooter' : '騎上機車'));
    const scooter = '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="7" cy="24" r="4.2"/><circle cx="25" cy="24" r="4.2"/><path d="M7 24h8l5-11h4M20 13l-2-5h-3M15 24l3-6h5l2 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7" cy="24" r="4.2" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="25" cy="24" r="4.2" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>';
    const walk = '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="17" cy="6" r="3.2" fill="currentColor"/><path d="M16 11l-3 8 4 3 1 7M13 19l-4 8M16 12l5 3 4-1M15 13l-5 2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    b.innerHTML = (riding ? walk : scooter) + '<span>' + (riding ? (en ? 'Walk' : '步行') : (en ? 'Scooter' : '機車')) + '</span>';
    b.classList.toggle('is-riding', riding);
  }

  setScooter(on: boolean): void {
    const b = this.el('#btn-scooter');
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.querySelectorAll('.seg').forEach((seg) => {
      const mode = (seg as HTMLElement).dataset.mode;
      seg.classList.toggle('on', on ? mode === 'scooter' : mode === 'walk');
    });
  }

  private minimapBase: HTMLCanvasElement | null = null;

  // ---- 0.1.5: fast travel on a big island map (tap a pin) ----
  private travelBox: { xMin: number; zMin: number; xMax: number; zMax: number } | null = null;
  private travelPainter: ((ctx: CanvasRenderingContext2D, w: number, h: number) => void) | null = null;
  private travelBaked = false;

  /**
   * Set up the fast-travel map: the island crop (world box), a painter for it, and the destinations (world x / z).
   * The map itself is painted the first time it opens.
   */
  setTravelMap(box: { xMin: number; zMin: number; xMax: number; zMax: number }, painter: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, spots: { id: string; zh: string; tao: string; x: number; z: number; kind: 'tribe' | 'place' }[]): void {
    this.travelBox = box;
    this.travelPainter = painter;
    this.travelBaked = false;
    const map = this.el('#travel-map');
    map.querySelectorAll('.travel-pin').forEach((n) => n.remove());
    const bw = box.xMax - box.xMin, bh = box.zMax - box.zMin;
    map.style.setProperty('--ar', String(bw / bh));
    for (const sp of spots) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `travel-pin is-${sp.kind} lab-${TRAVEL_LABEL_SIDE[sp.id] ?? 'r'}`;
      b.dataset.id = sp.id;
      b.style.left = `${(((sp.x - box.xMin) / bw) * 100).toFixed(2)}%`;
      b.style.top = `${(((sp.z - box.zMin) / bh) * 100).toFixed(2)}%`;
      b.setAttribute('aria-label', `前往${sp.zh}`);
      const dot = document.createElement('i');
      dot.className = 'dot has-art';
      const dotImg = document.createElement('img');
      dotImg.className = 'dot-ico';
      dotImg.alt = '';
      dotImg.decoding = 'async';
      dotImg.draggable = false;
      dotImg.src = CARD_ART.hud(sp.kind === 'place' ? 'hud_lookout' : 'hud_sign');
      dotImg.onerror = () => {
        dot.classList.remove('has-art');
        dotImg.remove();
      };
      dot.append(dotImg);
      const lab = document.createElement('span');
      lab.className = 'lab';
      lab.append(span('zh', sp.zh));
      // English: the village name already is its Tao name, so no second line
      if (sp.kind === 'tribe' && sp.tao && sp.tao !== sp.zh) lab.append(span('tao', sp.tao));
      b.append(dot, lab);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.hooks.onFastTravel(sp.id);
      });
      map.appendChild(b);
    }
  }

  /** paint (once) and size the travel map to the sheet, and put the "you are here" mark on it */
  private showTravelMap(): void {
    const box = this.travelBox;
    if (!box) return;
    const c = this.el('#travel-canvas') as HTMLCanvasElement;
    const bw = box.xMax - box.xMin, bh = box.zMax - box.zMin;
    if (!this.travelBaked && this.travelPainter) {
      const W = 640;
      c.width = W;
      c.height = Math.round((W * bh) / bw);
      this.travelPainter(c.getContext('2d')!, c.width, c.height);
      this.travelBaked = true;
    }
    this.fitTravelMap();
    const you = this.el('#travel-you');
    const m = this.mmLast;
    if (Number.isFinite(m.x)) {
      you.style.display = 'block';
      you.style.left = `${(((m.x - box.xMin) / bw) * 100).toFixed(2)}%`;
      you.style.top = `${(((m.z - box.zMin) / bh) * 100).toFixed(2)}%`;
      you.style.transform = `translate(-50%, -50%) rotate(${m.yaw}rad)`;
      you.style.backgroundImage = `url("${assetUrl('assets/hud/hud_you_are_here.webp')}")`;
      you.classList.add('has-art');
    } else you.style.display = 'none';
    this.refreshTravelQuest();
  }

  /** playfix r3 N19a: where the tracked quest's guide arrow points (Game sets it); the travel map shows it as its own pin */
  travelQuestVM?: () => { x: number; z: number; label: string } | null;

  /** put (or take away) the tracked-quest pin on the travel map; cheap, called on open and when the tracking changes */
  refreshTravelQuest(): void {
    const box = this.travelBox;
    const pin = this.root.querySelector<HTMLElement>('#travel-quest');
    if (!pin) return;
    const q = box ? this.travelQuestVM?.() ?? null : null;
    if (!box || !q || !Number.isFinite(q.x) || !Number.isFinite(q.z)) {
      pin.style.display = 'none';
      pin.dataset.quest = '';
      return;
    }
    const clamp = (v: number): number => Math.max(0, Math.min(100, v));
    pin.style.display = 'block';
    pin.style.left = `${clamp(((q.x - box.xMin) / (box.xMax - box.xMin)) * 100).toFixed(2)}%`;
    pin.style.top = `${clamp(((q.z - box.zMin) / (box.zMax - box.zMin)) * 100).toFixed(2)}%`;
    pin.dataset.quest = q.label;
    pin.setAttribute('aria-label', q.label);
    const qlab = pin.querySelector<HTMLElement>('.tq-label')!;
    qlab.textContent = q.label;
    // 中文＋English: the small English line is added by a later animation frame; set it now so the label is measured at its real size
    if (isBi()) { const en = english(q.label); if (en && en !== q.label) qlab.dataset.en = en; else delete qlab.dataset.en; }
    pin.querySelector<HTMLElement>('.tq-mark')!.style.backgroundImage = `url("${assetUrl('assets/hud/hud_target.webp')}")`;
    pin.classList.remove('lab-l', 'lab-t', 'lab-b');
    pin.classList.add('lab-r');
    pin.dataset.pref = 'lab-r';
    this.fitTravelLabels();
  }

  /** the biggest map that fits the sheet on this screen (desktop, phone portrait or landscape) */
  fitTravelMap(): void {
    const box = this.travelBox;
    const sheet = this.el('#travel-sheet');
    if (!box || sheet.style.display === 'none') return;
    const map = this.el('#travel-map');
    const ar = (box.xMax - box.xMin) / (box.zMax - box.zMin);
    const cs = getComputedStyle(sheet);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    let above = 0;
    for (const ch of Array.from(sheet.children) as HTMLElement[]) {
      if (ch === map || getComputedStyle(ch).display === 'none') continue;
      const st = getComputedStyle(ch);
      above += ch.getBoundingClientRect().height + parseFloat(st.marginTop) + parseFloat(st.marginBottom);
    }
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const maxW = Math.min(720, vw - 20) - padX;
    const maxH = vh - 20 - padY - above;
    const w = Math.max(160, Math.min(maxW, maxH * ar));
    map.style.width = `${Math.floor(w)}px`;
    map.style.height = `${Math.floor(w / ar)}px`;
    this.fitTravelLabels();
  }

  /**
   * r3b/r3c: after layout, place every pin label (and the tracked-quest label) so that it stays fully inside the map frame,
   * never overlaps another label and never covers a pin dot (or the quest / you-are-here mark).
   * Each label tries its four sides (preferred first), slid along the side and pushed outward in small steps; the candidate
   * with the lowest cost wins (overlap area ≫ displacement). A few rounds let neighbours give way to each other.
   * Last resort per label, only if it still clashes: wrap to two lines, then a slightly smaller font.
   * Re-run on open, resize / orientation, text-scale change, language change and when the quest pin moves.
   */
  fitTravelLabels(): void {
    const sheet = this.root.querySelector<HTMLElement>('#travel-sheet');
    const map = this.root.querySelector<HTMLElement>('#travel-map');
    if (!sheet || !map || sheet.style.display === 'none') return;
    const M = 2; // margin inside the frame
    const SIDES = ['l', 'r', 't', 'b'] as const;
    type Side = (typeof SIDES)[number];
    const opp: Record<Side, Side> = { l: 'r', r: 'l', t: 'b', b: 't' };
    const frame = map.getBoundingClientRect();
    if (frame.width < 10) return;
    type Box = { l: number; t: number; r: number; b: number };
    const box = (r: DOMRect): Box => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
    const inter = (a: Box, b: Box): number => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
    const outside = (a: Box): number =>
      Math.max(0, frame.left + M - a.l) + Math.max(0, a.r - (frame.right - M)) + Math.max(0, frame.top + M - a.t) + Math.max(0, a.b - (frame.bottom - M));
    type Cand = { side: Side; dx: number; dy: number; box: Box; pen: number; mw?: number; leader?: boolean };
    type Item = { host: HTMLElement; lab: HTMLElement; pref: Side; cands: Cand[]; cur: Cand };
    const items: Item[] = [];
    for (const host of Array.from(map.querySelectorAll<HTMLElement>('.travel-pin, .travel-quest'))) {
      if (getComputedStyle(host).display === 'none') continue;
      const lab = host.querySelector<HTMLElement>('.lab, .tq-label');
      if (!lab) continue;
      const m = /lab-([lrtb])/.exec(host.dataset.pref ?? host.className);
      const pref: Side = (m?.[1] as Side) ?? 'r';
      if (!host.dataset.pref) host.dataset.pref = `lab-${pref}`;
      lab.style.removeProperty('--lx'); lab.style.removeProperty('--ly'); lab.style.removeProperty('max-width');
      lab.classList.remove('wrap', 'tiny');
      items.push({ host, lab, pref, cands: [], cur: { side: pref, dx: 0, dy: 0, box: { l: 0, t: 0, r: 0, b: 0 }, pen: 0 } });
    }
    // the marks a label must not cover: pin dots, the quest mark, the you-are-here mark
    const marks: Box[] = [];
    for (const e of Array.from(map.querySelectorAll<HTMLElement>('.travel-pin .dot, .travel-quest .tq-mark, #travel-you'))) {
      if (!e.getClientRects().length || getComputedStyle(e).display === 'none') continue;
      const r = e.getBoundingClientRect();
      const bx = { l: r.left - 1, t: r.top - 1, r: r.right + 1, b: r.bottom + 1 };
      marks.push(bx);
    }
    const setSide = (it: Item, s: Side): void => {
      it.host.classList.remove('lab-l', 'lab-r', 'lab-t', 'lab-b');
      it.host.classList.add(`lab-${s}`);
    };
    /** measure the label on every side (no shift) and spread the candidates: slid along the side, pushed outward */
    const build = (it: Item): void => {
      it.lab.style.removeProperty('--lx'); it.lab.style.removeProperty('--ly');
      const isQuest = it.host.classList.contains('travel-quest');
      // r3e: the tracked-quest label is long (whole task name, + an English line in 中文＋English): try it at several widths
      // (never narrower than its longest word), and as a last resort at a free spot on the frame edge with a leader line
      let variants: (number | null)[] = [null];
      let minW = 0;
      if (isQuest) {
        it.lab.style.removeProperty('max-width');
        const wN = it.lab.getBoundingClientRect().width;
        it.lab.style.width = 'min-content';
        minW = Math.ceil(it.lab.getBoundingClientRect().width);
        it.lab.style.width = '';
        const vs = [wN * 1.5, wN, wN * 0.78, wN * 0.6, wN * 0.46, minW].map((w) => Math.max(minW, Math.ceil(w)));
        variants = vs.filter((w, i) => vs.indexOf(w) === i);
      }
      const order: Side[] = [it.pref, opp[it.pref], ...SIDES.filter((s) => s !== it.pref && s !== opp[it.pref])];
      const cands: Cand[] = [];
      variants.forEach((mw, vrank) => {
        if (mw !== null) it.lab.style.maxWidth = `${mw}px`;
        const vpen = vrank * 1.5;
        let first: Box | null = null;
        order.forEach((s, rank) => {
          setSide(it, s);
          const bb = box(it.lab.getBoundingClientRect());
          if (!first) first = bb;
          const w = bb.r - bb.l, h = bb.b - bb.t;
          const horiz = s === 'l' || s === 'r'; // label sits beside the pin: slide vertically
          const alongStep = (horiz ? h : w) / 2;
          const sidePen = rank === 0 ? 0 : rank === 1 ? 3 : 6;
          const out = s === 'l' || s === 't' ? -1 : 1;
          for (let k = -6; k <= 6; k++) {
            for (const push of [0, 8, 18, 32, 52]) {
              const dx = horiz ? push * out : k * alongStep;
              const dy = horiz ? k * alongStep : push * out;
              // also a variant clamped into the frame
              const t = { l: bb.l + dx, t: bb.t + dy, r: bb.r + dx, b: bb.b + dy };
              const fixX = Math.max(0, frame.left + M - t.l) - Math.max(0, t.r - (frame.right - M));
              const fixY = Math.max(0, frame.top + M - t.t) - Math.max(0, t.b - (frame.bottom - M));
              for (const [cx, cy] of [[0, 0], [fixX, fixY]] as const) {
                const last = cands[cands.length - 1];
                if (cx === 0 && cy === 0 && last && last.dx === dx && last.dy === dy && last.side === s && last.mw === (mw ?? undefined)) continue;
                const ddx = Math.round(dx + cx), ddy = Math.round(dy + cy);
                cands.push({ side: s, dx: ddx, dy: ddy, mw: mw ?? undefined, box: { l: bb.l + ddx, t: bb.t + ddy, r: bb.r + ddx, b: bb.b + ddy }, pen: vpen + sidePen + (Math.abs(ddx) + Math.abs(ddy)) * 0.18 + (cx || cy ? 0.5 : 0) });
              }
            }
          }
        });
        if (isQuest && first) {
          // free spots along the frame edge, joined to the quest mark by a leader line (base = the first side measured)
          const base = first as Box;
          const w = base.r - base.l, h = base.b - base.t;
          const px = it.host.getBoundingClientRect(), mx = px.left, my = px.top;
          const spots: [number, number][] = [];
          for (let x = frame.left + M; x + w <= frame.right - M + 0.5; x += Math.max(16, w / 3)) { spots.push([x, frame.top + M]); spots.push([x, frame.bottom - M - h]); }
          for (let y = frame.top + M; y + h <= frame.bottom - M + 0.5; y += Math.max(16, h / 3)) { spots.push([frame.left + M, y]); spots.push([frame.right - M - w, y]); }
          setSide(it, order[0]);
          for (const [l, t] of spots) {
            const dx = Math.round(l - base.l), dy = Math.round(t - base.t);
            const nx = Math.max(l, Math.min(mx, l + w)), ny = Math.max(t, Math.min(my, t + h));
            const len = Math.hypot(nx - mx, ny - my);
            cands.push({ side: order[0], dx, dy, mw: mw ?? undefined, leader: true, box: { l: base.l + dx, t: base.t + dy, r: base.l + dx + w, b: base.t + dy + h }, pen: vpen + 25 + len * 0.06 });
          }
        }
      });
      it.cands = cands;
      it.cur = cands.find((c) => c.side === it.pref && c.dx === 0 && c.dy === 0) ?? cands[0];
    };
    const cost = (it: Item, c: Cand): number => {
      let v = c.pen + outside(c.box) * 500;
      for (const o of items) if (o !== it) v += inter(c.box, o.cur.box) * 6;
      for (const m of marks) v += inter(c.box, m) * 8;
      if (c.leader) {
        // the leader line (marker → nearest point of the box) must not run through other labels or marks
        const hp = it.host.getBoundingClientRect();
        const nx = Math.max(c.box.l, Math.min(hp.left, c.box.r)), ny = Math.max(c.box.t, Math.min(hp.top, c.box.b));
        for (let i = 1; i < 14; i++) {
          const x = hp.left + ((nx - hp.left) * i) / 14, y = hp.top + ((ny - hp.top) * i) / 14;
          const pt = { l: x - 1, t: y - 1, r: x + 1, b: y + 1 };
          for (const o of items) if (o !== it && inter(pt, o.cur.box) > 0) v += 40;
          for (const m of marks) if (i > 2 && inter(pt, m) > 0) v += 15;
        }
      }
      return v;
    };
    const solve = (): void => {
      for (let round = 0; round < 8; round++) {
        let moved = false;
        // most crowded first
        const ordered = items.slice().sort((a, b) => cost(b, b.cur) - cost(a, a.cur));
        for (const it of ordered) {
          let best = it.cur, bv = cost(it, it.cur);
          for (const c of it.cands) {
            const v = cost(it, c);
            if (v < bv - 0.001) { best = c; bv = v; }
          }
          if (best !== it.cur) { it.cur = best; moved = true; }
        }
        if (!moved) break;
      }
    };
    /** r3e: greedy moves can leave two crowded labels stuck against each other: search their best candidates jointly */
    const refine = (): void => {
      for (let round = 0; round < 4; round++) {
        let changed = false;
        for (const a of items) {
          if (clashOf(a) <= 2) continue;
          for (const b of items) {
            if (b === a || inter(a.cur.box, b.cur.box) <= 0) continue;
            const top = (it: Item): Cand[] => it.cands.map((c) => ({ c, v: cost(it, c) })).sort((x, y) => x.v - y.v).slice(0, 70).map((x) => x.c);
            const ta = top(a), tb = top(b);
            const ra = a.cur, rb = b.cur;
            let best: [Cand, Cand] = [ra, rb], bv = cost(a, ra) + cost(b, rb);
            for (const ca of ta) {
              a.cur = ca;
              for (const cb of tb) {
                b.cur = cb;
                const v = cost(a, ca) + cost(b, cb);
                if (v < bv - 0.001) { bv = v; best = [ca, cb]; }
              }
            }
            a.cur = best[0]; b.cur = best[1];
            if (best[0] !== ra || best[1] !== rb) changed = true;
          }
        }
        if (!changed) break;
      }
    };
    const clashOf = (it: Item): number => {
      let v = outside(it.cur.box) * 500;
      for (const o of items) if (o !== it) v += inter(it.cur.box, o.cur.box);
      for (const m of marks) v += inter(it.cur.box, m);
      return v;
    };
    for (const it of items) build(it);
    solve();
    refine();
    // last resort per label: wrap to two lines, then a slightly smaller font; re-measure and solve again
    for (const stage of ['wrap', 'tiny'] as const) {
      const bad = items.filter((it) => clashOf(it) > 2);
      if (!bad.length) break;
      for (const it of bad) {
        // r3d: the label never gets narrower than its longest word, so no text is cut (the text itself is never clipped)
        const full = it.lab.getBoundingClientRect().width;
        it.lab.classList.add(stage);
        if (stage === 'wrap') {
          it.lab.style.width = 'min-content';
          const minW = Math.ceil(it.lab.getBoundingClientRect().width);
          it.lab.style.width = '';
          it.lab.style.maxWidth = `${Math.max(minW, Math.floor(full * 0.62))}px`;
        }
        build(it);
      }
      solve();
      refine();
    }
    for (const it of items) {
      setSide(it, it.cur.side);
      it.lab.style.setProperty('--lx', `${Math.round(it.cur.dx)}px`);
      it.lab.style.setProperty('--ly', `${Math.round(it.cur.dy)}px`);
      if (it.cur.mw !== undefined) { it.lab.style.maxWidth = `${it.cur.mw}px`; it.lab.classList.add('wrap'); }
      // r3e: a label that had to move to the frame edge is joined to its marker by a thin leader line
      let lead = it.host.querySelector<HTMLElement>(':scope > .tq-leader');
      if (it.cur.leader) {
        const hp = it.host.getBoundingClientRect();
        const lb = it.lab.getBoundingClientRect();
        const nx = Math.max(lb.left, Math.min(hp.left, lb.right)), ny = Math.max(lb.top, Math.min(hp.top, lb.bottom));
        const len = Math.hypot(nx - hp.left, ny - hp.top);
        if (!lead) { lead = document.createElement('i'); lead.className = 'tq-leader'; lead.setAttribute('aria-hidden', 'true'); it.host.prepend(lead); }
        lead.style.width = `${len.toFixed(1)}px`;
        lead.style.transform = `rotate(${Math.atan2(ny - hp.top, nx - hp.left)}rad)`;
        lead.style.display = 'block';
      } else if (lead) lead.style.display = 'none';
    }
  }

  bakeMinimap(painter: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): void {
    const c = this.el('#minimap-canvas') as HTMLCanvasElement;
    const base = document.createElement('canvas');
    base.width = c.width;
    base.height = c.height;
    painter(base.getContext('2d')!, base.width, base.height);
    this.minimapBase = base;
    this.mmLast = { x: NaN, z: NaN, yaw: NaN };
    c.getContext('2d')!.drawImage(base, 0, 0);
  }

  updateMinimap(x: number, z: number, yaw: number): void {
    const wrap = this.el('#minimap');
    if (wrap.style.display === 'none') return;
    // only redraw when the arrow actually moved or turned
    const m = this.mmLast;
    if (Math.abs(x - m.x) < 0.02 && Math.abs(z - m.z) < 0.02 && Math.abs(yaw - m.yaw) < 0.004) return;
    m.x = x;
    m.z = z;
    m.yaw = yaw;
    const c = this.el('#minimap-canvas') as HTMLCanvasElement;
    const ctx = c.getContext('2d')!;
    if (this.minimapBase) ctx.drawImage(this.minimapBase, 0, 0);
    const { xMin, zMin, xMax, zMax } = TERRAIN_BOX;
    const px = ((x - xMin) / (xMax - xMin)) * c.width;
    const py = ((z - zMin) / (zMax - zMin)) * c.height;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(yaw);
    ctx.fillStyle = '#b33a32';
    ctx.strokeStyle = '#fffaf0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

/** which side of its pin each travel label sits on (l / r / t / b), so neighbouring labels don't overlap */
const TRAVEL_LABEL_SIDE: Record<string, 'l' | 'r' | 't' | 'b'> = {
  yayo: 'r', harbor: 't', yayo_shop: 'l', iraraley: 'b', iranmeylek: 'l', ivalino: 'r', imorod: 'b', iratay: 'b', clinic: 't', airport: 'l', qingqing: 'r',
};

function span(cls: string, text: string): HTMLSpanElement {
  const e = document.createElement('span');
  e.className = cls;
  e.textContent = text;
  return e;
}


/** Tao orthography: the glottal-stop letter is ’ (U+2019), never a straight ASCII apostrophe. */
export function taoText(s: string): string {
  // a "(教學草稿)" marker that rides on some Tao lines is production talk, not part of the line (the Tao words are never touched)
  return s.replace(/\s*[（(]教學草稿[）)]/g, '').replace(/[\u0027\u02BC]/g, '\u2019');
}

/** 活動歌謠: first line as text + ⓘ source toggle (no audio yet) */
export function songBlock(sg: { title: string; tao: string; zh: string; source: string }): HTMLElement {
  const box = document.createElement('div');
  box.className = 'song-block';
  const head = document.createElement('div');
  head.className = 'sb-head';
  const t = document.createElement('span');
  t.className = 'sb-title';
  t.textContent = `♪ 活動歌謠｜${sg.title}`;
  const info = document.createElement('button');
  info.type = 'button';
  info.className = 'sb-info';
  info.textContent = 'ⓘ';
  info.setAttribute('aria-label', '歌謠來源');
  head.append(t, info);
  const tao = document.createElement('div');
  tao.className = 'sb-tao';
  tao.lang = 'tao';
  tao.textContent = sg.tao;
  const zh = document.createElement('div');
  zh.className = 'sb-zh';
  zh.textContent = `大意：${sg.zh}`;
  const src = document.createElement('div');
  src.className = 'sb-src';
  src.textContent = sg.source;
  src.hidden = true;
  info.addEventListener('click', (e) => {
    e.stopPropagation();
    src.hidden = !src.hidden;
  });
  box.append(head, tao, zh, src);
  return box;
}
