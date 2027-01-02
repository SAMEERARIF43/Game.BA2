import type { CharacterId } from './types';

export type ModelId = CharacterId | 'rifle' | 'vehicle';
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
};

export function isModelUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 180 &&
    /^\/models\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.glb$/.test(value)
  );
}
