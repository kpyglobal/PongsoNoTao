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
  private readonly chunkIndex = new Map<THREE.InstancedMesh, number>();
  private readonly desired: Uint8Array;
  private readonly present: Uint8Array;
  private readonly offsets: Int32Array;
  private readonly ordered: boolean;
  private owners: Uint8Array | Uint16Array | Uint32Array = new Uint8Array(0);
  private packed = 0;
  private dirty: number[] = [];

  constructor(private readonly chunks: THREE.InstancedMesh[], name: string, private readonly shadowOnly = false, variants?: RockVariants) {
    const first = chunks[0]!;
    chunks.forEach((c, i) => this.chunkIndex.set(c, i));
    this.desired = new Uint8Array(chunks.length);
    this.present = new Uint8Array(chunks.length);
    this.offsets = new Int32Array(chunks.length);
    const material = variants ? variants.material : first.material;
    // keep the original order of transparent shadows so overlapping ones blend as before
    this.ordered = Array.isArray(material) ? material.some((m) => m.transparent) : material.transparent;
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
      a.onUpload(() => a.clearUpdateRanges());
      return a;
    };
    m.instanceMatrix = make(first.instanceMatrix);
    m.instanceColor = first.instanceColor ? make(first.instanceColor) : null;
    for (const n of this.names) {
        const src = n === 'aRockVariant' ? new THREE.InstancedBufferAttribute(new Float32Array(0), 1) : first.geometry.getAttribute(n);
        m.geometry.setAttribute(n, make(src));
      }
    if (!this.ordered) {
      const n = this.chunks.length;
      this.owners = n <= 256 ? new Uint8Array(capacity) : n <= 65536 ? new Uint16Array(capacity) : new Uint32Array(capacity);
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
      let rebuild = false;
      if (count > this.capacity) {
        this.allocate(Math.min(this.total, Math.max(count, this.capacity * 2)));
        rebuild = true;
      } else if (this.capacity >= 512 && count <= this.capacity / 3) {
        // release space left over from a much wider view, such as the title screen
        this.allocate(Math.min(this.total, Math.max(128, Math.ceil(count * 1.5))));
        rebuild = true;
      }
      this.dirty.length = 0;
      this.desired.fill(0);
      for (const c of next) this.desired[this.chunkIndex.get(c)!] = 1;

      if (rebuild || this.packed === 0) {
        this.present.fill(0);
        this.packed = 0;
        for (const c of next) {
          this.writeChunk(c, this.packed);
          this.packed += c.count;
        }
      } else if (this.ordered) {
        let offset = 0;
        for (const c of next) {
          const i = this.chunkIndex.get(c)!;
          if (!this.present[i] || this.offsets[i] !== offset) this.writeChunk(c, offset);
          offset += c.count;
        }
        this.packed = count;
      } else {
        let removed = false;
        for (const c of this.selected) if (!this.desired[this.chunkIndex.get(c)!]) { removed = true; break; }
        if (removed) this.removeHidden();
        for (const c of next) {
          if (!this.present[this.chunkIndex.get(c)!]) {
            this.writeChunk(c, this.packed);
            this.packed += c.count;
          }
        }
      }

      this.present.fill(0);
      for (const c of next) this.present[this.chunkIndex.get(c)!] = 1;
      if (this.dirty.length > 0 && count > 0) {
        for (const a of this.attributes()) {
          if (rebuild) a.clearUpdateRanges();
          for (let i = 0; i < this.dirty.length; i += 2) {
            a.addUpdateRange(this.dirty[i]! * a.itemSize, this.dirty[i + 1]! * a.itemSize);
          }
          a.needsUpdate = true;
        }
      }
      this.next = this.selected;
      this.selected = next;
    }
    m.count = count;
    m.visible = count > 0;
  }

  private attributes(): Attr[] {
    const m = this.mesh;
    const attrs: Attr[] = [m.instanceMatrix];
    if (m.instanceColor) attrs.push(m.instanceColor);
    for (const n of this.names) attrs.push(m.geometry.getAttribute(n) as Attr);
    return attrs;
  }

  private mark(start: number, count: number): void {
    if (count <= 0) return;
    const d = this.dirty;
    const l = d.length;
    if (l > 0 && d[l - 2]! + d[l - 1]! === start) d[l - 1] = d[l - 1]! + count;
    else d.push(start, count);
  }

  private writeChunk(c: THREE.InstancedMesh, offset: number): void {
    const m = this.mesh;
    const i = this.chunkIndex.get(c)!;
    (m.instanceMatrix.array as Float32Array).set(c.instanceMatrix.array as Float32Array, offset * 16);
    if (m.instanceColor && c.instanceColor) (m.instanceColor.array as Float32Array).set(c.instanceColor.array as Float32Array, offset * 3);
    for (const n of this.names) {
      const dst = m.geometry.getAttribute(n) as Attr & { array: Float32Array };
      if (n === 'aRockVariant') dst.array.fill(c.userData.rockVariant as number, offset, offset + c.count);
      else dst.array.set((c.geometry.getAttribute(n) as Attr).array as Float32Array, offset * dst.itemSize);
    }
    if (!this.ordered) this.owners.fill(i, offset, offset + c.count);
    this.offsets[i] = offset;
    this.mark(offset, c.count);
  }

  /** Keep the buffer packed by moving only tail instances into the space left by removed chunks. */
  private removeHidden(): void {
    const owners = this.owners;
    const desired = this.desired;
    let attrs: Attr[] | null = null;
    let end = this.packed;
    let i = 0;
    while (i < end) {
      if (desired[owners[i]!]) { i++; continue; }
      while (end > i && !desired[owners[end - 1]!]) end--;
      if (i >= end) break;

      let j = i + 1;
      while (j < end && !desired[owners[j]!]) j++;
      let k = end;
      while (k > j && end - k < j - i && desired[owners[k - 1]!]) k--;
      const n = end - k;
      if (n > 0) {
        attrs ??= this.attributes();
        for (const a of attrs) {
          const size = a.itemSize;
          (a.array as Float32Array).copyWithin(i * size, k * size, end * size);
        }
        owners.copyWithin(i, k, end);
        this.mark(i, n);
      }
      end = k;
      i += n;
    }
    this.packed = end;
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
