import * as THREE from 'three';
import { loadPbrTextureSet, PbrSurfaceName } from './assets';
import { GraphicsQuality } from './types';

function createCanvas(size = 128): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeCanvasTex(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

export interface CityMaterialLibrary {
  asphalt: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  buildingConcrete: THREE.MeshStandardMaterial;
  buildingBrick: THREE.MeshStandardMaterial;
  rustMetal: THREE.MeshStandardMaterial;
  dirtGround: THREE.MeshStandardMaterial;
  grassGround: THREE.MeshStandardMaterial;
  sandbagCloth: THREE.MeshStandardMaterial;
  hazardBarrier: THREE.MeshStandardMaterial;
  crateWood: THREE.MeshStandardMaterial;
  windowDark: THREE.MeshStandardMaterial;
  fireEmber: THREE.MeshStandardMaterial;
  lampGlow: THREE.MeshStandardMaterial;
  lampDead: THREE.MeshStandardMaterial;
  setQuality: (quality: GraphicsQuality, renderer: THREE.WebGLRenderer) => void;
  dispose: () => void;
}

export function createCityMaterials(
  renderer: THREE.WebGLRenderer,
  initialQuality: GraphicsQuality,
): CityMaterialLibrary {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
  const fallbackTextures: THREE.Texture[] = [];

  // Instant lightweight fallback textures so the scene renders cleanly on frame 0
  const [asphC, asphCtx] = createCanvas(128);
  asphCtx.fillStyle = '#1d2127';
  asphCtx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 600; i++) {
    const v = 22 + Math.floor(Math.random() * 18);
    asphCtx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
    asphCtx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
  }
  const asphaltFallback = finalizeCanvasTex(asphC, 22, 22, maxAniso);
  fallbackTextures.push(asphaltFallback);

  const [hazC, hazCtx] = createCanvas(128);
  hazCtx.fillStyle = '#4e545c';
  hazCtx.fillRect(0, 0, 128, 128);
  hazCtx.fillStyle = '#b45309';
  for (let i = -128; i < 256; i += 28) {
    hazCtx.beginPath();
    hazCtx.moveTo(i, 0);
    hazCtx.lineTo(i + 14, 0);
    hazCtx.lineTo(i - 20, 128);
    hazCtx.lineTo(i - 34, 128);
    hazCtx.closePath();
    hazCtx.fill();
  }
  const hazFallback = finalizeCanvasTex(hazC, 2, 1, maxAniso);
  fallbackTextures.push(hazFallback);

  const [sandC, sandCtx] = createCanvas(128);
  sandCtx.fillStyle = '#6f6653';
  sandCtx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const v = 90 + Math.floor(Math.random() * 28);
    sandCtx.fillStyle = `rgba(${v},${v - 8},${v - 20},0.45)`;
    sandCtx.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
  }
  const sandFallback = finalizeCanvasTex(sandC, 2, 1, maxAniso);
  fallbackTextures.push(sandFallback);

  const asphalt = new THREE.MeshStandardMaterial({
    map: asphaltFallback,
    color: 0x8b929a,
    roughness: 0.9,
    metalness: 0.05,
    normalScale: new THREE.Vector2(1.05, 1.05),
  });
  const sidewalk = new THREE.MeshStandardMaterial({
    color: 0x767c84,
    roughness: 0.88,
    metalness: 0.05,
    normalScale: new THREE.Vector2(0.85, 0.85),
  });
  const buildingConcrete = new THREE.MeshStandardMaterial({
    color: 0x80848a,
    roughness: 0.88,
    metalness: 0.06,
    normalScale: new THREE.Vector2(1.0, 1.0),
  });
  const buildingBrick = new THREE.MeshStandardMaterial({
    color: 0x8f7a72,
    roughness: 0.9,
    metalness: 0.04,
    normalScale: new THREE.Vector2(1.15, 1.15),
  });
  const rustMetal = new THREE.MeshStandardMaterial({
    color: 0x8d796e,
    roughness: 0.72,
    metalness: 0.65,
    normalScale: new THREE.Vector2(1.1, 1.1),
  });
  const dirtGround = new THREE.MeshStandardMaterial({
    color: 0x6f6256,
    roughness: 0.96,
    metalness: 0.02,
    normalScale: new THREE.Vector2(1.1, 1.1),
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const grassGround = new THREE.MeshStandardMaterial({
    color: 0x5c6652,
    roughness: 0.95,
    metalness: 0.02,
    normalScale: new THREE.Vector2(1.0, 1.0),
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const sandbagCloth = new THREE.MeshStandardMaterial({
    map: sandFallback,
    roughness: 0.94,
    metalness: 0.02,
    normalScale: new THREE.Vector2(0.75, 0.75),
  });
  const hazardBarrier = new THREE.MeshStandardMaterial({
    map: hazFallback,
    roughness: 0.86,
    metalness: 0.1,
  });
  const crateWood = new THREE.MeshStandardMaterial({
    color: 0x574432,
    roughness: 0.86,
    metalness: 0.06,
  });
  const windowDark = new THREE.MeshStandardMaterial({
    color: 0x0b1016,
    roughness: 0.16,
    metalness: 0.7,
  });
  const fireEmber = new THREE.MeshStandardMaterial({
    color: 0xff6b2b,
    emissive: 0xff5a1f,
    emissiveIntensity: 2.6,
    roughness: 0.5,
  });
  const lampGlow = new THREE.MeshStandardMaterial({
    color: 0xffcf88,
    emissive: 0xff9b38,
    emissiveIntensity: 2.1,
    roughness: 0.25,
  });
  const lampDead = new THREE.MeshStandardMaterial({
    color: 0x2a2f36,
    roughness: 0.65,
    metalness: 0.5,
  });

  const materials: THREE.Material[] = [
    asphalt,
    sidewalk,
    buildingConcrete,
    buildingBrick,
    rustMetal,
    dirtGround,
    grassGround,
    sandbagCloth,
    hazardBarrier,
    crateWood,
    windowDark,
    fireEmber,
    lampGlow,
    lampDead,
  ];

  // Track loaded Poly Haven maps per material so toggling Low <-> Medium/High is instant
  const pbrBindings: Array<{
    surface: PbrSurfaceName;
    mat: THREE.MeshStandardMaterial;
    rx: number;
    ry: number;
    normalMap?: THREE.Texture;
    roughnessMap?: THREE.Texture;
  }> = [
    { surface: 'asphalt', mat: asphalt, rx: 22, ry: 22 },
    { surface: 'concrete', mat: sidewalk, rx: 6, ry: 6 },
    { surface: 'concrete', mat: buildingConcrete, rx: 3, ry: 4 },
    { surface: 'brick', mat: buildingBrick, rx: 3, ry: 4 },
    { surface: 'rust', mat: rustMetal, rx: 2, ry: 2 },
    { surface: 'dirt', mat: dirtGround, rx: 8, ry: 8 },
    { surface: 'grass', mat: grassGround, rx: 10, ry: 10 },
  ];

  let detailLoaded = false;
  let currentQuality: GraphicsQuality = initialQuality;

  const hydrateMaps = (quality: GraphicsQuality, ren: THREE.WebGLRenderer) => {
    const includeDetail = quality !== 'low';
    const aniso = quality === 'high' ? Math.min(8, ren.capabilities.getMaxAnisotropy() || 1) : quality === 'medium' ? 4 : 1;

    for (const binding of pbrBindings) {
      void loadPbrTextureSet(binding.surface, binding.rx, binding.ry, includeDetail, aniso).then(
        (set) => {
          if (!set) return;
          binding.mat.map = set.map;
          if (set.normalMap) binding.normalMap = set.normalMap;
          if (set.roughnessMap) binding.roughnessMap = set.roughnessMap;

          const showDetail = currentQuality !== 'low';
          binding.mat.normalMap = showDetail ? binding.normalMap ?? null : null;
          binding.mat.roughnessMap = showDetail ? binding.roughnessMap ?? null : null;
          binding.mat.needsUpdate = true;
        },
      );
    }
    if (includeDetail) detailLoaded = true;
  };

  hydrateMaps(initialQuality, renderer);

  return {
    asphalt,
    sidewalk,
    buildingConcrete,
    buildingBrick,
    rustMetal,
    dirtGround,
    grassGround,
    sandbagCloth,
    hazardBarrier,
    crateWood,
    windowDark,
    fireEmber,
    lampGlow,
    lampDead,
    setQuality: (quality: GraphicsQuality, ren: THREE.WebGLRenderer) => {
      currentQuality = quality;
      const showDetail = quality !== 'low';
      if (showDetail && !detailLoaded) {
        hydrateMaps(quality, ren);
      }
      for (const binding of pbrBindings) {
        binding.mat.normalMap = showDetail ? binding.normalMap ?? null : null;
        binding.mat.roughnessMap = showDetail ? binding.roughnessMap ?? null : null;
        binding.mat.needsUpdate = true;
      }
    },
    dispose: () => {
      fallbackTextures.forEach((t) => t.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
