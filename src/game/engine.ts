import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { loadDuskHdriEnvironment, preloadAllGameModels } from './assets';
import { soundEngine } from './audio';
import { buildAbandonedCity, CityMapResult } from './cityMap';
import { EffectsPool } from './effects';
import { createInitialMissionRuntime, MISSIONS } from './missions';
import { GridPathfinder } from './pathfinding';
import { PickupManager } from './pickups';
import { FirstPersonWeaponRig, PlayerController, PlayerInputState } from './player';
import {
  CoopPlayerState,
  DebugLogEntry,
  GameMode,
  GameOverStats,
  GameSettings,
  GraphicsQuality,
  HUDState,
  MissionRuntime,
  PerfStats,
  PlayerProfile,
  WeaponId,
  WeaponRuntimeState,
  ZombieType,
} from './types';
import {
  createInitialWeaponStates,
  getEffectiveWeaponStats,
  getUpgradeCost,
  WEAPON_ORDER,
  WEAPONS,
} from './weapons';
import { MAX_ALIVE_ZOMBIES, ZombieManager } from './zombies';
import {
  CoopSyncClient,
  RemotePlayerAvatar,
  ShootEventPayload,
  SyncedZombieSnapshot,
} from '../multiplayer/realtimeSync';

const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _muzzleWorld = new THREE.Vector3();
const _hitPoint = new THREE.Vector3();
const _hitNormal = new THREE.Vector3();
const _normalMatrix = new THREE.Matrix3();
const _tmpStart = new THREE.Vector3();
const _tmpEnd = new THREE.Vector3();
const _tmpDir = new THREE.Vector3();
const _tmpSpawnPos = new THREE.Vector3();

/**
 * Gritty military-shooter color grading (cold desaturated tones + subtle edge vignette).
 */
const MilitaryColorVignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSaturation: { value: 0.78 },
    uContrast: { value: 1.07 },
    uVignette: { value: 0.3 },
    uColdTint: { value: new THREE.Vector3(0.94, 0.99, 1.06) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uVignette;
    uniform vec3 uColdTint;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;

      // Desaturate toward luminance & apply cold tactical tint
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      col *= uColdTint;
      col = (col - 0.5) * uContrast + 0.5;

      // Subtle optical edge vignette
      vec2 centered = vUv - 0.5;
      float dist = dot(centered, centered);
      col *= clamp(1.0 - dist * uVignette * 2.2, 0.45, 1.0);

      gl_FragColor = vec4(max(col, 0.0), tex.a);
    }
  `,
};

export interface EngineCallbacks {
  onHudUpdate: (hud: HUDState) => void;
  onWaveComplete: (wave: number) => void;
  onGameOver: (stats: GameOverStats) => void;
  onPauseRequested: () => void;
  onContextLostChange?: (lost: boolean) => void;
  onAutoQualityDowngrade?: (settings: GameSettings) => void;
  onProfileDelta: (delta: {
    coins: number;
    kills: number;
    highestWave: number;
    score: number;
    supplies: number;
    unlockedWeapons: WeaponId[];
    weaponUpgrades: Record<WeaponId, number>;
    completedMissions: string[];
  }) => void;
}

function isSoftwareWebGlContext(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class DeadZoneEngine {
  private readonly container: HTMLElement;
  private readonly isSoftwareGl: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly skyColor = new THREE.Color(0x161d26);
  private proceduralEnvTex: THREE.Texture | null = null;
  private hdriEnvTex: THREE.Texture | null = null;
  private hdriLoading = false;

  // Player-mounted tactical flashlight
  private readonly flashlight: THREE.SpotLight;
  private readonly flashlightTarget: THREE.Object3D;
  private flashlightOn = true;

  // Lazy post-processing pipeline (Medium / High only)
  private composer: EffectComposer | null = null;
  private ssaoPass: SSAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private usePostProcessing = false;

  private readonly city: CityMapResult;
  private readonly pathfinder: GridPathfinder;
  private readonly player: PlayerController;
  private readonly weaponRig: FirstPersonWeaponRig;
  private readonly zombieMgr: ZombieManager;
  private readonly pickupMgr: PickupManager;
  private readonly effects: EffectsPool;
  private readonly raycaster = new THREE.Raycaster();

  private callbacks: EngineCallbacks;
  private settings: GameSettings;
  private mode: GameMode = 'solo';
  private coopClient: CoopSyncClient | null = null;
  private remoteAvatars = new Map<string, RemotePlayerAvatar>();
  private remotePlayerData = new Map<string, CoopPlayerState>();

  private frameId = 0;
  private timerId = 0;
  private disposed = false;
  private contextLost = false;
  private lastTime = performance.now();
  private elapsed = 0;
  private hudThrottle = 0;
  private coopSyncTimer = 0;
  private zombieSyncTimer = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private lowFpsDuration = 0;
  private qualityWarmupTimer = 4.5;

  // Reusable per-frame buffers (zero GC allocation during shots & updates)
  private readonly raycastTargetBuffer: THREE.Object3D[] = [];
  private readonly zombieTargetBuffer: Array<{ id: string; pos: THREE.Vector3; isDead: boolean }> = [];

  // Match state
  private running = false;
  private paused = true;
  private inShop = false;
  private pointerLocked = false;
  private draggingLook = false;
  private lastDragX = 0;
  private lastDragY = 0;

  private wave = 1;
  private waveState: 'ACTIVE' | 'COUNTDOWN' = 'ACTIVE';
  private waveCountdown = 0;
  private emptyWatchdogTimer = 0;
  private debugLogs: DebugLogEntry[] = [];
  private zombiesToSpawn: ZombieType[] = [];
  private spawnTimer = 0;
  private zombiesTotalInWave = 0;
  private kills = 0;
  private score = 0;
  private coins = 0;
  private sessionCoinsEarned = 0;
  private sessionSupplies = 0;
  private sessionRunnersKilled = 0;
  private sessionTanksKilled = 0;
  private lifetimeKillsBase = 0;
  private lifetimeSuppliesBase = 0;
  private unlockedWeapons: WeaponId[] = ['pistol'];
  private weaponUpgrades: Record<WeaponId, number> = { pistol: 0, shotgun: 0, rifle: 0 };
  private weapons!: Record<WeaponId, WeaponRuntimeState>;
  private activeWeapon: WeaponId = 'pistol';
  private fireCooldown = 0;
  private isReloading = false;
  private reloadTimer = 0;
  private reloadDuration = 1;

  private missions: MissionRuntime[] = [];
  private newlyCompletedMissions: string[] = [];
  private hitMarkerAlpha = 0;
  private damageFlashAlpha = 0;
  private waveBanner: string | null = null;
  private waveBannerTimer = 0;
  private missionBanner: string | null = null;
  private missionBannerTimer = 0;
  private groanTimer = 3.5;

  // Input buffers
  private keys = new Set<string>();
  private touchMove = { x: 0, y: 0 };
  private touchSprint = false;
  private touchFire = false;
  private lookAccum = { x: 0, y: 0 };
  private mouseFireHeld = false;
  private jumpQueued = false;

  constructor(
    container: HTMLElement,
    settings: GameSettings,
    callbacks: EngineCallbacks,
  ) {
    this.container = container;
    this.settings = { ...settings };
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({
      antialias: settings.graphicsQuality !== 'low',
      powerPreference: 'default',
    });
    this.isSoftwareGl = isSoftwareWebGlContext(this.renderer.getContext());
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && settings.graphicsQuality !== 'low';
    this.renderer.shadowMap.type =
      settings.graphicsQuality === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(
      this.isSoftwareGl || settings.graphicsQuality === 'low'
        ? 1
        : Math.min(window.devicePixelRatio || 1, settings.graphicsQuality === 'high' ? 2 : 1.5),
    );
    this.renderer.setSize(w, h);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = this.skyColor;
    const initialFogDensity =
      settings.graphicsQuality === 'low' ? 0.03 : settings.graphicsQuality === 'medium' ? 0.019 : 0.014;
    this.scene.fog = new THREE.FogExp2(0x161d26, initialFogDensity);

    // Lightweight IBL is generated lazily on Medium/High only; Low relies on fast Hemi + Dir lights
    const initialFar =
      settings.graphicsQuality === 'low' ? 85 : settings.graphicsQuality === 'medium' ? 140 : 195;
    this.camera = new THREE.PerspectiveCamera(74, w / h, 0.1, initialFar);
    this.scene.add(this.camera);

    // Dusk/overcast military atmosphere lighting
    const hemi = new THREE.HemisphereLight(0x7c92ac, 0x26231d, 0.92);
    this.scene.add(hemi);

    this.dirLight = new THREE.DirectionalLight(0xd5e2f2, 1.42);
    this.dirLight.position.set(28, 42, 22);
    this.dirLight.castShadow = !this.isSoftwareGl && settings.graphicsQuality !== 'low';
    this.dirLight.shadow.mapSize.set(
      settings.graphicsQuality === 'high' ? 1024 : 512,
      settings.graphicsQuality === 'high' ? 1024 : 512,
    );
    this.dirLight.shadow.camera.left = -42;
    this.dirLight.shadow.camera.right = 42;
    this.dirLight.shadow.camera.top = 42;
    this.dirLight.shadow.camera.bottom = -42;
    this.dirLight.shadow.camera.near = 5;
    this.dirLight.shadow.camera.far = 115;
    this.dirLight.shadow.bias = -0.0005;
    this.dirLight.shadow.normalBias = 0.025;
    this.scene.add(this.dirLight);

    const rimLight = new THREE.DirectionalLight(0xd97706, 0.36);
    rimLight.position.set(-32, 18, -30);
    this.scene.add(rimLight);

    // Weapon-mounted tactical flashlight (enabled during active gameplay)
    this.flashlight = new THREE.SpotLight(0xf0f6ff, 5.5, 38, Math.PI / 6.4, 0.56, 1.6);
    this.flashlight.castShadow = false;
    this.flashlight.visible = false;
    this.flashlight.position.set(0.14, -0.1, -0.15);
    this.flashlightTarget = new THREE.Object3D();
    this.flashlightTarget.position.set(0, -0.06, -18);
    this.camera.add(this.flashlight);
    this.camera.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;

    this.city = buildAbandonedCity(
      this.scene,
      this.renderer,
      settings.graphicsQuality,
      !this.isSoftwareGl && settings.graphicsQuality !== 'low',
    );
    this.pathfinder = new GridPathfinder(this.city.obstacles);
    this.player = new PlayerController();
    this.weaponRig = new FirstPersonWeaponRig(this.camera);
    this.zombieMgr = new ZombieManager(
      this.scene,
      this.pathfinder,
      this.city.obstacles,
      this.city.arenaRadius,
      !this.isSoftwareGl && settings.graphicsQuality !== 'low',
      36,
      (source, err) => this.logDebugError(source, err),
    );
    this.pickupMgr = new PickupManager(this.scene, 24);
    this.effects = new EffectsPool(this.scene);

    this.weapons = createInitialWeaponStates(['pistol'], { pistol: 0, shotgun: 0, rifle: 0 });
    this.missions = createInitialMissionRuntime([]);
    this.applyQualitySettings(settings);

    // Staggered background preload of core GLTF models with progress tracking
    void preloadAllGameModels(settings.graphicsQuality);

    this.bindEvents();
    this.startLoop();
  }

  private ensureComposer() {
    if (this.composer || this.isSoftwareGl) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const pixelRatio = this.renderer.getPixelRatio();

    const rt = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(w * pixelRatio)),
      Math.max(1, Math.floor(h * pixelRatio)),
      { type: THREE.HalfFloatType },
    );
    const composer = new EffectComposer(this.renderer, rt);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(w, h);

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);

    const ssao = new SSAOPass(this.scene, this.camera, w, h);
    ssao.kernelRadius = 0.65;
    ssao.minDistance = 0.002;
    ssao.maxDistance = 0.14;
    ssao.enabled = this.settings.graphicsQuality === 'high';
    composer.addPass(ssao);
    this.ssaoPass = ssao;

    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.3, 0.45, 0.92);
    composer.addPass(bloom);
    this.bloomPass = bloom;

    const gradePass = new ShaderPass(MilitaryColorVignetteShader);
    composer.addPass(gradePass);

    const outputPass = new OutputPass();
    composer.addPass(outputPass);

    this.composer = composer;
  }

  private ensureDuskHdriLoaded() {
    if (this.hdriEnvTex) {
      this.scene.environment = this.hdriEnvTex;
      this.scene.environmentIntensity = 0.88;
      this.scene.background = this.hdriEnvTex;
      this.scene.backgroundBlurriness = 0.08;
      this.scene.backgroundIntensity = 0.44;
      return;
    }
    if (this.hdriLoading) return;
    this.hdriLoading = true;
    void loadDuskHdriEnvironment(this.renderer).then((tex) => {
      this.hdriLoading = false;
      if (!tex || this.disposed) return;
      this.hdriEnvTex = tex;
      if (this.settings.graphicsQuality !== 'low' && !this.isSoftwareGl) {
        this.scene.environment = tex;
        this.scene.environmentIntensity = 0.88;
        this.scene.background = tex;
        this.scene.backgroundBlurriness = 0.08;
        this.scene.backgroundIntensity = 0.44;
      }
    });
  }

  public applyQualitySettings(settings: GameSettings) {
    this.settings = { ...settings };
    const isLow = this.isSoftwareGl || settings.graphicsQuality === 'low';
    const cap = isLow ? 1 : settings.graphicsQuality === 'medium' ? 1.5 : 2;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, cap);
    this.renderer.setPixelRatio(pixelRatio);

    const prevShadows = this.renderer.shadowMap.enabled;
    const shadowsEnabled = !isLow;
    this.renderer.shadowMap.enabled = shadowsEnabled;
    this.renderer.shadowMap.type =
      settings.graphicsQuality === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;

    if (this.dirLight) {
      this.dirLight.castShadow = shadowsEnabled;
      const mapSize = settings.graphicsQuality === 'high' ? 1024 : 512;
      if (this.dirLight.shadow.mapSize.x !== mapSize) {
        this.dirLight.shadow.mapSize.set(mapSize, mapSize);
        this.dirLight.shadow.map?.dispose();
        this.dirLight.shadow.map = null;
      }
      if (!shadowsEnabled && this.dirLight.shadow.map) {
        this.dirLight.shadow.map.dispose();
        this.dirLight.shadow.map = null;
      }
    }

    if (this.scene && prevShadows !== shadowsEnabled) {
      this.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj.userData.canCastShadow) {
            obj.castShadow = shadowsEnabled;
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (mat) mat.needsUpdate = true;
          }
        }
      });
    }

    if (this.camera) {
      const targetFar =
        settings.graphicsQuality === 'low' ? 85 : settings.graphicsQuality === 'medium' ? 140 : 195;
      if (this.camera.far !== targetFar) {
        this.camera.far = targetFar;
        this.camera.updateProjectionMatrix();
      }
    }

    if (this.scene?.fog instanceof THREE.FogExp2) {
      this.scene.fog.density =
        settings.graphicsQuality === 'low' ? 0.03 : settings.graphicsQuality === 'medium' ? 0.019 : 0.014;
    }

    // Environment & Sky: HDRI on Medium/High, fast zero-PMREM ambient on Low
    if (isLow) {
      this.scene.environment = null;
      this.scene.background = this.skyColor;
      this.scene.backgroundBlurriness = 0;
      this.scene.backgroundIntensity = 1;
    } else {
      if (!this.proceduralEnvTex && !this.hdriEnvTex) {
        try {
          const pmrem = new THREE.PMREMGenerator(this.renderer);
          const roomEnv = new RoomEnvironment();
          this.proceduralEnvTex = pmrem.fromScene(roomEnv, 0.04).texture;
          this.scene.environment = this.proceduralEnvTex;
          this.scene.environmentIntensity = 0.72;
          roomEnv.dispose();
          pmrem.dispose();
        } catch {
          // Ignore PMREM error
        }
      }
      this.ensureDuskHdriLoaded();
    }

    // Post-processing (EffectComposer + Bloom + Color Grading + SSAO on High)
    this.usePostProcessing = !isLow;
    if (this.usePostProcessing) {
      this.ensureComposer();
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.composer?.setPixelRatio(pixelRatio);
      this.composer?.setSize(w, h);
      this.bloomPass?.resolution.set(w, h);
      if (this.ssaoPass) {
        this.ssaoPass.enabled = settings.graphicsQuality === 'high';
        this.ssaoPass.setSize(w, h);
      }
    } else if (this.composer) {
      this.ssaoPass?.dispose();
      this.ssaoPass = null;
      this.bloomPass = null;
      this.composer.dispose();
      this.composer = null;
    }

    this.city?.setQuality(settings.graphicsQuality, this.renderer);
    this.zombieMgr?.setQuality(settings.graphicsQuality);
    soundEngine.setVolumes(settings.soundVolume, settings.musicVolume);
    this.lowFpsDuration = 0;
    this.qualityWarmupTimer = 4.0;
  }

  public getPerfStats(): PerfStats {
    const perfAny = performance as unknown as {
      memory?: { usedJSHeapSize?: number };
    };
    const heapBytes = perfAny.memory?.usedJSHeapSize;
    return {
      fps: this.currentFps,
      memoryMB: typeof heapBytes === 'number' ? Math.round(heapBytes / 1048576) : null,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      drawCalls: this.renderer.info.render.calls,
      activeZombies: this.zombieMgr.getActiveCount(),
      activeCorpses: this.zombieMgr.getActiveCorpseCount(),
      activeDecals: this.effects.getActiveDecalCount(),
      activeParticles: this.effects.getActiveParticleCount(),
      graphicsQuality: this.settings.graphicsQuality,
    };
  }

  public toggleFlashlight() {
    this.flashlightOn = !this.flashlightOn;
    this.flashlight.visible = this.running && this.flashlightOn;
    this.flashlight.intensity = this.flashlightOn ? 5.5 : 0;
    soundEngine.playEmptyClick();
    this.emitHud();
  }

  public setCoopClient(client: CoopSyncClient | null) {
    this.coopClient = client;
  }

  public logDebugError(source: string, err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[DeadZone:${source}]`, err);
    const time = new Date().toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    this.debugLogs.push({ time, source, message });
    if (this.debugLogs.length > 25) {
      this.debugLogs.shift();
    }
  }

  public clearDebugLogs() {
    this.debugLogs.length = 0;
    this.emitHud();
  }

  public openShopBetweenWaves() {
    if (!this.running || this.paused || this.inShop || this.waveState !== 'COUNTDOWN') return;
    this.inShop = true;
    this.mouseFireHeld = false;
    if (document.pointerLockElement) document.exitPointerLock();
    this.callbacks.onWaveComplete(this.wave);
    this.emitHud();
  }

  public startNewMatch(
    profile: PlayerProfile,
    mode: GameMode,
    coopPlayers?: CoopPlayerState[],
  ) {
    this.mode = mode;
    this.running = true;
    this.paused = false;
    this.inShop = false;
    this.player.reset();
    this.flashlightOn = true;
    this.flashlight.visible = true;
    this.flashlight.intensity = 5.5;

    // Clear previous remote avatars
    this.remoteAvatars.forEach((av) => av.dispose(this.scene));
    this.remoteAvatars.clear();
    this.remotePlayerData.clear();

    if (mode === 'coop' && coopPlayers && this.coopClient) {
      const myId = this.coopClient.getLocalPlayerId();
      coopPlayers.forEach((cp, idx) => {
        if (cp.id === myId) {
          this.player.position.set((idx - 1) * 2.5, 0, 6);
        } else {
          const avatar = new RemotePlayerAvatar(cp.id, cp.color, this.scene);
          avatar.targetPos.set(cp.x, cp.y, cp.z);
          this.remoteAvatars.set(cp.id, avatar);
          this.remotePlayerData.set(cp.id, cp);
        }
      });
    }

    this.wave = 1;
    this.waveState = 'ACTIVE';
    this.waveCountdown = 0;
    this.emptyWatchdogTimer = 0;
    this.kills = 0;
    this.score = 0;
    this.coins = profile.coins;
    this.sessionCoinsEarned = 0;
    this.sessionSupplies = 0;
    this.sessionRunnersKilled = 0;
    this.sessionTanksKilled = 0;
    this.lifetimeKillsBase = profile.totalKills;
    this.lifetimeSuppliesBase = profile.suppliesCollected;
    this.unlockedWeapons = [...profile.unlockedWeapons];
    this.weaponUpgrades = { ...profile.weaponUpgrades };
    this.weapons = createInitialWeaponStates(this.unlockedWeapons, this.weaponUpgrades);
    this.activeWeapon = 'pistol';
    this.weaponRig.setActiveWeapon('pistol');
    this.isReloading = false;
    this.fireCooldown = 0;
    this.missions = createInitialMissionRuntime(profile.completedMissions);
    this.newlyCompletedMissions = [];

    this.zombieMgr.clearAll();
    this.pickupMgr.clearAll();
    this.effects.clearAll();
    this.lowFpsDuration = 0;
    this.qualityWarmupTimer = 4.5;

    // Seed initial street pickups
    const isHost = this.mode === 'solo' || !this.coopClient || this.coopClient.getIsHost();
    if (isHost) {
      this.spawnStreetPickups(4);
    }

    this.startWave(1);
    soundEngine.unlock();
    soundEngine.startMusic();
    this.requestPointerLock();
    this.emitHud();
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
    if (paused && document.pointerLockElement) {
      document.exitPointerLock();
    }
    if (!paused && !this.inShop && this.running) {
      this.requestPointerLock();
    }
  }

  public requestPointerLock() {
    if (this.settings.touchControls === 'on') return;
    try {
      const el = this.renderer.domElement;
      if (document.pointerLockElement !== el && el.requestPointerLock) {
        void Promise.resolve(el.requestPointerLock()).catch(() => {});
      }
    } catch {
      // Pointer lock optional on mobile/sandboxes
    }
  }

  public setTouchInput(moveX: number, moveY: number, sprint: boolean, fire: boolean) {
    this.touchMove.x = moveX;
    this.touchMove.y = moveY;
    this.touchSprint = sprint;
    this.touchFire = fire;
  }

  public addTouchLookDelta(dx: number, dy: number) {
    this.lookAccum.x += dx;
    this.lookAccum.y += dy;
  }

  public triggerReload() {
    if (!this.running || this.paused || this.inShop || this.isReloading) return;
    const wState = this.weapons[this.activeWeapon];
    const stats = getEffectiveWeaponStats(this.activeWeapon, wState.level);
    if (wState.mag >= stats.magSize || wState.reserve <= 0) return;

    this.isReloading = true;
    this.reloadDuration = stats.reloadTime;
    this.reloadTimer = stats.reloadTime;
    soundEngine.playReload();
  }

  public switchWeapon(id: WeaponId) {
    if (!this.weapons[id]?.unlocked || id === this.activeWeapon) return;
    this.activeWeapon = id;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.weaponRig.setActiveWeapon(id);
    this.emitHud();
  }

  public triggerInteract() {
    if (!this.running || this.paused || this.inShop || this.player.isDead) return;
    const nearest = this.pickupMgr.findNearest(this.player.position, 2.9);
    if (!nearest) return;

    const claimed = this.pickupMgr.claim(nearest.id);
    if (!claimed) return;

    if (this.mode === 'coop' && this.coopClient) {
      this.coopClient.sendPickupClaim(claimed.id);
    }

    if (claimed.type === 'ammo') {
      for (const id of WEAPON_ORDER) {
        const w = this.weapons[id];
        if (!w.unlocked) continue;
        const maxRes = getEffectiveWeaponStats(id, w.level).maxReserve;
        const gain = id === 'shotgun' ? 12 : id === 'pistol' ? 24 : 45;
        w.reserve = Math.min(maxRes, w.reserve + gain);
      }
    } else if (claimed.type === 'health') {
      this.player.health = Math.min(this.player.maxHealth, this.player.health + claimed.amount);
    } else if (claimed.type === 'coin') {
      this.coins += claimed.amount;
      this.sessionCoinsEarned += claimed.amount;
    }

    this.sessionSupplies++;
    soundEngine.playPickup();
    this.evaluateMissions();
    this.emitHud();
  }

  public triggerJump() {
    this.jumpQueued = true;
  }

  // Shop actions between waves
  public unlockOrBuyWeapon(id: WeaponId): boolean {
    const spec = WEAPONS[id];
    const w = this.weapons[id];
    if (w.unlocked) return false;
    if (this.coins < spec.unlockCost) return false;
    this.coins -= spec.unlockCost;
    w.unlocked = true;
    if (!this.unlockedWeapons.includes(id)) this.unlockedWeapons.push(id);
    const stats = getEffectiveWeaponStats(id, w.level);
    w.mag = stats.magSize;
    w.reserve = spec.startReserve;
    this.switchWeapon(id);
    soundEngine.playPickup();
    this.syncProfileSnapshot();
    this.emitHud();
    return true;
  }

  public upgradeWeapon(id: WeaponId): boolean {
    const w = this.weapons[id];
    if (!w.unlocked || w.level >= 5) return false;
    const cost = getUpgradeCost(id, w.level);
    if (this.coins < cost) return false;
    this.coins -= cost;
    w.level++;
    this.weaponUpgrades[id] = w.level;
    const stats = getEffectiveWeaponStats(id, w.level);
    w.mag = stats.magSize;
    w.reserve = Math.min(stats.maxReserve, w.reserve + Math.round(stats.magSize * 2));
    soundEngine.playPickup();
    this.syncProfileSnapshot();
    this.emitHud();
    return true;
  }

  public buySupplyPack(kind: 'medkit' | 'ammo'): boolean {
    const cost = kind === 'medkit' ? 40 : 35;
    if (this.coins < cost) return false;
    if (kind === 'medkit' && this.player.health >= this.player.maxHealth) return false;
    this.coins -= cost;
    if (kind === 'medkit') {
      this.player.health = this.player.maxHealth;
    } else {
      for (const id of WEAPON_ORDER) {
        const w = this.weapons[id];
        if (!w.unlocked) continue;
        const stats = getEffectiveWeaponStats(id, w.level);
        w.mag = stats.magSize;
        w.reserve = stats.maxReserve;
      }
    }
    soundEngine.playPickup();
    this.syncProfileSnapshot();
    this.emitHud();
    return true;
  }

  public continueNextWave() {
    if (!this.running) return;
    this.inShop = false;
    this.paused = false;
    this.waveState = 'ACTIVE';
    this.waveCountdown = 0;
    this.emptyWatchdogTimer = 0;
    this.wave++;
    const isHost = this.mode === 'solo' || !this.coopClient || this.coopClient.getIsHost();
    if (isHost) {
      this.spawnStreetPickups(2);
    }
    this.startWave(this.wave);
    this.requestPointerLock();
    this.emitHud();
  }

  public stopMatch() {
    this.running = false;
    this.paused = true;
    this.inShop = false;
    this.zombieMgr.clearAll();
    this.pickupMgr.clearAll();
    this.effects.clearAll();
    soundEngine.stopMusic();
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  // Remote multiplayer handlers
  public handleRemotePlayerState(state: Partial<CoopPlayerState> & { id: string }) {
    if (!this.coopClient || state.id === this.coopClient.getLocalPlayerId()) return;
    let avatar = this.remoteAvatars.get(state.id);
    if (!avatar) {
      avatar = new RemotePlayerAvatar(state.id, state.color || '#38bdf8', this.scene);
      this.remoteAvatars.set(state.id, avatar);
    }
    if (typeof state.x === 'number' && typeof state.y === 'number' && typeof state.z === 'number') {
      avatar.targetPos.set(state.x, state.y, state.z);
    }
    if (typeof state.yaw === 'number') avatar.targetYaw = state.yaw;
    if (typeof state.isDead === 'boolean') avatar.isDead = state.isDead;

    const existing = this.remotePlayerData.get(state.id) || {
      id: state.id,
      name: 'Ally',
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      weapon: 'pistol',
      health: 100,
      maxHealth: 100,
      isDead: false,
      kills: 0,
      color: '#38bdf8',
    };
    this.remotePlayerData.set(state.id, { ...existing, ...state });
  }

  public handleRemoteShoot(ev: ShootEventPayload) {
    _tmpStart.set(ev.ox, ev.oy, ev.oz);
    _tmpDir.set(ev.dx, ev.dy, ev.dz);
    _tmpEnd.copy(_tmpStart).addScaledVector(_tmpDir, 35);
    this.effects.spawnTracer(_tmpStart, _tmpEnd);
    const dist = _tmpStart.distanceTo(this.player.position);
    soundEngine.playShoot(ev.weapon, Math.max(0.1, 1 - dist / 45));
  }

  public handleZombieSync(list: SyncedZombieSnapshot[], wave: number) {
    if (!this.coopClient || this.coopClient.getIsHost()) return;
    this.wave = wave;
    const activeIds = new Set(list.map((s) => s.id));
    for (const z of this.zombieMgr.zombies) {
      if (z.active && !activeIds.has(z.id) && z.state !== 'DEAD') {
        z.active = false;
        z.group.visible = false;
      }
    }
    for (const snap of list) {
      let existing = this.zombieMgr.zombies.find((z) => z.active && z.id === snap.id);
      if (!existing && snap.state !== 'DEAD') {
        _tmpSpawnPos.set(snap.x, 0, snap.z);
        existing = this.zombieMgr.spawnZombie(
          snap.type,
          _tmpSpawnPos,
          wave,
          snap.id,
        ) ?? undefined;
      }
      if (existing) {
        existing.position.set(snap.x, 0, snap.z);
        existing.group.position.copy(existing.position);
        existing.yaw = snap.yaw;
        existing.group.rotation.y = snap.yaw;
        existing.health = snap.health;
        existing.maxHealth = snap.maxHealth;
        existing.state = snap.state;
        const hpFrac = Math.max(0, snap.health / Math.max(1, snap.maxHealth));
        existing.healthBarGroup.visible = hpFrac < 1 && hpFrac > 0;
        existing.healthBarFill.scale.x = Math.max(0.01, hpFrac);
      }
    }
  }

  public handleRemoteZombieDamage(zombieId: string, damage: number) {
    const res = this.zombieMgr.damageZombie(zombieId, damage);
    if (res?.killed) {
      _tmpSpawnPos.copy(res.position).setY(1.1);
      this.effects.spawnImpactBurst(_tmpSpawnPos, true, 8, this.settings.graphicsQuality === 'low');
      this.effects.spawnBloodPool(res.position, res.type === 'tank' ? 1.45 : 1.0);
    }
  }

  public handlePickupSync(
    pickups: Array<{ id: string; type: 'ammo' | 'health' | 'coin'; x: number; z: number; amount: number }>,
  ) {
    if (!this.coopClient || this.coopClient.getIsHost()) return;
    this.pickupMgr.clearAll();
    for (const p of pickups) {
      _tmpSpawnPos.set(p.x, 0, p.z);
      this.pickupMgr.spawn(p.type, _tmpSpawnPos, p.amount, p.id);
    }
  }

  public handlePickupClaim(pickupId: string) {
    this.pickupMgr.claim(pickupId);
  }

  private startWave(waveNum: number) {
    try {
      const baseCount = 5 + waveNum * 3 + (this.mode === 'coop' ? 3 : 0);
      const count =
        this.settings.graphicsQuality === 'low'
          ? Math.max(4, Math.round(baseCount * 0.6))
          : baseCount;
      const queue: ZombieType[] = [];
      for (let i = 0; i < count; i++) {
        if (waveNum >= 3 && i % 6 === 5) {
          queue.push('tank');
        } else if (waveNum >= 2 && i % 3 === 1) {
          queue.push('runner');
        } else {
          queue.push('walker');
        }
      }
      this.waveState = 'ACTIVE';
      this.waveCountdown = 0;
      this.emptyWatchdogTimer = 0;
      this.zombiesToSpawn = queue;
      this.zombiesTotalInWave = queue.length;
      this.spawnTimer = 0.5;
      this.waveBanner = `Wave ${waveNum}`;
      this.waveBannerTimer = 2.6;
      soundEngine.playWaveHorn();
    } catch (err) {
      this.logDebugError('StartWave', err);
    }
  }

  private spawnStreetPickups(count: number) {
    const types: Array<'ammo' | 'health' | 'coin'> = ['ammo', 'coin', 'health', 'ammo'];
    for (let i = 0; i < count; i++) {
      const pt =
        this.city.pickupSpawnPoints[Math.floor(Math.random() * this.city.pickupSpawnPoints.length)];
      _tmpSpawnPos.set(
        pt.x + (Math.random() - 0.5) * 3,
        0,
        pt.z + (Math.random() - 0.5) * 3,
      );
      const t = types[Math.floor(Math.random() * types.length)];
      const pk = this.pickupMgr.spawn(t, _tmpSpawnPos);
      if (pk && this.mode === 'coop' && this.coopClient) {
        this.broadcastActivePickups();
      }
    }
  }

  private broadcastActivePickups() {
    if (!this.coopClient || !this.coopClient.getIsHost()) return;
    const list = this.pickupMgr.items
      .filter((p) => p.active)
      .map((p) => ({
        id: p.id,
        type: p.type,
        x: Number(p.position.x.toFixed(2)),
        z: Number(p.position.z.toFixed(2)),
        amount: p.amount,
      }));
    this.coopClient.sendPickupSync(list);
  }

  private fireActiveWeapon() {
    const spec = WEAPONS[this.activeWeapon];
    const wState = this.weapons[this.activeWeapon];
    const stats = getEffectiveWeaponStats(this.activeWeapon, wState.level);

    if (this.isReloading || this.fireCooldown > 0) return;

    if (wState.mag <= 0) {
      soundEngine.playEmptyClick();
      this.fireCooldown = 0.25;
      if (wState.reserve > 0) this.triggerReload();
      return;
    }

    wState.mag--;
    this.fireCooldown = 1 / stats.fireRate;
    this.weaponRig.triggerFireRecoil(this.activeWeapon === 'shotgun' ? 0.11 : 0.055);
    this.player.addCameraShake(
      this.activeWeapon === 'shotgun' ? 0.022 : this.activeWeapon === 'pistol' ? 0.012 : 0.01,
    );
    soundEngine.playShoot(this.activeWeapon, 1);

    // Alert zombies via hearing range
    this.zombieMgr.emitGunshotNoise(this.player.position, 36);

    // Muzzle world origin for tracers
    _muzzleWorld.set(0.2, -0.15, this.activeWeapon === 'pistol' ? -0.58 : -0.82).applyMatrix4(this.camera.matrixWorld);
    _rayOrigin.copy(this.camera.position);

    const zombieMeshes = this.zombieMgr.getHitMeshes();
    this.raycastTargetBuffer.length = 0;
    for (let i = 0; i < zombieMeshes.length; i++) {
      this.raycastTargetBuffer.push(zombieMeshes[i]);
    }
    for (let i = 0; i < this.city.raycastTargets.length; i++) {
      this.raycastTargetBuffer.push(this.city.raycastTargets[i]);
    }

    const lowQuality = this.settings.graphicsQuality === 'low';
    let landedHit = false;
    for (let p = 0; p < spec.pellets; p++) {
      _rayDir.set(0, 0, -1);
      _rayDir.x += (Math.random() - 0.5) * spec.spread * 2;
      _rayDir.y += (Math.random() - 0.5) * spec.spread * 2;
      _rayDir.normalize().applyQuaternion(this.camera.quaternion);

      this.raycaster.set(_rayOrigin, _rayDir);
      this.raycaster.far = spec.range;

      const hits = this.raycaster.intersectObjects(this.raycastTargetBuffer, false);
      if (hits.length > 0) {
        const hit = hits[0];
        _hitPoint.copy(hit.point);
        this.effects.spawnTracer(_muzzleWorld, _hitPoint);

        const zId = hit.object.userData.zombieId as string | undefined;
        if (zId) {
          landedHit = true;
          this.effects.spawnImpactBurst(_hitPoint, true, 7, lowQuality);
          const result = this.zombieMgr.damageZombie(zId, stats.damage);
          if (this.mode === 'coop' && this.coopClient) {
            this.coopClient.sendZombieDamage(zId, stats.damage);
          }
          if (result?.killed) {
            this.effects.spawnBloodPool(result.position, result.type === 'tank' ? 1.45 : 1.0);
            this.onZombieKilled(result.type, result.position, result.scoreValue);
          } else {
            _hitNormal.set(0, 1, 0);
            _tmpSpawnPos.set(_hitPoint.x, 0.025, _hitPoint.z);
            this.effects.spawnSurfaceDecal(_tmpSpawnPos, _hitNormal, true);
          }
        } else {
          this.effects.spawnImpactBurst(_hitPoint, false, 4, lowQuality);
          if (hit.face) {
            _normalMatrix.getNormalMatrix(hit.object.matrixWorld);
            _hitNormal.copy(hit.face.normal).applyMatrix3(_normalMatrix).normalize();
            this.effects.spawnSurfaceDecal(_hitPoint, _hitNormal, false);
          }
        }
      } else {
        _hitPoint.copy(_rayOrigin).addScaledVector(_rayDir, spec.range * 0.7);
        this.effects.spawnTracer(_muzzleWorld, _hitPoint);
      }

      if (p === 0 && this.mode === 'coop' && this.coopClient) {
        this.coopClient.sendShoot({
          weapon: this.activeWeapon,
          ox: _muzzleWorld.x,
          oy: _muzzleWorld.y,
          oz: _muzzleWorld.z,
          dx: _rayDir.x,
          dy: _rayDir.y,
          dz: _rayDir.z,
        });
      }
    }

    if (landedHit) {
      this.hitMarkerAlpha = 1;
      soundEngine.playHitMarker();
    }

    if (wState.mag === 0 && wState.reserve > 0) {
      this.triggerReload();
    }
  }

  private onZombieKilled(type: ZombieType, pos: THREE.Vector3, scoreValue: number) {
    this.kills++;
    this.score += scoreValue;
    const coinReward = type === 'tank' ? 30 : type === 'runner' ? 14 : 10;
    this.coins += coinReward;
    this.sessionCoinsEarned += coinReward;

    if (type === 'runner') this.sessionRunnersKilled++;
    if (type === 'tank') this.sessionTanksKilled++;

    const roll = Math.random();
    if (roll < 0.36) {
      const dropType = roll < 0.14 ? 'ammo' : roll < 0.24 ? 'health' : 'coin';
      const pk = this.pickupMgr.spawn(dropType, pos);
      if (pk && this.mode === 'coop' && this.coopClient) {
        this.broadcastActivePickups();
      }
    }

    this.evaluateMissions();
  }

  private evaluateMissions() {
    for (const m of MISSIONS) {
      const runtime = this.missions.find((r) => r.id === m.id);
      if (!runtime || runtime.completed) continue;

      if (m.type === 'waves') {
        runtime.progress = Math.max(runtime.progress, this.wave);
      } else if (m.type === 'kills') {
        runtime.progress =
          m.id === 'kill_50_zombies'
            ? this.lifetimeKillsBase + this.kills
            : this.kills;
      } else if (m.type === 'supplies') {
        runtime.progress = this.lifetimeSuppliesBase + this.sessionSupplies;
      } else if (m.type === 'runners') {
        runtime.progress = this.sessionRunnersKilled;
      } else if (m.type === 'tanks') {
        runtime.progress = this.sessionTanksKilled;
      }

      if (runtime.progress >= m.target) {
        runtime.completed = true;
        runtime.progress = m.target;
        this.coins += m.rewardCoins;
        this.sessionCoinsEarned += m.rewardCoins;
        this.newlyCompletedMissions.push(m.id);
        this.missionBanner = `Mission Complete: ${m.title} (+${m.rewardCoins} Coins)`;
        this.missionBannerTimer = 3.2;
        soundEngine.playMissionComplete();
        this.syncProfileSnapshot();
      }
    }
  }

  private syncProfileSnapshot() {
    this.callbacks.onProfileDelta({
      coins: this.coins,
      kills: this.kills,
      highestWave: this.wave,
      score: this.score,
      supplies: this.sessionSupplies,
      unlockedWeapons: [...this.unlockedWeapons],
      weaponUpgrades: { ...this.weaponUpgrades },
      completedMissions: this.missions.filter((m) => m.completed).map((m) => m.id),
    });
  }

  private updateSimulation(dt: number) {
    if (!this.running || this.paused || this.inShop) return;

    try {
      if (this.fireCooldown > 0) this.fireCooldown -= dt;
      if (this.hitMarkerAlpha > 0) this.hitMarkerAlpha = Math.max(0, this.hitMarkerAlpha - dt * 5);
      if (this.damageFlashAlpha > 0) this.damageFlashAlpha = Math.max(0, this.damageFlashAlpha - dt * 2.5);
      if (this.waveBannerTimer > 0) {
        this.waveBannerTimer -= dt;
        if (this.waveBannerTimer <= 0) this.waveBanner = null;
      }
      if (this.missionBannerTimer > 0) {
        this.missionBannerTimer -= dt;
        if (this.missionBannerTimer <= 0) this.missionBanner = null;
      }

      if (this.isReloading) {
        this.reloadTimer -= dt;
        if (this.reloadTimer <= 0) {
          this.isReloading = false;
          const wState = this.weapons[this.activeWeapon];
          const stats = getEffectiveWeaponStats(this.activeWeapon, wState.level);
          const needed = stats.magSize - wState.mag;
          const take = Math.min(needed, wState.reserve);
          wState.mag += take;
          wState.reserve -= take;
        }
      }

      const forward =
        (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
        (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) +
        this.touchMove.y;
      const strafe =
        (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
        (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) +
        this.touchMove.x;

      const input: PlayerInputState = {
        forward: THREE.MathUtils.clamp(forward, -1, 1),
        strafe: THREE.MathUtils.clamp(strafe, -1, 1),
        sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint,
        jump: this.keys.has('Space') || this.jumpQueued,
        fireHeld: this.mouseFireHeld || this.touchFire,
        lookDeltaX: this.lookAccum.x,
        lookDeltaY: this.lookAccum.y,
      };
      this.lookAccum.x = 0;
      this.lookAccum.y = 0;
      this.jumpQueued = false;

      const moveRatio = this.player.update(
        dt,
        input,
        this.settings.mouseSensitivity,
        this.city.obstacles,
        this.city.arenaRadius,
        this.camera,
      );

      if (input.fireHeld) {
        const spec = WEAPONS[this.activeWeapon];
        if (spec.automatic || this.fireCooldown <= 0) {
          this.fireActiveWeapon();
          if (!spec.automatic) {
            this.mouseFireHeld = false;
          }
        }
      }

      this.weaponRig.update(
        dt,
        moveRatio,
        this.isReloading,
        this.isReloading ? 1 - this.reloadTimer / this.reloadDuration : 0,
        input.lookDeltaX,
        input.lookDeltaY,
      );

      const isHost = this.mode === 'solo' || !this.coopClient || this.coopClient.getIsHost();
      const qualityCap =
        this.settings.graphicsQuality === 'low'
          ? 12
          : this.settings.graphicsQuality === 'medium'
            ? 18
            : MAX_ALIVE_ZOMBIES;
      const maxActiveZombies = Math.min(MAX_ALIVE_ZOMBIES, qualityCap);

      // Wave spawner with peek-before-shift so queued zombies can never be dropped silently
      try {
        if (isHost && this.waveState === 'ACTIVE' && this.zombiesToSpawn.length > 0) {
          this.spawnTimer -= dt;
          if (this.spawnTimer <= 0 && this.zombieMgr.getActiveCount() < maxActiveZombies) {
            const nextType = this.zombiesToSpawn[0];
            const spawnList = this.city.zombieSpawnPoints;
            const sp =
              spawnList.length > 0
                ? spawnList[Math.floor(Math.random() * spawnList.length)]
                : { x: 0, z: 24 };
            _tmpSpawnPos.set(
              sp.x + (Math.random() - 0.5) * 3,
              0,
              sp.z + (Math.random() - 0.5) * 3,
            );
            const spawned = this.zombieMgr.spawnZombie(
              nextType,
              _tmpSpawnPos,
              this.wave,
              `z_${this.wave}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            );
            if (spawned) {
              this.zombiesToSpawn.shift();
              this.spawnTimer = Math.max(0.45, 1.35 - this.wave * 0.08);
            } else {
              this.spawnTimer = 0.25;
            }
          }
        }
      } catch (err) {
        this.logDebugError('Spawner', err);
      }

      this.zombieTargetBuffer.length = 0;
      this.zombieTargetBuffer.push({
        id: this.coopClient?.getLocalPlayerId() || 'local',
        pos: this.player.position,
        isDead: this.player.isDead,
      });
      if (this.mode === 'coop') {
        this.remoteAvatars.forEach((av, id) => {
          this.zombieTargetBuffer.push({ id, pos: av.targetPos, isDead: av.isDead });
        });
      }

      try {
        this.zombieMgr.update(dt, this.zombieTargetBuffer, this.camera.position, isHost, (targetId, dmg) => {
          const localId = this.coopClient?.getLocalPlayerId() || 'local';
          if (targetId === localId && !this.player.isDead) {
            this.player.health = Math.max(0, this.player.health - dmg);
            this.damageFlashAlpha = 0.85;
            this.player.addCameraShake(0.032);
            soundEngine.playPlayerHurt();
            if (this.player.health <= 0) {
              this.player.isDead = true;
              this.handlePlayerDeath();
            }
          }
        });
      } catch (err) {
        this.logDebugError('ZombieAI', err);
      }

      if (this.zombieMgr.getActiveCount() > 0) {
        this.groanTimer -= dt;
        if (this.groanTimer <= 0) {
          this.groanTimer = 3.5 + Math.random() * 4.5;
          soundEngine.playZombieGroan(0.85 + Math.random() * 0.35);
        }
      }

      this.remoteAvatars.forEach((av) => av.update(dt));
      this.pickupMgr.update(dt);
      this.effects.update(dt);

      // Wave completion (only when queue empty AND all zombies dead), 5s countdown, and 10s watchdog
      if (isHost) {
        const queuedCount = this.zombiesToSpawn.length;
        const aliveCount = this.zombieMgr.getActiveCount();
        if (queuedCount === 0 && aliveCount === 0) {
          this.emptyWatchdogTimer += dt;
          if (this.waveState === 'ACTIVE') {
            this.waveState = 'COUNTDOWN';
            this.waveCountdown = 5.0;
            this.waveBanner = `Wave ${this.wave} Cleared!`;
            this.waveBannerTimer = 2.6;
            this.evaluateMissions();
            this.syncProfileSnapshot();
          } else if (this.waveState === 'COUNTDOWN') {
            this.waveCountdown = Math.max(0, this.waveCountdown - dt);
            if (this.waveCountdown <= 0) {
              this.wave++;
              this.emptyWatchdogTimer = 0;
              this.spawnStreetPickups(2);
              this.startWave(this.wave);
            }
          }

          if (this.emptyWatchdogTimer >= 10.0) {
            this.logDebugError(
              'WaveWatchdog',
              `No active or queued zombies for 10s on Wave ${this.wave}. Force-starting Wave ${this.wave + 1}.`,
            );
            this.emptyWatchdogTimer = 0;
            this.wave++;
            this.spawnStreetPickups(2);
            this.startWave(this.wave);
          }
        } else {
          this.emptyWatchdogTimer = 0;
        }
      }

      if (this.mode === 'coop' && this.coopClient) {
        this.coopSyncTimer += dt;
        if (this.coopSyncTimer >= 0.065) {
          this.coopSyncTimer = 0;
          this.coopClient.sendPlayerState({
            x: Number(this.player.position.x.toFixed(2)),
            y: Number(this.player.position.y.toFixed(2)),
            z: Number(this.player.position.z.toFixed(2)),
            yaw: Number(this.player.yaw.toFixed(3)),
            weapon: this.activeWeapon,
            health: this.player.health,
            maxHealth: this.player.maxHealth,
            isDead: this.player.isDead,
            kills: this.kills,
          });
        }
        if (isHost) {
          this.zombieSyncTimer += dt;
          if (this.zombieSyncTimer >= 0.1) {
            this.zombieSyncTimer = 0;
            const snapshots: SyncedZombieSnapshot[] = this.zombieMgr.zombies
              .filter((z) => z.active)
              .map((z) => ({
                id: z.id,
                type: z.type,
                state: z.state,
                x: Number(z.position.x.toFixed(2)),
                z: Number(z.position.z.toFixed(2)),
                yaw: Number(z.yaw.toFixed(2)),
                health: z.health,
                maxHealth: z.maxHealth,
              }));
            this.coopClient.sendZombieSync(snapshots, this.wave);
          }
        }
      }
    } catch (err) {
      this.logDebugError('Simulation', err);
    }
  }

  private handlePlayerDeath() {
    this.running = false;
    this.paused = true;
    soundEngine.stopMusic();
    if (document.pointerLockElement) document.exitPointerLock();
    this.syncProfileSnapshot();
    this.callbacks.onGameOver({
      wave: this.wave,
      kills: this.kills,
      score: this.score,
      coinsEarned: this.sessionCoinsEarned,
      suppliesCollected: this.sessionSupplies,
      missionsCompleted: [...this.newlyCompletedMissions],
      mode: this.mode,
    });
  }

  private emitHud() {
    const nearest = this.pickupMgr.findNearest(this.player.position, 2.9);
    const pickupLabel =
      nearest?.type === 'ammo'
        ? 'Ammo Crate'
        : nearest?.type === 'health'
          ? 'Medkit (+35 HP)'
          : nearest?.type === 'coin'
            ? `Salvage Coins (+${nearest.amount})`
            : '';

    const radarDots: HUDState['radarDots'] = [];
    for (const z of this.zombieMgr.zombies) {
      if (!z.active || z.state === 'DEAD') continue;
      radarDots.push({
        x: z.position.x,
        z: z.position.z,
        kind: z.type === 'tank' ? 'tank' : 'zombie',
      });
    }
    for (const p of this.pickupMgr.items) {
      if (!p.active) continue;
      radarDots.push({ x: p.position.x, z: p.position.z, kind: 'pickup' });
    }
    this.remoteAvatars.forEach((av) => {
      if (!av.isDead) {
        radarDots.push({ x: av.targetPos.x, z: av.targetPos.z, kind: 'ally' });
      }
    });

    this.callbacks.onHudUpdate({
      health: Math.ceil(this.player.health),
      maxHealth: this.player.maxHealth,
      stamina: Math.round(this.player.stamina),
      maxStamina: this.player.maxStamina,
      wave: this.wave,
      waveCountdown: this.waveState === 'COUNTDOWN' ? Number(this.waveCountdown.toFixed(1)) : 0,
      zombiesRemaining: this.zombiesToSpawn.length + this.zombieMgr.getActiveCount(),
      zombiesTotalInWave: this.zombiesTotalInWave,
      kills: this.kills,
      score: this.score,
      coins: this.coins,
      activeWeapon: this.activeWeapon,
      weapons: {
        pistol: { ...this.weapons.pistol },
        shotgun: { ...this.weapons.shotgun },
        rifle: { ...this.weapons.rifle },
      },
      isReloading: this.isReloading,
      reloadProgress: this.isReloading ? 1 - this.reloadTimer / this.reloadDuration : 0,
      nearbyPickup: nearest ? { type: nearest.type, label: pickupLabel } : null,
      hitMarkerAlpha: this.hitMarkerAlpha,
      damageFlashAlpha: this.damageFlashAlpha,
      waveBanner: this.waveBanner,
      missionBanner: this.missionBanner,
      pointerLocked: this.pointerLocked,
      flashlightOn: this.flashlightOn,
      fps: this.currentFps,
      perf: this.getPerfStats(),
      debugLogs: [...this.debugLogs],
      radarDots,
      playerYaw: this.player.yaw,
      playerPos: { x: this.player.position.x, z: this.player.position.z },
      missions: this.missions.map((m) => ({ ...m })),
    });
  }

  private checkAutoQualityDowngrade(dt: number) {
    if (
      !this.running ||
      this.paused ||
      this.inShop ||
      this.contextLost ||
      this.settings.graphicsQuality === 'low'
    ) {
      this.lowFpsDuration = 0;
      return;
    }

    if (this.qualityWarmupTimer > 0) {
      this.qualityWarmupTimer -= dt;
      return;
    }

    if (this.currentFps < 30) {
      this.lowFpsDuration += dt;
      if (this.lowFpsDuration >= 3.0) {
        const nextQuality: GraphicsQuality =
          this.settings.graphicsQuality === 'high' ? 'medium' : 'low';
        const nextSettings: GameSettings = {
          ...this.settings,
          graphicsQuality: nextQuality,
        };
        this.applyQualitySettings(nextSettings);
        this.callbacks.onAutoQualityDowngrade?.(nextSettings);
        this.missionBanner = `Low FPS detected — Quality set to ${nextQuality.toUpperCase()}`;
        this.missionBannerTimer = 3.2;
      }
    } else {
      this.lowFpsDuration = Math.max(0, this.lowFpsDuration - dt * 0.5);
    }
  }

  private startLoop() {
    const afterDraw = (cb: () => void) => {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      if (!sync) {
        this.timerId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      let polls = 0;
      const poll = () => {
        if (this.disposed) return;
        polls++;
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED && polls < 40) {
          this.timerId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          this.timerId = window.setTimeout(cb, 80);
        }
      };
      this.timerId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (this.disposed) return;
      try {
        const now = performance.now();
        const dt = Math.min(0.05, (now - this.lastTime) / 1000);
        this.lastTime = now;
        this.elapsed += dt;

        this.fpsAccum += dt;
        this.fpsFrames++;
        if (this.fpsAccum >= 0.5) {
          this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
          this.fpsAccum = 0;
          this.fpsFrames = 0;
        }

        if (!this.contextLost) {
          this.checkAutoQualityDowngrade(dt);
          // Animate burning barrel fire lights & embers smoothly even in menu preview
          this.city.update(dt, this.elapsed);

          if (this.running && !this.paused && !this.inShop) {
            this.updateSimulation(dt);
            this.hudThrottle += dt;
            if (this.hudThrottle >= 0.05) {
              this.hudThrottle = 0;
              this.emitHud();
            }
          } else {
            const t = now * 0.00018;
            if (!this.running) {
              this.camera.position.set(Math.cos(t) * 26, 13, Math.sin(t) * 26);
              this.camera.lookAt(0, 2, 0);
            }
          }

          if (this.usePostProcessing && this.composer) {
            try {
              this.composer.render();
            } catch (err) {
              this.logDebugError('PostProcessRender', err);
              this.usePostProcessing = false;
              this.renderer.render(this.scene, this.camera);
            }
          } else {
            this.renderer.render(this.scene, this.camera);
          }
        }
      } catch (err) {
        this.logDebugError('GameLoop', err);
      }

      if (this.isSoftwareGl) {
        afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    this.keys.add(e.code);
    if (!this.running) return;
    if (e.code === 'KeyR') this.triggerReload();
    if (e.code === 'KeyE') this.triggerInteract();
    if (e.code === 'KeyF') this.toggleFlashlight();
    if (e.code === 'KeyB') this.openShopBetweenWaves();
    if (e.code === 'Digit1') this.switchWeapon('pistol');
    if (e.code === 'Digit2') this.switchWeapon('shotgun');
    if (e.code === 'Digit3') this.switchWeapon('rifle');
    if (e.code === 'KeyP' || (e.code === 'Escape' && !this.pointerLocked)) {
      if (!this.inShop) this.callbacks.onPauseRequested();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent) => {
    if (!this.running || this.paused || this.inShop) return;
    if (this.pointerLocked) {
      this.lookAccum.x += e.movementX;
      this.lookAccum.y += e.movementY;
    } else if (this.draggingLook) {
      this.lookAccum.x += e.clientX - this.lastDragX;
      this.lookAccum.y += e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
    }
  };

  private onMouseDown = (e: MouseEvent) => {
    if (!this.running || this.paused || this.inShop) return;
    if (e.target !== this.renderer.domElement) return;
    soundEngine.unlock();
    if (e.button === 0) {
      if (!this.pointerLocked) {
        this.requestPointerLock();
        this.draggingLook = true;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      }
      this.mouseFireHeld = true;
    }
  };

  private onMouseUp = () => {
    this.mouseFireHeld = false;
    this.draggingLook = false;
  };

  private onWheel = (e: WheelEvent) => {
    if (!this.running || this.paused || this.inShop) return;
    const unlocked = WEAPON_ORDER.filter((id) => this.weapons[id].unlocked);
    if (unlocked.length <= 1) return;
    const idx = unlocked.indexOf(this.activeWeapon);
    const nextIdx = (idx + (e.deltaY > 0 ? 1 : -1) + unlocked.length) % unlocked.length;
    this.switchWeapon(unlocked[nextIdx]);
  };

  private onPointerLockChange = () => {
    const locked = document.pointerLockElement === this.renderer.domElement;
    const wasLocked = this.pointerLocked;
    this.pointerLocked = locked;
    if (wasLocked && !locked && this.running && !this.paused && !this.inShop) {
      this.callbacks.onPauseRequested();
    }
    this.emitHud();
  };

  private onResize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
      this.bloomPass?.resolution.set(w, h);
      this.ssaoPass?.setSize(w, h);
    }
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.mouseFireHeld = false;
    this.draggingLook = false;
    if (this.running && !this.paused) {
      this.setPaused(true);
      if (!this.inShop) {
        this.callbacks.onPauseRequested();
      }
    }
    this.callbacks.onContextLostChange?.(true);
  };

  private onContextRestored = () => {
    this.contextLost = false;
    this.lastTime = performance.now();

    // Dispose stale GPU resources created under the previous GL context
    this.ssaoPass?.dispose();
    this.ssaoPass = null;
    this.bloomPass = null;
    this.composer?.dispose();
    this.composer = null;
    this.proceduralEnvTex?.dispose();
    this.proceduralEnvTex = null;
    if (this.dirLight.shadow.map) {
      this.dirLight.shadow.map.dispose();
      this.dirLight.shadow.map = null;
    }

    // Safely step down to Low on recovery if it wasn't already Low
    const recoveredSettings: GameSettings =
      this.settings.graphicsQuality !== 'low'
        ? { ...this.settings, graphicsQuality: 'low' }
        : this.settings;
    if (recoveredSettings !== this.settings) {
      this.callbacks.onAutoQualityDowngrade?.(recoveredSettings);
    }
    this.applyQualitySettings(recoveredSettings);

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m) m.needsUpdate = true;
        }
      }
    });

    this.callbacks.onContextLostChange?.(false);
    this.emitHud();
  };

  private bindEvents() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    window.addEventListener('resize', this.onResize);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.timerId);
    soundEngine.stopMusic();

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('wheel', this.onWheel);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('resize', this.onResize);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.remoteAvatars.forEach((av) => av.dispose(this.scene));
    this.remoteAvatars.clear();
    this.remotePlayerData.clear();
    this.city.dispose();
    this.weaponRig.dispose();
    this.zombieMgr.dispose();
    this.pickupMgr.dispose();
    this.effects.dispose();
    this.dirLight.shadow.map?.dispose();
    this.ssaoPass?.dispose();
    this.composer?.dispose();
    this.proceduralEnvTex?.dispose();
    this.hdriEnvTex?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
