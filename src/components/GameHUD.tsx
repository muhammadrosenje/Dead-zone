import React from 'react';
import { Pause, Crosshair, Flashlight } from 'lucide-react';
import { MISSIONS } from '../game/missions';
import { CoopRoomState, HUDState, WeaponId } from '../game/types';
import { WEAPON_ORDER, WEAPONS } from '../game/weapons';

interface GameHUDProps {
  hud: HUDState;
  coopRoom: CoopRoomState | null;
  onPause: () => void;
  onSwitchWeapon: (id: WeaponId) => void;
  onInteract: () => void;
  onReload: () => void;
  onToggleFlashlight: () => void;
  onOpenShop: () => void;
  onLockPointer: () => void;
}

export const GameHUD: React.FC<GameHUDProps> = ({
  hud,
  coopRoom,
  onPause,
  onSwitchWeapon,
  onInteract,
  onReload,
  onToggleFlashlight,
  onOpenShop,
  onLockPointer,
}) => {
  const activeWeaponSpec = WEAPONS[hud.activeWeapon];
  const activeWeaponState = hud.weapons[hud.activeWeapon];
  const hpPct = Math.max(0, Math.min(100, (hud.health / hud.maxHealth) * 100));
  const stamPct = Math.max(0, Math.min(100, (hud.stamina / hud.maxStamina) * 100));

  const activeMissions = MISSIONS.filter((m) => {
    const rt = hud.missions.find((r) => r.id === m.id);
    return rt && !rt.completed;
  }).slice(0, 3);

  return (
    <div className="fixed inset-0 z-10 pointer-events-none select-none">
      {/* Damage Vignette */}
      {hud.damageFlashAlpha > 0.02 && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity duration-75"
          style={{
            opacity: hud.damageFlashAlpha,
            boxShadow: 'inset 0 0 110px 40px rgba(220, 38, 38, 0.72)',
          }}
        />
      )}

      {/* Top Left: Wave, Score, Missions, Pause */}
      <div className="fixed top-4 left-4 flex flex-col gap-2.5 max-w-xs">
        <div className="bg-[#0b0d10]/85 border border-white/10 rounded-lg px-3.5 py-2.5 flex items-center gap-4 pointer-events-auto">
          <div>
            <div className="text-[11px] font-medium text-zinc-400">Wave</div>
            <div className="font-display text-2xl font-bold text-amber-400 tabular-nums leading-tight">
              {hud.wave}
            </div>
          </div>
          <div className="h-8 w-px bg-white/10" />
          <div>
            <div className="text-[11px] font-medium text-zinc-400">Hostiles</div>
            <div className="font-mono text-lg font-bold text-zinc-100 tabular-nums leading-tight">
              {hud.zombiesRemaining}
            </div>
          </div>
          <div className="h-8 w-px bg-white/10" />
          <div>
            <div className="text-[11px] font-medium text-zinc-400">Coins</div>
            <div className="font-mono text-lg font-bold text-amber-300 tabular-nums leading-tight">
              {hud.coins}
            </div>
          </div>
          <button
            onClick={onPause}
            title="Pause Game (P)"
            className="ml-1 p-2 rounded-md bg-white/5 hover:bg-white/15 text-zinc-200 transition-colors cursor-pointer"
          >
            <Pause className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-[#0b0d10]/80 border border-white/10 rounded-lg px-3.5 py-2 text-xs text-zinc-300 flex items-center gap-3 tabular-nums">
          <span>Kills: <strong className="text-white font-mono">{hud.kills}</strong></span>
          <span aria-hidden="true">·</span>
          <span>Score: <strong className="text-white font-mono">{hud.score.toLocaleString()}</strong></span>
        </div>

        {/* Active Missions Strip */}
        {activeMissions.length > 0 && (
          <div className="hidden sm:flex flex-col gap-1.5 bg-[#0b0d10]/78 border border-white/10 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] font-semibold text-zinc-400">Active Missions</div>
            {activeMissions.map((m) => {
              const rt = hud.missions.find((r) => r.id === m.id);
              const prog = rt?.progress ?? 0;
              return (
                <div key={m.id} className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-zinc-200 truncate">{m.title}</span>
                  <span className="font-mono text-amber-400 tabular-nums shrink-0">
                    {prog}/{m.target}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Co-op Squad Status */}
        {coopRoom && (
          <div className="hidden sm:flex flex-col gap-1 bg-[#0b0d10]/80 border border-white/10 rounded-lg px-3 py-2 text-xs">
            <div className="text-[11px] text-zinc-400">
              Squad · Room <span className="font-mono text-amber-400">{coopRoom.code}</span>
            </div>
            {coopRoom.players.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3">
                <span className="text-zinc-200 truncate" style={{ color: p.color }}>
                  {p.name}
                </span>
                <span className="font-mono text-zinc-300 tabular-nums">
                  {p.isDead ? 'DOWN' : `${Math.round(p.health)} HP`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Top Right: Tactical Radar Minimap */}
      <div className="fixed top-4 right-4 flex flex-col items-end gap-2">
        <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-full bg-[#0b0d10]/85 border border-white/15 relative overflow-hidden">
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-16 h-16 rounded-full border border-white/10" />
          </div>
          <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/10" />
          <div className="absolute top-1/2 left-0 right-0 h-px bg-white/10" />
          {/* Player Center Triangle */}
          <div
            className="absolute left-1/2 top-1/2 w-2.5 h-2.5 -ml-1.25 -mt-1.25 bg-white rotate-45"
            title="You"
          />
          {hud.radarDots.map((dot, idx) => {
            const dx = dot.x - hud.playerPos.x;
            const dz = dot.z - hud.playerPos.z;
            // Rotate relative to player yaw
            const cos = Math.cos(-hud.playerYaw);
            const sin = Math.sin(-hud.playerYaw);
            const rx = dx * cos - dz * sin;
            const rz = dx * sin + dz * cos;
            const range = 36;
            const px = 50 + Math.max(-44, Math.min(44, (rx / range) * 46));
            const py = 50 + Math.max(-44, Math.min(44, (rz / range) * 46));
            const color =
              dot.kind === 'tank'
                ? 'bg-orange-400 w-2 h-2'
                : dot.kind === 'zombie'
                  ? 'bg-red-500 w-1.5 h-1.5'
                  : dot.kind === 'ally'
                    ? 'bg-sky-400 w-2 h-2'
                    : 'bg-emerald-400 w-1.5 h-1.5';
            return (
              <div
                key={idx}
                className={`absolute rounded-full -translate-x-1/2 -translate-y-1/2 ${color}`}
                style={{ left: `${px}%`, top: `${py}%` }}
              />
            );
          })}
        </div>
      </div>

      {/* Center Banners & Crosshair */}
      <div className="fixed inset-0 flex items-center justify-center pointer-events-none">
        {/* Crosshair */}
        <div className="relative flex items-center justify-center">
          <div className="w-1.5 h-1.5 rounded-full bg-white/90" />
          <div className="absolute -top-3 w-0.5 h-2 bg-white/75" />
          <div className="absolute -bottom-3 w-0.5 h-2 bg-white/75" />
          <div className="absolute -left-3 h-0.5 w-2 bg-white/75" />
          <div className="absolute -right-3 h-0.5 w-2 bg-white/75" />
          {hud.hitMarkerAlpha > 0.05 && (
            <Crosshair
              className="absolute w-7 h-7 text-red-500 rotate-45"
              style={{ opacity: hud.hitMarkerAlpha }}
            />
          )}
        </div>
      </div>

      {/* Wave, Countdown & Mission Banners */}
      {(hud.waveBanner || hud.missionBanner || hud.waveCountdown > 0) && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 pointer-events-none">
          {hud.waveBanner && (
            <div className="bg-[#0b0d10]/90 border border-amber-500/40 rounded-lg px-6 py-2.5 text-center">
              <div className="font-display text-2xl font-bold text-amber-400 tracking-wide">
                {hud.waveBanner}
              </div>
              <div className="text-xs text-zinc-300">
                {hud.waveCountdown > 0 ? 'Prepare for next assault' : 'Eliminate all hostiles'}
              </div>
            </div>
          )}
          {hud.waveCountdown > 0 && (
            <div className="pointer-events-auto bg-[#0b0d10]/92 border border-amber-400/45 rounded-lg px-4 py-2 flex items-center gap-3 text-xs text-zinc-100 shadow-lg">
              <span>
                Wave {hud.wave + 1} starting in{' '}
                <strong className="font-mono text-amber-400 tabular-nums">
                  {hud.waveCountdown.toFixed(1)}s
                </strong>
              </span>
              <button
                onClick={onOpenShop}
                className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold transition-colors cursor-pointer"
              >
                [B] Upgrade Shop
              </button>
            </div>
          )}
          {hud.missionBanner && (
            <div className="bg-[#0b0d10]/92 border border-emerald-500/40 rounded-lg px-5 py-2 text-sm font-medium text-emerald-300">
              {hud.missionBanner}
            </div>
          )}
        </div>
      )}

      {/* Pickup Prompt & Pointer Lock Hint */}
      <div className="fixed bottom-32 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
        {hud.nearbyPickup && (
          <button
            onClick={onInteract}
            className="pointer-events-auto bg-[#0b0d10]/92 border border-amber-400/50 rounded-lg px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-amber-500/20 transition-colors cursor-pointer"
          >
            Press <span className="font-mono font-bold text-amber-400">[E]</span> to collect {hud.nearbyPickup.label}
          </button>
        )}
        {!hud.pointerLocked && (
          <button
            onClick={onLockPointer}
            className="pointer-events-auto hidden md:block bg-[#0b0d10]/82 border border-white/15 rounded-lg px-3.5 py-1.5 text-xs text-zinc-300 hover:text-white transition-colors cursor-pointer"
          >
            Click 3D view to lock mouse aim · Drag or WASD to move
          </button>
        )}
      </div>

      {/* Bottom Left: Health & Stamina */}
      <div className="fixed bottom-4 left-4 w-56 sm:w-64 bg-[#0b0d10]/88 border border-white/10 rounded-lg p-3.5 space-y-2.5">
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-zinc-300 font-medium">Health</span>
            <span className="font-mono font-bold text-white tabular-nums">
              {hud.health} / {hud.maxHealth}
            </span>
          </div>
          <div className="h-2.5 bg-zinc-800 rounded-sm overflow-hidden">
            <div
              className={`h-full transition-all duration-150 ${
                hpPct > 45 ? 'bg-emerald-500' : hpPct > 25 ? 'bg-amber-500' : 'bg-red-500'
              }`}
              style={{ width: `${hpPct}%` }}
            />
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-zinc-400">Stamina</span>
            <span className="font-mono text-zinc-300 tabular-nums">{hud.stamina}%</span>
          </div>
          <div className="h-1.5 bg-zinc-800 rounded-sm overflow-hidden">
            <div
              className="h-full bg-amber-400 transition-all duration-100"
              style={{ width: `${stamPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Bottom Right: Weapons & Ammo */}
      <div className="fixed bottom-4 right-4 bg-[#0b0d10]/88 border border-white/10 rounded-lg p-3.5 min-w-[210px] pointer-events-auto">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-amber-400">{activeWeaponSpec.shortName}</div>
            <div className="text-[11px] text-zinc-400">Tier {activeWeaponState.level + 1}</div>
          </div>
          <div className="text-right">
            {hud.isReloading ? (
              <div className="text-xs font-mono font-bold text-amber-300">RELOADING</div>
            ) : (
              <div className="font-mono text-2xl font-bold text-white tabular-nums leading-none">
                {activeWeaponState.mag}
                <span className="text-sm text-zinc-400 font-normal"> / {activeWeaponState.reserve}</span>
              </div>
            )}
          </div>
        </div>

        {hud.isReloading && (
          <div className="mt-2 h-1.5 bg-zinc-800 rounded-sm overflow-hidden">
            <div
              className="h-full bg-amber-400"
              style={{ width: `${Math.round(hud.reloadProgress * 100)}%` }}
            />
          </div>
        )}

        <div className="mt-2.5 flex items-center gap-1.5">
          {WEAPON_ORDER.map((id, i) => {
            const w = hud.weapons[id];
            const active = hud.activeWeapon === id;
            return (
              <button
                key={id}
                disabled={!w.unlocked}
                onClick={() => onSwitchWeapon(id)}
                className={`flex-1 px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-amber-500 text-zinc-950 font-semibold'
                    : w.unlocked
                      ? 'bg-white/5 hover:bg-white/15 text-zinc-300'
                      : 'bg-white/[0.02] text-zinc-600 cursor-not-allowed'
                }`}
              >
                {i + 1}. {WEAPONS[id].id === 'pistol' ? 'Pistol' : WEAPONS[id].id === 'shotgun' ? 'Shotgun' : 'Rifle'}
              </button>
            );
          })}
          <button
            onClick={onReload}
            title="Reload (R)"
            className="px-2 py-1 rounded bg-white/5 hover:bg-white/15 text-[11px] font-mono text-zinc-300 cursor-pointer"
          >
            R
          </button>
          <button
            onClick={onToggleFlashlight}
            title="Toggle Flashlight (F)"
            className={`px-2 py-1 rounded text-[11px] font-mono flex items-center gap-1 transition-colors cursor-pointer ${
              hud.flashlightOn
                ? 'bg-sky-500/25 text-sky-300 border border-sky-400/40'
                : 'bg-white/5 hover:bg-white/15 text-zinc-400'
            }`}
          >
            <Flashlight className="w-3 h-3" />
            <span>F</span>
          </button>
        </div>
      </div>
    </div>
  );
};
