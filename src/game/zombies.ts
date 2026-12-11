import * as THREE from 'three';
import { cloneGltfScene, loadGltfAsset, LoadedGltfAsset, MODEL_URLS } from './assets';
import { ObstacleBox } from './cityMap';
import { GridPathfinder } from './pathfinding';
import { resolveCircleObstacleCollisions } from './player';
import { GraphicsQuality, ZombieFSMState, ZombieType } from './types';

export interface ZombieStats {
  maxHealth: number;
  speed: number;
  damage: number;
  attackRange: number;
  attackCooldown: number;
  sightRange: number;
  hearingRange: number;
  radius: number;
  scoreValue: number;
  coinDropChance: number;
}

const BASE_ZOMBIE_SPECS: Record<ZombieType, ZombieStats> = {
  walker: {
    maxHealth: 85,
    speed: 2.7,
    damage: 12,
    attackRange: 1.65,
    attackCooldown: 1.15,
    sightRange: 20,
    hearingRange: 14,
    radius: 0.45,
    scoreValue: 100,
    coinDropChance: 0.3,
  },
  runner: {
    maxHealth: 52,
    speed: 5.3,
    damage: 10,
    attackRange: 1.55,
    attackCooldown: 0.8,
    sightRange: 25,
    hearingRange: 18,
    radius: 0.4,
    scoreValue: 140,
    coinDropChance: 0.35,
  },
  tank: {
    maxHealth: 320,
    speed: 1.95,
    damage: 25,
    attackRange: 2.0,
    attackCooldown: 1.55,
    sightRange: 18,
    hearingRange: 16,
    radius: 0.68,
    scoreValue: 350,
    coinDropChance: 0.75,
  },
};

interface RiggedZombieSlot {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
  currentAction: string;
  meshes: THREE.Mesh[];
}

export interface ZombieEntity {
  id: string;
  active: boolean;
  type: ZombieType;
  state: ZombieFSMState;
  group: THREE.Group;
  hitMeshes: THREE.Mesh[];
  torsoProxy: THREE.Mesh;
  headProxy: THREE.Mesh;
  fallbackGroup: THREE.Group;
  fallbackLeftArm: THREE.Mesh;
  fallbackRightArm: THREE.Mesh;
  fallbackLeftLeg: THREE.Mesh;
  fallbackRightLeg: THREE.Mesh;
  fallbackHead: THREE.Mesh;
  fallbackTorso: THREE.Mesh;
  riggedModels: Partial<Record<ZombieType, RiggedZombieSlot>>;
  healthBarFill: THREE.Mesh;
  healthBarGroup: THREE.Group;
  position: THREE.Vector3;
  yaw: number;
  health: number;
  maxHealth: number;
  speed: number;
  damage: number;
  attackRange: number;
  attackCooldown: number;
  attackTimer: number;
  sightRange: number;
  hearingRange: number;
  radius: number;
  scoreValue: number;
  alertTimer: number;
  hitFlashTimer: number;
  hitReactTimer: number;
  deathTimer: number;
  stateTimer: number;
  wanderTarget: { x: number; z: number } | null;
  path: Array<{ x: number; z: number }>;
  pathIndex: number;
  pathTimer: number;
  losTimer: number;
  lastHasLOS: boolean;
  animPhase: number;
  lodAnimAccum: number;
}

const _tmpVec = new THREE.Vector3();

const ZOMBIE_TARGET_HEIGHT: Record<ZombieType, number> = {
  walker: 1.82,
  runner: 1.68,
  tank: 2.22,
};

export const DEAD_BODY_LIFETIME = 5.0;
export const MAX_ALIVE_ZOMBIES = 25;

/**
 * Manages pooled humanoid rigged GLTF zombie models, FSM states
 * (Idle -> Wander -> Chase -> Attack -> Dead), A* pathfinding, line-of-sight &
 * hearing detection, separation steering, hit reactions, and skeletal death animations.
 */
export class ZombieManager {
  public readonly zombies: ZombieEntity[] = [];
  private readonly scene: THREE.Scene;
  private readonly pathfinder: GridPathfinder;
  private readonly obstacles: ObstacleBox[];
  private readonly arenaRadius: number;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly hitMeshesBuffer: THREE.Mesh[] = [];

  private readonly sharedSkinMat: Record<ZombieType, THREE.MeshStandardMaterial>;
  private readonly sharedClothMat: Record<ZombieType, THREE.MeshStandardMaterial>;
  private readonly sharedFlashMat: THREE.MeshStandardMaterial;
  private readonly sharedProxyMat: THREE.MeshBasicMaterial;
  private readonly sharedBarBgMat: THREE.MeshBasicMaterial;
  private readonly sharedBarFillMat: THREE.MeshBasicMaterial;

  private readonly loadedAssets: Partial<Record<ZombieType, LoadedGltfAsset>> = {};
  private readonly sharedTypeMaterials: Partial<Record<ZombieType, Map<string, THREE.MeshStandardMaterial>>> = {};
  private shadowsEnabled: boolean;
  private quality: GraphicsQuality = 'low';
  private frameParity = 0;
  private frameTriplet = 0;
  private disposed = false;
  public pathfindCallsLastFrame = 0;
  private readonly onError?: (source: string, err: unknown) => void;

  private lastNoiseTime = -999;
  private lastNoisePos = new THREE.Vector3();
  private lastNoiseRadius = 0;

  constructor(
    scene: THREE.Scene,
    pathfinder: GridPathfinder,
    obstacles: ObstacleBox[],
    arenaRadius: number,
    enableShadows: boolean,
    poolSize = 36,
    onError?: (source: string, err: unknown) => void,
  ) {
    this.scene = scene;
    this.pathfinder = pathfinder;
    this.obstacles = obstacles;
    this.arenaRadius = arenaRadius;
    this.shadowsEnabled = enableShadows;
    this.onError = onError;

    this.sharedSkinMat = {
      walker: this.trackMat(new THREE.MeshStandardMaterial({ color: 0x5c7258, roughness: 0.88, metalness: 0.04 })),
      runner: this.trackMat(new THREE.MeshStandardMaterial({ color: 0x7c4848, roughness: 0.82, metalness: 0.06 })),
      tank: this.trackMat(new THREE.MeshStandardMaterial({ color: 0x454f47, roughness: 0.9, metalness: 0.1 })),
    };
    this.sharedClothMat = {
      walker: this.trackMat(new THREE.MeshStandardMaterial({ color: 0x2e353d, roughness: 0.94, metalness: 0.02 })),
      runner: this.trackMat(new THREE.MeshStandardMaterial({ color: 0x422424, roughness: 0.9, metalness: 0.04 })),
      tank: this.trackMat(new THREE.MeshStandardMaterial({ color: 0x232629, roughness: 0.78, metalness: 0.25 })),
    };
    this.sharedFlashMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0x991b1b,
        emissiveIntensity: 1.4,
        roughness: 0.55,
      }),
    );
    this.sharedProxyMat = this.trackMat(new THREE.MeshBasicMaterial({ visible: false }));
    this.sharedBarBgMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0x111318 }));
    this.sharedBarFillMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xef4444 }));

    for (let i = 0; i < poolSize; i++) {
      const entity = this.createPooledZombie(`z_${i}`, enableShadows);
      entity.group.visible = false;
      this.scene.add(entity.group);
      this.zombies.push(entity);
    }

    // Load rigged humanoid zombie GLTFs asynchronously and attach to the pool
    void this.loadZombieModels();
  }

  private reportError(source: string, err: unknown) {
    console.error(`[${source}]`, err);
    this.onError?.(source, err);
  }

  private getMaxRiggedCount(): number {
    return this.quality === 'low' ? 12 : MAX_ALIVE_ZOMBIES;
  }

  private async loadZombieModels() {
    const types: ZombieType[] = ['walker', 'runner', 'tank'];
    for (const type of types) {
      try {
        const asset = await loadGltfAsset(MODEL_URLS.zombies[type]);
        if (!asset || this.disposed) continue;
        this.loadedAssets[type] = asset;

        // Build one shared material cache per zombie type so all zombies of that type reuse VRAM
        const matMap = new Map<string, THREE.MeshStandardMaterial>();
        const tint =
          type === 'runner'
            ? new THREE.Color(0xdfb8b8)
            : type === 'tank'
              ? new THREE.Color(0xbac4b4)
              : new THREE.Color(0xd2dcc8);

        asset.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
            const key = origMat?.name || 'default';
            if (!matMap.has(key)) {
              const cloned = (origMat instanceof THREE.MeshStandardMaterial
                ? origMat.clone()
                : new THREE.MeshStandardMaterial({ color: 0x7a8572 })) as THREE.MeshStandardMaterial;
              cloned.color.multiply(tint);
              cloned.roughness = Math.max(0.75, cloned.roughness ?? 0.85);
              cloned.metalness = Math.min(0.15, cloned.metalness ?? 0.05);
              if (cloned.map) cloned.map.colorSpace = THREE.SRGBColorSpace;
              this.trackMat(cloned);
              matMap.set(key, cloned);
            }
          }
        });
        this.sharedTypeMaterials[type] = matMap;

        // Attach lazily ONLY to currently active zombies within rig cap
        for (const entity of this.zombies) {
          if (entity.active && entity.type === type && this.getRigCount() < this.getMaxRiggedCount()) {
            this.attachRiggedModel(entity, type, asset);
            this.syncEntityVisualModel(entity);
          }
        }
      } catch (err) {
        this.reportError('ZombieModelLoader', err);
      }
    }
  }

  private disposeRigSlot(entity: ZombieEntity, type: ZombieType) {
    const slot = entity.riggedModels[type];
    if (!slot) return;
    slot.mixer.stopAllAction();
    for (const action of Object.values(slot.actions)) {
      slot.mixer.uncacheAction(action.getClip(), slot.root);
    }
    slot.mixer.uncacheRoot(slot.root);
    slot.root.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
        const skinned = obj as THREE.SkinnedMesh;
        skinned.skeleton?.dispose();
      }
    });
    entity.group.remove(slot.root);
    delete entity.riggedModels[type];
  }

  private attachRiggedModel(entity: ZombieEntity, type: ZombieType, asset: LoadedGltfAsset) {
    if (entity.riggedModels[type]) return;
    // Keep at most 1 rigged model per pooled slot so total skeletons never multiply across waves
    for (const oldType of ['walker', 'runner', 'tank'] as ZombieType[]) {
      if (oldType !== type && entity.riggedModels[oldType]) {
        this.disposeRigSlot(entity, oldType);
      }
    }
    try {
      const cloned = cloneGltfScene(asset, true);
      if (cloned.children.length === 0) return;
      const matMap = this.sharedTypeMaterials[type];
      const meshes: THREE.Mesh[] = [];

    // Compute normalized uniform height scale in bind pose
    cloned.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(cloned);
    const size = new THREE.Vector3();
    box.getSize(size);
    const targetH = ZOMBIE_TARGET_HEIGHT[type];
    const scale = size.y > 0.05 ? targetH / size.y : 1;
    cloned.scale.set(
      type === 'tank' ? scale * 1.12 : scale,
      scale,
      type === 'tank' ? scale * 1.12 : scale,
    );
    cloned.position.set(0, -box.min.y * scale, 0);

    cloned.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const origMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        const shared = matMap?.get(origMat?.name || 'default');
        if (shared) obj.material = shared;
        obj.userData.baseMat = obj.material;
        obj.userData.canCastShadow = true;
        obj.castShadow = this.shadowsEnabled;
        obj.receiveShadow = true;
        obj.frustumCulled = false; // SkinnedMesh bounding spheres can clip aggressively during lunge animations
        meshes.push(obj);
      }
    });

    const mixer = new THREE.AnimationMixer(cloned);
    const actions: Record<string, THREE.AnimationAction> = {};
    for (const clip of asset.animations) {
      const action = mixer.clipAction(clip);
      if (clip.name === 'Death') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else if (clip.name === 'HitReact') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = false;
      }
      actions[clip.name] = action;
    }

    cloned.visible = false;
    entity.group.add(cloned);
    entity.riggedModels[type] = {
      root: cloned,
      mixer,
      actions,
      currentAction: '',
      meshes,
    };
    } catch (err) {
      console.warn(`Unable to rig zombie model (${type}), keeping fallback:`, err);
    }
  }

  private syncEntityVisualModel(entity: ZombieEntity) {
    const types: ZombieType[] = ['walker', 'runner', 'tank'];
    let hasRig = false;
    for (const t of types) {
      const slot = entity.riggedModels[t];
      if (!slot) continue;
      const isMatch = t === entity.type;
      slot.root.visible = isMatch;
      if (isMatch) {
        hasRig = true;
        slot.mixer.stopAllAction();
        slot.currentAction = '';
        for (const m of slot.meshes) {
          if (m.userData.baseMat) m.material = m.userData.baseMat;
        }
      }
    }
    entity.fallbackGroup.visible = !hasRig;

    // Adjust raycast proxy proportions & health bar height per zombie type
    const isTank = entity.type === 'tank';
    const isRunner = entity.type === 'runner';
    const torsoScaleX = isTank ? 1.45 : isRunner ? 0.92 : 1.0;
    const heightScale = isTank ? 1.2 : isRunner ? 0.94 : 1.0;

    entity.torsoProxy.scale.set(torsoScaleX, heightScale, torsoScaleX);
    entity.torsoProxy.position.y = 0.78 * heightScale;
    entity.headProxy.scale.set(torsoScaleX, heightScale, torsoScaleX);
    entity.headProxy.position.y = 1.62 * heightScale;
    entity.healthBarGroup.position.y = isTank ? 2.45 : isRunner ? 1.95 : 2.08;
  }

  private playRigAnimation(
    entity: ZombieEntity,
    clipName: string,
    timeScale = 1,
    fadeDuration = 0.16,
  ) {
    const slot = entity.riggedModels[entity.type];
    if (!slot) return;
    if (!slot.actions[clipName]) {
      // Fallback clip resolution (e.g. runner lacks Idle_Attack/Run_Arms)
      if (clipName === 'Idle_Attack' || clipName === 'Run_Attack') {
        clipName = slot.actions.Punch ? 'Punch' : slot.actions.Run ? 'Run' : 'Walk';
      } else if (clipName === 'Run_Arms') {
        clipName = slot.actions.Run ? 'Run' : 'Walk';
      } else if (!slot.actions[clipName]) {
        clipName = slot.actions.Idle ? 'Idle' : Object.keys(slot.actions)[0];
      }
    }
    if (!clipName || !slot.actions[clipName]) return;

    const next = slot.actions[clipName];
    next.timeScale = timeScale;
    if (slot.currentAction === clipName) {
      if (!next.isRunning() && clipName !== 'Death') {
        next.reset().play();
      }
      return;
    }

    const prev = slot.currentAction ? slot.actions[slot.currentAction] : undefined;
    next.reset().fadeIn(fadeDuration).play();
    if (prev && prev !== next) {
      prev.fadeOut(fadeDuration);
    }
    slot.currentAction = clipName;
  }

  public setQuality(quality: GraphicsQuality) {
    this.quality = quality;
    this.shadowsEnabled = quality !== 'low';
    // Trim excess inactive rigged slots if quality dropped to Low
    const maxRigs = this.getMaxRiggedCount();
    if (this.getRigCount() > maxRigs) {
      for (const z of this.zombies) {
        if (!z.active) {
          for (const t of ['walker', 'runner', 'tank'] as ZombieType[]) {
            if (z.riggedModels[t]) this.disposeRigSlot(z, t);
          }
          if (this.getRigCount() <= maxRigs) break;
        }
      }
    }
    for (const z of this.zombies) {
      const slots = Object.values(z.riggedModels);
      for (const slot of slots) {
        if (!slot) continue;
        for (const m of slot.meshes) {
          m.castShadow = this.shadowsEnabled;
        }
      }
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private createPooledZombie(id: string, enableShadows: boolean): ZombieEntity {
    const group = new THREE.Group();
    const hitMeshes: THREE.Mesh[] = [];

    // Lightweight invisible raycast hit proxies (body + head) for instant bullet checks
    const torsoProxyGeo = this.trackGeo(new THREE.CylinderGeometry(0.38, 0.36, 1.4, 8));
    const torsoProxy = new THREE.Mesh(torsoProxyGeo, this.sharedProxyMat);
    torsoProxy.position.set(0, 0.78, 0);
    torsoProxy.userData.zombieId = id;

    const headProxyGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.42, 0.42));
    const headProxy = new THREE.Mesh(headProxyGeo, this.sharedProxyMat);
    headProxy.position.set(0, 1.62, 0.04);
    headProxy.userData.zombieId = id;
    headProxy.userData.isHead = true;

    hitMeshes.push(torsoProxy, headProxy);
    group.add(torsoProxy, headProxy);

    // Fallback composite mesh shown only for the first few milliseconds before GLTF loads
    const fallbackGroup = new THREE.Group();
    const skinMat = this.sharedSkinMat.walker;
    const clothMat = this.sharedClothMat.walker;

    const legGeo = this.trackGeo(new THREE.BoxGeometry(0.18, 0.76, 0.2));
    const fallbackLeftLeg = new THREE.Mesh(legGeo, clothMat);
    fallbackLeftLeg.position.set(-0.13, 0.38, 0);
    const fallbackRightLeg = new THREE.Mesh(legGeo, clothMat);
    fallbackRightLeg.position.set(0.13, 0.38, 0);

    const torsoGeo = this.trackGeo(new THREE.BoxGeometry(0.5, 0.72, 0.28));
    const fallbackTorso = new THREE.Mesh(torsoGeo, clothMat);
    fallbackTorso.position.set(0, 1.12, 0);

    const headGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.35, 0.32));
    const fallbackHead = new THREE.Mesh(headGeo, skinMat);
    fallbackHead.position.set(0, 1.68, 0.03);

    const armGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 0.64, 0.16));
    armGeo.translate(0, -0.24, 0);
    const fallbackLeftArm = new THREE.Mesh(armGeo, skinMat);
    fallbackLeftArm.position.set(-0.34, 1.4, 0.04);
    fallbackLeftArm.rotation.x = -Math.PI * 0.42;

    const fallbackRightArm = new THREE.Mesh(armGeo, skinMat);
    fallbackRightArm.position.set(0.34, 1.4, 0.04);
    fallbackRightArm.rotation.x = -Math.PI * 0.42;

    for (const part of [
      fallbackLeftLeg,
      fallbackRightLeg,
      fallbackTorso,
      fallbackHead,
      fallbackLeftArm,
      fallbackRightArm,
    ]) {
      part.userData.canCastShadow = true;
      part.castShadow = enableShadows;
      part.receiveShadow = true;
      fallbackGroup.add(part);
    }
    group.add(fallbackGroup);

    // World-space mini health bar above head
    const healthBarGroup = new THREE.Group();
    healthBarGroup.position.set(0, 2.1, 0);
    const bgGeo = this.trackGeo(new THREE.PlaneGeometry(0.68, 0.075));
    const bg = new THREE.Mesh(bgGeo, this.sharedBarBgMat);
    const fillGeo = this.trackGeo(new THREE.PlaneGeometry(0.64, 0.048));
    const healthBarFill = new THREE.Mesh(fillGeo, this.sharedBarFillMat);
    healthBarFill.position.z = 0.005;
    healthBarGroup.add(bg, healthBarFill);
    healthBarGroup.visible = false;
    group.add(healthBarGroup);

    return {
      id,
      active: false,
      type: 'walker',
      state: 'IDLE',
      group,
      hitMeshes,
      torsoProxy,
      headProxy,
      fallbackGroup,
      fallbackLeftArm,
      fallbackRightArm,
      fallbackLeftLeg,
      fallbackRightLeg,
      fallbackHead,
      fallbackTorso,
      riggedModels: {},
      healthBarFill,
      healthBarGroup,
      position: new THREE.Vector3(),
      yaw: 0,
      health: 100,
      maxHealth: 100,
      speed: 2.5,
      damage: 10,
      attackRange: 1.6,
      attackCooldown: 1.1,
      attackTimer: 0,
      sightRange: 20,
      hearingRange: 14,
      radius: 0.45,
      scoreValue: 100,
      alertTimer: 0,
      hitFlashTimer: 0,
      hitReactTimer: 0,
      deathTimer: 0,
      stateTimer: 0,
      wanderTarget: null,
      path: [],
      pathIndex: 0,
      pathTimer: 0,
      losTimer: Math.random() * 0.15,
      lastHasLOS: false,
      animPhase: Math.random() * Math.PI * 2,
      lodAnimAccum: 0,
    };
  }

  public spawnZombie(
    type: ZombieType,
    spawnPos: THREE.Vector3,
    wave: number,
    customId?: string,
  ): ZombieEntity | null {
    try {
      // Hard cap living zombies at MAX_ALIVE_ZOMBIES (25)
      if (this.getActiveCount() >= MAX_ALIVE_ZOMBIES) return null;

      // Prefer an inactive slot already rigged for this type, else unrigged, else any inactive, else oldest corpse
      let entity =
        this.zombies.find((z) => !z.active && Boolean(z.riggedModels[type])) ||
        this.zombies.find((z) => !z.active && Object.keys(z.riggedModels).length === 0) ||
        this.zombies.find((z) => !z.active);

      if (!entity) {
        let oldestCorpse: ZombieEntity | null = null;
        for (const z of this.zombies) {
          if (z.active && z.state === 'DEAD') {
            if (!oldestCorpse || z.deathTimer < oldestCorpse.deathTimer) {
              oldestCorpse = z;
            }
          }
        }
        entity = oldestCorpse ?? undefined;
      }
      if (!entity) return null;

      if (customId) {
        entity.id = customId;
        for (const m of entity.hitMeshes) m.userData.zombieId = customId;
      }

      const base = BASE_ZOMBIE_SPECS[type];
      const hpScale = 1 + (wave - 1) * 0.18;
      const spdScale = 1 + Math.min(0.45, (wave - 1) * 0.045);

      entity.active = true;
      entity.type = type;
      entity.state = 'WANDER';
      const safeX = Number.isFinite(spawnPos.x) ? spawnPos.x : 0;
      const safeZ = Number.isFinite(spawnPos.z) ? spawnPos.z : 22;
      entity.position.set(safeX, 0, safeZ);
      entity.radius = base.radius;
      resolveCircleObstacleCollisions(entity.position, entity.radius, this.obstacles, this.arenaRadius);
      entity.position.y = 0;

      entity.yaw = Math.random() * Math.PI * 2;
      entity.maxHealth = Math.round(base.maxHealth * hpScale);
      entity.health = entity.maxHealth;
      entity.speed = base.speed * spdScale;
      entity.damage = Math.round(base.damage * (1 + (wave - 1) * 0.08));
      entity.attackRange = base.attackRange;
      entity.attackCooldown = base.attackCooldown;
      entity.attackTimer = 0;
      entity.sightRange = base.sightRange;
      entity.hearingRange = base.hearingRange;
      entity.scoreValue = base.scoreValue;
      entity.alertTimer = 0;
      entity.hitFlashTimer = 0;
      entity.hitReactTimer = 0;
      entity.deathTimer = 0;
      entity.stateTimer = 0.5;
      entity.wanderTarget = null;
      entity.path.length = 0;
      entity.pathIndex = 0;
      entity.pathTimer = Math.random() * 0.35;
      entity.losTimer = Math.random() * 0.15;
      entity.lastHasLOS = false;
      entity.lodAnimAccum = 0;

      // Fallback materials & scale while/if GLTF is loading or rig cap is reached
      const skinMat = this.sharedSkinMat[type];
      const clothMat = this.sharedClothMat[type];
      entity.fallbackHead.material = skinMat;
      entity.fallbackLeftArm.material = skinMat;
      entity.fallbackRightArm.material = skinMat;
      entity.fallbackTorso.material = clothMat;
      entity.fallbackLeftLeg.material = clothMat;
      entity.fallbackRightLeg.material = clothMat;
      const fScale = type === 'tank' ? 1.25 : type === 'runner' ? 0.92 : 1.0;
      entity.fallbackGroup.scale.set(fScale, fScale, fScale);

      // Attach rigged GLTF within active rig budget (reclaim an inactive rig if needed)
      const asset = this.loadedAssets[type];
      if (asset && !entity.riggedModels[type]) {
        // Free any mismatched rig currently on this entity
        for (const oldType of ['walker', 'runner', 'tank'] as ZombieType[]) {
          if (oldType !== type && entity.riggedModels[oldType]) {
            this.disposeRigSlot(entity, oldType);
          }
        }
        if (this.getRigCount() >= this.getMaxRiggedCount()) {
          for (const idle of this.zombies) {
            if (!idle.active) {
              for (const t of ['walker', 'runner', 'tank'] as ZombieType[]) {
                if (idle.riggedModels[t]) {
                  this.disposeRigSlot(idle, t);
                  break;
                }
              }
              if (this.getRigCount() < this.getMaxRiggedCount()) break;
            }
          }
        }
        if (this.getRigCount() < this.getMaxRiggedCount()) {
          this.attachRiggedModel(entity, type, asset);
        }
      }
      this.syncEntityVisualModel(entity);
      this.playRigAnimation(entity, 'Walk', 1.0, 0.05);

      entity.group.scale.set(1, 1, 1);
      entity.group.rotation.set(0, entity.yaw, 0);
      entity.group.position.copy(entity.position);
      entity.group.visible = true;
      entity.healthBarGroup.visible = false;
      entity.healthBarFill.scale.x = 1;
      entity.healthBarFill.position.x = 0;

      return entity;
    } catch (err) {
      this.reportError('ZombieSpawner', err);
      return null;
    }
  }

  public emitGunshotNoise(origin: THREE.Vector3, radius = 34) {
    this.lastNoiseTime = performance.now() * 0.001;
    this.lastNoisePos.copy(origin);
    this.lastNoiseRadius = radius;
  }

  public getHitMeshes(): THREE.Mesh[] {
    this.hitMeshesBuffer.length = 0;
    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (z.active && z.state !== 'DEAD') {
        for (let j = 0; j < z.hitMeshes.length; j++) {
          this.hitMeshesBuffer.push(z.hitMeshes[j]);
        }
      }
    }
    return this.hitMeshesBuffer;
  }

  public damageZombie(
    zombieId: string,
    damage: number,
  ): { killed: boolean; type: ZombieType; position: THREE.Vector3; scoreValue: number } | null {
    const z = this.zombies.find((item) => item.active && item.id === zombieId && item.state !== 'DEAD');
    if (!z) return null;

    z.health -= damage;
    z.hitFlashTimer = 0.12;
    z.hitReactTimer = 0.28;
    z.alertTimer = 8.0;
    if (z.state === 'IDLE' || z.state === 'WANDER') {
      z.state = 'CHASE';
      z.pathTimer = 0;
    }

    const hpFrac = Math.max(0, z.health / z.maxHealth);
    z.healthBarGroup.visible = hpFrac < 1 && hpFrac > 0;
    z.healthBarFill.scale.x = Math.max(0.01, hpFrac);
    z.healthBarFill.position.x = -0.32 * (1 - hpFrac);

    if (z.health <= 0) {
      z.health = 0;
      z.state = 'DEAD';
      z.deathTimer = DEAD_BODY_LIFETIME;
      z.healthBarGroup.visible = false;
      this.playRigAnimation(z, 'Death', 1.15, 0.1);
      return {
        killed: true,
        type: z.type,
        position: z.position,
        scoreValue: z.scoreValue,
      };
    }

    this.playRigAnimation(z, 'HitReact', 1.35, 0.06);
    return {
      killed: false,
      type: z.type,
      position: z.position,
      scoreValue: 0,
    };
  }

  public getActiveCount(): number {
    let count = 0;
    for (let i = 0; i < this.zombies.length; i++) {
      if (this.zombies[i].active && this.zombies[i].state !== 'DEAD') count++;
    }
    return count;
  }

  public getActiveCorpseCount(): number {
    let count = 0;
    for (let i = 0; i < this.zombies.length; i++) {
      if (this.zombies[i].active && this.zombies[i].state === 'DEAD') count++;
    }
    return count;
  }

  public getRigCount(): number {
    let count = 0;
    for (let i = 0; i < this.zombies.length; i++) {
      count += Object.keys(this.zombies[i].riggedModels).length;
    }
    return count;
  }

  public clearAll() {
    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      z.active = false;
      z.group.visible = false;
      z.healthBarGroup.visible = false;
    }
  }

  private setHitFlash(z: ZombieEntity, active: boolean) {
    const slot = z.riggedModels[z.type];
    if (slot) {
      for (let i = 0; i < slot.meshes.length; i++) {
        const m = slot.meshes[i];
        m.material = active ? this.sharedFlashMat : (m.userData.baseMat as THREE.Material);
      }
    } else {
      z.fallbackHead.material = active ? this.sharedFlashMat : this.sharedSkinMat[z.type];
      z.fallbackTorso.material = active ? this.sharedFlashMat : this.sharedClothMat[z.type];
    }
  }

  /**
   * Updates all active zombies: FSM transitions, budgeted A* pathing, separation steering,
   * attack damage callbacks, skeletal AnimationMixer updates, and death animations.
   */
  public update(
    dt: number,
    targets: Array<{ id: string; pos: THREE.Vector3; isDead: boolean }>,
    cameraPos: THREE.Vector3,
    isHostSimulation: boolean,
    onAttackPlayer: (targetId: string, damage: number) => void,
  ) {
    this.frameParity = (this.frameParity + 1) & 1;
    this.frameTriplet = (this.frameTriplet + 1) % 3;
    this.pathfindCallsLastFrame = 0;
    const nowSec = performance.now() * 0.001;
    const gunshotActive = nowSec - this.lastNoiseTime < 1.2;
    const maxPathsPerFrame = 2;

    try {
      for (let i = 0; i < this.zombies.length; i++) {
        const z = this.zombies[i];
        if (!z.active) continue;

        try {
          // Sanitize invalid coordinates so a zombie can never get lost outside the arena
          if (
            !Number.isFinite(z.position.x) ||
            !Number.isFinite(z.position.z) ||
            !Number.isFinite(z.yaw)
          ) {
            z.position.set(0, 0, 20);
            z.yaw = 0;
            z.path.length = 0;
            z.pathIndex = 0;
          }

          // Hit flash decay using shared flash material
          if (z.hitFlashTimer > 0) {
            z.hitFlashTimer -= dt;
            this.setHitFlash(z, z.hitFlashTimer > 0);
          }
          if (z.hitReactTimer > 0) {
            z.hitReactTimer -= dt;
          }

          // Death collapse animation — keep body on ground for 5 seconds, sink cleanly in final 0.5s
          if (z.state === 'DEAD') {
            z.deathTimer -= dt;
            const rig = z.riggedModels[z.type];
            if (rig && rig.root.visible) {
              if (z.deathTimer > DEAD_BODY_LIFETIME - 1.2) {
                rig.mixer.update(dt);
              }
              if (z.deathTimer < 0.5) {
                z.group.position.y = THREE.MathUtils.lerp(0, -0.45, 1 - Math.max(0, z.deathTimer) / 0.5);
              }
            } else {
              const collapse = Math.min(1, (DEAD_BODY_LIFETIME - z.deathTimer) / 0.42);
              z.group.rotation.x = THREE.MathUtils.lerp(0, -Math.PI / 2, collapse);
              z.group.position.y =
                z.deathTimer < 0.5
                  ? THREE.MathUtils.lerp(0.22, -0.45, 1 - Math.max(0, z.deathTimer) / 0.5)
                  : THREE.MathUtils.lerp(0, 0.22, collapse);
            }
            if (z.deathTimer <= 0) {
              z.active = false;
              z.group.visible = false;
            }
            continue;
          }

          if (z.healthBarGroup.visible) {
            z.healthBarGroup.lookAt(cameraPos);
          }

          if (!isHostSimulation) {
            z.animPhase += dt * z.speed * 2.2;
            this.updateAnimation(z, z.state === 'CHASE' || z.state === 'WANDER', dt, cameraPos, i);
            continue;
          }

          // Pick nearest living target
          let nearestTarget = targets[0];
          let nearestDist = Infinity;
          for (let t = 0; t < targets.length; t++) {
            if (targets[t].isDead) continue;
            const d = z.position.distanceTo(targets[t].pos);
            if (d < nearestDist) {
              nearestDist = d;
              nearestTarget = targets[t];
            }
          }

          if (!nearestTarget || nearestTarget.isDead) {
            z.state = 'IDLE';
            this.updateAnimation(z, false, dt, cameraPos, i);
            continue;
          }

          if (z.alertTimer > 0) z.alertTimer -= dt;
          if (z.attackTimer > 0) z.attackTimer -= dt;

          // Stagger line-of-sight checks every ~0.15s per zombie instead of every frame
          z.losTimer -= dt;
          if (z.losTimer <= 0) {
            z.losTimer = 0.14 + Math.random() * 0.06;
            z.lastHasLOS =
              nearestDist <= z.sightRange &&
              this.pathfinder.hasLineOfSight(z.position.x, z.position.z, nearestTarget.pos.x, nearestTarget.pos.z, true);
          }
          const hasLOS = z.lastHasLOS && nearestDist <= z.sightRange;

          const heardGunshot =
            gunshotActive && z.position.distanceTo(this.lastNoisePos) <= this.lastNoiseRadius;
          const heardFootsteps = nearestDist <= z.hearingRange;

          if (hasLOS || heardGunshot || heardFootsteps) {
            z.alertTimer = 7.0;
          }

          // Finite State Machine: IDLE -> WANDER -> CHASE -> ATTACK
          if (nearestDist <= z.attackRange && hasLOS) {
            z.state = 'ATTACK';
          } else if (z.alertTimer > 0 || nearestDist < 28) {
            z.state = 'CHASE';
          } else if (z.state !== 'WANDER') {
            z.stateTimer -= dt;
            if (z.stateTimer <= 0) {
              z.state = 'WANDER';
              z.stateTimer = 3 + Math.random() * 3;
              z.wanderTarget = {
                x: THREE.MathUtils.clamp(z.position.x + (Math.random() - 0.5) * 14, -34, 34),
                z: THREE.MathUtils.clamp(z.position.z + (Math.random() - 0.5) * 14, -34, 34),
              };
            }
          }

          let isMoving = false;
          let moveDirX = 0;
          let moveDirZ = 0;

          if (z.state === 'IDLE') {
            isMoving = false;
          } else if (z.state === 'WANDER') {
            if (!z.wanderTarget) {
              z.state = 'IDLE';
              z.stateTimer = 1.5;
            } else {
              const dx = z.wanderTarget.x - z.position.x;
              const dz = z.wanderTarget.z - z.position.z;
              const dist = Math.hypot(dx, dz);
              if (dist < 1.2) {
                z.state = 'IDLE';
                z.stateTimer = 1.2;
                z.wanderTarget = null;
              } else {
                moveDirX = dx / dist;
                moveDirZ = dz / dist;
                isMoving = true;
              }
            }
          } else if (z.state === 'CHASE') {
            z.pathTimer -= dt;
            if ((z.pathTimer <= 0 || z.path.length === 0) && this.pathfindCallsLastFrame < maxPathsPerFrame) {
              this.pathfinder.findPath(
                z.position.x,
                z.position.z,
                nearestTarget.pos.x,
                nearestTarget.pos.z,
                z.path,
              );
              z.pathIndex = 0;
              const distCooldown = nearestDist < 12 ? 0.45 : nearestDist < 24 ? 0.85 : 1.35;
              z.pathTimer = distCooldown + Math.random() * 0.25;
              this.pathfindCallsLastFrame++;
            }

            if (z.path.length > 0) {
              let wp = z.path[Math.min(z.pathIndex, z.path.length - 1)];
              let dx = wp.x - z.position.x;
              let dz = wp.z - z.position.z;
              let d = Math.hypot(dx, dz);
              if (d < 1.0 && z.pathIndex < z.path.length - 1) {
                z.pathIndex++;
                wp = z.path[z.pathIndex];
                dx = wp.x - z.position.x;
                dz = wp.z - z.position.z;
                d = Math.hypot(dx, dz);
              }
              if (d > 0.05) {
                moveDirX = dx / d;
                moveDirZ = dz / d;
                isMoving = true;
              }
            } else {
              moveDirX = (nearestTarget.pos.x - z.position.x) / Math.max(0.1, nearestDist);
              moveDirZ = (nearestTarget.pos.z - z.position.z) / Math.max(0.1, nearestDist);
              isMoving = true;
            }
          } else if (z.state === 'ATTACK') {
            isMoving = false;
            const targetYaw = Math.atan2(
              nearestTarget.pos.x - z.position.x,
              nearestTarget.pos.z - z.position.z,
            );
            z.yaw = lerpAngle(z.yaw, targetYaw, 10 * dt);
            if (z.attackTimer <= 0) {
              z.attackTimer = z.attackCooldown;
              onAttackPlayer(nearestTarget.id, z.damage);
            }
          }

          if (isMoving) {
            let sepX = 0;
            let sepZ = 0;
            for (let j = 0; j < this.zombies.length; j++) {
              if (i === j) continue;
              const other = this.zombies[j];
              if (!other.active || other.state === 'DEAD') continue;
              const ox = z.position.x - other.position.x;
              const oz = z.position.z - other.position.z;
              const distSq = ox * ox + oz * oz;
              const minSep = z.radius + other.radius + 0.35;
              if (distSq > 0.0001 && distSq < minSep * minSep) {
                const dist = Math.sqrt(distSq);
                const push = (minSep - dist) / minSep;
                sepX += (ox / dist) * push * 1.4;
                sepZ += (oz / dist) * push * 1.4;
              }
            }

            const steerX = moveDirX + sepX;
            const steerZ = moveDirZ + sepZ;
            const steerLen = Math.hypot(steerX, steerZ);
            const speedFactor = z.state === 'WANDER' ? 0.45 : z.hitReactTimer > 0 ? 0.55 : 1.0;
            if (steerLen > 0.01) {
              const vx = (steerX / steerLen) * z.speed * speedFactor;
              const vz = (steerZ / steerLen) * z.speed * speedFactor;
              z.position.x += vx * dt;
              z.position.z += vz * dt;
              const targetYaw = Math.atan2(vx, vz);
              z.yaw = lerpAngle(z.yaw, targetYaw, 9 * dt);
            }

            resolveCircleObstacleCollisions(z.position, z.radius, this.obstacles, this.arenaRadius);
          }

          z.group.position.copy(z.position);
          z.group.rotation.set(0, z.yaw, 0);
          this.updateAnimation(z, isMoving, dt, cameraPos, i);
        } catch (err) {
          this.reportError(`ZombieAI(${z.id})`, err);
        }
      }
    } catch (err) {
      this.reportError('ZombieManager.update', err);
    }
  }

  private updateAnimation(
    z: ZombieEntity,
    isMoving: boolean,
    dt: number,
    cameraPos: THREE.Vector3,
    index: number,
  ) {
    const rig = z.riggedModels[z.type];
    if (rig && rig.root.visible) {
      if (z.hitReactTimer > 0) {
        this.playRigAnimation(z, 'HitReact', 1.3, 0.06);
      } else if (z.state === 'ATTACK') {
        const atkClip = z.type === 'runner' ? 'Run' : 'Idle_Attack';
        this.playRigAnimation(z, atkClip, z.type === 'runner' ? 1.45 : 1.2, 0.12);
      } else if (isMoving && z.state === 'CHASE') {
        const chaseClip = z.type === 'runner' ? 'Run' : z.type === 'walker' ? 'Run_Arms' : 'Walk';
        const chaseSpeed = z.type === 'runner' ? 1.35 : z.type === 'tank' ? 1.25 : 1.15;
        this.playRigAnimation(z, chaseClip, chaseSpeed, 0.16);
      } else if (isMoving) {
        this.playRigAnimation(z, 'Walk', 0.9, 0.18);
      } else {
        this.playRigAnimation(z, 'Idle', 1.0, 0.2);
      }

      // Animation LOD: throttle distant skinned meshes to reduce per-frame bone uploads
      const distSq = z.position.distanceToSquared(cameraPos);
      if (this.quality === 'low' && distSq > 196) {
        z.lodAnimAccum += dt;
        if (index % 3 === this.frameTriplet) {
          rig.mixer.update(z.lodAnimAccum);
          z.lodAnimAccum = 0;
        }
      } else if (this.quality !== 'high' && distSq > 400) {
        z.lodAnimAccum += dt;
        if ((index & 1) === this.frameParity) {
          rig.mixer.update(z.lodAnimAccum);
          z.lodAnimAccum = 0;
        }
      } else {
        rig.mixer.update(dt + z.lodAnimAccum);
        z.lodAnimAccum = 0;
      }
      return;
    }

    // Fallback procedural limb animation (only if GLTF hasn't finished loading yet)
    if (z.state === 'ATTACK') {
      const swing = Math.sin((1 - Math.max(0, z.attackTimer / z.attackCooldown)) * Math.PI * 2);
      z.fallbackLeftArm.rotation.x = -Math.PI * 0.55 + swing * 0.55;
      z.fallbackRightArm.rotation.x = -Math.PI * 0.55 - swing * 0.55;
      z.fallbackLeftLeg.rotation.x = 0;
      z.fallbackRightLeg.rotation.x = 0;
      z.fallbackTorso.rotation.x = 0.14;
      return;
    }

    if (isMoving) {
      z.animPhase += dt * z.speed * (z.type === 'runner' ? 3.2 : 2.3);
      const stride = Math.sin(z.animPhase) * (z.type === 'runner' ? 0.72 : 0.48);
      z.fallbackLeftLeg.rotation.x = stride;
      z.fallbackRightLeg.rotation.x = -stride;
      const armReach = z.type === 'runner' ? -Math.PI * 0.35 : -Math.PI * 0.46;
      z.fallbackLeftArm.rotation.x = armReach - stride * 0.35;
      z.fallbackRightArm.rotation.x = armReach + stride * 0.35;
      z.fallbackTorso.rotation.x = z.type === 'runner' ? 0.22 : 0.08;
    } else {
      z.fallbackLeftLeg.rotation.x = THREE.MathUtils.damp(z.fallbackLeftLeg.rotation.x, 0, 8, dt);
      z.fallbackRightLeg.rotation.x = THREE.MathUtils.damp(z.fallbackRightLeg.rotation.x, 0, 8, dt);
      z.fallbackLeftArm.rotation.x = THREE.MathUtils.damp(z.fallbackLeftArm.rotation.x, -Math.PI * 0.38, 8, dt);
      z.fallbackRightArm.rotation.x = THREE.MathUtils.damp(z.fallbackRightArm.rotation.x, -Math.PI * 0.38, 8, dt);
    }
  }

  public dispose() {
    this.disposed = true;
    for (const z of this.zombies) {
      for (const type of ['walker', 'runner', 'tank'] as ZombieType[]) {
        this.disposeRigSlot(z, type);
      }
      this.scene.remove(z.group);
    }
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => {
      const std = m as THREE.MeshStandardMaterial;
      std.map?.dispose();
      m.dispose();
    });
    this.geometries.length = 0;
    this.materials.length = 0;
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * Math.min(1, t);
}

export { _tmpVec };
