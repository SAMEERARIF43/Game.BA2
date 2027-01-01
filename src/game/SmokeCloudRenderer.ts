import { Color3, Mesh, MeshBuilder, RawTexture, Scene, StandardMaterial, Texture, Vector3 } from '@babylonjs/core';
import type { SmokeCloudEffect } from './tacticalEffects';

export const MAX_VISIBLE_CLOUDS = 24;
export const PUFFS_PER_CLOUD = 12;
const SIZE = 128;
const forward = Vector3.Forward();

function smooth(t: number): number {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

// Keep only the immutable pixels between deployments. The last cloud releases the GPU copy.
let pixels: Uint8Array | undefined;
function cloudPixels(): Uint8Array {
  if (pixels) return pixels;
  pixels = new Uint8Array(SIZE * SIZE * 4);
  const hash = (x: number, y: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  function noise(x: number, y: number): number {
    const i = Math.floor(x), j = Math.floor(y);
    const u = smooth(x - i), v = smooth(y - j);
    return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v)
      + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
  }
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = (x + 0.5) / SIZE, v = (y + 0.5) / SIZE;
      const r = 2 * Math.hypot(u - 0.5, v - 0.5);
      const n = noise(u * 5, v * 5) * 0.5 + noise(u * 13, v * 13) * 0.3
        + noise(u * 32, v * 32) * 0.15 + noise(u * 68, v * 68) * 0.05;
      const shade = 87 + n * 94 + v * 25;
      const i = (y * SIZE + x) * 4;
      pixels[i] = shade;
      pixels[i + 1] = shade + 5;
      pixels[i + 2] = shade + 11;
      pixels[i + 3] = 255 * smooth((1 - r) * 1.65) * smooth((1 - r + (n - 0.52) * 0.68) * 2.7);
    }
  }
  return pixels;
}

export class SmokeCloudRenderer {
  private readonly groups = new Map<SmokeCloudEffect, Mesh[]>();
  private material?: StandardMaterial;
  private readonly direction = new Vector3();

  constructor(private readonly scene: Scene) {}

  private makeMaterial(): StandardMaterial {
    const mask = RawTexture.CreateRGBATexture(cloudPixels(), SIZE, SIZE, this.scene, true, false);
    mask.name = 'smokeDensity';
    mask.wrapU = mask.wrapV = Texture.CLAMP_ADDRESSMODE;
    mask.hasAlpha = true;
    const mat = new StandardMaterial('smokeLayers', this.scene);
    mat.diffuseTexture = mask;
    mat.useAlphaFromDiffuseTexture = true;
    mat.transparencyMode = StandardMaterial.MATERIAL_ALPHABLEND;
    mat.disableLighting = true;
    mat.emissiveColor = Color3.White();
    mat.disableDepthWrite = true;
    mat.backFaceCulling = false;
    return mat;
  }

  public add(cloud: SmokeCloudEffect): void {
    const { x, y, z, radius } = cloud;
    if (this.groups.size >= MAX_VISIBLE_CLOUDS || this.groups.has(cloud)
      || ![x, y, z, radius].every(Number.isFinite) || radius <= 0 || radius > 100) return;
    this.material ??= this.makeMaterial();
    const puffs: Mesh[] = [];
    for (let i = 0; i < PUFFS_PER_CLOUD; i++) {
      const puff = i === 0 ? MeshBuilder.CreatePlane('smokePuff', { size: 1 }, this.scene)
        : puffs[0].clone('smokePuff');
      puff.material = this.material;
      puff.checkCollisions = false;
      puff.isPickable = false;
      puff.renderingGroupId = 0;
      puff.billboardMode = Mesh.BILLBOARDMODE_ALL;
      puffs.push(puff);
    }
    this.groups.set(cloud, puffs);
    this.update(cloud);
  }

  public update(cloud: SmokeCloudEffect): void {
    const puffs = this.groups.get(cloud);
    if (!puffs) return;
    const age = Math.max(0, cloud.maxLife - cloud.life);
    const bloom = smooth(age / 0.65);
    const opacity = (0.18 + 0.82 * smooth(age / 0.38)) * smooth(cloud.life / 1.1);
    const radius = cloud.radius * (0.32 + 0.68 * bloom);
    const centerY = cloud.y + 1.1; // Same center as bot and server sight tests.
    for (let i = 0; i < puffs.length - 1; i++) {
      const puff = puffs[i];
      const phase = i * 2.4 + age * 0.16 + cloud.x;
      // Offset + puff radius never exceeds the current envelope.
      const offset = radius * (i === 0 ? 0 : i < 3 ? 0.14 : 0.45 + 0.08 * Math.sin(phase * 2));
      const latitude = Math.sin(i * 4.1 + age * 0.24) * 0.85;
      const ring = offset * Math.cos(latitude);
      puff.position.set(cloud.x + Math.cos(phase) * ring, centerY + Math.sin(latitude) * offset,
        cloud.z + Math.sin(phase) * ring);
      puff.scaling.setAll(2 * (radius - offset));
      puff.rotation.z = i * 1.7 + age * (i % 2 ? -0.12 : 0.1);
      puff.visibility = opacity * 0.94;
    }

    // Once the camera passes a billboard it cannot obscure anything ahead.
    // Keep one layer just beyond the near plane, still behind the group-2 gun.
    const veil = puffs[puffs.length - 1];
    const camera = this.scene.activeCamera;
    const eye = camera?.globalPosition;
    const distance = eye ? Math.hypot(eye.x - cloud.x, eye.y - centerY, eye.z - cloud.z) : Infinity;
    veil.isVisible = distance < radius;
    if (camera && eye && veil.isVisible) {
      const near = Math.max(0.16, camera.minZ * 1.5);
      camera.getDirectionToRef(forward, this.direction);
      this.direction.scaleAndAddToRef(near, veil.position.copyFrom(eye));
      veil.scaling.setAll(near * 7);
      veil.visibility = opacity * 0.985 * smooth((1 - distance / radius) * 4);
    }
  }

  public remove(cloud: SmokeCloudEffect): void {
    const puffs = this.groups.get(cloud);
    if (!puffs) return;
    for (const puff of puffs) puff.dispose();
    this.groups.delete(cloud);
    if (!this.groups.size) {
      this.material?.dispose(false, true);
      this.material = undefined;
    }
  }
}
