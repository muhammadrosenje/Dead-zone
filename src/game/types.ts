export type WeaponId = 'pistol' | 'shotgun' | 'rifle';

export type ZombieType = 'walker' | 'runner' | 'tank';

export type ZombieFSMState = 'IDLE' | 'WANDER' | 'CHASE' | 'ATTACK' | 'DEAD';

export type PickupType = 'ammo' | 'health' | 'coin';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type GameMode = 'solo' | 'coop';

export type ScreenView =
  | 'menu'
  | 'lobby'
  | 'playing'
  | 'paused'
  | 'shop'
  | 'gameover'
  | 'leaderboard'
  | 'missions'
  | 'settings'
  | 'profile';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  shortName: string;
  damage: number;
  fireRate: number; // shots per second
  magSize: number;
  startReserve: number;
  maxReserve: number;
  reloadTime: number; // seconds
  spread: number; // radians
  pellets: number;
  range: number;
  automatic: boolean;
  unlockCost: number;
  upgradeBaseCost: number;
  description: string;
}

export interface WeaponRuntimeState {
  id: WeaponId;
  unlocked: boolean;
  level: number; // 0..5
  mag: number;
  reserve: number;
}

export interface GameSettings {
  graphicsQuality: GraphicsQuality;
  mouseSensitivity: number; // 0.3 .. 2.5
  soundVolume: number; // 0 .. 1
  musicVolume: number; // 0 .. 1
  touchControls: 'auto' | 'on' | 'off';
}

export interface MissionDef {
  id: string;
  title: string;
  description: string;
  type: 'waves' | 'kills' | 'supplies' | 'tanks' | 'runners';
  target: number;
  rewardCoins: number;
}

export interface MissionRuntime {
  id: string;
  progress: number;
  completed: boolean;
}

export interface PlayerProfile {
  uid: string;
  displayName: string;
  email?: string;
  isGuest: boolean;
  coins: number;
  totalKills: number;
  highestWave: number;
  bestScore: number;
  gamesPlayed: number;
  suppliesCollected: number;
  unlockedWeapons: WeaponId[];
  weaponUpgrades: Record<WeaponId, number>;
  completedMissions: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LeaderboardEntry {
  uid: string;
  displayName: string;
  highestWave: number;
  totalKills: number;
  bestScore: number;
  updatedAt?: unknown;
}

export interface DebugLogEntry {
  time: string;
  source: string;
  message: string;
}

export interface PerfStats {
  fps: number;
  memoryMB: number | null;
  geometries: number;
  textures: number;
  drawCalls: number;
  activeZombies: number;
  activeCorpses: number;
  activeDecals: number;
  activeParticles: number;
  graphicsQuality: GraphicsQuality;
}

export interface HUDState {
  health: number;
  maxHealth: number;
  stamina: number;
  maxStamina: number;
  wave: number;
  waveCountdown: number;
  zombiesRemaining: number;
  zombiesTotalInWave: number;
  kills: number;
  score: number;
  coins: number;
  activeWeapon: WeaponId;
  weapons: Record<WeaponId, WeaponRuntimeState>;
  isReloading: boolean;
  reloadProgress: number;
  nearbyPickup: { type: PickupType; label: string } | null;
  hitMarkerAlpha: number;
  damageFlashAlpha: number;
  waveBanner: string | null;
  missionBanner: string | null;
  pointerLocked: boolean;
  flashlightOn: boolean;
  fps: number;
  perf: PerfStats;
  debugLogs: DebugLogEntry[];
  radarDots: Array<{
    x: number;
    z: number;
    kind: 'zombie' | 'tank' | 'pickup' | 'ally';
  }>;
  playerYaw: number;
  playerPos: { x: number; z: number };
  missions: MissionRuntime[];
}

export interface GameOverStats {
  wave: number;
  kills: number;
  score: number;
  coinsEarned: number;
  suppliesCollected: number;
  missionsCompleted: string[];
  mode: GameMode;
}

export interface CoopPlayerState {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  weapon: WeaponId;
  health: number;
  maxHealth: number;
  isDead: boolean;
  kills: number;
  color: string;
}

export interface CoopRoomState {
  code: string;
  hostId: string;
  started: boolean;
  wave: number;
  players: CoopPlayerState[];
  transport: 'rtdb' | 'ws';
}
