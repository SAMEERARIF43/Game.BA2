import {
  BaseTexture,
  Color3,
  DynamicTexture,
  Engine,
  Light,
  Material,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
  RawCubeTexture,
  RawTexture,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { BuiltMapResources, MapDefinition } from './types';
import { MapCatalogEntry } from './mapCatalog';
import {
  applyProceduralSurfaceToMaterial,
  SurfacePresetId,
  SurfaceTextureOptions,
} from '../game/proceduralTextures';

export function hydrateMapDefinition(entry: MapCatalogEntry): MapDefinition {
  return {
    ...entry,
    sunDirection: new Vector3(entry.sunDirection.x, entry.sunDirection.y, entry.sunDirection.z),
    sunPosition: new Vector3(entry.sunPosition.x, entry.sunPosition.y, entry.sunPosition.z),
    blueSpawns: entry.blueSpawns.map((p) => new Vector3(p.x, p.y, p.z)),
    redSpawns: entry.redSpawns.map((p) => new Vector3(p.x, p.y, p.z)),
    waypoints: entry.waypoints.map((p) => new Vector3(p.x, p.y, p.z)),
    bombSites: entry.bombSites.map((s) => ({
      ...s,
      position: new Vector3(s.position.x, s.position.y, s.position.z),
    })),
    previewCameraTarget: new Vector3(
      entry.previewCameraTarget.x,
      entry.previewCameraTarget.y,
      entry.previewCameraTarget.z
    ),
  };
}

function hash2D(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(x: number, y: number, period: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const wrap = (val: number) => ((val % period) + period) % period;
  const x0 = wrap(xi);
  const x1 = wrap(xi + 1);
  const y0 = wrap(yi);
  const y1 = wrap(yi + 1);

  const a = hash2D(x0, y0);
  const b = hash2D(x1, y0);
  const c = hash2D(x0, y1);
  const d = hash2D(x1, y1);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbmTileable(u: number, v: number, baseFreq: number): number {
  let sum = 0;
  let amp = 0.55;
  let freq = baseFreq;
  for (let i = 0; i < 3; i++) {
    sum += amp * smoothNoise(u * freq, v * freq, freq);
    freq *= 2;
    amp *= 0.5;
  }
  return sum;
}

export class MapBuildContext {
  public readonly scene: Scene;
  public readonly shadowGenerator: ShadowGenerator | null;
  public staticGeometryStats = { beforeMeshCount: 0, afterMeshCount: 0, mergedGroupCount: 0 };
  private contactOcclusionMaterial: StandardMaterial | null = null;
  public readonly resources: BuiltMapResources = {
    nodes: [],
    materials: [],
    textures: [],
    lights: [],
  };

  constructor(scene: Scene, shadowGenerator: ShadowGenerator | null) {
    this.scene = scene;
    this.shadowGenerator = shadowGenerator;
  }

  public finalizeStaticGeometry(): void {
    const before = this.resources.nodes.filter((node): node is Mesh => node instanceof Mesh).length;
    this.staticGeometryStats.beforeMeshCount = before;

    const groups = new Map<string, Mesh[]>();
    const shadowMap = this.shadowGenerator?.getShadowMap();

    for (const node of this.resources.nodes) {
      if (!(node instanceof Mesh)) continue;
      if (node.name === 'skyDome' || node.infiniteDistance) continue;
      if (node.checkCollisions || node.isPickable) continue;
      if (node.renderingGroupId !== 0) continue;
      if (!node.material) continue;

      const receiveShadows = node.receiveShadows ? 1 : 0;
      const castShadows = shadowMap?.renderList?.includes(node) ? 1 : 0;
      const key = `${node.material.uniqueId}:${receiveShadows}:${castShadows}`;
      const group = groups.get(key);
      if (group) {
        group.push(node);
      } else {
        groups.set(key, [node]);
      }
    }

    const mergedSources = new Set<Mesh>();
    let mergedGroupCount = 0;

    for (const group of groups.values()) {
      if (group.length < 2) continue;

      const receiveShadows = group[0].receiveShadows;
      const castShadows = shadowMap?.renderList?.includes(group[0]) ?? false;
      const merged = Mesh.MergeMeshes(group, true, true, undefined, false, false);
      if (!merged) continue;

      merged.receiveShadows = receiveShadows;
      merged.isPickable = false;
      merged.checkCollisions = false;
      this.trackNode(merged);
      if (castShadows && this.shadowGenerator) {
        this.shadowGenerator.addShadowCaster(merged);
      }

      for (const source of group) mergedSources.add(source);
      mergedGroupCount++;
    }

    if (mergedSources.size > 0) {
      this.resources.nodes = this.resources.nodes.filter((node) => !mergedSources.has(node as Mesh));
      const renderList = shadowMap?.renderList;
      if (renderList) {
        for (const source of mergedSources) {
          const sourceIndex = renderList.indexOf(source);
          if (sourceIndex >= 0) renderList.splice(sourceIndex, 1);
        }
      }
    }

    for (const node of this.resources.nodes) {
      if (node instanceof Mesh && node.name !== 'skyDome' && !node.infiniteDistance) {
        node.freezeWorldMatrix();
      }
    }

    for (const material of this.resources.materials) {
      if (material.name !== 'skyDomeMat') {
        material.freeze();
      }
    }

    const after = this.resources.nodes.filter((node): node is Mesh => node instanceof Mesh).length;
    this.staticGeometryStats.afterMeshCount = after;
    this.staticGeometryStats.mergedGroupCount = mergedGroupCount;
  }

  public trackNode<T extends TransformNode>(node: T): T {
    this.resources.nodes.push(node);
    return node;
  }

  public trackMaterial<T extends Material>(mat: T): T {
    this.resources.materials.push(mat);
    return mat;
  }

  public trackTexture<T extends BaseTexture>(tex: T): T {
    this.resources.textures.push(tex);
    return tex;
  }

  public trackLight<T extends Light>(light: T): T {
    this.resources.lights.push(light);
    return light;
  }

  public addAreaPointLight(
    name: string,
    pos: Vector3,
    color: Color3,
    intensity: number,
    range: number
  ): PointLight {
    const light = new PointLight(name, pos, this.scene);
    light.diffuse = color;
    light.specular = color.scale(0.35);
    light.intensity = intensity;
    light.range = range;
    light.shadowEnabled = false;
    return this.trackLight(light);
  }

  public createBox(
    name: string,
    pos: Vector3,
    size: Vector3,
    mat: Material,
    options?: {
      rot?: Vector3;
      collisions?: boolean;
      castShadow?: boolean;
      receiveShadows?: boolean;
      pickable?: boolean;
    }
  ): Mesh {
    const mesh = MeshBuilder.CreateBox(
      name,
      { width: size.x, height: size.y, depth: size.z },
      this.scene
    );
    mesh.position.copyFrom(pos);
    if (options?.rot) {
      mesh.rotation.copyFrom(options.rot);
    }
    mesh.material = mat;
    mesh.checkCollisions = options?.collisions ?? true;
    mesh.receiveShadows = options?.receiveShadows ?? true;
    mesh.isPickable = options?.pickable ?? true;
    if ((options?.castShadow ?? true) && this.shadowGenerator) {
      this.shadowGenerator.addShadowCaster(mesh);
    }
    this.trackNode(mesh);

    const baseY = pos.y - size.y * 0.5;
    if (
      (options?.collisions ?? true) &&
      (options?.pickable ?? true) &&
      Math.abs(baseY) <= 0.08 &&
      size.y >= 0.35 &&
      size.x >= 0.6 &&
      size.z >= 0.6
    ) {
      this.addContactOcclusion(name, pos, size, options?.rot?.y ?? 0);
    }

    return mesh;
  }

  public addArchitecturalWallTrim(
    name: string,
    center: Vector3,
    size: Vector3,
    mat: Material
  ): void {
    const trimOptions = { collisions: false, castShadow: false, pickable: false };
    const alongX = size.x >= size.z;
    const capSize = new Vector3(size.x + 0.14, 0.16, size.z + 0.14);
    this.createBox(
      `${name}_cornice`,
      new Vector3(center.x, center.y + size.y * 0.5 + 0.03, center.z),
      capSize,
      mat,
      trimOptions
    );
    this.createBox(
      `${name}_plinth`,
      new Vector3(center.x, center.y - size.y * 0.5 + 0.12, center.z),
      new Vector3(size.x + 0.08, 0.24, size.z + 0.08),
      mat,
      trimOptions
    );

    const length = alongX ? size.x : size.z;
    const count = Math.floor((length - 1) / 8);
    for (let i = 1; i <= count; i++) {
      const offset = (i / (count + 1) - 0.5) * length;
      const pilasterSize = alongX
        ? new Vector3(0.24, size.y, size.z + 0.12)
        : new Vector3(size.x + 0.12, size.y, 0.24);
      this.createBox(
        `${name}_pilaster_${i}`,
        new Vector3(center.x + (alongX ? offset : 0), center.y, center.z + (alongX ? 0 : offset)),
        pilasterSize,
        mat,
        trimOptions
      );
    }
  }

  private addContactOcclusion(name: string, pos: Vector3, size: Vector3, yaw: number): void {
    if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') return;
    if (!this.contactOcclusionMaterial) {
      const texture = this.trackTexture(
        new DynamicTexture('mapContactOcclusionTexture', { width: 128, height: 128 }, this.scene, true)
      );
      const context = texture.getContext() as unknown as CanvasRenderingContext2D;
      if (typeof context.createRadialGradient === 'function') {
        const gradient = context.createRadialGradient(64, 64, 6, 64, 64, 64);
        gradient.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
        gradient.addColorStop(0.58, 'rgba(0, 0, 0, 0.2)');
        gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
        context.fillStyle = gradient;
      } else {
        context.fillStyle = 'rgba(0, 0, 0, 0.22)';
      }
      context.fillRect(0, 0, 128, 128);
      texture.update();
      const material = this.trackMaterial(new StandardMaterial('mapContactOcclusionMaterial', this.scene));
      material.disableLighting = true;
      material.backFaceCulling = false;
      material.diffuseTexture = texture;
      material.useAlphaFromDiffuseTexture = true;
      material.alpha = 0.62;
      material.zOffset = -1;
      this.contactOcclusionMaterial = material;
    }

    const patch = MeshBuilder.CreatePlane(
      `${name}_contactOcclusion`,
      { width: size.x + 0.28, height: size.z + 0.28 },
      this.scene
    );
    patch.position.set(pos.x, Math.max(0.008, pos.y - size.y * 0.5 + 0.008), pos.z);
    patch.rotation.set(-Math.PI * 0.5, yaw, 0);
    patch.material = this.contactOcclusionMaterial;
    patch.checkCollisions = false;
    patch.isPickable = false;
    patch.receiveShadows = false;
    this.trackNode(patch);
  }

  public createRamp(
    name: string,
    bottomCenter: Vector3,
    width: number,
    height: number,
    runLength: number,
    yawRad: number,
    mat: Material
  ): Mesh {
    const slopeLen = Math.hypot(runLength, height);
    const angle = Math.atan2(height, runLength);
    const mesh = MeshBuilder.CreateBox(
      name,
      { width, height: 0.24, depth: slopeLen },
      this.scene
    );

    const forwardX = Math.sin(yawRad);
    const forwardZ = Math.cos(yawRad);
    mesh.position.set(
      bottomCenter.x + forwardX * (runLength * 0.5),
      bottomCenter.y + height * 0.5 - 0.1,
      bottomCenter.z + forwardZ * (runLength * 0.5)
    );
    mesh.rotation.set(-angle, yawRad, 0);
    mesh.material = mat;
    mesh.checkCollisions = true;
    mesh.receiveShadows = true;
    if (this.shadowGenerator) {
      this.shadowGenerator.addShadowCaster(mesh);
    }
    return this.trackNode(mesh);
  }

  public createPerimeterWalls(
    halfExtent: number,
    height: number,
    mat: Material
  ): void {
    const span = halfExtent * 2 + 1;
    this.createBox('wall_n', new Vector3(0, height * 0.5, halfExtent + 0.5), new Vector3(span, height, 1), mat);
    this.createBox('wall_s', new Vector3(0, height * 0.5, -halfExtent - 0.5), new Vector3(span, height, 1), mat);
    this.createBox('wall_e', new Vector3(halfExtent + 0.5, height * 0.5, 0), new Vector3(1, height, span - 2), mat);
    this.createBox('wall_w', new Vector3(-halfExtent - 0.5, height * 0.5, 0), new Vector3(1, height, span - 2), mat);

    const trimOpts = { collisions: false as const, castShadow: false as const };
    this.createBox('wall_n_kick', new Vector3(0, 0.2, halfExtent + 0.08), new Vector3(span, 0.4, 1.16), mat, trimOpts);
    this.createBox('wall_s_kick', new Vector3(0, 0.2, -halfExtent - 0.08), new Vector3(span, 0.4, 1.16), mat, trimOpts);
    this.createBox('wall_e_kick', new Vector3(halfExtent + 0.08, 0.2, 0), new Vector3(1.16, 0.4, span - 2), mat, trimOpts);
    this.createBox('wall_w_kick', new Vector3(-halfExtent - 0.08, 0.2, 0), new Vector3(1.16, 0.4, span - 2), mat, trimOpts);
    this.createBox('wall_n_cap', new Vector3(0, height - 0.14, halfExtent + 0.08), new Vector3(span, 0.28, 1.16), mat, trimOpts);
    this.createBox('wall_s_cap', new Vector3(0, height - 0.14, -halfExtent - 0.08), new Vector3(span, 0.28, 1.16), mat, trimOpts);
    this.createBox('wall_e_cap', new Vector3(halfExtent + 0.08, height - 0.14, 0), new Vector3(1.16, 0.28, span - 2), mat, trimOpts);
    this.createBox('wall_w_cap', new Vector3(-halfExtent - 0.08, height - 0.14, 0), new Vector3(1.16, 0.28, span - 2), mat, trimOpts);

    for (let t = -halfExtent + 6; t < halfExtent - 2; t += 6) {
      this.createBox(`wall_n_rib_${t}`, new Vector3(t, height * 0.5, halfExtent + 0.06), new Vector3(0.16, height, 1.1), mat, trimOpts);
      this.createBox(`wall_s_rib_${t}`, new Vector3(t, height * 0.5, -halfExtent - 0.06), new Vector3(0.16, height, 1.1), mat, trimOpts);
      this.createBox(`wall_e_rib_${t}`, new Vector3(halfExtent + 0.06, height * 0.5, t), new Vector3(1.1, height, 0.16), mat, trimOpts);
      this.createBox(`wall_w_rib_${t}`, new Vector3(-halfExtent - 0.06, height * 0.5, t), new Vector3(1.1, height, 0.16), mat, trimOpts);
    }

    this.addArchitecturalWallTrim('wall_n_detail', new Vector3(0, height * 0.5, halfExtent + 0.5), new Vector3(span, height, 1), mat);
    this.addArchitecturalWallTrim('wall_s_detail', new Vector3(0, height * 0.5, -halfExtent - 0.5), new Vector3(span, height, 1), mat);
    this.addArchitecturalWallTrim('wall_e_detail', new Vector3(halfExtent + 0.5, height * 0.5, 0), new Vector3(1, height, span - 2), mat);
    this.addArchitecturalWallTrim('wall_w_detail', new Vector3(-halfExtent - 0.5, height * 0.5, 0), new Vector3(1, height, span - 2), mat);
  }

  public createSkyDomeAndEnvironment(def: MapDefinition): Mesh | null {
    // NullEngine has neither a sky canvas nor WebGL cube texture support.
    if (!this.scene.getEngine().getRenderingCanvas()) return null;
    const urban = def.id === 'urban';
    const zenithSrgb = Color3.FromHexString(def.skyZenithHex);
    const horizonSrgb = Color3.FromHexString(def.skyHorizonHex);
    const groundSrgb = Color3.FromHexString(def.ambientGroundHex);
    const sunSrgb = Color3.FromHexString(def.sunColorHex);
    const zenith = zenithSrgb.toLinearSpace();
    const horizon = horizonSrgb.toLinearSpace();
    const ground = groundSrgb.toLinearSpace();
    const sunCol = sunSrgb.toLinearSpace();
    const sunTo = def.sunDirection.clone().scale(-1).normalize();

    // 1. High-resolution Procedural Sky Dome with atmospheric scattering, layered clouds & sun corona
    const skyTex = this.trackTexture(
      new DynamicTexture('skyDomeTex', { width: 1024, height: 512 }, this.scene, false)
    );
    const sctx = skyTex.getContext() as unknown as CanvasRenderingContext2D;
    const grad = sctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, def.skyZenithHex);
    grad.addColorStop(urban ? 0.25 : 0.32, def.skyHex);
    if (urban) grad.addColorStop(0.365, '#ce8590');
    grad.addColorStop(0.45, def.skyHorizonHex);
    grad.addColorStop(0.56, def.fogHex);
    grad.addColorStop(0.7, def.fogHex);
    grad.addColorStop(1.0, def.ambientGroundHex);
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 1024, 512);

    const sunAzimuth = Math.atan2(sunTo.x, sunTo.z);
    const sunU = urban ? 0.75 + sunAzimuth / (Math.PI * 2) : (((sunAzimuth / (Math.PI * 2)) % 1) + 1) % 1;
    const sunY = Math.max(36, Math.min(230, 236 - sunTo.y * 170));
    const sx = sunU * 1024;
    const rCol = Math.round(sunSrgb.r * 255);
    const gCol = Math.round(sunSrgb.g * 255);
    const bCol = Math.round(sunSrgb.b * 255);
    const sunGrad = sctx.createRadialGradient(sx, sunY, 2, sx, sunY, 156);
    sunGrad.addColorStop(0, 'rgba(255, 253, 247, 0.92)');
    sunGrad.addColorStop(0.1, `rgba(${rCol}, ${gCol}, ${bCol}, 0.48)`);
    sunGrad.addColorStop(0.42, `rgba(${rCol}, ${gCol}, ${bCol}, 0.16)`);
    sunGrad.addColorStop(1, 'rgba(255,255,255,0)');
    sctx.fillStyle = sunGrad;
    sctx.fillRect(0, 0, 1024, 512);
    const sunDisc = sctx.createRadialGradient(sx, sunY, 0, sx, sunY, 13);
    sunDisc.addColorStop(0, 'rgba(255,255,250,0.98)');
    sunDisc.addColorStop(0.62, 'rgba(255,244,218,0.9)');
    sunDisc.addColorStop(1, 'rgba(255,236,202,0)');
    sctx.fillStyle = sunDisc;
    sctx.fillRect(sx - 13, sunY - 13, 26, 26);

    if (typeof sctx.createRadialGradient === 'function' && typeof sctx.ellipse === 'function') {
      const cloudLayers = [
        { columns: 7, rows: 4, frequency: 3, threshold: 0.48, alpha: 0.09, width: 1.65, height: 1.65 },
        { columns: 14, rows: 7, frequency: 7, threshold: 0.5, alpha: 0.075, width: 1.35, height: 1.4 },
        { columns: 28, rows: 12, frequency: 13, threshold: 0.52, alpha: 0.045, width: 1.2, height: 1.1 },
      ];
      for (let layer = 0; layer < cloudLayers.length; layer++) {
        const cloudLayer = cloudLayers[layer];
        for (let row = 0; row < cloudLayer.rows; row++) {
          for (let column = 0; column < cloudLayer.columns; column++) {
            const u = (column + 0.5) / cloudLayer.columns;
            const v = (row + 0.5) / cloudLayer.rows;
            const density = fbmTileable(u + layer * 0.13, v - layer * 0.17, cloudLayer.frequency);
            const coverage = Math.max(0, Math.min(1, (density - cloudLayer.threshold) * 5));
            if (coverage < 0.08) continue;

            const cellW = 1024 / cloudLayer.columns;
            const cellH = 176 / cloudLayer.rows;
            const cx = (u + (hash2D(column, row + layer * 9) - 0.5) * 0.35 / cloudLayer.columns) * 1024;
            const cy = 28 + v * 176 + (hash2D(row + 5, column + layer) - 0.5) * 20;
            const radius = cellW * cloudLayer.width * 0.5;
            const radiusY = cellH * cloudLayer.height * 0.5;
            const sunDistance = Math.abs(cx - sx);
            const wrappedSunDistance = Math.min(sunDistance, 1024 - sunDistance);
            const highlight = Math.max(0, 1 - wrappedSunDistance / 260) * (1 - Math.abs(cy - sunY) / 190);
            const cloudAlpha = coverage * cloudLayer.alpha;
            const cloudGrad = sctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
            cloudGrad.addColorStop(0, `rgba(235, 241, 247, ${(cloudAlpha + highlight * 0.075).toFixed(3)})`);
            cloudGrad.addColorStop(0.55, `rgba(208, 222, 235, ${(cloudAlpha * 0.56 + highlight * 0.04).toFixed(3)})`);
            cloudGrad.addColorStop(1, 'rgba(210,220,232,0)');
            sctx.fillStyle = cloudGrad;
            sctx.beginPath();
            sctx.ellipse(cx, cy, radius, radiusY, 0, 0, Math.PI * 2);
            sctx.fill();
          }
        }
      }
    }

    // Subtle distant horizon skyline / ridge silhouette haze
    sctx.fillStyle = 'rgba(10, 14, 20, 0.14)';
    for (let x = 0; x < 1024; x += 24) {
      const h = 10 + hash2D(x * 0.17, 4.9) * 24;
      sctx.fillRect(x, 260 - h, 25, h);
    }

    if (urban) {
      // Two fixed skyline layers behind the perimeter. Bake roof lines and windows once.
      for (let layer = 0; layer < 2; layer++) {
        for (let x = 0; x < 1024; x += 16) {
          const seed = hash2D(x + layer, 11);
          const top = Math.floor(229 + layer * 12 - seed * (layer ? 48 : 66));
          const left = x + layer * 7;
          const width = 9 + Math.floor(hash2D(x, layer) * 10);
          sctx.fillStyle = layer ? 'rgba(54,62,86,0.68)' : 'rgba(98,85,111,0.42)';
          sctx.fillRect(left, top, width, 256 - top);
          const crown = Math.floor(hash2D(x, 18) * 6);
          sctx.fillRect(left + 2, top - crown, width * 0.5, crown);
          if (seed > 0.8) {
            sctx.fillRect(left + 4, top - 12, 1, 12 - crown);
            sctx.fillStyle = '#ff835e';
            sctx.fillRect(left + 4, top - 12, 1, 1);
          }
          sctx.fillStyle = 'rgba(255,185,141,0.17)';
          sctx.fillRect(left, top, width * 0.23, 256 - top);
          sctx.fillStyle = layer ? 'rgba(255,212,149,0.54)' : 'rgba(255,213,183,0.34)';
          for (let y = top + 3; y < 244; y += 3) {
            for (let col = left + 1; col < left + width - 2; col += 3) {
              if (hash2D(col, y) > 0.72) sctx.fillRect(col, y, 1.5, 1);
            }
          }
        }
      }
    }
    // Sphere v=0 is the zenith. Preserve the existing orientation on the other maps.
    skyTex.update(!urban);

    const skyMat = this.trackMaterial(new StandardMaterial('skyDomeMat', this.scene));
    skyMat.disableLighting = true;
    skyMat.backFaceCulling = false;
    skyMat.emissiveTexture = skyTex;
    skyMat.fogEnabled = false;

    const skyDome = MeshBuilder.CreateSphere(
      'skyDome',
      { diameter: 240, segments: 20, sideOrientation: Mesh.BACKSIDE },
      this.scene
    );
    skyDome.material = skyMat;
    skyDome.isPickable = false;
    skyDome.checkCollisions = false;
    skyDome.infiniteDistance = true;
    skyDome.applyFog = false;
    this.trackNode(skyDome);

    // 2. High-detail 64x64 Procedural IBL Environment Cube Texture for crisp PBR metallic reflections
    const size = 64;
    const caps = this.scene.getEngine().getCaps();
    const useHdrFloat = Boolean(caps.textureFloat && caps.textureFloatLinearFiltering && caps.textureFloatRender);
    const faces: Array<Float32Array | Uint8Array> = [];
    const faceDirs = [
      (u: number, v: number) => new Vector3(1, -v, -u), // +X
      (u: number, v: number) => new Vector3(-1, -v, u), // -X
      (u: number, v: number) => new Vector3(u, 1, v), // +Y
      (u: number, v: number) => new Vector3(u, -1, -v), // -Y
      (u: number, v: number) => new Vector3(u, -v, 1), // +Z
      (u: number, v: number) => new Vector3(-u, -v, -1), // -Z
    ];
    const fillDir = new Vector3(-sunTo.x, 0.45, -sunTo.z).normalize();

    for (let f = 0; f < 6; f++) {
      const buf = useHdrFloat
        ? new Float32Array(size * size * 4)
        : new Uint8Array(size * size * 4);
      const dirFn = faceDirs[f];
      for (let y = 0; y < size; y++) {
        const v = ((y + 0.5) / size) * 2 - 1;
        for (let x = 0; x < size; x++) {
          const u = ((x + 0.5) / size) * 2 - 1;
          const d = dirFn(u, v).normalize();

          let r: number;
          let g: number;
          let b: number;
          if (d.y >= 0) {
            const t = Math.pow(d.y, 0.48);
            const horizonBoost = Math.pow(1 - d.y, 5) * 0.14;
            r = horizon.r + (zenith.r - horizon.r) * t + horizonBoost * sunCol.r;
            g = horizon.g + (zenith.g - horizon.g) * t + horizonBoost * sunCol.g;
            b = horizon.b + (zenith.b - horizon.b) * t + horizonBoost * sunCol.b;
          } else {
            const t = Math.min(1, Math.pow(-d.y, 0.48));
            r = horizon.r * 0.62 + (ground.r - horizon.r * 0.62) * t;
            g = horizon.g * 0.62 + (ground.g - horizon.g * 0.62) * t;
            b = horizon.b * 0.62 + (ground.b - horizon.b * 0.62) * t;
          }

          // Sharp primary sun specular lobe + broad atmospheric scatter + cool counter-sky bounce
          const sunDot = Math.max(0, Vector3.Dot(d, sunTo));
          const sunLobe = Math.pow(sunDot, 22) * 1.45 + Math.pow(sunDot, 4) * 0.22;
          const fillDot = Math.max(0, Vector3.Dot(d, fillDir));
          const fillLobe = Math.pow(fillDot, 5) * 0.18;
          r = r + sunCol.r * sunLobe + zenith.r * fillLobe;
          g = g + sunCol.g * sunLobe + zenith.g * fillLobe;
          b = b + sunCol.b * sunLobe + zenith.b * fillLobe;

          if (!useHdrFloat) {
            r = Math.min(1, r);
            g = Math.min(1, g);
            b = Math.min(1, b);
          } else {
            r = Math.min(4.5, r);
            g = Math.min(4.5, g);
            b = Math.min(4.5, b);
          }

          const idx = (y * size + x) * 4;
          if (useHdrFloat) {
            buf[idx] = r;
            buf[idx + 1] = g;
            buf[idx + 2] = b;
          } else {
            const rSrgb = r <= 0.0031308 ? r * 12.92 : 1.055 * Math.pow(r, 1 / 2.4) - 0.055;
            const gSrgb = g <= 0.0031308 ? g * 12.92 : 1.055 * Math.pow(g, 1 / 2.4) - 0.055;
            const bSrgb = b <= 0.0031308 ? b * 12.92 : 1.055 * Math.pow(b, 1 / 2.4) - 0.055;
            buf[idx] = Math.round(Math.min(1, rSrgb) * 255);
            buf[idx + 1] = Math.round(Math.min(1, gSrgb) * 255);
            buf[idx + 2] = Math.round(Math.min(1, bSrgb) * 255);
          }
          buf[idx + 3] = useHdrFloat ? 1 : 255;
        }
      }
      faces.push(buf);
    }

    const envCube = this.trackTexture(
      new RawCubeTexture(
        this.scene,
        faces,
        size,
        Engine.TEXTUREFORMAT_RGBA,
        useHdrFloat ? Engine.TEXTURETYPE_FLOAT : Engine.TEXTURETYPE_UNSIGNED_BYTE,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE
      )
    );
    envCube.gammaSpace = !useHdrFloat;
    this.scene.environmentTexture = envCube;
    this.scene.environmentIntensity = useHdrFloat ? 1.12 : 1.18;
    return skyDome;
  }

  public createNormalTexture(
    name: string,
    size: number,
    heightFn: (u: number, v: number) => number,
    strength: number,
    uScale = 1,
    vScale = 1
  ): RawTexture {
    const heights = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        heights[y * size + x] = heightFn(u, v);
      }
    }

    const rgba = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;

        const hL = heights[y * size + xm];
        const hR = heights[y * size + xp];
        const hU = heights[ym * size + x];
        const hD = heights[yp * size + x];

        const dx = (hL - hR) * strength;
        const dy = (hU - hD) * strength;
        const dz = 1.0;
        const invLen = 1 / Math.hypot(dx, dy, dz);

        const idx = (y * size + x) * 4;
        rgba[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
        rgba[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
        rgba[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
        rgba[idx + 3] = 255;
      }
    }

    const tex = this.trackTexture(
      new RawTexture(
        rgba,
        size,
        size,
        Engine.TEXTUREFORMAT_RGBA,
        this.scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
        Engine.TEXTURETYPE_UNSIGNED_BYTE
      )
    );
    tex.wrapU = Texture.WRAP_ADDRESSMODE;
    tex.wrapV = Texture.WRAP_ADDRESSMODE;
    tex.uScale = uScale;
    tex.vScale = vScale;
    return tex;
  }

  public createFlatMaterial(
    name: string,
    hex: string,
    metallic = 0.08,
    roughness = 0.72
  ): PBRMaterial {
    const mat = new PBRMaterial(name, this.scene);
    mat.maxSimultaneousLights = 6;
    mat.albedoColor = Color3.FromHexString(hex);
    mat.metallic = metallic;
    mat.roughness = roughness;
    mat.environmentIntensity = 0.72;
    if (metallic > 0.35) {
      mat.clearCoat.isEnabled = true;
      mat.clearCoat.intensity = 0.16;
      mat.clearCoat.roughness = Math.min(0.32, roughness);
    }
    return this.trackMaterial(mat);
  }

  public createProceduralMaterial(
    name: string,
    kind: SurfacePresetId,
    options: SurfaceTextureOptions & {
      bumpLevel?: number;
      clearCoat?: number;
      environmentIntensity?: number;
    } = {}
  ): PBRMaterial {
    const mat = new PBRMaterial(name, this.scene);
    mat.maxSimultaneousLights = 6;
    const textures = applyProceduralSurfaceToMaterial(this.scene, mat, name, kind, {
      size: options.size ?? 128,
      ...options,
    });
    for (const tex of textures) {
      this.trackTexture(tex);
    }
    if (options.environmentIntensity !== undefined) {
      mat.environmentIntensity = options.environmentIntensity;
    } else {
      mat.environmentIntensity = 0.72;
    }
    if (options.clearCoat && options.clearCoat > 0) {
      mat.clearCoat.isEnabled = true;
      mat.clearCoat.intensity = options.clearCoat;
      mat.clearCoat.roughness = 0.16;
    }
    return this.trackMaterial(mat);
  }

  public createEmissiveMaterial(name: string, hex: string, intensity = 1.8): PBRMaterial {
    const mat = new PBRMaterial(name, this.scene);
    mat.maxSimultaneousLights = 6;
    const col = Color3.FromHexString(hex);
    mat.albedoColor = col;
    mat.emissiveColor = col.scale(intensity);
    mat.metallic = 0.1;
    mat.roughness = 0.25;
    mat.environmentIntensity = 0.9;
    mat.clearCoat.isEnabled = true;
    mat.clearCoat.intensity = 0.22;
    mat.clearCoat.roughness = 0.08;
    return this.trackMaterial(mat);
  }

  public createGridTextureMaterial(
    name: string,
    baseHex: string,
    lineHex: string,
    uScale: number,
    vScale: number,
    speckle = true,
    options?: { metallic?: number; roughness?: number; bumpStrength?: number }
  ): PBRMaterial {
    const tex = this.trackTexture(
      new DynamicTexture(`${name}_tex`, { width: 512, height: 512 }, this.scene, true)
    );
    const ctx = tex.getContext();
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 512, 512);

    if (speckle) {
      for (let i = 0; i < 4200; i++) {
        const shade = Math.random() > 0.5 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.085)';
        ctx.fillStyle = shade;
        ctx.fillRect(Math.random() * 512, Math.random() * 512, 2.5, 2.5);
      }
    }

    // Subtle mortar / panel joints + weathering streaks
    ctx.strokeStyle = lineHex;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 508, 508);
    ctx.strokeStyle = 'rgba(0,0,0,0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 256);
    ctx.lineTo(512, 256);
    ctx.moveTo(256, 0);
    ctx.lineTo(256, 512);
    ctx.stroke();

    tex.update();
    tex.uScale = uScale;
    tex.vScale = vScale;

    const bump = this.createNormalTexture(
      `${name}_nrm`,
      128,
      (u, v) => {
        const border =
          u < 0.025 || u > 0.975 || v < 0.025 || v > 0.975 || Math.abs(u - 0.5) < 0.014 || Math.abs(v - 0.5) < 0.014
            ? -0.45
            : 0;
        const grain = speckle ? fbmTileable(u, v, 8) * 0.45 : fbmTileable(u, v, 4) * 0.2;
        return border + grain;
      },
      options?.bumpStrength ?? 2.2,
      uScale,
      vScale
    );

    const mrSize = 64;
    const mrData = new Uint8Array(mrSize * mrSize * 4);
    const baseRough = options?.roughness ?? 0.82;
    const baseMetal = options?.metallic ?? 0.05;
    for (let y = 0; y < mrSize; y++) {
      const v = y / mrSize;
      for (let x = 0; x < mrSize; x++) {
        const u = x / mrSize;
        const grain = fbmTileable(u, v, 8);
        const grout =
          u < 0.03 || u > 0.97 || v < 0.03 || v > 0.97 || Math.abs(u - 0.5) < 0.02 || Math.abs(v - 0.5) < 0.02
            ? 1
            : 0;
        const rough = Math.max(0, Math.min(255, Math.round((baseRough * 0.75 + grain * 0.28 + grout * 0.12) * 255)));
        const metal = Math.max(0, Math.min(255, Math.round((baseMetal + grain * 0.04) * 255)));
        const idx = (y * mrSize + x) * 4;
        mrData[idx] = 255;
        mrData[idx + 1] = rough;
        mrData[idx + 2] = metal;
        mrData[idx + 3] = 255;
      }
    }
    const mrTex = this.trackTexture(
      new RawTexture(
        mrData,
        mrSize,
        mrSize,
        Engine.TEXTUREFORMAT_RGBA,
        this.scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
        Engine.TEXTURETYPE_UNSIGNED_BYTE
      )
    );
    mrTex.wrapU = Texture.WRAP_ADDRESSMODE;
    mrTex.wrapV = Texture.WRAP_ADDRESSMODE;
    mrTex.uScale = uScale;
    mrTex.vScale = vScale;

    const mat = new PBRMaterial(name, this.scene);
    mat.maxSimultaneousLights = 6;
    mat.albedoColor = Color3.White();
    mat.albedoTexture = tex;
    mat.bumpTexture = bump;
    mat.metallicTexture = mrTex;
    mat.useRoughnessFromMetallicTextureAlpha = false;
    mat.useRoughnessFromMetallicTextureGreen = true;
    mat.useMetallnessFromMetallicTextureBlue = true;
    mat.metallic = 1.0;
    mat.roughness = 1.0;
    return this.trackMaterial(mat);
  }

  public createCorrugatedMaterial(
    name: string,
    baseHex: string,
    ribHex: string,
    stencil?: string
  ): PBRMaterial {
    if (!this.scene.getEngine().getRenderingCanvas()) return this.createFlatMaterial(name, baseHex);
    const tex = this.trackTexture(
      new DynamicTexture(`${name}_tex`, { width: 512, height: 256 }, this.scene, true)
    );
    const ctx = tex.getContext();
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 512, 256);

    for (let x = 0; x < 512; x += 24) {
      ctx.fillStyle = ribHex;
      ctx.fillRect(x, 0, 9, 256);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(x + 9, 0, 4, 256);
    }

    // Top/bottom container rails + weathered rust streaks
    ctx.fillStyle = 'rgba(12,15,20,0.45)';
    ctx.fillRect(0, 0, 512, 16);
    ctx.fillRect(0, 240, 512, 16);

    for (let i = 0; i < 32; i++) {
      const rx = hash2D(i, 4.1) * 500;
      const rw = 4 + hash2D(i, 8.7) * 14;
      const rh = 18 + hash2D(i, 2.9) * 55;
      ctx.fillStyle = 'rgba(92, 42, 22, 0.22)';
      ctx.fillRect(rx, 16, rw, rh);
    }

    if (stencil) {
      ctx.fillStyle = 'rgba(241,245,249,0.52)';
      ctx.font = 'bold 26px monospace';
      ctx.fillText(stencil, 26, 58);
    }

    tex.update();

    const bump = this.createNormalTexture(
      `${name}_nrm`,
      128,
      (u, v) => Math.sin(u * Math.PI * 2 * 21.3) * 0.5 + fbmTileable(u, v, 8) * 0.14,
      3.4,
      1,
      1
    );

    // Metallic-roughness map: painted corrugated steel with slightly shinier edges
    const mrData = new Uint8Array(64 * 64 * 4);
    for (let y = 0; y < 64; y++) {
      const v = y / 64;
      for (let x = 0; x < 64; x++) {
        const u = x / 64;
        const rust = fbmTileable(u, v, 6) > 0.62 ? 1 : 0;
        const rough = rust ? 228 : 118;
        const metal = rust ? 40 : 155;
        const idx = (y * 64 + x) * 4;
        mrData[idx] = 255;
        mrData[idx + 1] = rough;
        mrData[idx + 2] = metal;
        mrData[idx + 3] = 255;
      }
    }
    const mrTex = this.trackTexture(
      new RawTexture(
        mrData,
        64,
        64,
        Engine.TEXTUREFORMAT_RGBA,
        this.scene,
        true,
        false,
        Texture.BILINEAR_SAMPLINGMODE,
        Engine.TEXTURETYPE_UNSIGNED_BYTE
      )
    );

    const mat = new PBRMaterial(name, this.scene);
    mat.maxSimultaneousLights = 6;
    mat.albedoColor = Color3.White();
    mat.albedoTexture = tex;
    mat.bumpTexture = bump;
    mat.metallicTexture = mrTex;
    mat.useRoughnessFromMetallicTextureAlpha = false;
    mat.useRoughnessFromMetallicTextureGreen = true;
    mat.useMetallnessFromMetallicTextureBlue = true;
    mat.metallic = 1.0;
    mat.roughness = 1.0;
    return this.trackMaterial(mat);
  }

  public buildShippingContainer(
    name: string,
    pos: Vector3,
    size: Vector3,
    bodyMat: Material,
    trimMat: Material,
    doorsAlongZ = true
  ): void {
    this.createBox(name, pos, size, bodyMat);

    // Structural corner & roof frame beams for crisp 3D silhouette
    const beamT = 0.16;
    const halfX = size.x * 0.5;
    const halfY = size.y * 0.5;
    const halfZ = size.z * 0.5;

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.createBox(
          `${name}_post_${sx}_${sz}`,
          new Vector3(pos.x + sx * (halfX - beamT * 0.3), pos.y, pos.z + sz * (halfZ - beamT * 0.3)),
          new Vector3(beamT, size.y + 0.04, beamT),
          trimMat,
          { collisions: false, castShadow: false }
        );
      }
    }

    // End cargo door locking bars
    if (doorsAlongZ) {
      for (const sx of [-0.45, 0.45]) {
        this.createBox(
          `${name}_lockbar_${sx}`,
          new Vector3(pos.x + sx, pos.y, pos.z + halfZ + 0.04),
          new Vector3(0.08, size.y - 0.3, 0.08),
          trimMat,
          { collisions: false, castShadow: false }
        );
      }
    } else {
      for (const sz of [-0.45, 0.45]) {
        this.createBox(
          `${name}_lockbar_${sz}`,
          new Vector3(pos.x + halfX + 0.04, pos.y, pos.z + sz),
          new Vector3(0.08, size.y - 0.3, 0.08),
          trimMat,
          { collisions: false, castShadow: false }
        );
      }
    }
  }

  public buildJerseyBarrier(
    name: string,
    pos: Vector3,
    length: number,
    yawRad: number,
    mat: Material
  ): void {
    const cos = Math.cos(yawRad);
    const sin = Math.sin(yawRad);
    const rot = new Vector3(0, yawRad, 0);

    // Lower wide curb foot
    this.createBox(
      `${name}_foot`,
      new Vector3(pos.x, 0.16, pos.z),
      new Vector3(length, 0.32, 0.72),
      mat,
      { rot }
    );
    // Mid sloped core
    this.createBox(
      `${name}_mid`,
      new Vector3(pos.x, 0.55, pos.z),
      new Vector3(length, 0.48, 0.48),
      mat,
      { rot }
    );
    // Top narrow spine
    this.createBox(
      `${name}_top`,
      new Vector3(pos.x, 0.94, pos.z),
      new Vector3(length, 0.32, 0.26),
      mat,
      { rot }
    );
    // End lift lugs
    for (const dir of [-1, 1]) {
      const ox = (length * 0.44) * dir;
      this.createBox(
        `${name}_lug_${dir}`,
        new Vector3(pos.x + cos * ox, 1.12, pos.z - sin * ox),
        new Vector3(0.22, 0.08, 0.22),
        mat,
        { rot, collisions: false, castShadow: false }
      );
    }
  }

  public buildSandbagWall(
    name: string,
    pos: Vector3,
    length: number,
    yawRad: number,
    mat: Material
  ): void {
    const rot = new Vector3(0, yawRad, 0);
    // Clean solid collision core so projectiles & movement behave consistently
    this.createBox(
      `${name}_core`,
      new Vector3(pos.x, 0.52, pos.z),
      new Vector3(length, 1.04, 0.62),
      mat,
      { rot }
    );

    // Individual stacked rounded sandbag silhouettes along the wall
    const cos = Math.cos(yawRad);
    const sin = Math.sin(yawRad);
    const bagWidth = 0.78;
    const cols = Math.max(2, Math.floor(length / bagWidth));
    const step = length / cols;

    for (let row = 0; row < 3; row++) {
      const y = 0.2 + row * 0.32;
      const offset = row % 2 === 1 ? step * 0.35 : 0;
      const count = row % 2 === 1 ? cols - 1 : cols;
      for (let c = 0; c < count; c++) {
        const localX = -length * 0.5 + step * (c + 0.5) + offset;
        const bag = MeshBuilder.CreateBox(
          `${name}_bag_${row}_${c}`,
          { width: step * 0.92, height: 0.28, depth: 0.72 - row * 0.05 },
          this.scene
        );
        bag.position.set(pos.x + cos * localX, y, pos.z - sin * localX);
        bag.rotation.set((hash2D(row, c) - 0.5) * 0.05, yawRad, (hash2D(c, row) - 0.5) * 0.04);
        bag.material = mat;
        bag.checkCollisions = false;
        bag.isPickable = false;
        bag.receiveShadows = true;
        if (this.shadowGenerator) this.shadowGenerator.addShadowCaster(bag);
        this.trackNode(bag);
      }
    }
  }

  public buildStreetLamp(
    name: string,
    pos: Vector3,
    armYawRad: number,
    poleMat: Material,
    glowMat: Material
  ): void {
    const sin = Math.sin(armYawRad);
    const cos = Math.cos(armYawRad);

    // Base plinth
    this.createBox(`${name}_base`, new Vector3(pos.x, 0.35, pos.z), new Vector3(0.45, 0.7, 0.45), poleMat);

    // Tapered column
    const pole = MeshBuilder.CreateCylinder(
      `${name}_pole`,
      { height: 5.8, diameterTop: 0.14, diameterBottom: 0.24, tessellation: 10 },
      this.scene
    );
    pole.position.set(pos.x, 3.2, pos.z);
    pole.material = poleMat;
    pole.checkCollisions = true;
    pole.receiveShadows = true;
    if (this.shadowGenerator) this.shadowGenerator.addShadowCaster(pole);
    this.trackNode(pole);

    // Cantilever arm
    this.createBox(
      `${name}_arm`,
      new Vector3(pos.x + sin * 0.9, 6.05, pos.z + cos * 0.9),
      new Vector3(0.14, 0.14, 2.0),
      poleMat,
      { rot: new Vector3(-0.12, armYawRad, 0), collisions: false }
    );

    // Housing + glowing sodium lamp lens (caught by HDR Bloom)
    this.createBox(
      `${name}_head`,
      new Vector3(pos.x + sin * 1.75, 6.12, pos.z + cos * 1.75),
      new Vector3(0.42, 0.14, 0.62),
      poleMat,
      { rot: new Vector3(0, armYawRad, 0), collisions: false }
    );
    this.createBox(
      `${name}_bulb`,
      new Vector3(pos.x + sin * 1.75, 6.04, pos.z + cos * 1.75),
      new Vector3(0.3, 0.05, 0.44),
      glowMat,
      { rot: new Vector3(0, armYawRad, 0), collisions: false, castShadow: false }
    );

    this.addAreaPointLight(
      `${name}_pt`,
      new Vector3(pos.x + sin * 1.75, 5.55, pos.z + cos * 1.75),
      Color3.FromHexString('#ffc078'),
      0.72,
      13
    );
  }

  public buildCrateCluster(
    name: string,
    pos: Vector3,
    yawRad: number,
    crateMat: Material,
    trimMat: Material
  ): void {
    const rot = new Vector3(0, yawRad, 0);
    this.createBox(`${name}_c1`, new Vector3(pos.x, 0.65, pos.z), new Vector3(1.5, 1.3, 1.5), crateMat, { rot });
    this.createBox(`${name}_c1_rim`, new Vector3(pos.x, 1.31, pos.z), new Vector3(1.56, 0.08, 1.56), trimMat, {
      rot,
      collisions: false,
      castShadow: false,
      pickable: false,
    });
    this.createBox(`${name}_c1_base`, new Vector3(pos.x, 0.06, pos.z), new Vector3(1.56, 0.12, 1.56), trimMat, {
      rot,
      collisions: false,
      castShadow: false,
      pickable: false,
    });
    this.createBox(
      `${name}_c2`,
      new Vector3(pos.x + 1.15, 0.48, pos.z + 0.45),
      new Vector3(0.95, 0.96, 0.95),
      crateMat,
      { rot: new Vector3(0, yawRad + 0.35, 0) }
    );
    this.createBox(
      `${name}_c3`,
      new Vector3(pos.x - 0.15, 1.65, pos.z + 0.1),
      new Vector3(0.75, 0.7, 0.75),
      trimMat,
      { rot: new Vector3(0, yawRad - 0.25, 0) }
    );
  }

  public buildPipeRun(
    name: string,
    start: Vector3,
    end: Vector3,
    diameter: number,
    pipeMat: Material,
    collarMat: Material
  ): void {
    const delta = end.subtract(start);
    const len = delta.length();
    if (len < 0.1) return;
    const mid = start.add(delta.scale(0.5));
    const yaw = Math.atan2(delta.x, delta.z);
    const horiz = Math.hypot(delta.x, delta.z);
    const pitch = Math.atan2(delta.y, horiz);

    const pipe = MeshBuilder.CreateCylinder(
      name,
      { height: len, diameter, tessellation: 12 },
      this.scene
    );
    pipe.position.copyFrom(mid);
    pipe.rotation.set(Math.PI * 0.5 - pitch, yaw, 0);
    pipe.material = pipeMat;
    pipe.checkCollisions = false;
    pipe.isPickable = false;
    pipe.receiveShadows = true;
    this.trackNode(pipe);

    for (const frac of [0.22, 0.5, 0.78]) {
      const cPos = start.add(delta.scale(frac));
      const collar = MeshBuilder.CreateCylinder(
        `${name}_collar_${frac}`,
        { height: 0.14, diameter: diameter * 1.24, tessellation: 12 },
        this.scene
      );
      collar.position.copyFrom(cPos);
      collar.rotation.set(Math.PI * 0.5 - pitch, yaw, 0);
      collar.material = collarMat;
      collar.checkCollisions = false;
      collar.isPickable = false;
      this.trackNode(collar);
    }
  }

  public buildBarrelCluster(
    name: string,
    pos: Vector3,
    drumMat: Material,
    bandMat: Material
  ): void {
    const offsets: Array<[number, number, number]> = [
      [0, 0, 1.0],
      [0.72, 0.34, 1.0],
      [-0.25, 0.76, 0.94],
    ];
    offsets.forEach(([ox, oz, scale], i) => {
      const h = 1.02 * scale;
      const d = 0.62 * scale;
      const drum = MeshBuilder.CreateCylinder(
        `${name}_d_${i}`,
        { height: h, diameter: d, tessellation: 14 },
        this.scene
      );
      drum.position.set(pos.x + ox, pos.y + h * 0.5, pos.z + oz);
      drum.material = drumMat;
      drum.checkCollisions = false;
      drum.isPickable = false;
      drum.receiveShadows = true;
      if (this.shadowGenerator) this.shadowGenerator.addShadowCaster(drum);
      this.trackNode(drum);

      for (const ry of [-0.24 * h, 0.24 * h]) {
        const rib = MeshBuilder.CreateCylinder(
          `${name}_rib_${i}_${ry}`,
          { height: 0.05, diameter: d * 1.04, tessellation: 14 },
          this.scene
        );
        rib.position.set(pos.x + ox, pos.y + h * 0.5 + ry, pos.z + oz);
        rib.material = bandMat;
        rib.checkCollisions = false;
        rib.isPickable = false;
        this.trackNode(rib);
      }
    });
  }

  public buildVentUnit(
    name: string,
    pos: Vector3,
    bodyMat: Material,
    grilleMat: Material
  ): void {
    this.createBox(`${name}_box`, new Vector3(pos.x, pos.y + 0.35, pos.z), new Vector3(1.1, 0.7, 1.0), bodyMat, {
      collisions: false,
      pickable: false,
    });
    const fan = MeshBuilder.CreateCylinder(
      `${name}_fan`,
      { height: 0.14, diameter: 0.66, tessellation: 14 },
      this.scene
    );
    fan.position.set(pos.x, pos.y + 0.74, pos.z);
    fan.material = grilleMat;
    fan.checkCollisions = false;
    fan.isPickable = false;
    this.trackNode(fan);
  }
}
