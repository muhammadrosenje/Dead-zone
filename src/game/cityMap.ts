import * as THREE from 'three';
import {
  cloneGltfScene,
  fitModelToFootprint,
  loadGltfAsset,
  MODEL_URLS,
} from './assets';
import { CityMaterialLibrary, createCityMaterials } from './materials';
import { GraphicsQuality } from './types';

export interface ObstacleBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  blocksSight: boolean;
}

export interface CityMapResult {
  group: THREE.Group;
  obstacles: ObstacleBox[];
  raycastTargets: THREE.Mesh[];
  zombieSpawnPoints: THREE.Vector3[];
  pickupSpawnPoints: THREE.Vector3[];
  arenaRadius: number;
  materials: CityMaterialLibrary;
  setQuality: (quality: GraphicsQuality, renderer: THREE.WebGLRenderer) => void;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

interface FireLightSlot {
  light: THREE.PointLight | null;
  baseIntensity: number;
  phase: number;
  embers: THREE.Mesh[];
  baseY: number;
}

export function buildAbandonedCity(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  quality: GraphicsQuality,
  enableShadows: boolean,
): CityMapResult {
  const mats: CityMaterialLibrary = createCityMaterials(renderer, quality);
  const group = new THREE.Group();
  const obstacles: ObstacleBox[] = [];
  const raycastTargets: THREE.Mesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const extraMaterials: THREE.Material[] = [];
  const lods: Array<{ lod: THREE.LOD; nearDist: number }> = [];
  const fireSlots: FireLightSlot[] = [];
  let disposed = false;

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const addObstacle = (
    cx: number,
    cz: number,
    w: number,
    d: number,
    height: number,
    blocksSight = true,
  ) => {
    obstacles.push({
      minX: cx - w / 2,
      maxX: cx + w / 2,
      minZ: cz - d / 2,
      maxZ: cz + d / 2,
      height,
      blocksSight,
    });
  };

  const registerMesh = (
    mesh: THREE.Mesh,
    castShadow = true,
    receiveShadow = true,
    isRaycastTarget = true,
  ) => {
    mesh.userData.canCastShadow = castShadow;
    mesh.castShadow = enableShadows && castShadow;
    mesh.receiveShadow = receiveShadow;
    if (isRaycastTarget) {
      raycastTargets.push(mesh);
    }
  };

  // Invisible raycast/collision helper material (for GLTF props so shooting cover is 100% fast & exact)
  const hitProxyMat = new THREE.MeshBasicMaterial({ visible: false });
  extraMaterials.push(hitProxyMat);

  const addHitProxy = (cx: number, cy: number, cz: number, w: number, h: number, d: number) => {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const proxy = new THREE.Mesh(geo, hitProxyMat);
    proxy.position.set(cx, cy, cz);
    group.add(proxy);
    raycastTargets.push(proxy);
  };

  // =========================================================================
  // 1. TERRAIN & RUINED STREETS (220m x 220m continuous ground, zero void)
  // =========================================================================
  const groundGeo = trackGeo(new THREE.PlaneGeometry(220, 220));
  const ground = new THREE.Mesh(groundGeo, mats.asphalt);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.castShadow = false;
  group.add(ground);
  raycastTargets.push(ground);

  // Overgrown grass outer field shoulders & dirt/mud rubble patches (offset on Y to prevent Z-fighting)
  const grassPatches: Array<[number, number, number, number]> = [
    [-58, 0, 46, 150],
    [58, 0, 46, 150],
    [0, -58, 150, 46],
    [0, 58, 150, 46],
    [-21, -21, 22, 22],
    [21, -21, 22, 22],
    [-21, 21, 22, 22],
    [21, 21, 22, 22],
  ];
  for (const [gx, gz, gw, gd] of grassPatches) {
    const gGeo = trackGeo(new THREE.PlaneGeometry(gw, gd));
    const gMesh = new THREE.Mesh(gGeo, mats.grassGround);
    gMesh.rotation.x = -Math.PI / 2;
    gMesh.position.set(gx, 0.022, gz);
    gMesh.receiveShadow = true;
    group.add(gMesh);
  }

  // Dirt & ash debris patches around crossroads and cars
  const dirtPatches: Array<[number, number, number]> = [
    [-8, -4, 6.5],
    [10, 6, 6.2],
    [-6, 17, 6.0],
    [6, -18, 6.4],
    [0, -11, 5.5],
    [0, 11, 5.5],
    [-12, 3, 5.0],
    [12, -5, 5.0],
  ];
  for (const [dx, dz, rad] of dirtPatches) {
    const dGeo = trackGeo(new THREE.CircleGeometry(rad, 14));
    const dMesh = new THREE.Mesh(dGeo, mats.dirtGround);
    dMesh.rotation.x = -Math.PI / 2;
    dMesh.position.set(dx, 0.032, dz);
    dMesh.receiveShadow = true;
    group.add(dMesh);
  }

  // Raised concrete sidewalks
  const sidewalkPads: Array<[number, number, number, number]> = [
    [-20, -20, 18, 18],
    [20, -20, 18, 18],
    [-20, 20, 18, 18],
    [20, 20, 18, 18],
    [0, 0, 10, 10],
  ];
  for (const [x, z, w, d] of sidewalkPads) {
    const padGeo = trackGeo(new THREE.BoxGeometry(w, 0.12, d));
    const pad = new THREE.Mesh(padGeo, mats.sidewalk);
    pad.position.set(x, 0.06, z);
    registerMesh(pad, false, true, true);
    group.add(pad);
  }

  // =========================================================================
  // 2. DAMAGED URBAN BUILDINGS (GLTF + LOD + Ruined Concrete/Brick Detail)
  // =========================================================================
  const buildingKeys: Array<keyof typeof MODEL_URLS.city> = [
    'building_1',
    'building_2',
    'building_3',
    'building_4',
  ];

  const pendingOuterBuildings: Array<() => void> = [];
  const rubbleTransforms: Array<{ pos: THREE.Vector3; rot: THREE.Euler; scale: THREE.Vector3 }> = [];
  const cityLights: Array<{ light: THREE.PointLight; baseIntensity: number }> = [];

  const addDamagedBuilding = (
    cx: number,
    cz: number,
    w: number,
    d: number,
    h: number,
    variantIdx: number,
    registerCollision: boolean,
  ) => {
    const lod = new THREE.LOD();
    lod.position.set(cx, 0, cz);

    // Low-detail fallback / distance LOD hull
    const lowDetailGroup = new THREE.Group();
    const mat = variantIdx % 2 === 0 ? mats.buildingConcrete : mats.buildingBrick;
    const hullGeo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const hull = new THREE.Mesh(hullGeo, mat);
    hull.position.y = h / 2;
    registerMesh(hull, true, true, false);
    lowDetailGroup.add(hull);

    // Jagged ruined parapet roof slab
    const slabGeo = trackGeo(new THREE.BoxGeometry(w * 0.72, 0.45, d * 0.65));
    const slab = new THREE.Mesh(slabGeo, mats.buildingConcrete);
    slab.position.set(-w * 0.08, h + 0.2, d * 0.06);
    slab.rotation.z = 0.05;
    registerMesh(slab, true, true, false);
    lowDetailGroup.add(slab);

    // High-detail group: loads real CC0 GLTF urban building, swaps in when ready
    const highDetailGroup = new THREE.Group();
    const proxyHull = hull.clone();
    highDetailGroup.add(proxyHull);

    const nearDist = quality === 'low' ? 30 : 52;
    lod.addLevel(highDetailGroup, 0);
    lod.addLevel(lowDetailGroup, nearDist);
    lods.push({ lod, nearDist });
    group.add(lod);

    if (registerCollision) {
      addObstacle(cx, cz, w, d, h, true);
      addHitProxy(cx, h / 2, cz, w, h, d);
    }

    // Collect rubble transforms to render all 48 chunks in ONE InstancedMesh draw call
    for (let k = 0; k < 3; k++) {
      const ang = k * 2.1 + variantIdx;
      rubbleTransforms.push({
        pos: new THREE.Vector3(cx + Math.cos(ang) * (w * 0.54), 0.25, cz + Math.sin(ang) * (d * 0.54)),
        rot: new THREE.Euler(0.3, ang, 0.2),
        scale: new THREE.Vector3(1.2, 0.55, 0.9),
      });
    }

    let mountedGltf = false;
    const mountGltfBuilding = () => {
      if (mountedGltf || disposed) return;
      mountedGltf = true;
      const url = MODEL_URLS.city[buildingKeys[variantIdx % buildingKeys.length]];
      void loadGltfAsset(url).then((asset) => {
        if (!asset || disposed) return;
        try {
          const model = cloneGltfScene(asset, false);
          if (model.children.length === 0) return;
          fitModelToFootprint(model, h);
          const box = new THREE.Box3().setFromObject(model);
          const curSize = new THREE.Vector3();
          box.getSize(curSize);
          if (curSize.x > 0.1 && curSize.z > 0.1) {
            model.scale.x *= Math.min(1.5, Math.max(0.75, w / curSize.x));
            model.scale.z *= Math.min(1.5, Math.max(0.75, d / curSize.z));
          }
          model.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.userData.canCastShadow = true;
              child.castShadow = enableShadows;
              child.receiveShadow = true;
              const m = child.material;
              if (m instanceof THREE.MeshStandardMaterial) {
                m.roughness = Math.max(m.roughness, 0.72);
                m.envMapIntensity = 0.75;
              }
            }
          });
          if (!registerCollision && variantIdx % 3 === 0) {
            model.rotation.z = 0.025;
          }
          highDetailGroup.remove(proxyHull);
          highDetailGroup.add(model);
        } catch (err) {
          console.warn('Building GLTF mount failed, keeping fallback hull:', err);
        }
      });
    };

    // On Low quality, mount detailed GLTFs on the 4 playable buildings; outer skyline upgrades on Medium/High
    if (registerCollision || quality !== 'low') {
      mountGltfBuilding();
    } else {
      pendingOuterBuildings.push(mountGltfBuilding);
    }
  };

  // Playable quadrant ruined buildings
  addDamagedBuilding(-21, -21, 9.5, 9.5, 11, 0, true);
  addDamagedBuilding(21, -21, 10, 9, 13, 1, true);
  addDamagedBuilding(-21, 21, 9, 10, 10, 2, true);
  addDamagedBuilding(21, 21, 9.5, 9.5, 12, 3, true);

  // Outer skyline ruined blocks beyond perimeter
  const outerBuildings: Array<[number, number, number, number, number, number]> = [
    [-54, -52, 16, 16, 22, 2],
    [-24, -56, 14, 14, 17, 0],
    [16, -56, 17, 15, 24, 2],
    [54, -50, 16, 18, 20, 3],
    [-55, -14, 15, 18, 21, 1],
    [-55, 22, 15, 16, 16, 0],
    [55, -10, 16, 18, 23, 2],
    [55, 25, 15, 16, 19, 3],
    [-52, 54, 17, 16, 21, 1],
    [-16, 56, 16, 14, 18, 0],
    [22, 56, 18, 15, 24, 2],
    [54, 54, 16, 16, 22, 3],
  ];
  for (const [ox, oz, ow, od, oh, ov] of outerBuildings) {
    addDamagedBuilding(ox, oz, ow, od, oh, ov, false);
  }

  // =========================================================================
  // 3. WRECKED CARS (GLTF Vehicles with damage tilt + grounded hitboxes)
  // =========================================================================
  const carSpots: Array<{
    x: number;
    z: number;
    rotY: number;
    model: 'car_sedan' | 'car_police' | 'car_ambulance';
    tiltZ: number;
  }> = [
    { x: -9, z: -4, rotY: 0.15, model: 'car_police', tiltZ: 0.05 },
    { x: 10, z: 6, rotY: Math.PI / 2 - 0.1, model: 'car_sedan', tiltZ: -0.06 },
    { x: -6, z: 17, rotY: -0.25, model: 'car_ambulance', tiltZ: 0.04 },
    { x: 6, z: -18, rotY: Math.PI / 2 + 0.2, model: 'car_sedan', tiltZ: -0.05 },
  ];

  for (const spot of carSpots) {
    const alignedW = Math.abs(Math.cos(spot.rotY)) > 0.7 ? 2.4 : 4.4;
    const alignedD = Math.abs(Math.cos(spot.rotY)) > 0.7 ? 4.4 : 2.4;
    addObstacle(spot.x, spot.z, alignedW, alignedD, 1.75, false);
    addHitProxy(spot.x, 0.85, spot.z, alignedW, 1.7, alignedD);

    // Lightweight weathered vehicle fallback (removed when GLTF car mounts)
    const fallbackCar = new THREE.Group();
    fallbackCar.position.set(spot.x, 0, spot.z);
    fallbackCar.rotation.set(0, spot.rotY, spot.tiltZ);
    const bodyCol =
      spot.model === 'car_police' ? 0x1e293b : spot.model === 'car_ambulance' ? 0x9ca3af : 0x4b5563;
    const carMat = new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.65, metalness: 0.35 });
    extraMaterials.push(carMat);
    const ch = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.0, 0.75, 4.1)), carMat);
    ch.position.y = 0.55;
    fallbackCar.add(ch);
    group.add(fallbackCar);

    void loadGltfAsset(MODEL_URLS.city[spot.model]).then((asset) => {
      if (!asset || disposed) return;
      try {
        const car = cloneGltfScene(asset, false);
        if (car.children.length === 0) return;
        fitModelToFootprint(car, spot.model === 'car_ambulance' ? 2.25 : 1.72);
        const wrap = new THREE.Group();
        wrap.position.set(spot.x, 0, spot.z);
        wrap.rotation.set(0, spot.rotY, spot.tiltZ);
        car.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.userData.canCastShadow = true;
            child.castShadow = enableShadows;
            child.receiveShadow = true;
            if (child.material instanceof THREE.MeshStandardMaterial) {
              child.material.roughness = 0.65;
              child.material.metalness = 0.35;
            }
          }
        });
        group.remove(fallbackCar);
        wrap.add(car);
        group.add(wrap);
      } catch (err) {
        console.warn('Car GLTF mount failed, keeping fallback:', err);
      }
    });
  }

  // =========================================================================
  // 4. CONCRETE BARRICADES, MILITARY CRATES, SANDBAGS & BURNING BARRELS
  // =========================================================================
  const barrierSpots: Array<[number, number, number]> = [
    [0, -11, 0],
    [0, 11, 0],
    [-12, 3, Math.PI / 2],
    [12, -5, Math.PI / 2],
  ];
  for (const [bx, bz, rotY] of barrierSpots) {
    const w = Math.abs(Math.cos(rotY)) > 0.7 ? 3.5 : 1.1;
    const d = Math.abs(Math.cos(rotY)) > 0.7 ? 1.1 : 3.5;
    addObstacle(bx, bz, w, d, 1.2, false);
    addHitProxy(bx, 0.6, bz, w, 1.2, d);

    void loadGltfAsset(MODEL_URLS.city.barrier).then((asset) => {
      if (!asset || disposed) return;
      try {
        const b1 = cloneGltfScene(asset, false);
        if (b1.children.length === 0) return;
        fitModelToFootprint(b1, 1.15);
        const b2 = b1.clone();
        const wrap = new THREE.Group();
        wrap.position.set(bx, 0, bz);
        wrap.rotation.y = rotY;
        b1.position.x -= 0.85;
        b2.position.x += 0.85;
        [b1, b2].forEach((b) =>
          b.traverse((c) => {
            if (c instanceof THREE.Mesh) {
              c.userData.canCastShadow = true;
              c.castShadow = enableShadows;
              c.receiveShadow = true;
            }
          }),
        );
        wrap.add(b1, b2);
        group.add(wrap);
      } catch {
        // Fallback barrier collision remains active
      }
    });
  }

  // Instanced Sandbag Fortifications (36 sandbags in a single InstancedMesh draw call!)
  const sandbagGeo = trackGeo(new THREE.CapsuleGeometry(0.16, 0.42, 4, 8));
  sandbagGeo.rotateZ(Math.PI / 2);
  sandbagGeo.scale(1, 0.62, 1.15);
  const sandbagTransforms: Array<{ pos: THREE.Vector3; rotY: number }> = [];
  for (const [bx, bz, rotY] of barrierSpots) {
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    for (let row = 0; row < 2; row++) {
      for (let col = -1; col <= 1; col++) {
        const lx = col * 0.74 + (row % 2) * 0.25;
        const lz = 0.72;
        const wx = bx + lx * cos + lz * sin;
        const wz = bz - lx * sin + lz * cos;
        sandbagTransforms.push({
          pos: new THREE.Vector3(wx, 0.1 + row * 0.18, wz),
          rotY: rotY + (Math.random() - 0.5) * 0.12,
        });
      }
    }
  }
  const sandbagInst = new THREE.InstancedMesh(sandbagGeo, mats.sandbagCloth, sandbagTransforms.length);
  sandbagInst.userData.canCastShadow = true;
  sandbagInst.castShadow = enableShadows;
  sandbagInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  sandbagTransforms.forEach((sb, idx) => {
    dummy.position.copy(sb.pos);
    dummy.rotation.set(0, sb.rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    sandbagInst.setMatrixAt(idx, dummy.matrix);
  });
  sandbagInst.instanceMatrix.needsUpdate = true;
  sandbagInst.computeBoundingSphere();
  group.add(sandbagInst);

  // Supply Crate Clusters (keeping exact obstacles & raycast targets)
  const crateSpots: Array<[number, number]> = [
    [-10, -13],
    [11, 14],
    [-14, 10],
    [14, -12],
  ];
  for (const [cx, cz] of crateSpots) {
    const cluster = new THREE.Group();
    cluster.position.set(cx, 0, cz);
    const c1 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 1.5, 1.5)), mats.crateWood);
    c1.position.set(-0.6, 0.75, 0);
    registerMesh(c1, true, true, true);
    const c2 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.2, 1.2, 1.2)), mats.crateWood);
    c2.position.set(0.75, 0.6, 0.2);
    c2.rotation.y = 0.35;
    registerMesh(c2, true, true, true);
    const c3 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 1.1, 1.1)), mats.rustMetal);
    c3.position.set(-0.2, 2.0, 0.1);
    c3.rotation.y = -0.2;
    registerMesh(c3, true, true, true);
    cluster.add(c1, c2, c3);
    group.add(cluster);
    addObstacle(cx, cz, 3.0, 2.0, 2.6, true);
  }

  // Military Shipping Container & Water Tower Landmarks
  addObstacle(-29, 4, 2.8, 6.0, 2.7, true);
  addHitProxy(-29, 1.35, 4, 2.8, 2.7, 6.0);
  void loadGltfAsset(MODEL_URLS.city.container).then((asset) => {
    if (!asset || disposed) return;
    try {
      const cont = cloneGltfScene(asset, false);
      if (cont.children.length === 0) return;
      fitModelToFootprint(cont, 2.7);
      cont.rotation.y = Math.PI / 2;
      cont.position.set(-29, 0, 4);
      cont.traverse((c) => {
        if (c instanceof THREE.Mesh) {
          c.userData.canCastShadow = true;
          c.castShadow = enableShadows;
          c.receiveShadow = true;
        }
      });
      group.add(cont);
    } catch {
      // Fallback
    }
  });

  void loadGltfAsset(MODEL_URLS.city.water_tower).then((asset) => {
    if (!asset || disposed) return;
    try {
      const wt = cloneGltfScene(asset, false);
      if (wt.children.length === 0) return;
      fitModelToFootprint(wt, 11.5);
      wt.position.set(35, 0, -35);
      group.add(wt);
    } catch {
      // Fallback
    }
  });

  // =========================================================================
  // 5. BURNING BARRELS WITH FLICKERING FIRE LIGHTS & RISING EMBERS
  // =========================================================================
  const barrelSpots: Array<[number, number, boolean]> = [
    [-4.8, -11.4, true],
    [4.8, 11.4, true],
    [-12.6, 5.2, false],
    [12.6, -7.2, false],
  ];
  const emberGeo = trackGeo(new THREE.OctahedronGeometry(0.08, 0));
  const flameCapGeo = trackGeo(new THREE.ConeGeometry(0.24, 0.45, 7));

  barrelSpots.forEach(([bx, bz, hasPointLight], idx) => {
    addObstacle(bx, bz, 0.9, 0.9, 1.2, false);
    addHitProxy(bx, 0.6, bz, 0.8, 1.2, 0.8);

    const bWrap = new THREE.Group();
    bWrap.position.set(bx, 0, bz);
    group.add(bWrap);

    // Glowing fire core inside barrel top
    const flame = new THREE.Mesh(flameCapGeo, mats.fireEmber);
    flame.position.y = 1.08;
    bWrap.add(flame);

    const embers: THREE.Mesh[] = [flame];
    for (let e = 0; e < 3; e++) {
      const em = new THREE.Mesh(emberGeo, mats.fireEmber);
      em.position.set((Math.random() - 0.5) * 0.24, 1.15 + e * 0.2, (Math.random() - 0.5) * 0.24);
      bWrap.add(em);
      embers.push(em);
    }

    if (hasPointLight) {
      const fireLight = new THREE.PointLight(0xff7722, quality === 'low' ? 0 : 14, 19, 1.7);
      fireLight.position.set(0, 1.45, 0);
      fireLight.castShadow = false;
      bWrap.add(fireLight);
      fireSlots.push({
        light: fireLight,
        baseIntensity: 14,
        phase: idx * 2.1,
        embers,
        baseY: 1.08,
      });
    } else {
      fireSlots.push({
        light: null,
        baseIntensity: 0,
        phase: idx * 1.7,
        embers,
        baseY: 1.08,
      });
    }

    void loadGltfAsset(MODEL_URLS.city.barrel).then((asset) => {
      if (!asset || disposed) return;
      try {
        const barrel = cloneGltfScene(asset, false);
        if (barrel.children.length === 0) return;
        fitModelToFootprint(barrel, 1.15);
        barrel.traverse((c) => {
          if (c instanceof THREE.Mesh) {
            c.userData.canCastShadow = true;
            c.castShadow = enableShadows;
            c.receiveShadow = true;
          }
        });
        bWrap.add(barrel);
      } catch {
        // Fallback flame core remains visible
      }
    });
  });

  // =========================================================================
  // 6. BROKEN / FLICKERING STREETLIGHTS
  // =========================================================================
  const lampPositions: Array<[number, number, boolean]> = [
    [-8.5, -8.5, true],
    [8.5, 8.5, true],
    [-8.5, 8.5, false],
    [8.5, -8.5, false],
  ];
  lampPositions.forEach(([lx, lz, working], idx) => {
    const lamp = new THREE.Group();
    lamp.position.set(lx, 0, lz);
    if (!working) {
      lamp.rotation.z = idx % 2 === 0 ? 0.14 : -0.16;
    }

    const pole = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.08, 0.14, 6.2, 8)),
      mats.rustMetal,
    );
    pole.position.y = 3.1;
    registerMesh(pole, true, true, false);
    lamp.add(pole);

    const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 0.1, 0.1)), mats.rustMetal);
    arm.position.set(lx < 0 ? 0.65 : -0.65, 6.1, 0);
    lamp.add(arm);

    const bulb = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.45, 0.14, 0.28)),
      working ? mats.lampGlow : mats.lampDead,
    );
    bulb.position.set(lx < 0 ? 1.2 : -1.2, 5.98, 0);
    lamp.add(bulb);

    if (working) {
      const sLight = new THREE.PointLight(0xffb86b, quality === 'low' ? 0 : 12, 24, 1.7);
      sLight.position.set(lx < 0 ? 1.2 : -1.2, 5.7, 0);
      lamp.add(sLight);
      cityLights.push({ light: sLight, baseIntensity: 12 });
    }

    group.add(lamp);
    addObstacle(lx, lz, 0.6, 0.6, 6.2, false);
  });

  // Single InstancedMesh for all 48 concrete building rubble chunks
  if (rubbleTransforms.length > 0) {
    const rGeo = trackGeo(new THREE.DodecahedronGeometry(0.65, 0));
    const rubbleInst = new THREE.InstancedMesh(rGeo, mats.buildingConcrete, rubbleTransforms.length);
    rubbleInst.receiveShadow = true;
    rubbleInst.castShadow = false;
    rubbleTransforms.forEach((rb, idx) => {
      dummy.position.copy(rb.pos);
      dummy.rotation.copy(rb.rot);
      dummy.scale.copy(rb.scale);
      dummy.updateMatrix();
      rubbleInst.setMatrixAt(idx, dummy.matrix);
    });
    rubbleInst.instanceMatrix.needsUpdate = true;
    rubbleInst.computeBoundingSphere();
    group.add(rubbleInst);
  }

  // =========================================================================
  // 7. INSTANCED DEBRIS, TIRES, TRASHCANS & LOD DEAD/SURVIVING TREES
  // =========================================================================
  const loadInstancedProp = (
    url: string,
    targetH: number,
    placements: Array<{ x: number; z: number; rotY: number; scale: number }>,
  ) => {
    void loadGltfAsset(url).then((asset) => {
      if (!asset || disposed) return;
      try {
        const sample = cloneGltfScene(asset, false);
        if (sample.children.length === 0) return;
        fitModelToFootprint(sample, targetH);
        sample.updateMatrixWorld(true);

        let targetMesh: THREE.Mesh | null = null;
        sample.traverse((c) => {
          if (!targetMesh && c instanceof THREE.Mesh) targetMesh = c;
        });
        if (!targetMesh) return;

        const meshObj = targetMesh as THREE.Mesh;
        const geo = meshObj.geometry.clone();
        geo.applyMatrix4(meshObj.matrixWorld);
        trackGeo(geo);

        const inst = new THREE.InstancedMesh(geo, meshObj.material, placements.length);
        inst.receiveShadow = true;
        inst.castShadow = false;
        placements.forEach((p, i) => {
          dummy.position.set(p.x, 0, p.z);
          dummy.rotation.set(0, p.rotY, 0);
          dummy.scale.setScalar(p.scale);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.computeBoundingSphere();
        group.add(inst);
      } catch {
        // Skip failed prop instancing safely
      }
    });
  };

  loadInstancedProp(MODEL_URLS.city.debris, 0.42, [
    { x: -14, z: -15, rotY: 0.4, scale: 1.3 },
    { x: 15, z: -16, rotY: 1.2, scale: 1.1 },
    { x: -15, z: 16, rotY: 2.1, scale: 1.4 },
    { x: 16, z: 15, rotY: 0.8, scale: 1.2 },
    { x: -4, z: -3, rotY: 1.9, scale: 1.0 },
    { x: 5, z: 4, rotY: 2.8, scale: 1.1 },
    { x: -8, z: 12, rotY: 0.2, scale: 1.3 },
    { x: 9, z: -9, rotY: 1.1, scale: 1.2 },
  ]);

  loadInstancedProp(MODEL_URLS.city.tire, 0.65, [
    { x: -7.2, z: -5.4, rotY: 0.5, scale: 1.0 },
    { x: 11.4, z: 4.5, rotY: 1.8, scale: 1.0 },
    { x: -4.2, z: 18.2, rotY: 2.4, scale: 1.0 },
    { x: 7.4, z: -19.1, rotY: 0.9, scale: 1.0 },
    { x: -1.8, z: -10.5, rotY: 0.1, scale: 1.0 },
    { x: 2.0, z: 10.6, rotY: 1.2, scale: 1.0 },
  ]);

  loadInstancedProp(MODEL_URLS.city.trashcan, 1.05, [
    { x: -12.5, z: -19, rotY: 0.4, scale: 1.0 },
    { x: 12.5, z: -19, rotY: 2.1, scale: 1.0 },
    { x: -12.5, z: 19, rotY: 1.1, scale: 1.0 },
    { x: 12.5, z: 19, rotY: 2.7, scale: 1.0 },
  ]);

  // LOD Trees along urban planters & perimeter
  const treeSpots: Array<{ x: number; z: number; dead: boolean; h: number }> = [
    { x: -31, z: -26, dead: true, h: 6.2 },
    { x: 31, z: -26, dead: false, h: 6.8 },
    { x: -31, z: 26, dead: false, h: 6.5 },
    { x: 31, z: 26, dead: true, h: 5.8 },
    { x: -44, z: -28, dead: true, h: 7.5 },
    { x: 44, z: 28, dead: false, h: 7.2 },
    { x: -44, z: 32, dead: true, h: 6.9 },
    { x: 44, z: -30, dead: true, h: 7.1 },
  ];

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b332c, roughness: 0.92 });
  extraMaterials.push(trunkMat);

  for (const t of treeSpots) {
    const tLod = new THREE.LOD();
    tLod.position.set(t.x, 0, t.z);

    // Simple low-poly LOD proxy
    const lowTree = new THREE.Group();
    const trunk = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.14, 0.25, t.h * 0.6, 6)),
      trunkMat,
    );
    trunk.position.y = t.h * 0.3;
    lowTree.add(trunk);
    if (!t.dead) {
      const canopy = new THREE.Mesh(
        trackGeo(new THREE.ConeGeometry(1.4, t.h * 0.55, 6)),
        mats.grassGround,
      );
      canopy.position.y = t.h * 0.68;
      lowTree.add(canopy);
    }

    const highTree = new THREE.Group();
    const proxyClone = lowTree.clone();
    highTree.add(proxyClone);

    const nearDist = quality === 'low' ? 28 : 48;
    tLod.addLevel(highTree, 0);
    tLod.addLevel(lowTree, nearDist);
    lods.push({ lod: tLod, nearDist });
    group.add(tLod);

    if (Math.abs(t.x) < 36 && Math.abs(t.z) < 36) {
      addObstacle(t.x, t.z, 0.9, 0.9, t.h, false);
    }

    void loadGltfAsset(t.dead ? MODEL_URLS.city.tree_dead : MODEL_URLS.city.tree_live).then(
      (asset) => {
        if (!asset || disposed) return;
        try {
          const treeModel = cloneGltfScene(asset, false);
          if (treeModel.children.length === 0) return;
          fitModelToFootprint(treeModel, t.h);
          treeModel.rotation.y = Math.random() * Math.PI * 2;
          treeModel.traverse((c) => {
            if (c instanceof THREE.Mesh) {
              c.userData.canCastShadow = true;
              c.castShadow = enableShadows;
              c.receiveShadow = true;
            }
          });
          highTree.remove(proxyClone);
          highTree.add(treeModel);
        } catch {
          // Keep lowTree proxy
        }
      },
    );
  }

  // Quarantine perimeter concrete barricades
  const arenaHalf = 38;
  const perimeterWalls: Array<[number, number, number, number]> = [
    [0, -arenaHalf - 1.5, 80, 3],
    [0, arenaHalf + 1.5, 80, 3],
    [-arenaHalf - 1.5, 0, 3, 80],
    [arenaHalf + 1.5, 0, 3, 80],
  ];
  for (const [px, pz, pw, pd] of perimeterWalls) {
    const pGeo = trackGeo(new THREE.BoxGeometry(pw, 2.2, pd));
    const pMesh = new THREE.Mesh(pGeo, mats.hazardBarrier);
    pMesh.position.set(px, 1.1, pz);
    registerMesh(pMesh, false, true, true);
    group.add(pMesh);
  }

  scene.add(group);

  const zombieSpawnPoints = [
    new THREE.Vector3(-32, 0, 0),
    new THREE.Vector3(32, 0, 0),
    new THREE.Vector3(0, 0, -32),
    new THREE.Vector3(0, 0, 32),
    new THREE.Vector3(-32, 0, -32),
    new THREE.Vector3(32, 0, -32),
    new THREE.Vector3(-32, 0, 32),
    new THREE.Vector3(32, 0, 32),
    new THREE.Vector3(-14, 0, -33),
    new THREE.Vector3(14, 0, 33),
  ];

  const pickupSpawnPoints = [
    new THREE.Vector3(-5, 0, -6),
    new THREE.Vector3(6, 0, -5),
    new THREE.Vector3(-6, 0, 6),
    new THREE.Vector3(5, 0, 7),
    new THREE.Vector3(-16, 0, 0),
    new THREE.Vector3(16, 0, 0),
    new THREE.Vector3(0, 0, -17),
    new THREE.Vector3(0, 0, 17),
    new THREE.Vector3(-28, 0, -8),
    new THREE.Vector3(28, 0, 8),
  ];

  let activeQuality: GraphicsQuality = quality;

  return {
    group,
    obstacles,
    raycastTargets,
    zombieSpawnPoints,
    pickupSpawnPoints,
    arenaRadius: arenaHalf - 1.2,
    materials: mats,
    setQuality: (nextQuality: GraphicsQuality, ren: THREE.WebGLRenderer) => {
      activeQuality = nextQuality;
      mats.setQuality(nextQuality, ren);
      const nextDist = nextQuality === 'low' ? 30 : nextQuality === 'medium' ? 48 : 65;
      for (const item of lods) {
        if (item.lod.levels.length > 1) {
          item.lod.levels[1].distance = nextDist;
        }
      }
      // Enable/disable streetlamp & burning barrel PointLights based on quality
      const lightsOn = nextQuality !== 'low';
      for (const cl of cityLights) {
        cl.light.intensity = lightsOn ? cl.baseIntensity : 0;
      }
      for (const fl of fireSlots) {
        if (!lightsOn && fl.light) fl.light.intensity = 0;
      }
      if (nextQuality !== 'low' && pendingOuterBuildings.length > 0) {
        while (pendingOuterBuildings.length > 0) {
          pendingOuterBuildings.shift()?.();
        }
      }
    },
    update: (dt: number, elapsed: number) => {
      // Flickering fire lights & rising embers on burning barrels
      const lightsOn = activeQuality !== 'low';
      for (let i = 0; i < fireSlots.length; i++) {
        const slot = fireSlots[i];
        if (lightsOn && slot.light && slot.baseIntensity > 0) {
          const flicker =
            0.82 +
            Math.sin(elapsed * 13.5 + slot.phase) * 0.12 +
            Math.sin(elapsed * 29.0 + slot.phase * 1.7) * 0.08;
          slot.light.intensity = slot.baseIntensity * flicker;
        }
        const flame = slot.embers[0];
        if (flame) {
          const s = 0.88 + Math.sin(elapsed * 16 + slot.phase) * 0.16;
          flame.scale.set(s, 0.85 + Math.cos(elapsed * 19 + slot.phase) * 0.25, s);
        }
        for (let e = 1; e < slot.embers.length; e++) {
          const em = slot.embers[e];
          em.position.y += dt * (0.65 + e * 0.15);
          em.rotation.y += dt * 4;
          if (em.position.y > slot.baseY + 0.85) {
            em.position.y = slot.baseY + 0.05;
            em.position.x = (Math.random() - 0.5) * 0.24;
            em.position.z = (Math.random() - 0.5) * 0.24;
          }
        }
      }
    },
    dispose: () => {
      disposed = true;
      group.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) {
          obj.dispose();
        }
      });
      scene.remove(group);
      geometries.forEach((g) => g.dispose());
      extraMaterials.forEach((m) => m.dispose());
      mats.dispose();
    },
  };
}
