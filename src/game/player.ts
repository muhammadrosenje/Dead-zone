import * as THREE from 'three';
import { cloneGltfScene, loadGltfAsset, MODEL_URLS } from './assets';
import { ObstacleBox } from './cityMap';
import { WeaponId } from './types';

export interface PlayerInputState {
  forward: number; // -1..1
  strafe: number; // -1..1
  sprint: boolean;
  jump: boolean;
  fireHeld: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
}

/**
 * Resolves 2D circle-vs-AABB collisions against urban obstacles with smooth wall sliding.
 */
export function resolveCircleObstacleCollisions(
  pos: THREE.Vector3,
  radius: number,
  obstacles: ObstacleBox[],
  arenaRadius: number,
) {
  pos.x = THREE.MathUtils.clamp(pos.x, -arenaRadius, arenaRadius);
  pos.z = THREE.MathUtils.clamp(pos.z, -arenaRadius, arenaRadius);

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      const closestX = THREE.MathUtils.clamp(pos.x, ob.minX, ob.maxX);
      const closestZ = THREE.MathUtils.clamp(pos.z, ob.minZ, ob.maxZ);
      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < radius * radius) {
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          pos.x += (dx / dist) * overlap;
          pos.z += (dz / dist) * overlap;
        } else {
          const leftPen = Math.abs(pos.x - ob.minX);
          const rightPen = Math.abs(ob.maxX - pos.x);
          const topPen = Math.abs(pos.z - ob.minZ);
          const bottomPen = Math.abs(ob.maxZ - pos.z);
          const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
          if (minPen === leftPen) pos.x = ob.minX - radius;
          else if (minPen === rightPen) pos.x = ob.maxX + radius;
          else if (minPen === topPen) pos.z = ob.minZ - radius;
          else pos.z = ob.maxZ + radius;
        }
      }
    }
  }
}

const WEAPON_MOUNT_CONFIG: Record<
  WeaponId,
  {
    url: string;
    rotY: number;
    targetLength: number;
    offset: [number, number, number];
    muzzleZ: number;
    muzzleY: number;
    leftHandPos: [number, number, number];
    leftForearmEnd: [number, number, number];
    rightHandPos: [number, number, number];
  }
> = {
  pistol: {
    url: MODEL_URLS.weapons.pistol,
    rotY: Math.PI / 2,
    targetLength: 0.28,
    offset: [0, 0.015, -0.06],
    muzzleZ: -0.24,
    muzzleY: 0.04,
    leftHandPos: [-0.032, -0.045, 0.02],
    leftForearmEnd: [-0.28, -0.24, 0.34],
    rightHandPos: [0, -0.04, 0.02],
  },
  shotgun: {
    url: MODEL_URLS.weapons.shotgun,
    rotY: Math.PI / 2,
    targetLength: 0.78,
    offset: [0, 0.01, -0.14],
    muzzleZ: -0.56,
    muzzleY: 0.04,
    leftHandPos: [-0.02, -0.02, -0.26],
    leftForearmEnd: [-0.28, -0.22, 0.28],
    rightHandPos: [0, -0.045, 0.05],
  },
  rifle: {
    url: MODEL_URLS.weapons.rifle,
    rotY: -Math.PI / 2,
    targetLength: 0.72,
    offset: [0, 0.01, -0.12],
    muzzleZ: -0.52,
    muzzleY: 0.03,
    leftHandPos: [-0.02, -0.015, -0.22],
    leftForearmEnd: [-0.28, -0.22, 0.28],
    rightHandPos: [0, -0.045, 0.04],
  },
};

/**
 * First-person realistic GLTF weapon viewmodels (pistol, shotgun, rifle) with visible
 * tactical gloved arms, weapon sway, breathing bob, recoil kick, reload tilt,
 * crossed-blade muzzle flash, and transient dynamic muzzle flash light.
 */
export class FirstPersonWeaponRig {
  public readonly root = new THREE.Group();
  private readonly weaponSlots: Record<WeaponId, THREE.Group>;
  private readonly fallbackSlots: Record<WeaponId, THREE.Group>;
  private readonly muzzleGroup = new THREE.Group();
  private readonly muzzleLight: THREE.PointLight;
  private readonly rightArmGroup = new THREE.Group();
  private readonly leftArmGroup = new THREE.Group();

  private activeId: WeaponId = 'pistol';
  private muzzleTimer = 0;
  private recoilOffset = 0;
  private recoilPitch = 0;
  private recoilRoll = 0;
  private swayX = 0;
  private swayY = 0;
  private bobPhase = 0;
  private idlePhase = 0;
  private sprintBlend = 0;
  private disposed = false;

  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];

  constructor(camera: THREE.PerspectiveCamera) {
    const gunMetal = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.36, metalness: 0.85 }),
    );
    const darkPolymer = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.78, metalness: 0.15 }),
    );
    const woodGrip = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.72, metalness: 0.08 }),
    );

    const makeBox = (w: number, h: number, d: number, mat: THREE.Material) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      this.geometries.push(geo);
      return new THREE.Mesh(geo, mat);
    };

    // Instant fallback meshes (hidden as soon as GLTF weapon loads)
    const pistolFb = new THREE.Group();
    const pSlide = makeBox(0.045, 0.045, 0.28, gunMetal);
    pSlide.position.set(0, 0.02, -0.05);
    const pGrip = makeBox(0.038, 0.12, 0.055, darkPolymer);
    pGrip.position.set(0, -0.06, 0.04);
    pGrip.rotation.x = 0.22;
    pistolFb.add(pSlide, pGrip);

    const shotgunFb = new THREE.Group();
    const sBody = makeBox(0.055, 0.06, 0.65, gunMetal);
    sBody.position.set(0, 0.01, -0.18);
    const sPump = makeBox(0.05, 0.045, 0.16, woodGrip);
    sPump.position.set(0, -0.015, -0.26);
    shotgunFb.add(sBody, sPump);

    const rifleFb = new THREE.Group();
    const rBody = makeBox(0.052, 0.062, 0.62, gunMetal);
    rBody.position.set(0, 0.01, -0.16);
    const rMag = makeBox(0.036, 0.14, 0.065, darkPolymer);
    rMag.position.set(0, -0.08, -0.08);
    rMag.rotation.x = -0.18;
    rifleFb.add(rBody, rMag);

    this.fallbackSlots = { pistol: pistolFb, shotgun: shotgunFb, rifle: rifleFb };
    this.weaponSlots = {
      pistol: new THREE.Group(),
      shotgun: new THREE.Group(),
      rifle: new THREE.Group(),
    };

    this.weaponSlots.pistol.add(pistolFb);
    this.weaponSlots.shotgun.add(shotgunFb);
    this.weaponSlots.rifle.add(rifleFb);

    this.root.add(this.weaponSlots.pistol, this.weaponSlots.shotgun, this.weaponSlots.rifle);
    this.weaponSlots.shotgun.visible = false;
    this.weaponSlots.rifle.visible = false;

    // Visible tactical first-person arms & armored gloves
    this.buildTacticalArms();
    this.root.add(this.rightArmGroup, this.leftArmGroup);

    // Crossed glowing muzzle flash + dynamic flash PointLight
    const flashMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffc66d,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const flashBladeGeo = new THREE.PlaneGeometry(0.18, 0.18);
    this.geometries.push(flashBladeGeo);
    const blade1 = new THREE.Mesh(flashBladeGeo, flashMat);
    const blade2 = new THREE.Mesh(flashBladeGeo, flashMat);
    blade2.rotation.z = Math.PI / 4;
    const blade3 = new THREE.Mesh(flashBladeGeo, flashMat);
    blade3.rotation.y = Math.PI / 2;
    const coreGeo = new THREE.SphereGeometry(0.032, 6, 6);
    this.geometries.push(coreGeo);
    const coreMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfff3d1 }));
    const core = new THREE.Mesh(coreGeo, coreMat);
    this.muzzleGroup.add(blade1, blade2, blade3, core);
    this.muzzleGroup.visible = false;
    this.root.add(this.muzzleGroup);

    this.muzzleLight = new THREE.PointLight(0xffa94d, 0, 9, 2);
    this.muzzleLight.position.set(0, 0.04, -0.5);
    this.root.add(this.muzzleLight);

    this.root.position.set(0.22, -0.22, -0.38);
    camera.add(this.root);

    this.positionArmsForWeapon('pistol');
    void this.loadGltfWeapons();
  }

  private buildTacticalArms() {
    const sleeveMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3b4232, roughness: 0.9, metalness: 0.04 }),
    );
    const cuffMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x222629, roughness: 0.85, metalness: 0.12 }),
    );
    const gloveMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x191b1f, roughness: 0.72, metalness: 0.18 }),
    );
    const knuckleMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x2e3238, roughness: 0.55, metalness: 0.45 }),
    );

    const buildLimb = (target: THREE.Group, sideSign: number) => {
      // Forearm sleeve
      const armGeo = new THREE.CylinderGeometry(0.038, 0.048, 0.36, 10);
      this.geometries.push(armGeo);
      const sleeve = new THREE.Mesh(armGeo, sleeveMat);
      sleeve.rotation.x = Math.PI / 2;
      sleeve.position.set(sideSign * 0.06, -0.06, 0.21);

      // Tactical watch / wrist cuff
      const cuffGeo = new THREE.CylinderGeometry(0.04, 0.041, 0.045, 10);
      this.geometries.push(cuffGeo);
      const cuff = new THREE.Mesh(cuffGeo, cuffMat);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(sideSign * 0.01, -0.015, 0.055);

      // Gloved palm + armored knuckle guard + curled fingers
      const palmGeo = new THREE.BoxGeometry(0.068, 0.058, 0.088);
      const knuckleGeo = new THREE.BoxGeometry(0.072, 0.022, 0.035);
      const fingersGeo = new THREE.BoxGeometry(0.062, 0.042, 0.045);
      this.geometries.push(palmGeo, knuckleGeo, fingersGeo);

      const palm = new THREE.Mesh(palmGeo, gloveMat);
      palm.position.set(0, 0, 0);
      const knuckle = new THREE.Mesh(knuckleGeo, knuckleMat);
      knuckle.position.set(0, 0.024, -0.02);
      const fingers = new THREE.Mesh(fingersGeo, gloveMat);
      fingers.position.set(-sideSign * 0.012, -0.024, -0.032);
      fingers.rotation.z = sideSign * 0.25;

      target.add(sleeve, cuff, palm, knuckle, fingers);
    };

    buildLimb(this.rightArmGroup, 1);
    buildLimb(this.leftArmGroup, -1);
  }

  private positionArmsForWeapon(id: WeaponId) {
    const cfg = WEAPON_MOUNT_CONFIG[id];
    this.rightArmGroup.position.set(...cfg.rightHandPos);
    this.rightArmGroup.rotation.set(0.08, -0.06, -0.14);

    this.leftArmGroup.position.set(...cfg.leftHandPos);
    if (id === 'pistol') {
      this.leftArmGroup.rotation.set(0.18, 0.58, 0.35);
    } else {
      this.leftArmGroup.rotation.set(0.04, 0.42, 0.28);
    }

    this.muzzleGroup.position.set(0, cfg.muzzleY, cfg.muzzleZ);
    this.muzzleLight.position.set(0, cfg.muzzleY + 0.04, cfg.muzzleZ - 0.12);
  }

  private async loadGltfWeapons() {
    const ids: WeaponId[] = ['pistol', 'shotgun', 'rifle'];
    await Promise.all(
      ids.map(async (id) => {
        try {
          const cfg = WEAPON_MOUNT_CONFIG[id];
          const asset = await loadGltfAsset(cfg.url);
          if (!asset || this.disposed) return;

          const cloned = cloneGltfScene(asset, false);
          cloned.rotation.y = cfg.rotY;
          cloned.updateMatrixWorld(true);

          const box = new THREE.Box3().setFromObject(cloned);
          const size = new THREE.Vector3();
          box.getSize(size);
          const scale = size.z > 0.0001 ? cfg.targetLength / size.z : 1;
          cloned.scale.multiplyScalar(scale);
          cloned.updateMatrixWorld(true);

          const scaledBox = new THREE.Box3().setFromObject(cloned);
          const center = new THREE.Vector3();
          scaledBox.getCenter(center);

          // Center horizontally and align weapon stock/grip cleanly with player hands
          cloned.position.x -= center.x - cfg.offset[0];
          cloned.position.y -= center.y - cfg.offset[1];
          cloned.position.z -= center.z - cfg.offset[2];

          cloned.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.castShadow = false;
              obj.receiveShadow = true;
              if (obj.material instanceof THREE.MeshStandardMaterial) {
                obj.material.roughness = Math.min(0.65, Math.max(0.28, obj.material.roughness));
                obj.material.metalness = Math.max(0.35, obj.material.metalness);
              }
            }
          });

          this.fallbackSlots[id].visible = false;
          this.weaponSlots[id].add(cloned);
        } catch (err) {
          console.warn(`Failed to mount weapon GLTF (${id}), keeping fallback:`, err);
        }
      }),
    );
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  public setActiveWeapon(id: WeaponId) {
    this.activeId = id;
    this.weaponSlots.pistol.visible = id === 'pistol';
    this.weaponSlots.shotgun.visible = id === 'shotgun';
    this.weaponSlots.rifle.visible = id === 'rifle';
    this.positionArmsForWeapon(id);
  }

  public triggerFireRecoil(kick = 0.07) {
    this.recoilOffset = Math.min(0.14, this.recoilOffset + kick);
    this.recoilPitch = Math.min(0.26, this.recoilPitch + kick * 2.1);
    this.recoilRoll = (Math.random() - 0.5) * kick * 1.4;
    this.muzzleTimer = 0.045;
    this.muzzleGroup.visible = true;
    this.muzzleGroup.rotation.z = Math.random() * Math.PI * 2;
    this.muzzleGroup.scale.setScalar(0.75 + Math.random() * 0.65);
    this.muzzleLight.intensity = 6.5;
  }

  public update(
    dt: number,
    moveSpeedRatio: number,
    isReloading: boolean,
    reloadProgress: number,
    lookDeltaX = 0,
    lookDeltaY = 0,
  ) {
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      if (this.muzzleTimer <= 0) {
        this.muzzleGroup.visible = false;
        this.muzzleLight.intensity = 0;
      } else {
        this.muzzleLight.intensity = (this.muzzleTimer / 0.045) * 6.5;
      }
    }

    this.recoilOffset = THREE.MathUtils.damp(this.recoilOffset, 0, 18, dt);
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, 15, dt);
    this.recoilRoll = THREE.MathUtils.damp(this.recoilRoll, 0, 16, dt);

    // Smooth mouse-look inertia sway
    const targetSwayX = THREE.MathUtils.clamp(-lookDeltaX * 0.00045, -0.024, 0.024);
    const targetSwayY = THREE.MathUtils.clamp(lookDeltaY * 0.00045, -0.02, 0.02);
    this.swayX = THREE.MathUtils.damp(this.swayX, targetSwayX, 11, dt);
    this.swayY = THREE.MathUtils.damp(this.swayY, targetSwayY, 11, dt);

    // Idle breathing + locomotion bob
    this.idlePhase += dt * 1.9;
    const breathY = Math.sin(this.idlePhase) * 0.0035;
    const breathX = Math.cos(this.idlePhase * 0.5) * 0.002;

    if (moveSpeedRatio > 0.05) {
      this.bobPhase += dt * (7.5 + moveSpeedRatio * 5.2);
    }
    const bobX = Math.cos(this.bobPhase) * 0.009 * moveSpeedRatio;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.011 * moveSpeedRatio;

    const isSprinting = moveSpeedRatio > 0.85 && !isReloading;
    this.sprintBlend = THREE.MathUtils.damp(this.sprintBlend, isSprinting ? 1 : 0, 10, dt);

    const reloadTilt = isReloading ? Math.sin(reloadProgress * Math.PI) * 0.58 : 0;
    const reloadDrop = isReloading ? Math.sin(reloadProgress * Math.PI) * 0.1 : 0;

    const baseX = this.activeId === 'pistol' ? 0.2 : 0.22;
    const baseY = this.activeId === 'pistol' ? -0.21 : -0.22;
    const baseZ = this.activeId === 'pistol' ? -0.34 : -0.37;

    this.root.position.set(
      baseX + bobX + breathX + this.swayX - this.sprintBlend * 0.04,
      baseY - bobY + breathY + this.swayY - reloadDrop - this.sprintBlend * 0.03,
      baseZ + this.recoilOffset,
    );
    this.root.rotation.set(
      this.recoilPitch - reloadTilt - this.sprintBlend * 0.12 + this.swayY * 1.4,
      this.sprintBlend * 0.34 + this.swayX * 1.8,
      reloadTilt * 0.45 + this.recoilRoll + this.sprintBlend * 0.18,
    );
  }

  public dispose() {
    this.disposed = true;
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}

export class PlayerController {
  public position = new THREE.Vector3(0, 0, 6);
  public velocityY = 0;
  public yaw = 0;
  public pitch = 0;
  public health = 100;
  public maxHealth = 100;
  public stamina = 100;
  public maxStamina = 100;
  public isGrounded = true;
  public isDead = false;

  public readonly radius = 0.52;
  public readonly eyeHeight = 1.65;
  private staminaExhausted = false;
  private cameraShake = 0;
  private shakeTime = 0;

  public reset() {
    this.position.set(0, 0, 6);
    this.velocityY = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.health = 100;
    this.maxHealth = 100;
    this.stamina = 100;
    this.maxStamina = 100;
    this.isGrounded = true;
    this.isDead = false;
    this.staminaExhausted = false;
    this.cameraShake = 0;
  }

  public addCameraShake(amount: number) {
    this.cameraShake = Math.min(0.06, this.cameraShake + amount);
  }

  public update(
    dt: number,
    input: PlayerInputState,
    sensitivity: number,
    obstacles: ObstacleBox[],
    arenaRadius: number,
    camera: THREE.PerspectiveCamera,
  ): number {
    if (this.isDead) return 0;

    // Mouse / touch look
    const lookFactor = 0.0022 * sensitivity;
    this.yaw -= input.lookDeltaX * lookFactor;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch - input.lookDeltaY * lookFactor,
      -Math.PI * 0.44,
      Math.PI * 0.44,
    );

    // Sprint & Stamina
    const wantsMove = Math.abs(input.forward) > 0.05 || Math.abs(input.strafe) > 0.05;
    if (this.stamina <= 1) this.staminaExhausted = true;
    if (this.stamina >= 22) this.staminaExhausted = false;

    const isSprinting = input.sprint && wantsMove && !this.staminaExhausted && this.stamina > 0;
    if (isSprinting) {
      this.stamina = Math.max(0, this.stamina - 24 * dt);
    } else {
      this.stamina = Math.min(this.maxStamina, this.stamina + (wantsMove ? 14 : 22) * dt);
    }

    const moveSpeed = isSprinting ? 8.8 : 5.4;

    // Horizontal movement in camera yaw plane
    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let moveX = forwardX * input.forward + rightX * input.strafe;
    let moveZ = forwardZ * input.forward + rightZ * input.strafe;
    const len = Math.hypot(moveX, moveZ);
    if (len > 1e-4) {
      const norm = Math.min(1, len) / len;
      moveX *= norm * moveSpeed;
      moveZ *= norm * moveSpeed;
    }

    this.position.x += moveX * dt;
    this.position.z += moveZ * dt;

    // Jump & gravity
    if (input.jump && this.isGrounded) {
      this.velocityY = 6.2;
      this.isGrounded = false;
    }
    this.velocityY -= 17.5 * dt;
    this.position.y += this.velocityY * dt;
    if (this.position.y <= 0) {
      this.position.y = 0;
      this.velocityY = 0;
      this.isGrounded = true;
    }

    resolveCircleObstacleCollisions(this.position, this.radius, obstacles, arenaRadius);

    // Decaying camera trauma shake
    this.shakeTime += dt * 42;
    this.cameraShake = THREE.MathUtils.damp(this.cameraShake, 0, 14, dt);
    const shakePitch = Math.sin(this.shakeTime) * this.cameraShake;
    const shakeYaw = Math.cos(this.shakeTime * 0.87) * this.cameraShake * 0.6;
    const shakeRoll = Math.sin(this.shakeTime * 1.13) * this.cameraShake * 0.85;

    // Apply camera transform
    camera.position.set(this.position.x, this.position.y + this.eyeHeight, this.position.z);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = this.yaw + shakeYaw;
    camera.rotation.x = this.pitch + shakePitch;
    camera.rotation.z = shakeRoll;

    return len > 0.05 ? (isSprinting ? 1.0 : 0.65) : 0;
  }
}
