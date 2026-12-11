import { MissionDef, MissionRuntime } from './types';

export const MISSIONS: MissionDef[] = [
  {
    id: 'survive_3_waves',
    title: 'Hold the Perimeter',
    description: 'Survive 3 waves in a single deployment.',
    type: 'waves',
    target: 3,
    rewardCoins: 100,
  },
  {
    id: 'survive_5_waves',
    title: 'Dead Zone Veteran',
    description: 'Survive 5 waves in a single deployment.',
    type: 'waves',
    target: 5,
    rewardCoins: 250,
  },
  {
    id: 'kill_15_zombies',
    title: 'First Clearance',
    description: 'Eliminate 15 infected in a single deployment.',
    type: 'kills',
    target: 15,
    rewardCoins: 80,
  },
  {
    id: 'kill_50_zombies',
    title: 'Purge Protocol',
    description: 'Eliminate 50 infected across your lifetime runs.',
    type: 'kills',
    target: 50,
    rewardCoins: 220,
  },
  {
    id: 'collect_10_supplies',
    title: 'Field Scavenger',
    description: 'Collect 10 ammo, medkit, or coin supply drops.',
    type: 'supplies',
    target: 10,
    rewardCoins: 120,
  },
  {
    id: 'kill_20_runners',
    title: 'Reflex Shooter',
    description: 'Eliminate 20 fast Runner infected.',
    type: 'runners',
    target: 20,
    rewardCoins: 150,
  },
  {
    id: 'kill_5_tanks',
    title: 'Armor Breaker',
    description: 'Take down 5 armored Tank infected.',
    type: 'tanks',
    target: 5,
    rewardCoins: 200,
  },
];

export function createInitialMissionRuntime(completedIds: string[]): MissionRuntime[] {
  return MISSIONS.map((m) => ({
    id: m.id,
    progress: completedIds.includes(m.id) ? m.target : 0,
    completed: completedIds.includes(m.id),
  }));
}
