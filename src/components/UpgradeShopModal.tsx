import React from 'react';
import { ArrowRight, Heart, Package, ShieldAlert, Wrench } from 'lucide-react';
import { HUDState, WeaponId } from '../game/types';
import { getEffectiveWeaponStats, getUpgradeCost, WEAPON_ORDER, WEAPONS } from '../game/weapons';

interface UpgradeShopModalProps {
  waveCleared: number;
  hud: HUDState;
  onUnlockWeapon: (id: WeaponId) => void;
  onUpgradeWeapon: (id: WeaponId) => void;
  onBuySupply: (kind: 'medkit' | 'ammo') => void;
  onNextWave: () => void;
}

export const UpgradeShopModal: React.FC<UpgradeShopModalProps> = ({
  waveCleared,
  hud,
  onUnlockWeapon,
  onUpgradeWeapon,
  onBuySupply,
  onNextWave,
}) => {
  return (
    <div className="fixed inset-0 z-30 bg-[#0b0d10]/85 flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-4xl bg-[#12161e] border border-white/15 rounded-xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <div className="text-xs font-medium text-emerald-400">
              Wave {waveCleared} Cleared
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              Armory & Supply Depot
            </h2>
          </div>
          <div className="flex items-center gap-6">
            <div className="text-right">
              <div className="text-xs text-zinc-400">Available Coins</div>
              <div className="font-mono text-2xl font-bold text-amber-400 tabular-nums">
                {hud.coins}
              </div>
            </div>
            <button
              onClick={onNextWave}
              className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm rounded-lg flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>Start Wave {waveCleared + 1}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Weapons Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {WEAPON_ORDER.map((id) => {
            const spec = WEAPONS[id];
            const state = hud.weapons[id];
            const currentStats = getEffectiveWeaponStats(id, state.level);
            const nextStats = state.level < 5 ? getEffectiveWeaponStats(id, state.level + 1) : null;
            const upgCost = getUpgradeCost(id, state.level);

            return (
              <div
                key={id}
                className="bg-[#181d27] border border-white/10 rounded-lg p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-bold text-white">{spec.name}</h3>
                    <span className="font-mono text-xs text-amber-400 tabular-nums">
                      {state.unlocked ? `Tier ${state.level + 1}/6` : 'Locked'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{spec.description}</p>

                  <div className="pt-2 space-y-1 text-xs border-t border-white/10 tabular-nums">
                    <div className="flex justify-between text-zinc-300">
                      <span>Damage</span>
                      <span className="font-mono">
                        {currentStats.damage}
                        {spec.pellets > 1 ? ` × ${spec.pellets}` : ''}
                        {nextStats && state.unlocked ? (
                          <span className="text-emerald-400"> → {nextStats.damage}</span>
                        ) : null}
                      </span>
                    </div>
                    <div className="flex justify-between text-zinc-300">
                      <span>Magazine</span>
                      <span className="font-mono">
                        {currentStats.magSize}
                        {nextStats && state.unlocked ? (
                          <span className="text-emerald-400"> → {nextStats.magSize}</span>
                        ) : null}
                      </span>
                    </div>
                    <div className="flex justify-between text-zinc-300">
                      <span>Reload Time</span>
                      <span className="font-mono">
                        {currentStats.reloadTime}s
                        {nextStats && state.unlocked ? (
                          <span className="text-emerald-400"> → {nextStats.reloadTime}s</span>
                        ) : null}
                      </span>
                    </div>
                  </div>
                </div>

                {!state.unlocked ? (
                  <button
                    disabled={hud.coins < spec.unlockCost}
                    onClick={() => onUnlockWeapon(id)}
                    className={`w-full py-2.5 px-4 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                      hud.coins >= spec.unlockCost
                        ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                        : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                    }`}
                  >
                    Unlock · {spec.unlockCost} Coins
                  </button>
                ) : state.level >= 5 ? (
                  <div className="w-full py-2 text-center text-xs font-mono font-semibold text-emerald-400 border border-emerald-500/30 rounded-lg">
                    Max Upgrade Reached
                  </div>
                ) : (
                  <button
                    disabled={hud.coins < upgCost}
                    onClick={() => onUpgradeWeapon(id)}
                    className={`w-full py-2.5 px-4 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                      hud.coins >= upgCost
                        ? 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                        : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Upgrade · {upgCost} Coins</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Emergency Field Supplies */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/10">
          <button
            disabled={hud.coins < 40 || hud.health >= hud.maxHealth}
            onClick={() => onBuySupply('medkit')}
            className={`p-3.5 rounded-lg border flex items-center justify-between gap-3 transition-colors cursor-pointer ${
              hud.coins >= 40 && hud.health < hud.maxHealth
                ? 'bg-[#181d27] hover:bg-[#1f2633] border-white/15 text-white'
                : 'bg-[#141820] border-white/5 text-zinc-500 cursor-not-allowed'
            }`}
          >
            <div className="flex items-center gap-3 text-left">
              <Heart className="w-5 h-5 text-red-400 shrink-0" />
              <div>
                <div className="text-sm font-semibold">Emergency Medkit</div>
                <div className="text-xs text-zinc-400">
                  Restore Health ({hud.health}/{hud.maxHealth})
                </div>
              </div>
            </div>
            <span className="font-mono text-sm font-bold text-amber-400 whitespace-nowrap">40 Coins</span>
          </button>

          <button
            disabled={hud.coins < 35}
            onClick={() => onBuySupply('ammo')}
            className={`p-3.5 rounded-lg border flex items-center justify-between gap-3 transition-colors cursor-pointer ${
              hud.coins >= 35
                ? 'bg-[#181d27] hover:bg-[#1f2633] border-white/15 text-white'
                : 'bg-[#141820] border-white/5 text-zinc-500 cursor-not-allowed'
            }`}
          >
            <div className="flex items-center gap-3 text-left">
              <Package className="w-5 h-5 text-amber-400 shrink-0" />
              <div>
                <div className="text-sm font-semibold">Full Munitions Resupply</div>
                <div className="text-xs text-zinc-400">Refill all unlocked weapon reserves</div>
              </div>
            </div>
            <span className="font-mono text-sm font-bold text-amber-400 whitespace-nowrap">35 Coins</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          <span>Wave {waveCleared + 1} deploys faster and tougher infected. Prepare your loadout.</span>
        </div>
      </div>
    </div>
  );
};
