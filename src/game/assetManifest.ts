import type { CharacterId } from './types';

export type UrbanPropId = 'armoredTruck' | 'patrolVan' | 'jersey36' | 'checkpoint34';
export type ModelId = CharacterId | 'rifle' | 'vehicle' | UrbanPropId;
export interface ModelSpec {
  readonly glbUrl: string | null;
  readonly height: number;
  readonly offsetY?: number;
}

// Drop a self-contained GLB in public/models and enable its canonical slot here.
export const modelManifest: Readonly<Record<ModelId, ModelSpec>> = {
  assault: { glbUrl: null, height: 1.85 },
  vanguard: { glbUrl: null, height: 1.85 },
  breacher: { glbUrl: null, height: 1.85 },
  marksman: { glbUrl: null, height: 1.85 },
  rifle: { glbUrl: null, height: 0.28 },
  vehicle: { glbUrl: null, height: 2.4 },
  armoredTruck: { glbUrl: '/models/urban-armored-truck.glb', height: 2.03 },
  patrolVan: { glbUrl: '/models/urban-patrol-van.glb', height: 2.03 },
  jersey36: { glbUrl: '/models/urban-jersey-36.glb', height: 1.16 },
  checkpoint34: { glbUrl: '/models/urban-checkpoint-34.glb', height: 1.16 },
};

export function isModelUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 180 &&
    /^\/models\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.glb$/.test(value)
  );
}
