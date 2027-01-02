import { Mesh, type ShadowGenerator, type TransformNode } from '@babylonjs/core';
import type { ModelAssetManager } from '../game/ModelAssetManager';
import type { UrbanPropId } from '../game/assetManifest';

// Resolve only the map's own nodes. Positions and yaws come from the existing
// chassis and foot meshes, never a second set of hand-maintained coordinates.
const slots: readonly [string, UrbanPropId][] = [
  ['truck_mid_s', 'armoredTruck'],
  ['truck_mid_n', 'armoredTruck'],
  ['van_center', 'patrolVan'],
  ['barrier_c1', 'jersey36'],
  ['barrier_c2', 'jersey36'],
  ['barrier_s1', 'checkpoint34'],
  ['barrier_n1', 'checkpoint34'],
];

export async function mountUrbanProps(
  nodes: readonly TransformNode[],
  assets: ModelAssetManager,
  shadows: ShadowGenerator | null,
): Promise<void> {
  const byName = new Map(nodes.filter((node): node is Mesh => node instanceof Mesh).map((m) => [m.name, m]));
  await Promise.all(
    slots.map(async ([name, id]) => {
      const chassis = byName.get(name + '_chassis');
      const anchor = chassis ?? byName.get(name + '_foot');
      if (!anchor) return;
      const originals = chassis
        ? [chassis, ...chassis.getChildMeshes()]
        : [anchor, ...['_mid', '_top', '_lug_-1', '_lug_1'].map((s) => byName.get(name + s)!)];
      if (originals.some((m) => !m || m.isDisposed())) return;
      const copy = await assets.instantiate(id);
      if (!copy) return;
      const { root } = copy;
      const scene = anchor.getScene();
      if (scene.isDisposed || anchor.isDisposed() || root.isDisposed()) {
        copy.dispose();
        return;
      }

      // The exported datum is street level. Keep the loader's grounding and
      // handedness transform intact, independent of the chassis/cabin hierarchy.
      root.position.x = anchor.position.x;
      root.position.z = anchor.position.z;
      root.rotation.y = anchor.rotation.y;
      root.setEnabled(false);
      const parts = root.getChildMeshes().filter((m) => m.getTotalVertices() > 0);
      for (const mesh of parts) mesh.receiveShadows = true;
      const visibility = originals.map((m) => m.visibility);
      const casters = originals.filter((m) => shadows?.getShadowMap()?.renderList?.includes(m));
      const pending = scene.onBeforeRenderObservable;
      const deadline = performance.now() + 15000;
      let mounted = false;
      const reveal = () => {
        if (mounted || root.isDisposed()) return;
        if (anchor.isDisposed() || !parts.length || performance.now() > deadline) {
          copy.dispose();
          return;
        }
        // Keep the old shell visible until the first PBR pass can actually draw.
        try {
          if (scene.getEngine().getRenderingCanvas() && !parts.every((m) => m.isReady(true))) return;
        } catch {
          copy.dispose();
          return;
        }
        pending.removeCallback(reveal);
        for (const mesh of parts) {
          shadows?.addShadowCaster(mesh, false);
        }
        for (const m of casters) shadows?.removeShadowCaster(m, false);
        // visibility (not isVisible or setEnabled) preserves all picking and collision queries.
        for (const m of originals) m.visibility = 0;
        root.setEnabled(true);
        mounted = true;
      };
      root.onDisposeObservable.addOnce(() => {
        pending.removeCallback(reveal);
        if (!mounted || scene.isDisposed) return;
        for (const m of parts) shadows?.removeShadowCaster(m, false);
        originals.forEach((m, i) => {
          if (!m.isDisposed()) m.visibility = visibility[i];
        });
        for (const m of casters) if (!m.isDisposed()) shadows?.addShadowCaster(m, false);
      });
      pending.add(reveal);
      reveal();
    }),
  );
}
