import { TransformNode, type AnimationGroup, type AssetContainer, type Scene } from '@babylonjs/core';
import { isModelUrl, modelManifest, type ModelId, type ModelSpec } from './assetManifest';

export type Motion = 'idle' | 'run' | 'crouch' | 'fire' | 'reload' | 'death';
const aliases: Record<Motion, RegExp> = {
  idle: /idle|breath/,
  run: /run|walk|sprint/,
  crouch: /crouch|kneel/,
  fire: /fire|shoot|recoil/,
  reload: /reload/,
  death: /death|die|dead/,
};
export interface ModelInstance {
  root: TransformNode;
  animations: Partial<Record<Motion, AnimationGroup>>;
  play(motion: Motion): void;
  dispose(): void;
}

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_INSTANCES = 32;
const managers = new WeakMap<Scene, ModelAssetManager>();
let registration: Promise<void> | undefined;

// Keep the loader entirely outside the entry graph. Blender exports must embed
// all images and buffers; never follow secondary URIs or pull codecs from a CDN.
async function decode(scene: Scene, bytes: Uint8Array, signal: AbortSignal): Promise<AssetContainer | null> {
  if (import.meta.env?.GLB_ENABLED === false) return null;
  if (bytes.length < 20 || bytes.length > MAX_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = view.getUint32(12, true);
  if (
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.length ||
    view.getUint32(16, true) !== 0x4e4f534a ||
    length > bytes.length - 20
  )
    return null;
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)), (key, value) => {
    if (
      key === 'uri' ||
      key === 'url' ||
      key === '__proto__' ||
      /^(KHR_draco_mesh_compression|EXT_meshopt_compression|KHR_texture_basisu|KHR_interactivity|MSFT_audio_emitter)$/.test(
        key,
      )
    ) {
      throw new Error('Only self-contained, uncompressed models are supported');
    }
    return value;
  });
  if (json.asset?.version !== '2.0' || !json.meshes?.length) return null;

  registration ??= import('@babylonjs/loaders/dynamic')
    .then((m) => m.registerBuiltInLoaders())
    .catch((error) => {
      registration = undefined;
      throw error;
    });
  await registration;
  const { LoadAssetContainerAsync } = await import('@babylonjs/core/Loading/sceneLoader');
  if (scene.isDisposed || signal.aborted) return null;
  return LoadAssetContainerAsync(bytes, scene, {
    pluginExtension: '.glb',
    pluginOptions: { gltf: { animationStartMode: 0 } },
  });
}

type ReadModel = (url: string, signal: AbortSignal) => Promise<Uint8Array | null>;

const readModel: ReadModel = async (url, signal) => {
  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 15000);
  try {
    const response = await fetch(url, { mode: 'same-origin', redirect: 'error', signal: request.signal });
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_BYTES) return null;
    return new Uint8Array(await response.arrayBuffer());
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
};

function normalize(root: TransformNode, spec: ModelSpec): boolean {
  let bottom = Infinity,
    top = -Infinity;
  for (const mesh of root.getChildMeshes()) {
    mesh.isPickable = mesh.checkCollisions = false;
    mesh.metadata = null;
    mesh.renderingGroupId = 0;
    if (!mesh.getTotalVertices()) continue;
    mesh.computeWorldMatrix(true);
    const box = mesh.getBoundingInfo().boundingBox;
    bottom = Math.min(bottom, box.minimumWorld.y);
    top = Math.max(top, box.maximumWorld.y);
  }
  const height = top - bottom;
  if (!Number.isFinite(height) || height < 1e-5 || !Number.isFinite(spec.height) || spec.height <= 0) return false;
  // Babylon owns the glTF __root__ handedness transform. Scale its parent uniformly.
  const scale = spec.height / height;
  root.scaling.setAll(scale);
  root.position.y = (spec.offsetY ?? 0) - bottom * scale;
  return Number.isFinite(root.position.y);
}

export class ModelAssetManager {
  private readonly cache = new Map<ModelId, Promise<AssetContainer | null>>();
  private readonly instances = new Set<ModelInstance>();
  private lifetime = new AbortController();
  private serial = 0;
  private pending = 0;
  private disposed = false;

  static forScene(scene: Scene): ModelAssetManager {
    let manager = managers.get(scene);
    if (!manager) {
      manager = new ModelAssetManager(scene);
      managers.set(scene, manager);
    }
    return manager;
  }

  static clearScene(scene: Scene): void {
    managers.get(scene)?.clear();
  }

  // Explicit test seam: binary data is never enabled by a network/player field.
  static forNullEngineTests(scene: Scene, read: ReadModel, slots: Partial<Record<ModelId, ModelSpec>>) {
    if (scene.getEngine().getRenderingCanvas()) throw new Error('Headless tests only');
    return new ModelAssetManager(scene, read, slots);
  }

  private constructor(
    private readonly scene: Scene,
    private readonly read = readModel,
    private readonly testSlots?: Partial<Record<ModelId, ModelSpec>>,
  ) {
    scene.onDisposeObservable.addOnce(() => this.dispose());
  }

  get cachedCount(): number {
    return this.cache.size;
  }
  get instanceCount(): number {
    return this.instances.size;
  }

  async instantiate(id: ModelId): Promise<ModelInstance | null> {
    if (
      this.disposed ||
      this.scene.isDisposed ||
      typeof id !== 'string' ||
      !Object.prototype.hasOwnProperty.call(modelManifest, id) ||
      (!this.testSlots && !this.scene.getEngine().getRenderingCanvas()) ||
      this.instances.size + this.pending >= MAX_INSTANCES
    )
      return null;
    const spec = this.testSlots?.[id] ?? modelManifest[id];
    const url = spec.glbUrl;
    if (!isModelUrl(url)) return null;
    const { signal } = this.lifetime;
    let loading = this.cache.get(id);
    if (!loading) {
      // Only manifest keys can enter the cache. Remember failures until the next map.
      loading = this.load(url, signal).catch(() => null);
      this.cache.set(id, loading);
    }
    this.pending++;
    try {
      const container = await loading;
      if (!container || signal.aborted || this.scene.isDisposed) return null;
      return this.clone(container, id, spec);
    } catch {
      return null;
    } finally {
      this.pending--;
    }
  }

  private async load(url: string, signal: AbortSignal): Promise<AssetContainer | null> {
    const data = await this.read(url, signal);
    if (!data || signal.aborted) return null;
    const container = await decode(this.scene, data, signal);
    if (container && (signal.aborted || this.scene.isDisposed || !container.meshes.length)) {
      container.dispose();
      return null;
    }
    return container;
  }

  private clone(container: AssetContainer, id: ModelId, spec: ModelSpec): ModelInstance | null {
    const name = 'model_' + id + '_' + ++this.serial;
    const entries = container.instantiateModelsToScene((n) => name + '/' + n, false, { doNotInstantiate: true });
    const root = new TransformNode(name, this.scene);
    try {
      for (const node of entries.rootNodes) node.parent = root;
      if (!normalize(root, spec)) throw new Error('Invalid visual bounds');
      const animations: ModelInstance['animations'] = {};
      for (const key of Object.keys(aliases) as Motion[]) {
        animations[key] = entries.animationGroups.find((g) => aliases[key].test(g.name.toLowerCase()));
      }
      let active: AnimationGroup | undefined;
      const instance: ModelInstance = {
        root,
        animations,
        play: (motion) => {
          const clip = animations[motion] ?? animations.idle;
          if (clip === active || root.isDisposed()) return;
          active?.stop();
          active = clip;
          clip?.start(clip === animations.idle || motion === 'run' || motion === 'crouch');
        },
        dispose: () => {
          if (!this.instances.delete(instance)) return;
          entries.dispose();
          if (!root.isDisposed()) root.dispose();
        },
      };
      this.instances.add(instance);
      root.onDisposeObservable.addOnce(instance.dispose);
      return instance;
    } catch {
      entries.dispose();
      root.dispose();
      return null;
    }
  }

  clear(): void {
    this.lifetime.abort();
    this.lifetime = new AbortController();
    for (const instance of this.instances) instance.dispose();
    for (const loading of this.cache.values()) void loading.then((container) => container?.dispose());
    this.cache.clear();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    if (managers.get(this.scene) === this) managers.delete(this.scene);
  }
}
