import * as THREE from 'three';
import type { RockVariants } from './rockVariants';

type Attr = THREE.InstancedBufferAttribute;

/**
 * Draws the visible, frustum-tested chunks of one kind of instanced geometry in a single draw call.
 * The chunks stay detached and keep their own visibility and LOD flags.
 */
export class ChunkBatch {
  readonly mesh: THREE.InstancedMesh;
  private selected: THREE.InstancedMesh[] = [];
  private next: THREE.InstancedMesh[] = [];
  private capacity = 0;
  private readonly total: number;
  private readonly names: string[];
  private savedCount = 0;

  constructor(private readonly chunks: THREE.InstancedMesh[], name: string, private readonly shadowOnly = false, variants?: RockVariants) {
    const first = chunks[0]!;
    const source = variants ? variants.geometry : first.geometry;
    const geo = shareBaseGeometry(source);
    this.names = Object.keys(source.attributes).filter((n) => (source.getAttribute(n) as Attr).isInstancedBufferAttribute);
    this.total = chunks.reduce((s, c) => s + c.count, 0);
    this.mesh = new THREE.InstancedMesh(geo, variants ? variants.material : first.material, 1);
    if (shadowOnly && variants) this.mesh.customDepthMaterial = variants.depth;
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadowOnly;
    this.mesh.receiveShadow = shadowOnly ? false : first.receiveShadow;
    this.mesh.renderOrder = first.renderOrder;
    this.mesh.layers.mask = first.layers.mask;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.allocate(Math.min(this.total, 128));
    if (shadowOnly) {
      // the shadow pass draws the instances; camera passes must not draw this second copy
      this.mesh.onBeforeRender = () => { this.savedCount = this.mesh.count; this.mesh.count = 0; };
      this.mesh.onAfterRender = () => { this.mesh.count = this.savedCount; };
    }
  }

  private allocate(capacity: number): void {
    const m = this.mesh;
    if (this.capacity > 0) {
      m.dispose();
      // release only this batch's old instance buffers; base vertex buffers are shared with other batches
      const g = m.geometry;
      const attributes = g.attributes;
      const index = g.index;
      g.attributes = {};
      g.index = null;
      for (const n of this.names) {
        const a = attributes[n];
        if (a) g.attributes[n] = a;
      }
      g.dispose();
      g.attributes = attributes;
      g.index = index;
    }
    const first = this.chunks[0]!;
    const make = (src: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Attr => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * src.itemSize), src.itemSize);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    m.instanceMatrix = make(first.instanceMatrix);
    m.instanceColor = first.instanceColor ? make(first.instanceColor) : null;
    for (const n of this.names) {
        const src = n === 'aRockVariant' ? new THREE.InstancedBufferAttribute(new Float32Array(0), 1) : first.geometry.getAttribute(n);
        m.geometry.setAttribute(n, make(src));
      }
    this.capacity = capacity;
  }

  prepare(frustum: THREE.Frustum, matrixWorld: THREE.Matrix4): void {
    const next = this.next;
    next.length = 0;
    let count = 0;
    for (const c of this.chunks) {
      if (!c.visible || (this.shadowOnly && !c.castShadow)) continue;
      sphere.copy(c.boundingSphere!).applyMatrix4(matrixWorld);
      if (!frustum.intersectsSphere(sphere)) continue;
      next.push(c);
      count += c.count;
    }
    const m = this.mesh;
    let same = next.length === this.selected.length;
    for (let i = 0; same && i < next.length; i++) same = next[i] === this.selected[i];
    if (!same) {
      if (count > this.capacity) {
        this.allocate(Math.min(this.total, Math.max(count, this.capacity * 2)));
      } else if (this.capacity >= 512 && count <= this.capacity / 3) {
        // release space left over from a much wider view, such as the title screen
        this.allocate(Math.min(this.total, Math.max(128, Math.ceil(count * 1.5))));
      }
      let offset = 0;
      for (const c of next) {
        (m.instanceMatrix.array as Float32Array).set(c.instanceMatrix.array as Float32Array, offset * 16);
        if (m.instanceColor && c.instanceColor) (m.instanceColor.array as Float32Array).set(c.instanceColor.array as Float32Array, offset * 3);
        for (const n of this.names) {
          if (n === 'aRockVariant') {
            (m.geometry.getAttribute(n) as Attr & { array: Float32Array }).array.fill(c.userData.rockVariant as number, offset, offset + c.count);
            continue;
          }
          const src = c.geometry.getAttribute(n) as Attr;
          (m.geometry.getAttribute(n) as Attr & { array: Float32Array }).array.set(src.array as Float32Array, offset * src.itemSize);
        }
        offset += c.count;
      }
      if (count > 0) {
        const attrs: Attr[] = [m.instanceMatrix];
        if (m.instanceColor) attrs.push(m.instanceColor);
        for (const n of this.names) attrs.push(m.geometry.getAttribute(n) as Attr);
        for (const a of attrs) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, count * a.itemSize);
          a.needsUpdate = true;
        }
      }
      this.next = this.selected;
      this.selected = next;
    }
    m.count = count;
    m.visible = count > 0;
  }
}

/** A separate geometry for per-batch instance attributes, sharing the unchanged vertex and index data. */
export function shareBaseGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setIndex(source.index);
  for (const n of Object.keys(source.attributes)) {
    const a = source.getAttribute(n);
    if (!(a as Attr).isInstancedBufferAttribute) geo.setAttribute(n, a);
  }
  for (const g of source.groups) geo.addGroup(g.start, g.count, g.materialIndex);
  geo.setDrawRange(source.drawRange.start, source.drawRange.count);
  geo.boundingBox = source.boundingBox;
  geo.boundingSphere = source.boundingSphere;
  return geo;
}

const sphere = new THREE.Sphere();
const matrix = new THREE.Matrix4();

export function cameraFrustum(camera: THREE.Camera, out = new THREE.Frustum()): THREE.Frustum {
  camera.updateMatrixWorld();
  matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  return out.setFromProjectionMatrix(matrix, camera.coordinateSystem);
}
