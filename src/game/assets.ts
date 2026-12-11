import * as THREE from 'three';
import { GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { GraphicsQuality } from './types';

THREE.Cache.enabled = true;

export interface LoadedGltfAsset {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
}

export interface AssetLoadProgress {
  loaded: number;
  total: number;
  percent: number;
  label: string;
  done: boolean;
}

const gltfLoader = new GLTFLoader();
const textureLoader = new THREE.TextureLoader();
const rgbeLoader = new RGBELoader();

const gltfCache = new Map<string, Promise<LoadedGltfAsset | null>>();
const textureCache = new Map<string, Promise<THREE.Texture | null>>();
let hdriEnvPromise: Promise<THREE.Texture | null> | null = null;

// Asset loading progress state for the tactical loading screen
const progressState: AssetLoadProgress = {
  loaded: 0,
  total: 1,
  percent: 0,
  label: 'Initializing 3D Quarantine Sector...',
  done: false,
};
const progressListeners = new Set<(state: AssetLoadProgress) => void>();

function notifyProgress() {
  const pct =
    progressState.total > 0
      ? Math.min(100, Math.round((progressState.loaded / progressState.total) * 100))
      : 100;
  progressState.percent = pct;
  if (progressState.loaded >= progressState.total) {
    progressState.done = true;
    progressState.percent = 100;
  }
  const snapshot = { ...progressState };
  progressListeners.forEach((cb) => cb(snapshot));
}

export function getAssetProgress(): AssetLoadProgress {
  return { ...progressState };
}

export function subscribeAssetProgress(cb: (state: AssetLoadProgress) => void): () => void {
  progressListeners.add(cb);
  cb({ ...progressState });
  return () => {
    progressListeners.delete(cb);
  };
}

export const MODEL_URLS = {
  zombies: {
    walker: '/assets/models/zombies/walker.gltf',
    runner: '/assets/models/zombies/runner.gltf',
    tank: '/assets/models/zombies/tank.gltf',
  },
  soldier: '/assets/models/characters/soldier.gltf',
  weapons: {
    pistol: '/assets/models/weapons/pistol.glb',
    shotgun: '/assets/models/weapons/shotgun.glb',
    rifle: '/assets/models/weapons/rifle.glb',
  },
  city: {
    building_1: '/assets/models/city/building_1.glb',
    building_2: '/assets/models/city/building_2.glb',
    building_3: '/assets/models/city/building_3.glb',
    building_4: '/assets/models/city/building_4.glb',
    car_sedan: '/assets/models/city/car_sedan.glb',
    car_police: '/assets/models/city/car_police.glb',
    car_ambulance: '/assets/models/city/car_ambulance.glb',
    barrier: '/assets/models/city/barrier.gltf',
    barrel: '/assets/models/city/barrel.gltf',
    container: '/assets/models/city/container.gltf',
    water_tower: '/assets/models/city/water_tower.gltf',
    tree_dead: '/assets/models/city/tree_dead.glb',
    tree_live: '/assets/models/city/tree_live.glb',
    trashcan: '/assets/models/city/trashcan.glb',
    debris: '/assets/models/city/debris.glb',
    tire: '/assets/models/city/tire.glb',
  },
} as const;

export type PbrSurfaceName = 'asphalt' | 'concrete' | 'brick' | 'rust' | 'dirt' | 'grass';

/**
 * Loads and caches a GLTF/GLB asset once. Returns null gracefully on any network/parse error
 * so procedural fallbacks remain intact and never crash the game.
 */
export function loadGltfAsset(url: string): Promise<LoadedGltfAsset | null> {
  const existing = gltfCache.get(url);
  if (existing) return existing;

  const promise = new Promise<LoadedGltfAsset | null>((resolve) => {
    try {
      gltfLoader.load(
        url,
        (gltf: GLTF) => {
          try {
            gltf.scene.traverse((obj) => {
              if (obj instanceof THREE.Mesh) {
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                for (const mat of mats) {
                  if (mat instanceof THREE.MeshStandardMaterial && mat.map) {
                    mat.map.colorSpace = THREE.SRGBColorSpace;
                  }
                }
              }
            });
            resolve({ scene: gltf.scene, animations: gltf.animations || [] });
          } catch (innerErr) {
            console.warn(`Error preparing GLTF (${url}):`, innerErr);
            resolve(null);
          }
        },
        undefined,
        (err) => {
          console.warn(`Failed to load GLTF asset (${url}), using fallback:`, err);
          resolve(null);
        },
      );
    } catch (err) {
      console.warn(`GLTF load threw synchronously (${url}):`, err);
      resolve(null);
    }
  });

  gltfCache.set(url, promise);
  return promise;
}

/**
 * Clones a loaded GLTF scene safely (preserving bone bindings for SkinnedMesh).
 * Falls back gracefully to an empty Group if cloning ever fails.
 */
export function cloneGltfScene(asset: LoadedGltfAsset, isSkinned = false): THREE.Group {
  try {
    return isSkinned
      ? (SkeletonUtils.clone(asset.scene) as THREE.Group)
      : asset.scene.clone(true);
  } catch (err) {
    console.warn('Failed to clone GLTF scene, using empty group:', err);
    return new THREE.Group();
  }
}

/**
 * Loads and caches a texture with proper color space, tiling, and anisotropy.
 */
export function loadCachedTexture(
  url: string,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 2,
): Promise<THREE.Texture | null> {
  const cacheKey = `${url}|${isColor ? 'srgb' : 'lin'}|${repeatX}x${repeatY}`;
  const existing = textureCache.get(cacheKey);
  if (existing) return existing;

  const promise = new Promise<THREE.Texture | null>((resolve) => {
    try {
      textureLoader.load(
        url,
        (tex) => {
          try {
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            tex.repeat.set(repeatX, repeatY);
            if (isColor) {
              tex.colorSpace = THREE.SRGBColorSpace;
            }
            tex.anisotropy = Math.min(4, anisotropy);
            tex.needsUpdate = true;
            resolve(tex);
          } catch {
            resolve(null);
          }
        },
        undefined,
        (err) => {
          console.warn(`Failed to load texture (${url}), keeping procedural surface:`, err);
          resolve(null);
        },
      );
    } catch {
      resolve(null);
    }
  });

  textureCache.set(cacheKey, promise);
  return promise;
}

/**
 * Loads a Poly Haven PBR texture set (albedo + optional normal/roughness maps).
 * All textures are pre-compressed to 512x512 (<=1024px) for safe GPU memory.
 */
export async function loadPbrTextureSet(
  surface: PbrSurfaceName,
  repeatX: number,
  repeatY: number,
  includeDetailMaps: boolean,
  anisotropy: number,
): Promise<PbrTextureSet | null> {
  try {
    const base = `/assets/textures/${surface}`;
    const [map, normalMap, roughnessMap] = await Promise.all([
      loadCachedTexture(`${base}/diff.jpg`, true, repeatX, repeatY, anisotropy),
      includeDetailMaps
        ? loadCachedTexture(`${base}/nor.jpg`, false, repeatX, repeatY, anisotropy)
        : Promise.resolve(null),
      includeDetailMaps
        ? loadCachedTexture(`${base}/rough.jpg`, false, repeatX, repeatY, anisotropy)
        : Promise.resolve(null),
    ]);

    if (!map) return null;
    return {
      map,
      ...(normalMap ? { normalMap } : {}),
      ...(roughnessMap ? { roughnessMap } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Loads and pre-filters the dusk/overcast Poly Haven HDRI into an environment cubemap texture.
 */
export function loadDuskHdriEnvironment(
  renderer: THREE.WebGLRenderer,
): Promise<THREE.Texture | null> {
  if (hdriEnvPromise) return hdriEnvPromise;

  hdriEnvPromise = new Promise<THREE.Texture | null>((resolve) => {
    try {
      rgbeLoader.load(
        '/assets/hdr/dusk_overcast.hdr',
        (hdrTex) => {
          try {
            hdrTex.mapping = THREE.EquirectangularReflectionMapping;
            const pmrem = new THREE.PMREMGenerator(renderer);
            pmrem.compileEquirectangularShader();
            const envRT = pmrem.fromEquirectangular(hdrTex);
            hdrTex.dispose();
            pmrem.dispose();
            resolve(envRT.texture);
          } catch (err) {
            console.warn('HDRI PMREM failed, keeping fallback lighting:', err);
            hdrTex.dispose();
            resolve(null);
          }
        },
        undefined,
        (err) => {
          console.warn('Failed to load dusk HDRI, keeping fallback lighting:', err);
          resolve(null);
        },
      );
    } catch {
      resolve(null);
    }
  });

  return hdriEnvPromise;
}

/**
 * Normalizes a loaded model so its bottom rests at y = 0 and it is centered in X/Z,
 * scaled proportionally to targetHeight (or uniform scale).
 */
export function fitModelToFootprint(
  model: THREE.Object3D,
  targetHeight?: number,
  uniformScale?: number,
): THREE.Vector3 {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  let s = uniformScale ?? 1;
  if (targetHeight && size.y > 0.0001) {
    s = targetHeight / size.y;
  }

  model.scale.multiplyScalar(s);
  model.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(model);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);
  model.position.x -= scaledCenter.x;
  model.position.z -= scaledCenter.z;
  model.position.y -= scaledBox.min.y;
  return size.multiplyScalar(s);
}

/**
 * Staggered batched asset preloader with live progress reporting.
 * Prevents main-thread & GPU texture decoding spikes by loading 3 assets per batch.
 */
export async function preloadAllGameModels(quality: GraphicsQuality = 'low'): Promise<void> {
  const tasks: Array<{ label: string; run: () => Promise<unknown> }> = [
    { label: 'Loading weapons & arms...', run: () => loadGltfAsset(MODEL_URLS.weapons.pistol) },
    { label: 'Loading weapons & arms...', run: () => loadGltfAsset(MODEL_URLS.weapons.shotgun) },
    { label: 'Loading weapons & arms...', run: () => loadGltfAsset(MODEL_URLS.weapons.rifle) },
    { label: 'Loading zombie models...', run: () => loadGltfAsset(MODEL_URLS.zombies.walker) },
    { label: 'Loading zombie models...', run: () => loadGltfAsset(MODEL_URLS.zombies.runner) },
    { label: 'Loading zombie models...', run: () => loadGltfAsset(MODEL_URLS.zombies.tank) },
    { label: 'Loading urban ruins...', run: () => loadGltfAsset(MODEL_URLS.city.building_1) },
    { label: 'Loading urban ruins...', run: () => loadGltfAsset(MODEL_URLS.city.building_2) },
    { label: 'Loading urban ruins...', run: () => loadGltfAsset(MODEL_URLS.city.building_3) },
    { label: 'Loading urban ruins...', run: () => loadGltfAsset(MODEL_URLS.city.building_4) },
    { label: 'Loading barricades & vehicles...', run: () => loadGltfAsset(MODEL_URLS.city.barrier) },
    { label: 'Loading barricades & vehicles...', run: () => loadGltfAsset(MODEL_URLS.city.barrel) },
    { label: 'Loading barricades & vehicles...', run: () => loadGltfAsset(MODEL_URLS.city.car_police) },
    { label: 'Loading barricades & vehicles...', run: () => loadGltfAsset(MODEL_URLS.city.car_sedan) },
  ];

  if (quality !== 'low') {
    tasks.push(
      { label: 'Loading squad & props...', run: () => loadGltfAsset(MODEL_URLS.soldier) },
      { label: 'Loading squad & props...', run: () => loadGltfAsset(MODEL_URLS.city.car_ambulance) },
      { label: 'Loading squad & props...', run: () => loadGltfAsset(MODEL_URLS.city.container) },
      { label: 'Loading squad & props...', run: () => loadGltfAsset(MODEL_URLS.city.water_tower) },
      { label: 'Loading squad & props...', run: () => loadGltfAsset(MODEL_URLS.city.tree_dead) },
      { label: 'Loading squad & props...', run: () => loadGltfAsset(MODEL_URLS.city.tree_live) },
    );
  }

  progressState.loaded = 0;
  progressState.total = tasks.length;
  progressState.done = false;
  progressState.label = tasks[0]?.label || 'Loading assets...';
  notifyProgress();

  // Stagger 3 assets at a time with a brief frame yield so WebGL never stalls
  const batchSize = 3;
  for (let i = 0; i < tasks.length; i += batchSize) {
    const batch = tasks.slice(i, i + batchSize);
    progressState.label = batch[0].label;
    notifyProgress();
    await Promise.allSettled(
      batch.map(async (t) => {
        await t.run();
        progressState.loaded++;
        notifyProgress();
      }),
    );
    await new Promise<void>((r) => setTimeout(r, 16));
  }

  progressState.loaded = progressState.total;
  progressState.done = true;
  progressState.label = 'Deployment Ready';
  notifyProgress();
}
