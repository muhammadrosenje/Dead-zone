import { WeaponId, WeaponRuntimeState, WeaponSpec } from './types';

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  pistol: {
    id: 'pistol',
    name: 'M9 Tactical Pistol',
    shortName: 'M9 PISTOL',
    damage: 32,
    fireRate: 4.8,
    magSize: 12,
    startReserve: 72,
    maxReserve: 120,
    reloadTime: 1.05,
    spread: 0.012,
    pellets: 1,
    range: 75,
    automatic: false,
    unlockCost: 0,
    upgradeBaseCost: 75,
    description: 'Accurate semi-auto sidearm with crisp handling and fast reloads.',
  },
  shotgun: {
    id: 'shotgun',
    name: 'M870 Combat Shotgun',
    shortName: 'M870 SHOTGUN',
    damage: 21,
    fireRate: 1.25,
    magSize: 6,
    startReserve: 30,
    maxReserve: 60,
    reloadTime: 1.75,
    spread: 0.075,
    pellets: 7,
    range: 34,
    automatic: false,
    unlockCost: 120,
    upgradeBaseCost: 110,
    description: '7-pellet close-quarters scattergun that stops Tanks and Runners cold.',
  },
  rifle: {
    id: 'rifle',
    name: 'MK18 Assault Rifle',
    shortName: 'MK18 RIFLE',
    damage: 26,
    fireRate: 9.2,
    magSize: 30,
    startReserve: 120,
    maxReserve: 240,
    reloadTime: 1.45,
    spread: 0.022,
    pellets: 1,
    range: 95,
    automatic: true,
    unlockCost: 220,
    upgradeBaseCost: 140,
    description: 'Full-auto carbine built for sustained crowd control at medium range.',
  },
};

export const WEAPON_ORDER: WeaponId[] = ['pistol', 'shotgun', 'rifle'];

export function getEffectiveWeaponStats(id: WeaponId, level: number) {
  const base = WEAPONS[id];
  const dmgMultiplier = 1 + level * 0.16;
  const magBonus = Math.round(base.magSize * level * 0.18);
  const reloadReduction = Math.pow(0.91, level);
  return {
    damage: Math.round(base.damage * dmgMultiplier),
    magSize: base.magSize + magBonus,
    maxReserve: Math.round(base.maxReserve * (1 + level * 0.15)),
    reloadTime: Math.max(0.55, Number((base.reloadTime * reloadReduction).toFixed(2))),
    fireRate: base.fireRate * (1 + level * 0.04),
  };
}

export function getUpgradeCost(id: WeaponId, currentLevel: number): number {
  const base = WEAPONS[id].upgradeBaseCost;
  return Math.round(base * Math.pow(1.45, currentLevel));
}

export function createInitialWeaponStates(
  unlockedWeapons: WeaponId[],
  weaponUpgrades: Record<WeaponId, number>,
): Record<WeaponId, WeaponRuntimeState> {
  const result = {} as Record<WeaponId, WeaponRuntimeState>;
  for (const id of WEAPON_ORDER) {
    const level = weaponUpgrades[id] ?? 0;
    const stats = getEffectiveWeaponStats(id, level);
    const unlocked = id === 'pistol' || unlockedWeapons.includes(id);
    result[id] = {
      id,
      unlocked,
      level,
      mag: stats.magSize,
      reserve: WEAPONS[id].startReserve,
    };
  }
  return result;
}
