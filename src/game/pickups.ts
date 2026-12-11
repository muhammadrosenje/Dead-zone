import * as THREE from 'three';
import { PickupType } from './types';

export interface PickupItem {
  id: string;
  active: boolean;
  type: PickupType;
  amount: number;
  position: THREE.Vector3;
  group: THREE.Group;
  phase: number;
}

/**
 * Pooled 3D collectible pickups (Ammo Box, Health Medkit, Salvage Coin).
 */
export class PickupManager {
  public readonly items: PickupItem[] = [];
  private readonly scene: THREE.Scene;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly ammoMat: THREE.MeshStandardMaterial;
  private readonly ammoTrimMat: THREE.MeshStandardMaterial;
  private readonly healthMat: THREE.MeshStandardMaterial;
  private readonly healthCrossMat: THREE.MeshStandardMaterial;
  private readonly coinMat: THREE.MeshStandardMaterial;

  constructor(scene: THREE.Scene, poolSize = 24) {
    this.scene = scene;

    this.ammoMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3b4d36, roughness: 0.55, metalness: 0.45 }),
    );
    this.ammoTrimMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.85 }),
    );
    this.healthMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.1 }),
    );
    this.healthCrossMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.0 }),
    );
    this.coinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xb45309,
        emissiveIntensity: 0.75,
        roughness: 0.22,
        metalness: 0.9,
      }),
    );

    const boxGeo = this.trackGeo(new THREE.BoxGeometry(0.56, 0.36, 0.4));
    const strapGeo = this.trackGeo(new THREE.BoxGeometry(0.58, 0.08, 0.14));
    const medGeo = this.trackGeo(new THREE.BoxGeometry(0.52, 0.36, 0.42));
    const crossHGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 0.08, 0.44));
    const crossVGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.24, 0.44));
    const coinGeo = this.trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.07, 16));
    coinGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < poolSize; i++) {
      const group = new THREE.Group();

      const ammoGroup = new THREE.Group();
      ammoGroup.name = 'ammo';
      ammoGroup.add(new THREE.Mesh(boxGeo, this.ammoMat));
      const strap = new THREE.Mesh(strapGeo, this.ammoTrimMat);
      strap.position.y = 0.16;
      ammoGroup.add(strap);

      const healthGroup = new THREE.Group();
      healthGroup.name = 'health';
      healthGroup.add(new THREE.Mesh(medGeo, this.healthMat));
      healthGroup.add(new THREE.Mesh(crossHGeo, this.healthCrossMat));
      healthGroup.add(new THREE.Mesh(crossVGeo, this.healthCrossMat));

      const coinGroup = new THREE.Group();
      coinGroup.name = 'coin';
      coinGroup.add(new THREE.Mesh(coinGeo, this.coinMat));

      group.add(ammoGroup, healthGroup, coinGroup);
      group.visible = false;
      this.scene.add(group);

      this.items.push({
        id: `pk_${i}`,
        active: false,
        type: 'ammo',
        amount: 1,
        position: new THREE.Vector3(),
        group,
        phase: Math.random() * Math.PI * 2,
      });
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

  public spawn(type: PickupType, pos: THREE.Vector3, amount?: number, customId?: string): PickupItem | null {
    const slot = this.items.find((p) => !p.active);
    if (!slot) return null;

    if (customId) slot.id = customId;
    slot.active = true;
    slot.type = type;
    slot.amount = amount ?? (type === 'ammo' ? 24 : type === 'health' ? 35 : 25);
    slot.position.set(pos.x, 0.45, pos.z);
    slot.group.position.copy(slot.position);
    slot.group.visible = true;

    slot.group.getObjectByName('ammo')!.visible = type === 'ammo';
    slot.group.getObjectByName('health')!.visible = type === 'health';
    slot.group.getObjectByName('coin')!.visible = type === 'coin';
    return slot;
  }

  public findNearest(playerPos: THREE.Vector3, maxDist = 2.8): PickupItem | null {
    let best: PickupItem | null = null;
    let bestDist = maxDist;
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (!item.active) continue;
      const d = Math.hypot(item.position.x - playerPos.x, item.position.z - playerPos.z);
      if (d <= bestDist) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  }

  public claim(id: string): PickupItem | null {
    const item = this.items.find((p) => p.active && p.id === id);
    if (!item) return null;
    item.active = false;
    item.group.visible = false;
    return item;
  }

  public clearAll() {
    for (let i = 0; i < this.items.length; i++) {
      this.items[i].active = false;
      this.items[i].group.visible = false;
    }
  }

  public update(dt: number) {
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (!item.active) continue;
      item.phase += dt * 2.5;
      item.group.rotation.y += dt * 1.8;
      item.group.position.y = 0.45 + Math.sin(item.phase) * 0.1;
    }
  }

  public dispose() {
    for (const item of this.items) {
      this.scene.remove(item.group);
    }
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}
