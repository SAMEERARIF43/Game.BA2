import type { MapId } from './types';

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface BombSiteCatalogDef {
  id: 'A' | 'B';
  label: string;
  position: Vec3Tuple;
  radius: number;
}

export interface MapCatalogEntry {
  id: MapId;
  name: string;
  tagline: string;
  environmentLabel: string;
  engagementRange: string;
  skyHex: string;
  skyZenithHex: string;
  skyHorizonHex: string;
  fogHex: string;
  fogDensity: number;
  sunDirection: Vec3Tuple;
  sunPosition: Vec3Tuple;
  sunColorHex: string;
  sunIntensity: number;
  ambientIntensity: number;
  ambientGroundHex: string;
  accentHex: string;
  exposure?: number;
  contrast?: number;
  blueSpawns: Vec3Tuple[];
  redSpawns: Vec3Tuple[];
  waypoints: Vec3Tuple[];
  bombSites: BombSiteCatalogDef[];
  previewCameraTarget: Vec3Tuple;
}

const URBAN_CATALOG_ENTRY: MapCatalogEntry = {
  id: 'urban',
  name: 'Urban Strike',
  tagline: 'Contested city avenue with enterable storefronts, rooftop ramps, and armored vehicle cover.',
  environmentLabel: 'Metropolitan District',
  engagementRange: 'Close – Medium',
  skyHex: '#667fa5',
  skyZenithHex: '#23385f',
  skyHorizonHex: '#ffaf78',
  fogHex: '#92899a',
  fogDensity: 0.009,
  sunDirection: { x: -0.68, y: -0.46, z: -0.57 },
  sunPosition: { x: 34, y: 23, z: 28.5 },
  sunColorHex: '#ffbf81',
  sunIntensity: 2.05,
  ambientIntensity: 0.82,
  ambientGroundHex: '#46536b',
  accentHex: '#3b82f6',
  exposure: 1.08,
  contrast: 1.14,
  blueSpawns: [
    { x: -22, y: 1.0, z: -20 },
    { x: -14, y: 1.0, z: -23 },
    { x: 0, y: 1.0, z: -23 },
    { x: 14, y: 1.0, z: -22 },
    { x: 22, y: 1.0, z: -19 },
  ],
  redSpawns: [
    { x: -22, y: 1.0, z: 20 },
    { x: -14, y: 1.0, z: 23 },
    { x: 0, y: 1.0, z: 23 },
    { x: 14, y: 1.0, z: 22 },
    { x: 22, y: 1.0, z: 19 },
  ],
  waypoints: [
    { x: -18, y: 0.2, z: -16 },
    { x: 0, y: 0.2, z: -17 },
    { x: 18, y: 0.2, z: -16 },
    { x: -21, y: 0.2, z: -6 },
    { x: -8, y: 0.2, z: -8 },
    { x: 7, y: 0.2, z: -8 },
    { x: 21, y: 0.2, z: -6 },
    { x: -15, y: 0.2, z: 0 },
    { x: 0, y: 0.2, z: -2 },
    { x: 15, y: 0.2, z: 0 },
    { x: -21, y: 0.2, z: 6 },
    { x: -8, y: 0.2, z: 8 },
    { x: 7, y: 0.2, z: 8 },
    { x: 21, y: 0.2, z: 6 },
    { x: -18, y: 0.2, z: 16 },
    { x: 0, y: 0.2, z: 17 },
    { x: 18, y: 0.2, z: 16 },
    { x: -13, y: 3.3, z: 0 },
  ],
  bombSites: [
    { id: 'A', label: 'Site A', position: { x: -8, y: 0, z: 8 }, radius: 4.5 },
    { id: 'B', label: 'Site B', position: { x: 20.5, y: 0, z: 6 }, radius: 4.5 },
  ],
  previewCameraTarget: { x: 0, y: 2.2, z: 0 },
};

const DESERT_CATALOG_ENTRY: MapCatalogEntry = {
  id: 'desert',
  name: 'Desert Base',
  tagline: 'Arid forward operating base with concrete bunkers, shipping containers, and guard towers.',
  environmentLabel: 'Arid Outpost',
  engagementRange: 'Medium – Long',
  skyHex: '#c88c56',
  skyZenithHex: '#355c87',
  skyHorizonHex: '#e6aa6c',
  fogHex: '#b98657',
  fogDensity: 0.005,
  sunDirection: { x: -0.62, y: -0.58, z: -0.52 },
  sunPosition: { x: 34, y: 30, z: 28 },
  sunColorHex: '#ffd194',
  sunIntensity: 2.05,
  ambientIntensity: 0.6,
  ambientGroundHex: '#5e4832',
  accentHex: '#f59e0b',
  exposure: 1.08,
  contrast: 1.22,
  blueSpawns: [
    { x: -22, y: 1.0, z: -21 },
    { x: -12, y: 1.0, z: -23 },
    { x: 0, y: 1.0, z: -23 },
    { x: 12, y: 1.0, z: -23 },
    { x: 22, y: 1.0, z: -20 },
  ],
  redSpawns: [
    { x: -22, y: 1.0, z: 21 },
    { x: -12, y: 1.0, z: 23 },
    { x: 0, y: 1.0, z: 23 },
    { x: 12, y: 1.0, z: 23 },
    { x: 22, y: 1.0, z: 20 },
  ],
  waypoints: [
    { x: -18, y: 0.2, z: -16 },
    { x: 0, y: 0.2, z: -17 },
    { x: 18, y: 0.2, z: -16 },
    { x: -20, y: 0.2, z: -4 },
    { x: -8, y: 0.2, z: -7 },
    { x: 8, y: 0.2, z: -7 },
    { x: 20, y: 0.2, z: -4 },
    { x: -11, y: 0.2, z: 0 },
    { x: 0, y: 0.2, z: 0 },
    { x: 11, y: 0.2, z: 0 },
    { x: -20, y: 0.2, z: 5 },
    { x: -8, y: 0.2, z: 7 },
    { x: 8, y: 0.2, z: 7 },
    { x: 20, y: 0.2, z: 5 },
    { x: -18, y: 0.2, z: 16 },
    { x: 0, y: 0.2, z: 17 },
    { x: 18, y: 0.2, z: 16 },
    { x: -20, y: 3.0, z: -10 },
    { x: 20, y: 3.0, z: 10 },
  ],
  bombSites: [
    { id: 'A', label: 'Site A', position: { x: -8, y: 0, z: 7 }, radius: 4.5 },
    { id: 'B', label: 'Site B', position: { x: 8, y: 0, z: 7 }, radius: 4.5 },
  ],
  previewCameraTarget: { x: 0, y: 2.0, z: 0 },
};

const INDUSTRIAL_CATALOG_ENTRY: MapCatalogEntry = {
  id: 'industrial',
  name: 'Industrial Zone',
  tagline: 'Heavy manufacturing plant with elevated steel catwalks, turbine machinery, and CQB warehouse lanes.',
  environmentLabel: 'Refinery Sector',
  engagementRange: 'Close Quarters',
  skyHex: '#232c38',
  skyZenithHex: '#121821',
  skyHorizonHex: '#354354',
  fogHex: '#222a34',
  fogDensity: 0.011,
  sunDirection: { x: -0.35, y: -0.88, z: 0.32 },
  sunPosition: { x: 18, y: 38, z: -16 },
  sunColorHex: '#d5e5f7',
  sunIntensity: 1.45,
  ambientIntensity: 0.68,
  ambientGroundHex: '#282320',
  accentHex: '#06b6d4',
  exposure: 1.08,
  contrast: 1.24,
  blueSpawns: [
    { x: -21, y: 1.0, z: -21 },
    { x: -11, y: 1.0, z: -23 },
    { x: 0, y: 1.0, z: -23 },
    { x: 11, y: 1.0, z: -23 },
    { x: 21, y: 1.0, z: -21 },
  ],
  redSpawns: [
    { x: -21, y: 1.0, z: 21 },
    { x: -11, y: 1.0, z: 23 },
    { x: 0, y: 1.0, z: 23 },
    { x: 11, y: 1.0, z: 23 },
    { x: 21, y: 1.0, z: 21 },
  ],
  waypoints: [
    { x: -18, y: 0.2, z: -16 },
    { x: 0, y: 0.2, z: -16 },
    { x: 18, y: 0.2, z: -16 },
    { x: -19, y: 0.2, z: -6 },
    { x: -7, y: 0.2, z: -7 },
    { x: 7, y: 0.2, z: -7 },
    { x: 19, y: 0.2, z: -6 },
    { x: -12, y: 0.2, z: 0 },
    { x: 0, y: 0.2, z: 0 },
    { x: 12, y: 0.2, z: 0 },
    { x: -19, y: 0.2, z: 6 },
    { x: -7, y: 0.2, z: 7 },
    { x: 7, y: 0.2, z: 7 },
    { x: 19, y: 0.2, z: 6 },
    { x: -18, y: 0.2, z: 16 },
    { x: 0, y: 0.2, z: 16 },
    { x: 18, y: 0.2, z: 16 },
  ],
  bombSites: [
    { id: 'A', label: 'Site A', position: { x: -7, y: 0, z: 7 }, radius: 4.5 },
    { id: 'B', label: 'Site B', position: { x: 19, y: 0, z: 6 }, radius: 4.5 },
  ],
  previewCameraTarget: { x: 0, y: 2.5, z: 0 },
};

const FOREST_CATALOG_ENTRY: MapCatalogEntry = {
  id: 'forest',
  name: 'Forest Outpost',
  tagline: 'Misty woodland perimeter featuring pine timberlines, granite rock cover, and tactical log cabins.',
  environmentLabel: 'Timberland Recon',
  engagementRange: 'Medium – Dynamic',
  skyHex: '#638079',
  skyZenithHex: '#355c73',
  skyHorizonHex: '#8ba89d',
  fogHex: '#506b63',
  fogDensity: 0.0076,
  sunDirection: { x: -0.5, y: -0.76, z: -0.4 },
  sunPosition: { x: 28, y: 36, z: 22 },
  sunColorHex: '#f5f0c8',
  sunIntensity: 1.78,
  ambientIntensity: 0.58,
  ambientGroundHex: '#233321',
  accentHex: '#10b981',
  exposure: 1.1,
  contrast: 1.18,
  blueSpawns: [
    { x: -21, y: 1.0, z: -21 },
    { x: -11, y: 1.0, z: -23 },
    { x: 0, y: 1.0, z: -23 },
    { x: 11, y: 1.0, z: -23 },
    { x: 21, y: 1.0, z: -21 },
  ],
  redSpawns: [
    { x: -21, y: 1.0, z: 21 },
    { x: -11, y: 1.0, z: 23 },
    { x: 0, y: 1.0, z: 23 },
    { x: 11, y: 1.0, z: 23 },
    { x: 21, y: 1.0, z: 21 },
  ],
  waypoints: [
    { x: -18, y: 0.2, z: -16 },
    { x: 0, y: 0.2, z: -17 },
    { x: 18, y: 0.2, z: -16 },
    { x: -21, y: 0.2, z: -5 },
    { x: -8, y: 0.2, z: -8 },
    { x: 8, y: 0.2, z: -8 },
    { x: 21, y: 0.2, z: -5 },
    { x: -13, y: 0.2, z: 0 },
    { x: 0, y: 0.2, z: -4 },
    { x: 13, y: 0.2, z: 0 },
    { x: -21, y: 0.2, z: 5 },
    { x: -8, y: 0.2, z: 8 },
    { x: 8, y: 0.2, z: 8 },
    { x: 21, y: 0.2, z: 5 },
    { x: -18, y: 0.2, z: 16 },
    { x: 0, y: 0.2, z: 17 },
    { x: 18, y: 0.2, z: 16 },
  ],
  bombSites: [
    { id: 'A', label: 'Site A', position: { x: -15, y: 0, z: 7.5 }, radius: 4.5 },
    { id: 'B', label: 'Site B', position: { x: 8, y: 0, z: 8 }, radius: 4.5 },
  ],
  previewCameraTarget: { x: 0, y: 2.0, z: 0 },
};

export const MAP_CATALOG_REGISTRY: Record<MapId, MapCatalogEntry> = {
  urban: URBAN_CATALOG_ENTRY,
  desert: DESERT_CATALOG_ENTRY,
  industrial: INDUSTRIAL_CATALOG_ENTRY,
  forest: FOREST_CATALOG_ENTRY,
};

export const MAP_CATALOG_LIST: MapCatalogEntry[] = [
  URBAN_CATALOG_ENTRY,
  DESERT_CATALOG_ENTRY,
  INDUSTRIAL_CATALOG_ENTRY,
  FOREST_CATALOG_ENTRY,
];
