/**
 * S3 3.1 (initial grid; 5.7 grouped collections/rewards and 6.5 code silhouettes layer onto this module):
 * Album tab as a visual grid (6–9 cells/page, <= 1 line of text per cell, details open on tap).
 */
import type { PhotoSpotDef } from '../content/types';
import type { GameState } from '../core/state';
import { CARD_ART, photoEl } from './cards';
import { diveImageIds, diveUrl } from './dive';
import { showImagePopup, type AlbumVM } from './phase1b';
import { songBlock } from './dom';
import { h, nbTitle, type NbCell, type NbGridPage } from './notebookV2';

export interface AlbumViewInput {
  state: GameState;
  spots: PhotoSpotDef[];
  albumVM: AlbumVM | null;
}

function cleanSpotName(raw: string): string {
  return raw.replace(/（[^）]*）$/, '').replace(/\s*\([^)]*\)$/, '').trim();
}

export function buildAlbumPage(inp: AlbumViewInput): NbGridPage {
  const cells: NbCell[] = [];
  const shotSet = inp.state.album;
  const landSpots = inp.spots.filter((s) => !s.id.startsWith('ps_u'));

  for (const sp of landSpots) {
    const have = shotSet.has(sp.id);
    const shortName = cleanSpotName(sp.name.zh);
    cells.push({
      key: `spot:${sp.id}`,
      title: have ? shortName : shortName,
      mark: have ? 'done' : 'none',
      art: CARD_ART.thumb(sp.id),
      artStyle: have ? 'thumb' : 'silhouette',
      crestText: '景',
      data: { spot: sp.id, shot: have ? '1' : '0' },
      render: (box) => {
        if (have) {
          box.append(photoEl({ key: `p:${sp.id}`, spot: sp.id, caption: shortName }));
          if (sp.name.zh !== shortName) box.append(h('p', 'nd-body muted', sp.name.zh));
        } else {
          nbTitle(box, '未拍景點', shortName);
          box.append(h('p', 'nd-body muted', '還沒拍下這裡。帶著旅人來到這個景點，就能收入相簿。'));
        }
      },
    });
  }

  if (inp.albumVM) {
    for (const u of inp.albumVM.uw) {
      const imgId = diveImageIds(u.kind)[0];
      const short = u.title.replace(/^水下美景 [AB]｜/, '');
      cells.push({
        key: `uw:${u.kind}`,
        title: short,
        mark: u.have ? 'done' : 'none',
        art: diveUrl(imgId, true),
        artStyle: u.have ? 'thumb' : 'silhouette',
        crestText: '海',
        data: { spot: `uw_${u.kind}`, shot: u.have ? '1' : '0' },
        render: (box) => {
          nbTitle(box, '水下美景', short);
          if (u.have) {
            const btn = h('button', 'album-open') as HTMLButtonElement;
            btn.type = 'button';
            btn.setAttribute('aria-label', `看大圖：${short}`);
            const img = document.createElement('img');
            img.className = 'album-thumb';
            img.src = diveUrl(imgId, true);
            img.alt = short;
            btn.append(img);
            btn.addEventListener('click', () => void showImagePopup([imgId], u.title, short, '關閉'));
            box.append(btn);
          } else {
            box.append(h('p', 'nd-body muted', '還沒見過這處水下風景。'));
          }
        },
      });
    }
    for (const s of inp.albumVM.songs) {
      cells.push({
        key: `song:${s.id}`,
        title: s.have ? s.title : s.activity,
        mark: s.have ? 'done' : 'locked',
        artStyle: 'crest',
        crestText: '♪',
        data: { song: s.id },
        render: (box) => {
          if (!s.have) {
            nbTitle(box, '活動歌謠', '？？？');
            box.append(h('p', 'nd-body muted', `參與「${s.activity}」時會聽見這首歌謠。`));
            return;
          }
          nbTitle(box, `活動歌謠｜${s.activity}`, s.title);
          box.append(songBlock(s));
        },
      });
    }
  }

  const shotCount = landSpots.filter((s) => shotSet.has(s.id)).length;
  return {
    heading: '相簿',
    sub: `已拍 ${shotCount} / ${landSpots.length} 處景點`,
    cells,
    empty: '還沒有相簿紀錄。',
  };
}
