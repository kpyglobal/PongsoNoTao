/**
 * S3 5.7: Grouped Album / Collection UI (with completion reward display: story, card, or lookout).
 * Presents items by group, shows progress per group, and displays the unlocked group reward
 * whenever the collections snapshot (or fallback photo-group state) marks a group complete.
 */
import type { PhotoSpotDef } from '../content/types';
import type { GameState } from '../core/state';
import { CARD_ART, mountShot, photoEl } from './cards';
import type { VfShot } from './viewfinder/data';
import { diveImageIds, diveUrl } from './dive';
import { showImagePopup, type AlbumVM } from './phase1b';
import { songBlock } from './dom';
import {
  REWARD_KIND_ZH,
  buildFallbackAlbumSnapshot,
  groupProgress,
  probeGlobalCollections,
  type CollectionGroupVM,
  type CollectionItemVM,
  type CollectionRewardVM,
  type CollectionsSnapshot,
} from './collectionsContract';
import { h, nbTitle, resolvePortrait, type NbCell, type NbChip, type NbGridPage } from './notebookV2';
import { applySilhouetteToImg, cachedSilhouette } from './silhouette';
import type { StoryEntry } from './storyContract';

export interface AlbumViewInput {
  state: GameState;
  spots: PhotoSpotDef[];
  albumVM: AlbumVM | null;
  snapshot: CollectionsSnapshot | null;
  activeGroupId: string;
  onSelectGroup: (groupId: string) => void;
  onShowDetail?: (render: (box: HTMLElement) => void) => void;
  onOpenStory?: (storyOrId: StoryEntry | string) => void;
}

function renderRewardDetail(
  box: HTMLElement,
  groupTitle: string,
  reward: CollectionRewardVM,
  onOpenStory?: (storyOrId: StoryEntry | string) => void,
): void {
  const kindLabel = REWARD_KIND_ZH[reward.kind];
  nbTitle(box, `${groupTitle}｜${kindLabel}`, reward.title);
  if (reward.portrait) {
    const fig = h('figure', 'alb-rew-portrait');
    const img = document.createElement('img');
    img.src = resolvePortrait(reward.portrait);
    img.alt = reward.title;
    img.decoding = 'async';
    img.onerror = () => fig.remove();
    fig.append(img);
    box.append(fig);
  }
  if (reward.spot) {
    box.append(photoEl({ key: `rew:${reward.spot}`, spot: reward.spot, caption: reward.title }));
  }
  if (reward.detail) {
    box.append(h('p', 'nd-body', reward.detail));
  }
  if (reward.kind === 'story' && onOpenStory) {
    const actions = h('div', 'sc-actions');
    const btn = h('button', 'btn-primary sc-open-btn', '展開故事紙') as HTMLButtonElement;
    btn.type = 'button';
    btn.addEventListener('click', () => {
      const entry: StoryEntry = {
        id: reward.id ?? `reward_${groupTitle}`,
        title: reward.title,
        kicker: `${groupTitle}｜${kindLabel}`,
        narrator: reward.portrait,
        body: reward.detail ? [reward.detail] : [],
        illustrations: reward.spot ? [{ spot: reward.spot, caption: reward.title }] : [],
      };
      onOpenStory(entry);
    });
    actions.append(btn);
    box.append(actions);
  }
}

function buildGroupBanner(
  group: CollectionGroupVM,
  onOpenReward?: (groupTitle: string, reward: CollectionRewardVM) => void,
): HTMLElement {
  const prog = groupProgress(group);
  const pct = prog.total > 0 ? Math.round((prog.collected / prog.total) * 100) : 0;
  const bar = h('div', `alb-group-bar${prog.completed ? ' is-complete' : ''}`);
  bar.dataset.group = group.id;
  bar.dataset.complete = prog.completed ? '1' : '0';

  const top = h('div', 'alb-gb-top');
  top.append(
    h('span', 'alb-gb-name', group.title),
    h('span', 'alb-gb-count', `${prog.collected} / ${prog.total}`),
  );
  const track = h('div', 'alb-gb-track');
  const fill = h('i', 'alb-gb-fill');
  fill.style.width = `${pct}%`;
  track.append(fill);
  bar.append(top, track);

  if (group.reward) {
    const rew = group.reward;
    const kindLabel = REWARD_KIND_ZH[rew.kind];
    const row = h('div', `alb-reward${prog.completed ? ' is-unlocked' : ' is-locked'}`);
    row.dataset.rewardKind = rew.kind;
    row.append(h('span', 'alb-reward-badge', kindLabel));
    if (prog.completed) {
      row.append(h('span', 'alb-reward-title', rew.title));
      const btn = h('button', 'alb-reward-btn', '查看') as HTMLButtonElement;
      btn.type = 'button';
      btn.addEventListener('click', () => onOpenReward?.(group.title, rew));
      row.append(btn);
    } else {
      row.append(h('span', 'alb-reward-hint', `集滿解鎖：${rew.title}`));
    }
    bar.append(row);
  }

  return bar;
}

function itemToCell(group: CollectionGroupVM, it: CollectionItemVM): NbCell {
  if (it.song) {
    const s = it.song;
    return {
      key: `${group.id}:${it.id}`,
      title: it.collected ? s.title : s.activity,
      mark: it.collected ? 'done' : 'locked',
      artStyle: 'crest',
      crestText: '♪',
      data: { group: group.id, item: it.id, song: s.id },
      render: (box) => {
        if (!it.collected) {
          nbTitle(box, '活動歌謠', '？？？');
          box.append(h('p', 'nd-body muted', `參與「${s.activity}」時會聽見這首歌謠。`));
          return;
        }
        nbTitle(box, `活動歌謠｜${s.activity}`, s.title);
        box.append(songBlock(s));
      },
    };
  }

  if (it.uwKind) {
    const kind = it.uwKind;
    const imgId = diveImageIds(kind)[0];
    const spotId = it.spot ?? (kind === 'A' ? 'ps_u1' : 'ps_u2');
    const vfShot = it.collected && spotId ? curShots[spotId] : undefined;
    const thumbUrl = it.thumb ?? diveUrl(imgId, true);
    const silHit = !it.collected ? cachedSilhouette(thumbUrl) : null;
    if (vfShot) {
      return {
        key: `${group.id}:${it.id}`,
        title: it.name,
        mark: 'done',
        art: thumbUrl,
        artStyle: 'thumb',
        crestText: '海',
        data: { group: group.id, item: it.id, spot: spotId, shot: '1', vf: '1' },
        onMount: (artBox) => mountShot(artBox, spotId, vfShot, it.name, 'nb-cell-img'),
        render: (box) => {
          box.append(photoEl({ key: `p:${spotId}`, spot: spotId, caption: it.name, shot: vfShot }));
        },
      };
    }
    return {
      key: `${group.id}:${it.id}`,
      title: it.name,
      mark: it.collected ? 'done' : 'none',
      art: it.collected ? thumbUrl : (silHit ?? thumbUrl),
      artStyle: it.collected ? 'thumb' : 'silhouette',
      crestText: '海',
      data: { group: group.id, item: it.id, spot: `uw_${kind}`, shot: it.collected ? '1' : '0' },
      onMount: !it.collected
        ? (artBox) => {
            const img = artBox.querySelector<HTMLImageElement>('.nb-cell-img');
            if (img) applySilhouetteToImg(img, thumbUrl);
          }
        : undefined,
      render: (box) => {
        nbTitle(box, `${group.title}｜水下`, it.name);
        if (it.collected) {
          const btn = h('button', 'album-open') as HTMLButtonElement;
          btn.type = 'button';
          btn.setAttribute('aria-label', `看大圖：${it.name}`);
          const img = document.createElement('img');
          img.className = 'album-thumb';
          img.src = thumbUrl;
          img.alt = it.name;
          btn.append(img);
          btn.addEventListener('click', () => void showImagePopup([imgId], it.uwTitle ?? it.name, it.name, '關閉'));
          box.append(btn);
        } else {
          const fig = h('figure', 'alb-sil-preview');
          const img = document.createElement('img');
          img.className = 'alb-sil-img';
          img.src = silHit ?? thumbUrl;
          img.alt = it.name;
          applySilhouetteToImg(img, thumbUrl);
          fig.append(img);
          box.append(fig, h('p', 'nd-body muted', '還沒見過這處水下風景。'));
        }
      },
    };
  }

  const spotId = it.spot;
  const thumbUrl = it.thumb ?? (spotId ? CARD_ART.thumb(spotId) : undefined);
  const silHit = !it.collected && thumbUrl ? cachedSilhouette(thumbUrl) : null;
  // S5: a viewfinder photo is re-cropped from the painting by its saved parameters (layers load lazily)
  const vfShot = it.collected && spotId ? curShots[spotId] : undefined;
  return {
    key: `${group.id}:${it.id}`,
    title: it.name,
    mark: it.collected ? 'done' : 'none',
    art: it.collected ? thumbUrl : (silHit ?? thumbUrl),
    artStyle: it.collected ? 'thumb' : 'silhouette',
    crestText: '景',
    data: { group: group.id, item: it.id, ...(spotId ? { spot: spotId } : {}), shot: it.collected ? '1' : '0', ...(vfShot ? { vf: '1' } : {}) },
    onMount:
      !it.collected && thumbUrl
        ? (artBox) => {
            const img = artBox.querySelector<HTMLImageElement>('.nb-cell-img');
            if (img) applySilhouetteToImg(img, thumbUrl);
          }
        : vfShot && spotId
          ? (artBox) => mountShot(artBox, spotId, vfShot, it.name, 'nb-cell-img')
          : undefined,
    render: (box) => {
      if (it.collected && spotId) {
        box.append(photoEl({ key: `p:${spotId}`, spot: spotId, caption: it.name, ...(vfShot ? { shot: vfShot } : {}) }));
        if (it.note) box.append(h('p', 'nd-body muted', it.note));
      } else if (it.collected) {
        nbTitle(box, group.title, it.name);
        if (it.note) box.append(h('p', 'nd-body', it.note));
      } else {
        nbTitle(box, `${group.title}｜未拍景點`, it.name);
        if (thumbUrl) {
          const fig = h('figure', 'alb-sil-preview');
          const img = document.createElement('img');
          img.className = 'alb-sil-img';
          img.src = silHit ?? thumbUrl;
          img.alt = it.name;
          applySilhouetteToImg(img, thumbUrl);
          fig.append(img);
          box.append(fig);
        }
        box.append(h('p', 'nd-body muted', '還沒拍下這裡。帶著旅人來到這個景點，就能收入相簿。'));
      }
    },
  };
}

/** S5: crop parameters of the viewfinder photos for the page being built */
let curShots: Record<string, VfShot> = {};

export function buildAlbumPage(inp: AlbumViewInput): NbGridPage {
  curShots = inp.state.shots ?? {};
  const snap = inp.snapshot ?? probeGlobalCollections(inp.spots) ?? buildFallbackAlbumSnapshot(inp.state, inp.spots, inp.albumVM);
  const groups = snap.groups;
  const activeGroup = groups.find((g) => g.id === inp.activeGroupId) ?? groups[0] ?? null;

  const chips: NbChip[] = groups.map((g) => {
    const p = groupProgress(g);
    return {
      id: g.id,
      label: p.completed ? `✓ ${g.title}` : g.title,
      count: `${p.collected}/${p.total}`,
      active: activeGroup?.id === g.id,
      onClick: () => inp.onSelectGroup(g.id),
    };
  });

  const cells: NbCell[] = activeGroup ? activeGroup.items.map((it) => itemToCell(activeGroup, it)) : [];
  const totalCollected = groups.reduce((acc, g) => acc + groupProgress(g).collected, 0);
  const totalItems = groups.reduce((acc, g) => acc + groupProgress(g).total, 0);
  const completedGroups = groups.filter((g) => groupProgress(g).completed).length;

  const banner = activeGroup
    ? buildGroupBanner(activeGroup, (gTitle, reward) => {
        inp.onShowDetail?.((box) => renderRewardDetail(box, gTitle, reward, inp.onOpenStory));
      })
    : null;

  return {
    heading: '相簿',
    sub: `已收集 ${totalCollected} / ${totalItems}｜完成 ${completedGroups} / ${groups.length} 組`,
    chips,
    chipsStyle: 'pills',
    banner,
    cells,
    empty: '還沒有相簿紀錄。',
  };
}
