import * as THREE from 'three';

export const MAX_DECALS = 50;
export const MAX_PARTICLES_PER_EFFECT = 8;

interface BulletSlot {
  active: boolean;
  life: number;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
}

interface TracerSlot {
  active: boolean;
  life: number;
  maxLife: number;
  line: THREE.Line;
  material: THREE.LineBasicMaterial;
}

interface SparkSlot {
  active: boolean;
  life: number;
  maxLife: number;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  material: THREE.MeshBasicMaterial;
}

interface DustSlot {
  active: boolean;
  life: number;
  maxLife: number;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  startScale: number;
  material: THREE.MeshBasicMaterial;
}

interface DecalSlot {
  active: boolean;
  seq: number;
  life: number;
  maxLife: number;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
}

const _bulletDir = new THREE.Vector3();
const _bulletTargetQuat = new THREE.Quaternion();
const _upAxis = new THREE.Vector3(0, 0, 1);
const _lookTarget = new THREE.Vector3();

/**
 * Fully object-pooled combat effects:
 * - Pooled 3D bullet projectiles (32 slots)
 * - Pooled tracer lines (24 slots)
 * - Pooled impact sparks / blood droplets (64 slots, capped per burst)
 * - Pooled dust puffs (24 slots, capped per burst)
 * - Pooled ground blood pools & surface decals (hard-capped at 50, recycling oldest)
 */
export class EffectsPool {
  private readonly scene: THREE.Scene;
  private readonly bullets: BulletSlot[] = [];
  private readonly tracers: TracerSlot[] = [];
  private readonly sparks: SparkSlot[] = [];
  private readonly dustPuffs: DustSlot[] = [];
  private readonly decals: DecalSlot[] = [];

  private readonly bulletGeo: THREE.BufferGeometry;
  private readonly bulletMat: THREE.MeshBasicMaterial;
  private readonly sparkGeo: THREE.BufferGeometry;
  private readonly dustGeo: THREE.BufferGeometry;
  private readonly decalGeo: THREE.BufferGeometry;

  private decalSeq = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.bulletGeo = new THREE.BoxGeometry(0.032, 0.032, 0.38);
    this.bulletMat = new THREE.MeshBasicMaterial({ color: 0xffe49c });
    this.sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.12);
    this.dustGeo = new THREE.DodecahedronGeometry(0.18, 0);
    this.decalGeo = new THREE.CircleGeometry(0.46, 12);

    // 1. Pooled visible bullet projectiles (shared geo & material)
    for (let i = 0; i < 32; i++) {
      const mesh = new THREE.Mesh(this.bulletGeo, this.bulletMat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.bullets.push({
        active: false,
        life: 0,
        mesh,
        vel: new THREE.Vector3(),
      });
    }

    // 2. Pooled tracer lines
    for (let i = 0; i < 24; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(0, 0, -1),
      ]);
      const mat = new THREE.LineBasicMaterial({
        color: 0xffd27d,
        transparent: true,
        opacity: 0.85,
      });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      this.scene.add(line);
      this.tracers.push({ active: false, life: 0, maxLife: 0.065, line, material: mat });
    }

    // 3. Pooled sparks / blood droplets
    for (let i = 0; i < 64; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 1 });
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.sparks.push({
        active: false,
        life: 0,
        maxLife: 0.35,
        mesh,
        vel: new THREE.Vector3(),
        material: mat,
      });
    }

    // 4. Pooled concrete/dirt dust clouds
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x9ca3af,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.dustGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.dustPuffs.push({
        active: false,
        life: 0,
        maxLife: 0.45,
        mesh,
        vel: new THREE.Vector3(),
        startScale: 0.6,
        material: mat,
      });
    }

    // 5. Pooled decals & ground blood splats (strict cap: 50, recycles oldest)
    for (let i = 0; i < MAX_DECALS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x5c0a0a,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      const mesh = new THREE.Mesh(this.decalGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.decals.push({
        active: false,
        seq: 0,
        life: 0,
        maxLife: 12.0,
        mesh,
        material: mat,
      });
    }
  }

  public spawnBullet(start: THREE.Vector3, end: THREE.Vector3) {
    let slot: BulletSlot | undefined;
    for (let i = 0; i < this.bullets.length; i++) {
      if (!this.bullets[i].active) {
        slot = this.bullets[i];
        break;
      }
    }
    if (!slot) {
      slot = this.bullets[0];
    }
    _bulletDir.subVectors(end, start);
    const dist = _bulletDir.length();
    if (dist < 0.05) return;
    _bulletDir.multiplyScalar(1 / dist);

    const speed = 135;
    slot.active = true;
    slot.life = Math.min(0.45, dist / speed);
    slot.mesh.position.copy(start);
    _bulletTargetQuat.setFromUnitVectors(_upAxis, _bulletDir);
    slot.mesh.quaternion.copy(_bulletTargetQuat);
    slot.vel.copy(_bulletDir).multiplyScalar(speed);
    slot.mesh.visible = true;
  }

  public spawnTracer(start: THREE.Vector3, end: THREE.Vector3) {
    let slot: TracerSlot | undefined;
    for (let i = 0; i < this.tracers.length; i++) {
      if (!this.tracers[i].active) {
        slot = this.tracers[i];
        break;
      }
    }
    if (!slot) return;

    const posAttr = slot.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, start.x, start.y, start.z);
    posAttr.setXYZ(1, end.x, end.y, end.z);
    posAttr.needsUpdate = true;
    slot.active = true;
    slot.life = 0.06;
    slot.maxLife = 0.06;
    slot.material.opacity = 0.85;
    slot.line.visible = true;

    this.spawnBullet(start, end);
  }

  public spawnImpactBurst(point: THREE.Vector3, isBlood: boolean, count = 6, lowQuality = false) {
    const cap = Math.min(lowQuality ? 4 : MAX_PARTICLES_PER_EFFECT, count);
    let spawned = 0;
    for (let i = 0; i < this.sparks.length && spawned < cap; i++) {
      const s = this.sparks[i];
      if (s.active) continue;
      s.active = true;
      s.life = isBlood ? 0.3 + Math.random() * 0.14 : 0.18 + Math.random() * 0.1;
      s.maxLife = s.life;
      s.mesh.position.copy(point);
      s.mesh.scale.setScalar(isBlood ? 1.05 + Math.random() * 0.45 : 0.72);
      s.material.color.setHex(isBlood ? (Math.random() < 0.5 ? 0x991b1b : 0xdc2626) : 0xfcd34d);
      s.material.opacity = 1;
      const spread = isBlood ? 3.8 : 5.4;
      s.vel.set(
        (Math.random() - 0.5) * spread,
        (isBlood ? 1.2 : 1.8) + Math.random() * 2.6,
        (Math.random() - 0.5) * spread,
      );
      s.mesh.visible = true;
      spawned++;
    }

    if (!isBlood) {
      const puffCap = lowQuality ? 1 : 2;
      let puffs = 0;
      for (let i = 0; i < this.dustPuffs.length && puffs < puffCap; i++) {
        const d = this.dustPuffs[i];
        if (d.active) continue;
        d.active = true;
        d.life = 0.36 + Math.random() * 0.16;
        d.maxLife = d.life;
        d.startScale = 0.45 + Math.random() * 0.28;
        d.mesh.position.copy(point);
        d.mesh.scale.setScalar(d.startScale);
        d.material.color.setHex(0x949ba6);
        d.material.opacity = 0.45;
        d.vel.set((Math.random() - 0.5) * 1.1, 0.7 + Math.random() * 0.8, (Math.random() - 0.5) * 1.1);
        d.mesh.visible = true;
        puffs++;
      }
    }
  }

  private allocateDecalSlot(): DecalSlot {
    for (let i = 0; i < this.decals.length; i++) {
      if (!this.decals[i].active) return this.decals[i];
    }
    // Pool is full (50 active) -> evict and reuse the oldest decal deterministically
    let oldest = this.decals[0];
    for (let i = 1; i < this.decals.length; i++) {
      if (this.decals[i].seq < oldest.seq) {
        oldest = this.decals[i];
      }
    }
    return oldest;
  }

  public spawnBloodPool(pos: THREE.Vector3, scale = 1.0) {
    const slot = this.allocateDecalSlot();
    this.decalSeq++;
    slot.active = true;
    slot.seq = this.decalSeq;
    slot.life = 14.0;
    slot.maxLife = 14.0;
    slot.mesh.position.set(pos.x, 0.028, pos.z);
    slot.mesh.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
    slot.mesh.scale.setScalar(scale * (0.85 + Math.random() * 0.45));
    slot.material.color.setHex(0x5c0a0a);
    slot.material.opacity = 0.78;
    slot.mesh.visible = true;
  }

  public spawnSurfaceDecal(point: THREE.Vector3, normal: THREE.Vector3, isBlood: boolean) {
    const slot = this.allocateDecalSlot();
    this.decalSeq++;
    slot.active = true;
    slot.seq = this.decalSeq;
    slot.life = isBlood ? 12.0 : 10.0;
    slot.maxLife = slot.life;
    slot.mesh.position.copy(point).addScaledVector(normal, 0.02);
    _lookTarget.copy(slot.mesh.position).add(normal);
    slot.mesh.lookAt(_lookTarget);
    slot.mesh.rotateZ(Math.random() * Math.PI * 2);
    slot.mesh.scale.setScalar(isBlood ? 0.42 + Math.random() * 0.25 : 0.14 + Math.random() * 0.08);
    slot.material.color.setHex(isBlood ? 0x6b0f12 : 0x181a1e);
    slot.material.opacity = isBlood ? 0.72 : 0.82;
    slot.mesh.visible = true;
  }

  public getActiveDecalCount(): number {
    let n = 0;
    for (let i = 0; i < this.decals.length; i++) {
      if (this.decals[i].active) n++;
    }
    return n;
  }

  public getActiveParticleCount(): number {
    let n = 0;
    for (let i = 0; i < this.sparks.length; i++) {
      if (this.sparks[i].active) n++;
    }
    for (let i = 0; i < this.dustPuffs.length; i++) {
      if (this.dustPuffs[i].active) n++;
    }
    for (let i = 0; i < this.bullets.length; i++) {
      if (this.bullets[i].active) n++;
    }
    return n;
  }

  public clearAll() {
    for (let i = 0; i < this.bullets.length; i++) {
      this.bullets[i].active = false;
      this.bullets[i].mesh.visible = false;
    }
    for (let i = 0; i < this.tracers.length; i++) {
      this.tracers[i].active = false;
      this.tracers[i].line.visible = false;
    }
    for (let i = 0; i < this.sparks.length; i++) {
      this.sparks[i].active = false;
      this.sparks[i].mesh.visible = false;
    }
    for (let i = 0; i < this.dustPuffs.length; i++) {
      this.dustPuffs[i].active = false;
      this.dustPuffs[i].mesh.visible = false;
    }
    for (let i = 0; i < this.decals.length; i++) {
      this.decals[i].active = false;
      this.decals[i].mesh.visible = false;
    }
  }

  public update(dt: number) {
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.active = false;
        b.mesh.visible = false;
      } else {
        b.mesh.position.addScaledVector(b.vel, dt);
      }
    }

    for (let i = 0; i < this.tracers.length; i++) {
      const t = this.tracers[i];
      if (!t.active) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.active = false;
        t.line.visible = false;
      } else {
        t.material.opacity = t.life / t.maxLife;
      }
    }

    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.mesh.visible = false;
      } else {
        s.vel.y -= 13.5 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += dt * 12;
        s.mesh.rotation.y += dt * 9;
        s.material.opacity = s.life / s.maxLife;
      }
    }

    for (let i = 0; i < this.dustPuffs.length; i++) {
      const d = this.dustPuffs[i];
      if (!d.active) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.active = false;
        d.mesh.visible = false;
      } else {
        const progress = 1 - d.life / d.maxLife;
        d.mesh.position.addScaledVector(d.vel, dt);
        d.mesh.scale.setScalar(d.startScale + progress * 1.45);
        d.material.opacity = 0.45 * (1 - progress);
      }
    }

    for (let i = 0; i < this.decals.length; i++) {
      const d = this.decals[i];
      if (!d.active) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.active = false;
        d.mesh.visible = false;
      } else if (d.life < 2.2) {
        d.material.opacity = 0.78 * (d.life / 2.2);
      }
    }
  }

  public dispose() {
    for (const b of this.bullets) {
      this.scene.remove(b.mesh);
    }
    for (const t of this.tracers) {
      this.scene.remove(t.line);
      t.line.geometry.dispose();
      t.material.dispose();
    }
    for (const s of this.sparks) {
      this.scene.remove(s.mesh);
      s.material.dispose();
    }
    for (const d of this.dustPuffs) {
      this.scene.remove(d.mesh);
      d.material.dispose();
    }
    for (const dc of this.decals) {
      this.scene.remove(dc.mesh);
      dc.material.dispose();
    }
    this.bulletGeo.dispose();
    this.bulletMat.dispose();
    this.sparkGeo.dispose();
    this.dustGeo.dispose();
    this.decalGeo.dispose();
  }
}
