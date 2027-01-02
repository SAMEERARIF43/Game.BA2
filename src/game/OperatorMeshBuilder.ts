import {
  BaseTexture,
  Color3,
  Material,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import {
  CharacterId,
  HitZone,
  KNIFE_CHARMS,
  KnifeCharmId,
  WEAPON_IDS,
  WeaponId,
} from './types';
import { normalizeCharacterId } from './loadoutRules';
import { TeamId } from '../maps/types';
import { applyProceduralSurfaceToMaterial } from './proceduralTextures';
import { buildOperatorVisual, type OperatorMotion } from './OperatorRig';

export interface OperatorPalette {
  gearMat: PBRMaterial;
  plateMat: PBRMaterial;
  gunMat: PBRMaterial;
  gunLightMat: PBRMaterial;
  woodMat: PBRMaterial;
  odMat: PBRMaterial;
  bladeMat: PBRMaterial;
  shellMat: PBRMaterial;
  charmMaterial: (id: KnifeCharmId) => PBRMaterial;
  heavyArmorMat: PBRMaterial;
  shellAccentMat: PBRMaterial;
  visorMat: StandardMaterial;
  beaconMat: StandardMaterial;
  flashMat: StandardMaterial;
  redDotMat: StandardMaterial;
  scopeLensMat: PBRMaterial;
  dispose: () => void;
}

export interface OperatorRig {
  motion: OperatorMotion;
  characterId: CharacterId;
  root: TransformNode;
  pivot: TransformNode;
  upperBodyPivot: TransformNode;
  legLPivot: TransformNode;
  legRPivot: TransformNode;
  headMesh: Mesh;
  bodyMesh: Mesh;
  bodyMat: PBRMaterial;
  headMat: PBRMaterial;
  weaponAssembly: TransformNode;
  weaponGroups: Partial<Record<WeaponId, TransformNode>>;
  muzzlePoint: TransformNode;
  muzzleFlash: Mesh;
  charmRoots: Partial<Record<KnifeCharmId, TransformNode>>;
  setWeapon: (weaponId: WeaponId) => void;
  setCharm: (charmId: KnifeCharmId) => void;
}

const WEAPON_MUZZLE_OFFSETS: Record<WeaponId, Vector3> = {
  ak47: new Vector3(0, 0.02, 0.58),
  shotgun: new Vector3(0, 0.02, 0.62),
  smg: new Vector3(0, 0.015, 0.36),
  sniper: new Vector3(0, 0.02, 0.84),
  pistol: new Vector3(0, 0.02, 0.24),
  knife: new Vector3(0, 0.02, 0.24),
};

const WEAPON_POSE_OFFSETS: Record<WeaponId, { pos: Vector3; rotY: number }> = {
  ak47: { pos: new Vector3(0.24, 0.48, 0.38), rotY: 0 },
  smg: { pos: new Vector3(0.21, 0.5, 0.34), rotY: -0.05 },
  shotgun: { pos: new Vector3(0.25, 0.45, 0.4), rotY: -0.04 },
  sniper: { pos: new Vector3(0.23, 0.49, 0.41), rotY: 0.03 },
  pistol: { pos: new Vector3(0.24, 0.5, 0.35), rotY: 0 },
  knife: { pos: new Vector3(0.26, 0.46, 0.34), rotY: 0.14 },
};

export function createOperatorPalette(
  scene: Scene,
  team: TeamId,
  prefix: string
): OperatorPalette {
  const isBlue = team === 'blue';
  const materials: Material[] = [];
  const textures: BaseTexture[] = [];

  const track = <T extends Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const trackTex = (list: BaseTexture[]): void => {
    textures.push(...list);
  };

  const gearMat = track(new PBRMaterial(`${prefix}_gear`, scene));
  trackTex(
    applyProceduralSurfaceToMaterial(scene, gearMat, `${prefix}_gearTex`, 'tacticalFabric', {
      size: 128,
      baseHex: '#202631',
      accentHex: '#13171e',
      uScale: 2,
      vScale: 2,
      bumpLevel: 0.72,
    })
  );

  const plateMat = track(new PBRMaterial(`${prefix}_plate`, scene));
  trackTex(
    applyProceduralSurfaceToMaterial(scene, plateMat, `${prefix}_plateTex`, 'kevlarPlate', {
      size: 128,
      baseHex: '#2d3544',
      accentHex: '#1a2029',
      uScale: 2,
      vScale: 2,
      bumpLevel: 0.8,
    })
  );

  const gunMat = track(new PBRMaterial(`${prefix}_gun`, scene));
  trackTex(
    applyProceduralSurfaceToMaterial(scene, gunMat, `${prefix}_gunTex`, 'anodizedMetal', {
      size: 128,
      baseHex: '#20252f',
      accentHex: '#13161c',
      uScale: 2,
      vScale: 2,
      bumpLevel: 0.5,
      metallicOverride: 0.86,
      roughnessScale: 0.9,
    })
  );

  const gunLightMat = track(new PBRMaterial(`${prefix}_gunLight`, scene));
  trackTex(
    applyProceduralSurfaceToMaterial(scene, gunLightMat, `${prefix}_gunLightTex`, 'brushedMetal', {
      size: 128,
      baseHex: '#84909f',
      accentHex: '#535d6a',
      uScale: 2,
      vScale: 2,
      bumpLevel: 0.45,
      metallicOverride: 0.94,
    })
  );

  const woodMat = track(new PBRMaterial(`${prefix}_wood`, scene));
  trackTex(
    applyProceduralSurfaceToMaterial(scene, woodMat, `${prefix}_woodTex`, 'walnutWood', {
      size: 128,
      baseHex: '#704123',
      accentHex: '#3f210e',
      uScale: 2,
      vScale: 2,
      bumpLevel: 0.65,
    })
  );

  const odMat = track(new PBRMaterial(`${prefix}_od`, scene));
  trackTex(
    applyProceduralSurfaceToMaterial(scene, odMat, `${prefix}_odTex`, 'tacticalFabric', {
      size: 128,
      baseHex: '#374a38',
      accentHex: '#222f23',
      uScale: 2,
      vScale: 2,
      bumpLevel: 0.72,
    })
  );

  const bladeMat = track(new PBRMaterial(`${prefix}_blade`, scene));
  trackTex(
    applyProceduralSurfaceToMaterial(scene, bladeMat, `${prefix}_bladeTex`, 'brushedMetal', {
      size: 128,
      baseHex: '#d2deea',
      accentHex: '#9ba8b8',
      uScale: 2,
      vScale: 2,
      bumpLevel: 0.35,
      metallicOverride: 0.98,
      roughnessScale: 0.65,
      clearCoat: 0.45,
    })
  );

  const shellMat = track(new PBRMaterial(`${prefix}_shell`, scene));
  shellMat.metallic = 0.16;
  shellMat.roughness = 0.62;
  shellMat.emissiveColor = new Color3(0.009, 0.012, 0.015);
  shellMat.bumpTexture = plateMat.bumpTexture;
  const charms = new Map<KnifeCharmId, PBRMaterial>();
  const charmMaterial = (key: KnifeCharmId) => {
    const existing = charms.get(key);
    if (existing) return existing;
    const cfg = KNIFE_CHARMS[key];
    const mat = track(new PBRMaterial(`${prefix}_charm_${key}`, scene));
    mat.albedoColor = Color3.FromHexString(cfg.accentHex);
    mat.metallic = cfg.metallic;
    mat.roughness = cfg.roughness;
    if (cfg.emissiveHex) mat.emissiveColor = Color3.FromHexString(cfg.emissiveHex);
    charms.set(key, mat);
    return mat;
  };

  const heavyArmorMat = track(new PBRMaterial(`${prefix}_heavyArmor`, scene));
  trackTex(
    applyProceduralSurfaceToMaterial(scene, heavyArmorMat, `${prefix}_heavyTex`, 'kevlarPlate', {
      size: 128,
      baseHex: '#333b48',
      accentHex: '#1d222b',
      uScale: 2,
      vScale: 2,
      bumpLevel: 0.9,
      metallicOverride: 0.46,
    })
  );

  const shellAccentMat = track(new PBRMaterial(`${prefix}_shellAccent`, scene));
  trackTex(
    applyProceduralSurfaceToMaterial(scene, shellAccentMat, `${prefix}_shellTex`, 'anodizedMetal', {
      size: 128,
      baseHex: '#cf4812',
      accentHex: '#8a2b07',
      metallicOverride: 0.5,
      clearCoat: 0.35,
    })
  );

  const visorMat = track(new StandardMaterial(`${prefix}_visor`, scene));
  visorMat.disableLighting = true;
  visorMat.emissiveColor = isBlue
    ? new Color3(0.32, 1.05, 1.85)
    : new Color3(1.75, 0.42, 0.22);

  const beaconMat = track(new StandardMaterial(`${prefix}_beacon`, scene));
  beaconMat.disableLighting = true;
  beaconMat.emissiveColor = isBlue
    ? new Color3(0.22, 0.85, 1.8)
    : new Color3(1.85, 0.24, 0.28);

  const flashMat = track(new StandardMaterial(`${prefix}_flash`, scene));
  flashMat.disableLighting = true;
  flashMat.emissiveColor = new Color3(1.6, 1.15, 0.45);

  const redDotMat = track(new StandardMaterial(`${prefix}_redDot`, scene));
  redDotMat.disableLighting = true;
  redDotMat.emissiveColor = new Color3(1.9, 0.18, 0.15);

  const scopeLensMat = track(new PBRMaterial(`${prefix}_lens`, scene));
  scopeLensMat.albedoColor = new Color3(0.06, 0.07, 0.09);
  scopeLensMat.emissiveColor = beaconMat.emissiveColor.scale(0.36);
  scopeLensMat.metallic = 0.18;
  scopeLensMat.roughness = 0.05;
  scopeLensMat.environmentIntensity = 1.55;
  scopeLensMat.clearCoat.isEnabled = true;
  scopeLensMat.clearCoat.intensity = 1.0;
  scopeLensMat.clearCoat.roughness = 0.04;

  return {
    gearMat,
    plateMat,
    gunMat,
    gunLightMat,
    woodMat,
    odMat,
    bladeMat,
    shellMat,
    charmMaterial,
    heavyArmorMat,
    shellAccentMat,
    visorMat,
    beaconMat,
    flashMat,
    redDotMat,
    scopeLensMat,
    dispose: () => {
      for (const m of materials) {
        m.dispose();
      }
      materials.length = 0;
      for (const t of textures) {
        t.dispose();
      }
      textures.length = 0;
    },
  };
}

export function updateOperatorPaletteTeamColor(palette: OperatorPalette, hex: string): void {
  try {
    const base = Color3.FromHexString(hex);
    palette.visorMat.emissiveColor = new Color3(
      base.r * 1.45 + 0.12,
      base.g * 1.45 + 0.12,
      base.b * 1.45 + 0.12
    );
    palette.beaconMat.emissiveColor = new Color3(
      base.r * 1.65 + 0.08,
      base.g * 1.65 + 0.08,
      base.b * 1.65 + 0.08
    );
    palette.shellAccentMat.albedoColor = base;
    palette.scopeLensMat.emissiveColor = palette.beaconMat.emissiveColor.scale(0.36);
  } catch {
    // Ignore malformed hex color
  }
}

export interface CreateOperatorRigOptions {
  id: string;
  team: TeamId;
  palette: OperatorPalette;
  characterId?: CharacterId;
  initialWeaponId: WeaponId;
  buildAllWeapons?: boolean;
  initialCharmId?: KnifeCharmId;
  isPickableHitboxes?: boolean;
  hitboxMetadata?: {
    isBot?: boolean;
    botId?: string;
    isRemotePlayer?: boolean;
    playerId?: string;
    team: TeamId;
  };
  renderingGroupId?: number;
  menu?: boolean;
}

export function buildOperatorRig(
  scene: Scene,
  opts: CreateOperatorRigOptions
): OperatorRig {
  const { id, team, palette } = opts;
  const characterId = normalizeCharacterId(opts.characterId, 'assault');
  const isBlue = team === 'blue';
  const pickableHitboxes = opts.isPickableHitboxes ?? true;
  const group = opts.renderingGroupId ?? 0;

  const root = new TransformNode(`op_root_${id}`, scene);
  const pivot = new TransformNode(`op_pivot_${id}`, scene);
  pivot.parent = root;

  const bodyMat = new PBRMaterial(`op_bodyMat_${id}`, scene);
  const bodyTex = applyProceduralSurfaceToMaterial(scene, bodyMat, `op_bodyTex_${id}`, 'tacticalFabric', {
    size: 128,
    baseHex: isBlue ? '#224ab5' : '#aa2222',
    accentHex: isBlue ? '#132a6b' : '#631212',
    uScale: 2,
    vScale: 2,
    bumpLevel: 0.65,
  });
  bodyMat.emissiveColor = isBlue
    ? new Color3(0.02, 0.06, 0.14)
    : new Color3(0.14, 0.03, 0.03);
  bodyMat.onDisposeObservable.add(() => {
    for (const t of bodyTex) t.dispose();
  });

  const headMat = new PBRMaterial(`op_headMat_${id}`, scene);
  const headTex = applyProceduralSurfaceToMaterial(scene, headMat, `op_headTex_${id}`, 'kevlarPlate', {
    size: 128,
    baseHex: isBlue ? '#2e6de4' : '#d63333',
    accentHex: isBlue ? '#1c4494' : '#8a1b1b',
    bumpLevel: 0.45,
  });
  headMat.emissiveColor = isBlue
    ? new Color3(0.04, 0.1, 0.24)
    : new Color3(0.22, 0.05, 0.04);
  headMat.onDisposeObservable.add(() => {
    for (const t of headTex) t.dispose();
  });

  const addDecorBox = (
    parent: TransformNode,
    name: string,
    dims: { width: number; height: number; depth: number },
    pos: Vector3,
    mat: Material,
    rot?: Vector3
  ): Mesh => {
    const m = MeshBuilder.CreateBox(name, dims, scene);
    m.parent = parent;
    m.position.copyFrom(pos);
    if (rot) m.rotation.copyFrom(rot);
    m.material = mat;
    m.isPickable = false;
    m.checkCollisions = false;
    m.renderingGroupId = group;
    return m;
  };

  const addDecorCyl = (
    parent: TransformNode,
    name: string,
    height: number,
    diameter: number,
    pos: Vector3,
    mat: Material,
    rot?: Vector3,
    tessellation = 10
  ): Mesh => {
    const m = MeshBuilder.CreateCylinder(
      name,
      { height, diameter, tessellation },
      scene
    );
    m.parent = parent;
    m.position.copyFrom(pos);
    if (rot) m.rotation.copyFrom(rot);
    m.material = mat;
    m.isPickable = false;
    m.checkCollisions = false;
    m.renderingGroupId = group;
    return m;
  };

  const upperBodyPivot = new TransformNode(`op_upper_${id}`, scene);
  upperBodyPivot.parent = pivot;
  upperBodyPivot.position.set(0, 0.8, 0);

  // Exact Torso Hitbox (remains pickable with exact metadata)
  const bodyMesh = MeshBuilder.CreateBox(
    `op_body_${id}`,
    { width: 0.54, height: 0.72, depth: 0.3 },
    scene
  );
  bodyMesh.position.set(0, 0.36, 0);
  bodyMesh.parent = upperBodyPivot;
  bodyMesh.material = bodyMat;
  bodyMesh.isPickable = pickableHitboxes;
  bodyMesh.visibility = 0;
  bodyMesh.checkCollisions = false;
  bodyMesh.renderingGroupId = group;
  if (opts.hitboxMetadata) {
    bodyMesh.metadata = {
      ...opts.hitboxMetadata,
      zone: 'body' as HitZone,
    };
  }

  const headMesh = MeshBuilder.CreateBox(
    `op_head_${id}`,
    { width: 0.3, height: 0.3, depth: 0.3 },
    scene
  );
  headMesh.position.set(0, 0.9, 0);
  headMesh.parent = upperBodyPivot;
  headMesh.material = headMat;
  headMesh.isPickable = pickableHitboxes;
  headMesh.visibility = 0;
  headMesh.checkCollisions = false;
  headMesh.renderingGroupId = group;
  if (opts.hitboxMetadata) {
    headMesh.metadata = {
      ...opts.hitboxMetadata,
      zone: 'head' as HitZone,
    };
  }

  // Hit proxies stay in their original frame. Breathing and weapon poses
  // only affect the decorative assembly below it.
  const { motion, legLPivot, legRPivot, weaponAssembly } = buildOperatorVisual({
    root, pivot, upper: upperBodyPivot, bodyMat, headMat, id, characterId,
    palette, group, menu: !!opts.menu, initialWeaponId: opts.initialWeaponId,
  });

  const charmRoots: Partial<Record<KnifeCharmId, TransformNode>> = {};
  const weaponGroups: Partial<Record<WeaponId, TransformNode>> = {};

  const buildWeaponGroup = (wId: WeaponId): TransformNode => {
    const wg = new TransformNode(`op_wg_${id}_${wId}`, scene);
    wg.parent = weaponAssembly;

    if (wId === 'ak47') {
      addDecorBox(wg, `w_${id}_ak_recv`, { width: 0.065, height: 0.09, depth: 0.32 }, new Vector3(0, 0, 0), palette.gunMat);
      addDecorBox(wg, `w_${id}_ak_cover`, { width: 0.056, height: 0.032, depth: 0.26 }, new Vector3(0, 0.052, -0.02), palette.gunLightMat);
      addDecorBox(wg, `w_${id}_ak_hg`, { width: 0.058, height: 0.065, depth: 0.22 }, new Vector3(0, -0.005, 0.26), palette.woodMat);
      addDecorBox(wg, `w_${id}_ak_stk`, { width: 0.055, height: 0.11, depth: 0.26 }, new Vector3(0, -0.025, -0.26), palette.woodMat, new Vector3(0.08, 0, 0));
      addDecorBox(wg, `w_${id}_ak_mag`, { width: 0.04, height: 0.18, depth: 0.08 }, new Vector3(0, -0.12, 0.08), palette.plateMat, new Vector3(0.28, 0, 0));
      addDecorCyl(wg, `w_${id}_ak_brl`, 0.32, 0.028, new Vector3(0, 0.016, 0.44), palette.gunLightMat, new Vector3(Math.PI * 0.5, 0, 0));
      addDecorCyl(wg, `w_${id}_ak_brk`, 0.055, 0.036, new Vector3(0, 0.016, 0.6), palette.gunMat, new Vector3(Math.PI * 0.5, 0, 0));
      // Top Red Dot Sight
      addDecorBox(wg, `w_${id}_ak_rdsBase`, { width: 0.044, height: 0.024, depth: 0.09 }, new Vector3(0, 0.075, 0.01), palette.gunMat);
      addDecorBox(wg, `w_${id}_ak_rdsHood`, { width: 0.048, height: 0.04, depth: 0.06 }, new Vector3(0, 0.098, 0.01), palette.plateMat);
      addDecorBox(wg, `w_${id}_ak_rdsDot`, { width: 0.014, height: 0.014, depth: 0.014 }, new Vector3(0, 0.098, 0.01), palette.redDotMat);
    } else if (wId === 'smg') {
      addDecorBox(wg, `w_${id}_smg_up`, { width: 0.062, height: 0.082, depth: 0.32 }, new Vector3(0, 0.01, 0.02), palette.gunMat);
      addDecorBox(wg, `w_${id}_smg_shroud`, { width: 0.058, height: 0.08, depth: 0.15 }, new Vector3(0, -0.03, 0.1), palette.plateMat);
      addDecorBox(wg, `w_${id}_smg_fgrip`, { width: 0.034, height: 0.085, depth: 0.038 }, new Vector3(0, -0.09, 0.19), palette.gearMat);
      addDecorBox(wg, `w_${id}_smg_mag`, { width: 0.036, height: 0.19, depth: 0.048 }, new Vector3(0, -0.12, 0.09), palette.gunMat, new Vector3(0.18, 0, 0));
      addDecorBox(wg, `w_${id}_smg_brace`, { width: 0.034, height: 0.04, depth: 0.2 }, new Vector3(0, 0.005, -0.2), palette.plateMat);
      addDecorCyl(wg, `w_${id}_smg_comp`, 0.15, 0.038, new Vector3(0, 0.01, 0.26), palette.gunLightMat, new Vector3(Math.PI * 0.5, 0, 0));
      addDecorBox(wg, `w_${id}_smg_opt`, { width: 0.042, height: 0.038, depth: 0.055 }, new Vector3(0, 0.068, 0.02), palette.plateMat);
    } else if (wId === 'shotgun') {
      addDecorBox(wg, `w_${id}_sg_recv`, { width: 0.066, height: 0.092, depth: 0.3 }, new Vector3(0, 0, 0), palette.gunMat);
      addDecorCyl(wg, `w_${id}_sg_brl`, 0.56, 0.036, new Vector3(0, 0.026, 0.36), palette.gunLightMat, new Vector3(Math.PI * 0.5, 0, 0));
      addDecorCyl(wg, `w_${id}_sg_tube`, 0.48, 0.03, new Vector3(0, -0.01, 0.32), palette.gunMat, new Vector3(Math.PI * 0.5, 0, 0));
      addDecorBox(wg, `w_${id}_sg_pump`, { width: 0.064, height: 0.055, depth: 0.2 }, new Vector3(0, -0.014, 0.26), palette.plateMat);
      addDecorBox(wg, `w_${id}_sg_caddy`, { width: 0.014, height: 0.048, depth: 0.16 }, new Vector3(-0.038, 0.008, 0), palette.shellAccentMat);
      addDecorBox(wg, `w_${id}_sg_stk`, { width: 0.056, height: 0.11, depth: 0.26 }, new Vector3(0, -0.02, -0.24), palette.gearMat, new Vector3(0.08, 0, 0));
    } else if (wId === 'sniper') {
      addDecorBox(wg, `w_${id}_snp_ch`, { width: 0.07, height: 0.088, depth: 0.48 }, new Vector3(0, -0.005, 0.02), palette.odMat);
      addDecorCyl(wg, `w_${id}_snp_brl`, 0.62, 0.038, new Vector3(0, 0.02, 0.48), palette.gunLightMat, new Vector3(Math.PI * 0.5, 0, 0));
      addDecorCyl(wg, `w_${id}_snp_brk`, 0.11, 0.056, new Vector3(0, 0.02, 0.8), palette.gunMat, new Vector3(Math.PI * 0.5, 0, 0));
      addDecorBox(wg, `w_${id}_snp_stk`, { width: 0.06, height: 0.13, depth: 0.3 }, new Vector3(0, -0.02, -0.32), palette.odMat);
      addDecorBox(wg, `w_${id}_snp_mag`, { width: 0.044, height: 0.12, depth: 0.11 }, new Vector3(0, -0.09, 0.1), palette.gunMat);
      addDecorCyl(wg, `w_${id}_snp_scp`, 0.26, 0.046, new Vector3(0, 0.095, 0.04), palette.gunMat, new Vector3(Math.PI * 0.5, 0, 0));
      addDecorCyl(wg, `w_${id}_snp_tur`, 0.028, 0.028, new Vector3(0, 0.122, 0.04), palette.gunLightMat);
      addDecorCyl(wg, `w_${id}_snp_obj`, 0.045, 0.066, new Vector3(0, 0.095, 0.17), palette.gunLightMat, new Vector3(Math.PI * 0.5, 0, 0));
      addDecorCyl(wg, `w_${id}_snp_lens`, 0.01, 0.056, new Vector3(0, 0.095, 0.194), palette.scopeLensMat, new Vector3(Math.PI * 0.5, 0, 0));
    } else if (wId === 'pistol') {
      addDecorBox(wg, `w_${id}_p_frm`, { width: 0.046, height: 0.04, depth: 0.23 }, new Vector3(0, -0.01, 0.04), palette.plateMat);
      addDecorBox(wg, `w_${id}_p_sld`, { width: 0.048, height: 0.044, depth: 0.25 }, new Vector3(0, 0.028, 0.03), palette.gunLightMat);
      addDecorBox(wg, `w_${id}_p_lgt`, { width: 0.036, height: 0.034, depth: 0.078 }, new Vector3(0, -0.036, 0.12), palette.gunMat);
      addDecorBox(wg, `w_${id}_p_grp`, { width: 0.044, height: 0.12, depth: 0.062 }, new Vector3(0, -0.075, -0.04), palette.gunMat, new Vector3(-0.24, 0, 0));
    } else {
      // K-Bar Combat Knife + 3D Charm Mount
      const grip = new TransformNode(`w_${id}_kn_grip`, scene);
      grip.parent = wg;
      grip.position.set(0, 0.02, 0.04);
      grip.rotation.set(0.75, -0.15, 0.15);

      addDecorCyl(grip, `w_${id}_kn_hdl`, 0.14, 0.034, new Vector3(0, -0.04, 0), palette.gearMat);
      addDecorBox(grip, `w_${id}_kn_grd`, { width: 0.026, height: 0.014, depth: 0.074 }, new Vector3(0, 0.035, 0), palette.gunMat);
      addDecorBox(grip, `w_${id}_kn_spn`, { width: 0.01, height: 0.2, depth: 0.03 }, new Vector3(0, 0.14, -0.002), palette.gunMat);
      addDecorBox(grip, `w_${id}_kn_edg`, { width: 0.006, height: 0.195, depth: 0.016 }, new Vector3(0, 0.138, 0.018), palette.bladeMat);
      addDecorCyl(grip, `w_${id}_kn_pom`, 0.022, 0.04, new Vector3(0, -0.116, 0), palette.gunLightMat);

      const cp = new TransformNode(`w_${id}_kn_cp`, scene);
      cp.parent = grip;
      cp.position.set(0.026, -0.118, -0.008);

      for (const charmKey of Object.keys(KNIFE_CHARMS) as KnifeCharmId[]) {
        const chRoot = new TransformNode(`w_${id}_ch_${charmKey}`, scene);
        chRoot.parent = cp;
        const cMat = palette.charmMaterial(charmKey);
        addDecorCyl(chRoot, `w_${id}_chRing_${charmKey}`, 0.018, 0.004, new Vector3(0, -0.01, 0), palette.gunLightMat);
        addDecorBox(
          chRoot,
          `w_${id}_chBody_${charmKey}`,
          { width: 0.024, height: 0.038, depth: 0.012 },
          new Vector3(0, -0.038, 0),
          cMat
        );
        charmRoots[charmKey] = chRoot;
      }
    }

    if (wId !== 'knife') {
      const railLength = wId === 'sniper' ? 0.42 : wId === 'shotgun' ? 0.24 : 0.2;
      addDecorBox(
        wg,
        `w_${id}_${wId}_topRail`,
        { width: 0.05, height: 0.012, depth: railLength },
        new Vector3(0, 0.078, 0.03),
        palette.gunLightMat
      );
      addDecorBox(
        wg,
        `w_${id}_${wId}_statusLight`,
        { width: 0.012, height: 0.012, depth: 0.032 },
        new Vector3(0, 0.084, 0.18),
        palette.beaconMat
      );
    }

    // Combine rigid gun parts in weapon-local coordinates, keeping optics and charms separate.
    const batches = new Map<Material, Mesh[]>();
    for (const mesh of wg.getChildMeshes(true)) {
      if (!(mesh instanceof Mesh) || !mesh.material) continue;
      const batch = batches.get(mesh.material) ?? [];
      batch.push(mesh);
      batches.set(mesh.material, batch);
    }
    for (const batch of batches.values()) {
      if (batch.length < 2) continue;
      for (const mesh of batch) mesh.parent = null;
      const merged = Mesh.MergeMeshes(batch, true);
      if (!merged) {
        for (const mesh of batch) mesh.parent = wg;
        continue;
      }
      merged.parent = wg;
      merged.isPickable = merged.checkCollisions = false;
      merged.renderingGroupId = group;
    }
    return wg;
  };

  const idsToBuild: readonly WeaponId[] = opts.buildAllWeapons
    ? WEAPON_IDS
    : [opts.initialWeaponId];

  for (const wId of idsToBuild) {
    weaponGroups[wId] = buildWeaponGroup(wId);
  }

  // Bot LOS through smoke uses this exact pre-recoil firing pose. The flash
  // follows the animated barrel independently of the gameplay anchor.
  const muzzlePoint = new TransformNode(`op_muzzle_${id}`, scene);
  muzzlePoint.parent = upperBodyPivot;

  const muzzleFlash = MeshBuilder.CreatePolyhedron(
    `op_flash_${id}`,
    { type: 1, size: 0.085 },
    scene
  );
  muzzleFlash.parent = weaponAssembly;
  muzzleFlash.material = palette.flashMat;
  muzzleFlash.isPickable = false;
  muzzleFlash.isVisible = false;
  muzzleFlash.renderingGroupId = group;

  const setWeapon = (weaponId: WeaponId) => {
    for (const [k, node] of Object.entries(weaponGroups)) {
      if (node) {
        node.setEnabled(k === weaponId);
      }
    }
    const pose = WEAPON_POSE_OFFSETS[weaponId] ?? WEAPON_POSE_OFFSETS.ak47;
    motion.setGrip(weaponId);
    if (opts.menu && weaponId !== 'knife') {
      weaponAssembly.position.set(0.015, 0.437, 0.349);
      weaponAssembly.rotation.y = -1.14;
    } else {
      weaponAssembly.position.copyFrom(pose.pos);
      weaponAssembly.rotation.y = pose.rotY;
    }

    const muzzleOffset = WEAPON_MUZZLE_OFFSETS[weaponId] ?? WEAPON_MUZZLE_OFFSETS.ak47;
    muzzleFlash.position.copyFrom(muzzleOffset);
    muzzlePoint.position.set(
      pose.pos.x + Math.sin(pose.rotY) * muzzleOffset.z,
      pose.pos.y + muzzleOffset.y,
      pose.pos.z + Math.cos(pose.rotY) * muzzleOffset.z,
    );
    if (weaponId === 'knife') {
      muzzleFlash.isVisible = false;
    }
  };

  const setCharm = (charmId: KnifeCharmId) => {
    for (const [k, node] of Object.entries(charmRoots)) {
      if (node) {
        node.setEnabled(k === charmId);
      }
    }
  };

  setWeapon(opts.initialWeaponId);
  setCharm(opts.initialCharmId ?? 'tactical_tag');
  motion.reset();

  return {
    motion,
    characterId,
    root,
    pivot,
    upperBodyPivot,
    legLPivot,
    legRPivot,
    headMesh,
    bodyMesh,
    bodyMat,
    headMat,
    weaponAssembly,
    weaponGroups,
    muzzlePoint,
    muzzleFlash,
    charmRoots,
    setWeapon,
    setCharm,
  };
}
