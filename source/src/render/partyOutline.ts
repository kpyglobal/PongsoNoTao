/**
 * Faint see-through ghost of the party: wherever a tree, a hill or a roof is still in front of a party member, a
 * low-opacity tinted copy of the sprite shows through, so you never lose track of where you are.
 *
 * Each party sprite gets one child quad that shares the sprite's geometry and sheet and uses the same sprite shader
 * (so the paint / layer pipeline treats it as a sprite), but with depthFunc = Greater: it only draws where the real
 * sprite lost the depth test. Visible parts of the party are untouched. Cost: one extra small quad per member.
 */
import * as THREE from 'three';
import type { SpriteBillboard } from '../entities/billboard';
import type { Player } from '../entities/player';
import type { Party } from '../entities/party';

const GHOST_OPACITY = 0.36;
const GHOST_TINT = 0xbfd8ff;
/** pulled toward the camera so the sprite's own pixels (and the ground at its feet) never count as "in front" */
const TOWARD_CAMERA = 0.07;

const ghosts = new Map<SpriteBillboard, THREE.Mesh>();
let level = 0;

function ghostOf(sp: SpriteBillboard): THREE.Mesh {
  let g = ghosts.get(sp);
  if (g) return g;
  const src = sp.mesh.material as THREE.MeshBasicMaterial;
  const mat = new THREE.MeshBasicMaterial({
    map: src.map,
    color: GHOST_TINT,
    transparent: true,
    opacity: GHOST_OPACITY,
    alphaTest: src.alphaTest,
    side: THREE.DoubleSide,
    depthTest: true,
    depthFunc: THREE.GreaterDepth,
    depthWrite: false,
    reflectivity: 0,
  });
  // same sprite shader as the real sprite (the paint pipeline finds sprites by this key)
  mat.onBeforeCompile = src.onBeforeCompile;
  mat.customProgramCacheKey = src.customProgramCacheKey;
  g = new THREE.Mesh(sp.mesh.geometry, mat);
  g.position.z = TOWARD_CAMERA;
  g.renderOrder = sp.mesh.renderOrder + 1;
  g.castShadow = false;
  g.receiveShadow = false;
  g.frustumCulled = true;
  g.userData.fresh = false; // not in the water mirror
  g.name = 'party-ghost';
  sp.mesh.add(g);
  ghosts.set(sp, g);
  return g;
}

function sync(sp: SpriteBillboard, on: boolean): void {
  const g = ghostOf(sp);
  const m = g.material as THREE.MeshBasicMaterial;
  const map = (sp.mesh.material as THREE.MeshBasicMaterial).map;
  if (m.map !== map) m.map = map; // outfit / sheet swaps
  if (sp.streamPending) m.visible = false;
  else if (sp.tex.userData.partyRel || sp.tex.name === 'party-unloaded') m.visible = true;
  g.visible = on;
  m.opacity = GHOST_OPACITY * level;
}

/** per frame; `enabled` = normal play (not the cover, a cut-scene or the wide map view) */
export function updatePartyOutline(dt: number, enabled: boolean, player: Player, party: Party): void {
  level += ((enabled ? 1 : 0) - level) * (1 - Math.exp(-dt * 6));
  if (Math.abs(level - (enabled ? 1 : 0)) < 0.01) level = enabled ? 1 : 0;
  const on = level > 0.01;
  if (!on && ghosts.size === 0) return;
  sync(player.sprite, on);
  sync(player.rideSprite, on);
  sync(player.canoeSprite, on);
  for (const f of party.followers) {
    sync(f.sprite, on);
    sync(f.ride, on);
  }
}

/** debug / checks: how many party sprites carry a ghost quad */
export function partyGhostCount(): number {
  return ghosts.size;
}
