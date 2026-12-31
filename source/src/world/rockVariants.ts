import * as THREE from 'three';
import { shareBaseGeometry } from './chunkBatch';

/** The three rock shapes of one LOD, sharing one geometry and material so they can be drawn together. */
export interface RockVariants {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  depth: THREE.MeshDepthMaterial;
}

export function rockVariants(geos: THREE.BufferGeometry[], base: THREE.MeshStandardMaterial, chunks: THREE.InstancedMesh[][]): RockVariants {
  const geometry = shareBaseGeometry(geos[0]!);
  for (let v = 0; v < geos.length; v++) {
    const g = geos[v]!;
    if (v > 0) {
      for (const n of ['position', 'normal', 'color']) geometry.setAttribute('aRock_' + n + v, g.getAttribute(n));
    }
    for (const c of chunks[v]!) c.userData.rockVariant = v;
  }
  geometry.setAttribute('aRockVariant', new THREE.InstancedBufferAttribute(new Float32Array(0), 1));

  const pick = (n: string, src: string): string =>
    '(aRockVariant < 0.5 ? ' + src + ' : aRockVariant < 1.5 ? aRock_' + n + '1 : aRock_' + n + '2)';

  const material = base.clone();
  material.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRockVariant;\n' +
        [1, 2].map((v) => ['position', 'normal', 'color'].map((n) => 'attribute vec3 aRock_' + n + v + ';').join('\n')).join('\n'))
      .replace('#include <color_vertex>', THREE.ShaderChunk.color_vertex.replace('vColor *= color;', 'vColor *= ' + pick('color', 'color') + ';'))
      .replace('#include <beginnormal_vertex>', THREE.ShaderChunk.beginnormal_vertex.replace('vec3 objectNormal = vec3( normal );', 'vec3 objectNormal = ' + pick('normal', 'normal') + ';'))
      .replace('#include <begin_vertex>', THREE.ShaderChunk.begin_vertex.replace('vec3 transformed = vec3( position );', 'vec3 transformed = ' + pick('position', 'position') + ';'));
  };
  material.customProgramCacheKey = () => 'rock-variants-v1';

  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aRockVariant;\nattribute vec3 aRock_position1;\nattribute vec3 aRock_position2;')
      .replace('#include <begin_vertex>', THREE.ShaderChunk.begin_vertex.replace('vec3 transformed = vec3( position );', 'vec3 transformed = ' + pick('position', 'position') + ';'));
  };
  depth.customProgramCacheKey = () => 'rock-variants-depth-v1';
  return { geometry, material, depth };
}
