import React, { useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GameHUD } from './components/GameHUD';
import { LoadingOverlay } from './components/LoadingOverlay';
import {
  GameOverModal,
  LeaderboardModal,
  MainMenu,
  MissionsModal,
  MultiplayerLobby,
  PauseModal,
  ProfileModal,
  SettingsModal,
} from './components/MenuScreens';
import { TouchControls } from './components/TouchControls';
import { UpgradeShopModal } from './components/UpgradeShopModal';
import {
  loadLocalProfile,
  loadOrCreateCloudProfile,
  saveCloudProfile,
  saveLocalProfile,
  signInAsGuest,
  signInWithGoogle,
  signOutAccount,
  subscribeLeaderboard,
  subscribeToAuth,
  syncLeaderboardEntry,
} from './firebase/authAndProfile';
import { soundEngine } from './game/audio';
import { DeadZoneEngine } from './game/engine';
import { createInitialMissionRuntime } from './game/missions';
import {
  CoopRoomState,
  GameMode,
  GameOverStats,
  GameSettings,
  HUDState,
  LeaderboardEntry,
  PerfStats,
  PlayerProfile,
  ScreenView,
  WeaponId,
} from './game/types';
import { createInitialWeaponStates } from './game/weapons';
import { CoopSyncClient } from './multiplayer/realtimeSync';

const SETTINGS_KEY = 'dead_zone_settings_v2';
const LEGACY_SETTINGS_KEY = 'dead_zone_settings_v1';

function loadSavedSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GameSettings>;
      return {
        graphicsQuality: parsed.graphicsQuality ?? 'low',
        mouseSensitivity: parsed.mouseSensitivity ?? 1.0,
        soundVolume: parsed.soundVolume ?? 0.75,
        musicVolume: parsed.musicVolume ?? 0.35,
        touchControls: parsed.touchControls ?? 'auto',
      };
    }
    const legacyRaw = localStorage.getItem(LEGACY_SETTINGS_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<GameSettings>;
      const migrated: GameSettings = {
        graphicsQuality: 'low',
        mouseSensitivity: legacy.mouseSensitivity ?? 1.0,
        soundVolume: legacy.soundVolume ?? 0.75,
        musicVolume: legacy.musicVolume ?? 0.35,
        touchControls: legacy.touchControls ?? 'auto',
      };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(migrated));
      return migrated;
    }
  } catch {
    // Ignore storage error
  }
  return {
    graphicsQuality: 'low',
    mouseSensitivity: 1.0,
    soundVolume: 0.75,
    musicVolume: 0.35,
    touchControls: 'auto',
  };
}

function createInitialHud(profile: PlayerProfile): HUDState {
  return {
    health: 100,
    maxHealth: 100,
    stamina: 100,
    maxStamina: 100,
    wave: 1,
    waveCountdown: 0,
    zombiesRemaining: 0,
    zombiesTotalInWave: 0,
    kills: 0,
    score: 0,
    coins: profile.coins,
    activeWeapon: 'pistol',
    weapons: createInitialWeaponStates(profile.unlockedWeapons, profile.weaponUpgrades),
    isReloading: false,
    reloadProgress: 0,
    nearbyPickup: null,
    hitMarkerAlpha: 0,
    damageFlashAlpha: 0,
    waveBanner: null,
    missionBanner: null,
    pointerLocked: false,
    flashlightOn: true,
    fps: 60,
    perf: {
      fps: 60,
      memoryMB: null,
      geometries: 0,
      textures: 0,
      drawCalls: 0,
      activeZombies: 0,
      activeCorpses: 0,
      activeDecals: 0,
      activeParticles: 0,
      graphicsQuality: 'low',
    },
    debugLogs: [],
    radarDots: [],
    playerYaw: 0,
    playerPos: { x: 0, z: 6 },
    missions: createInitialMissionRuntime(profile.completedMissions),
  };
}

function DeadZoneApp() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<DeadZoneEngine | null>(null);
  const coopRef = useRef<CoopSyncClient | null>(null);

  const [profile, setProfile] = useState<PlayerProfile>(() => loadLocalProfile());
  const profileRef = useRef<PlayerProfile>(profile);
  profileRef.current = profile;

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const firebaseUserRef = useRef<User | null>(null);
  firebaseUserRef.current = firebaseUser;

  const [settings, setSettings] = useState<GameSettings>(() => loadSavedSettings());
  const [view, setView] = useState<ScreenView>('menu');
  const [returnToPause, setReturnToPause] = useState(false);
  const [hud, setHud] = useState<HUDState>(() => createInitialHud(profile));
  const [waveCleared, setWaveCleared] = useState(1);
  const [gameOverStats, setGameOverStats] = useState<GameOverStats | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [coopRoom, setCoopRoom] = useState<CoopRoomState | null>(null);
  const [coopError, setCoopError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [rendererError, setRendererError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [showPerfOverlay, setShowPerfOverlay] = useState(false);
  const [perfStats, setPerfStats] = useState<PerfStats>(() => createInitialHud(profile).perf);
  const [isTouchDevice, setIsTouchDevice] = useState(false);

  // Detect touch capability & global F3 performance counter toggle
  useEffect(() => {
    const checkTouch = () => {
      setIsTouchDevice('ontouchstart' in window || navigator.maxTouchPoints > 0);
    };
    checkTouch();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'F3') {
        e.preventDefault();
        setShowPerfOverlay((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Poll live FPS & GPU/JS memory telemetry while F3 overlay is enabled
  useEffect(() => {
    if (!showPerfOverlay) return;
    const sync = () => {
      if (engineRef.current) {
        setPerfStats(engineRef.current.getPerfStats());
      }
    };
    sync();
    const id = window.setInterval(sync, 250);
    return () => window.clearInterval(id);
  }, [showPerfOverlay]);

  // Auth & Leaderboard subscriptions
  useEffect(() => {
    const unsubAuth = subscribeToAuth(async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          const cloud = await loadOrCreateCloudProfile(user);
          setProfile(cloud);
          saveLocalProfile(cloud);
        } catch (err) {
          console.error(err);
        }
      }
    });

    const unsubBoard = subscribeLeaderboard(
      (entries) => setLeaderboard(entries),
      (err) => console.warn('Leaderboard subscription notice:', err.message),
    );

    return () => {
      unsubAuth();
      unsubBoard();
    };
  }, []);

  const persistProfile = useCallback((next: PlayerProfile) => {
    setProfile(next);
    profileRef.current = next;
    saveLocalProfile(next);
    void saveCloudProfile(next, firebaseUserRef.current).catch((e) => console.error(e));
    void syncLeaderboardEntry(next, firebaseUserRef.current).catch((e) => console.error(e));
  }, []);

  // Initialize Three.js Engine once inside dedicated empty mountRef container
  useEffect(() => {
    if (!mountRef.current) return;

    let engine: DeadZoneEngine | null = null;
    try {
      engine = new DeadZoneEngine(mountRef.current, settings, {
        onHudUpdate: (nextHud) => setHud(nextHud),
        onWaveComplete: (wave) => {
          setWaveCleared(wave);
          setView('shop');
        },
        onGameOver: (stats) => {
          setGameOverStats(stats);
          setView('gameover');
        },
        onPauseRequested: () => {
          engineRef.current?.setPaused(true);
          setView('paused');
        },
        onContextLostChange: (lost) => setContextLost(lost),
        onAutoQualityDowngrade: (next) => {
          setSettings(next);
          try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
          } catch {
            // Ignore storage error
          }
        },
        onProfileDelta: (delta) => {
          const cur = profileRef.current;
          const next: PlayerProfile = {
            ...cur,
            coins: delta.coins,
            totalKills: runStartTotalsRef.current.kills + delta.kills,
            highestWave: Math.max(cur.highestWave, delta.highestWave),
            bestScore: Math.max(cur.bestScore, delta.score),
            suppliesCollected: runStartTotalsRef.current.supplies + delta.supplies,
            unlockedWeapons: delta.unlockedWeapons,
            weaponUpgrades: delta.weaponUpgrades,
            completedMissions: delta.completedMissions,
          };
          persistProfile(next);
        },
      });
      engineRef.current = engine;
    } catch (err) {
      console.error('3D Renderer initialization error:', err);
      setRendererError(
        err instanceof Error ? err.message : 'Unable to initialize 3D WebGL renderer.',
      );
    }

    const coop = new CoopSyncClient({
      onRoomUpdate: (room) => {
        setCoopError(null);
        setCoopRoom(room);
      },
      onRoomError: (msg) => setCoopError(msg),
      onMatchStarted: (room) => {
        setCoopRoom(room);
        setGameOverStats(null);
        runStartTotalsRef.current = {
          kills: profileRef.current.totalKills,
          supplies: profileRef.current.suppliesCollected,
        };
        setView('playing');
        engine?.startNewMatch(profileRef.current, 'coop', room.players);
      },
      onRemotePlayerState: (p) => engine?.handleRemotePlayerState(p),
      onRemoteShoot: (ev) => engine?.handleRemoteShoot(ev),
      onZombieSync: (list, wave) => engine?.handleZombieSync(list, wave),
      onZombieDamage: (zId, dmg) => engine?.handleRemoteZombieDamage(zId, dmg),
      onPickupSync: (pickups) => engine?.handlePickupSync(pickups),
      onPickupClaim: (pId) => engine?.handlePickupClaim(pId),
    });
    coopRef.current = coop;
    engine?.setCoopClient(coop);

    return () => {
      coop.dispose();
      engine?.dispose();
      soundEngine.dispose();
      engineRef.current = null;
      coopRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track run-relative kills/supplies accurately when saving profile
  const runStartTotalsRef = useRef({ kills: 0, supplies: 0 });

  const startSoloGame = () => {
    if (!engineRef.current) return;
    runStartTotalsRef.current = {
      kills: profile.totalKills,
      supplies: profile.suppliesCollected,
    };
    const bumped: PlayerProfile = { ...profile, gamesPlayed: profile.gamesPlayed + 1 };
    persistProfile(bumped);
    setGameOverStats(null);
    setCoopRoom(null);
    setView('playing');
    engineRef.current.startNewMatch(bumped, 'solo');
  };

  // Override onProfileDelta safely using runStartTotalsRef
  useEffect(() => {
    if (!engineRef.current) return;
    // Update callback reference cleanly via wrapper method if needed; already handled via ref below
  }, []);

  const handleSettingsChange = (next: GameSettings) => {
    setSettings(next);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
    engineRef.current?.applyQualitySettings(next);
  };

  const handleGoogleLogin = async () => {
    try {
      setAuthNotice(null);
      await signInWithGoogle();
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Google sign-in failed.');
    }
  };

  const handleGuestLogin = async () => {
    try {
      setAuthNotice(null);
      const res = await signInAsGuest();
      if (res.fallbackLocal) {
        setAuthNotice(
          'Playing with a local guest profile. To sync guest saves to the cloud, enable Anonymous sign-in in Firebase Authentication console or sign in with Google.',
        );
      }
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Guest login failed.');
    }
  };

  const handleSignOut = async () => {
    await signOutAccount();
    setProfile(loadLocalProfile());
  };

  const handleUpdateDisplayName = (name: string) => {
    const next = { ...profile, displayName: name.slice(0, 40) };
    persistProfile(next);
  };

  const showTouchControls =
    view === 'playing' &&
    (settings.touchControls === 'on' || (settings.touchControls === 'auto' && isTouchDevice));

  const handlePlayAgain = () => {
    if (gameOverStats?.mode === 'coop' && coopRoom) {
      setView('lobby');
    } else {
      startSoloGame();
    }
  };

  const handleQuitToMenu = () => {
    engineRef.current?.stopMatch();
    if (coopRoom) {
      coopRef.current?.leaveRoom();
      setCoopRoom(null);
    }
    setView('menu');
  };

  const handleProfileSaveFromHud = (mode: GameMode) => {
    if (!hud) return;
    const next: PlayerProfile = {
      ...profileRef.current,
      coins: hud.coins,
      totalKills: runStartTotalsRef.current.kills + hud.kills,
      highestWave: Math.max(profileRef.current.highestWave, hud.wave),
      bestScore: Math.max(profileRef.current.bestScore, hud.score),
      completedMissions: hud.missions.filter((m) => m.completed).map((m) => m.id),
    };
    if (mode === 'solo' || mode === 'coop') {
      persistProfile(next);
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0b0d10]">
      {/* Isolated WebGL Canvas Container */}
      <div ref={mountRef} className="fixed inset-0 w-full h-full" />

      {rendererError && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-40 bg-red-950/90 border border-red-500/40 rounded-lg px-4 py-2.5 text-xs text-red-100 flex items-center gap-3">
          <span>3D Graphics Notice: {rendererError}</span>
          <button
            onClick={() => window.location.reload()}
            className="px-2.5 py-1 rounded bg-red-500 text-white font-semibold cursor-pointer"
          >
            Reload
          </button>
        </div>
      )}

      {contextLost && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-40 bg-amber-950/95 border border-amber-500/45 rounded-lg px-4 py-2.5 text-xs text-amber-100 shadow-xl">
          Graphics context interrupted — game paused while WebGL recovers...
        </div>
      )}

      {/* Compact F3 FPS, Memory & Debug Panel */}
      {showPerfOverlay && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-1.5 max-w-xl w-[92vw] sm:w-auto">
          <div className="pointer-events-none bg-[#090b0f]/92 border border-emerald-500/35 rounded-md px-3 py-1.5 font-mono text-[11px] text-zinc-200 flex items-center gap-3 shadow-lg tabular-nums">
            <span className={perfStats.fps < 30 ? 'text-red-400 font-bold' : 'text-emerald-400 font-bold'}>
              {perfStats.fps} FPS
            </span>
            <span className="text-zinc-500">|</span>
            <span>
              MEM:{' '}
              <strong className="text-zinc-100">
                {perfStats.memoryMB !== null ? `${perfStats.memoryMB} MB` : 'N/A'}
              </strong>
            </span>
            <span className="text-zinc-500 hidden sm:inline">|</span>
            <span className="hidden sm:inline">
              GEO:{perfStats.geometries} TEX:{perfStats.textures} DC:{perfStats.drawCalls}
            </span>
            <span className="text-zinc-500 hidden md:inline">|</span>
            <span className="hidden md:inline">
              Z:{perfStats.activeZombies}/25 ({perfStats.activeCorpses} dead) · DEC:{perfStats.activeDecals}/50 · {perfStats.graphicsQuality.toUpperCase()}
            </span>
          </div>

          <div className="w-full bg-[#090b0f]/92 border border-white/15 rounded-md px-3 py-2 font-mono text-[11px] text-zinc-300 shadow-lg">
            <div className="flex items-center justify-between gap-4 mb-1">
              <span className="text-zinc-400 font-semibold">
                Debug Log ({hud.debugLogs.length})
              </span>
              {hud.debugLogs.length > 0 && (
                <button
                  onClick={() => engineRef.current?.clearDebugLogs()}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            {hud.debugLogs.length === 0 ? (
              <div className="text-emerald-400/90">No runtime errors or watchdog alerts.</div>
            ) : (
              <div className="max-h-28 overflow-y-auto space-y-0.5 text-[10px]">
                {hud.debugLogs.slice(-6).map((entry, idx) => (
                  <div key={idx} className="text-amber-300 break-words">
                    <span className="text-zinc-500">[{entry.time}]</span>{' '}
                    <span className="text-red-400 font-semibold">{entry.source}:</span> {entry.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {!showPerfOverlay && hud.debugLogs.length > 0 && (
        <button
          onClick={() => setShowPerfOverlay(true)}
          className="fixed top-3 left-1/2 -translate-x-1/2 z-40 bg-red-950/90 border border-red-500/45 rounded-md px-3 py-1 font-mono text-[11px] text-red-200 hover:bg-red-900/90 cursor-pointer shadow-lg"
        >
          Debug Alerts ({hud.debugLogs.length}) · Press F3
        </button>
      )}

      {/* Asset Loading Screen */}
      {!rendererError && <LoadingOverlay />}

      {/* Main Menu */}
      {view === 'menu' && (
        <MainMenu
          profile={profile}
          firebaseUser={firebaseUser}
          onNavigate={(nextView) => {
            soundEngine.unlock();
            setReturnToPause(false);
            setView(nextView);
          }}
          onPlaySolo={startSoloGame}
        />
      )}

      {/* Active Gameplay HUD & Touch Controls */}
      {(view === 'playing' || view === 'paused' || view === 'shop') && (
        <GameHUD
          hud={hud}
          coopRoom={coopRoom}
          onPause={() => {
            engineRef.current?.setPaused(true);
            setView('paused');
          }}
          onSwitchWeapon={(id: WeaponId) => engineRef.current?.switchWeapon(id)}
          onInteract={() => engineRef.current?.triggerInteract()}
          onReload={() => engineRef.current?.triggerReload()}
          onToggleFlashlight={() => engineRef.current?.toggleFlashlight()}
          onOpenShop={() => engineRef.current?.openShopBetweenWaves()}
          onLockPointer={() => engineRef.current?.requestPointerLock()}
        />
      )}

      <TouchControls
        visible={showTouchControls}
        onMoveInput={(x, y, s, f) => engineRef.current?.setTouchInput(x, y, s, f)}
        onLookDelta={(dx, dy) => engineRef.current?.addTouchLookDelta(dx, dy)}
        onReload={() => engineRef.current?.triggerReload()}
        onJump={() => engineRef.current?.triggerJump()}
        onInteract={() => engineRef.current?.triggerInteract()}
        hasNearbyPickup={Boolean(hud.nearbyPickup)}
      />

      {/* Between-Wave Upgrade Shop */}
      {view === 'shop' && (
        <UpgradeShopModal
          waveCleared={waveCleared}
          hud={hud}
          onUnlockWeapon={(id) => engineRef.current?.unlockOrBuyWeapon(id)}
          onUpgradeWeapon={(id) => engineRef.current?.upgradeWeapon(id)}
          onBuySupply={(kind) => engineRef.current?.buySupplyPack(kind)}
          onNextWave={() => {
            handleProfileSaveFromHud(coopRoom ? 'coop' : 'solo');
            setView('playing');
            engineRef.current?.continueNextWave();
          }}
        />
      )}

      {/* Pause Menu */}
      {view === 'paused' && (
        <PauseModal
          onResume={() => {
            setView('playing');
            engineRef.current?.setPaused(false);
          }}
          onSettings={() => {
            setReturnToPause(true);
            setView('settings');
          }}
          onQuit={handleQuitToMenu}
        />
      )}

      {/* Game Over */}
      {view === 'gameover' && gameOverStats && (
        <GameOverModal
          stats={gameOverStats}
          onPlayAgain={handlePlayAgain}
          onMainMenu={handleQuitToMenu}
        />
      )}

      {/* Multiplayer Lobby */}
      {view === 'lobby' && (
        <MultiplayerLobby
          room={coopRoom}
          localPlayerId={coopRef.current?.getLocalPlayerId() || profile.uid}
          error={coopError}
          onCreateRoom={() => void coopRef.current?.createRoom(profile.uid, profile.displayName)}
          onJoinRoom={(code) => void coopRef.current?.joinRoom(code, profile.uid, profile.displayName)}
          onStartMatch={() => {
            runStartTotalsRef.current = {
              kills: profile.totalKills,
              supplies: profile.suppliesCollected,
            };
            coopRef.current?.startMatch();
          }}
          onLeaveRoom={() => {
            coopRef.current?.leaveRoom();
            setCoopRoom(null);
          }}
          onBack={() => setView('menu')}
        />
      )}

      {/* Global Leaderboard */}
      {view === 'leaderboard' && (
        <LeaderboardModal
          entries={leaderboard}
          currentUid={profile.uid}
          onBack={() => setView('menu')}
        />
      )}

      {/* Missions Board */}
      {view === 'missions' && (
        <MissionsModal profile={profile} onBack={() => setView('menu')} />
      )}

      {/* Settings */}
      {view === 'settings' && (
        <SettingsModal
          settings={settings}
          onChange={handleSettingsChange}
          onBack={() => setView(returnToPause ? 'paused' : 'menu')}
        />
      )}

      {/* Profile / Auth */}
      {view === 'profile' && (
        <ProfileModal
          profile={profile}
          firebaseUser={firebaseUser}
          authNotice={authNotice}
          onGoogleLogin={handleGoogleLogin}
          onGuestLogin={handleGuestLogin}
          onSignOut={handleSignOut}
          onUpdateDisplayName={handleUpdateDisplayName}
          onBack={() => setView('menu')}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <DeadZoneApp />
    </ErrorBoundary>
  );
}
