import { Color3, Mesh, type PBRMaterial, TransformNode, type Material } from '@babylonjs/core';
import { CHARACTERS, type CharacterId, type WeaponId } from './types';
import type { OperatorPalette } from './OperatorMeshBuilder';
import { modelManifest } from './assetManifest';
import { ModelAssetManager, type ModelInstance } from './ModelAssetManager';

// Cross sections in metres: height, full width/depth and optional X/Z centre.
type Ring = [number, number, number, number?, number?];
const ink = '#151b24',
  rubber = '#252d35',
  web = '#46505a',
  steel = '#87939b';
const olive = '#6f7464',
  sand = '#a69778',
  white = '#ffffff';

// Batch coloured, bevelled solids directly into one vertex buffer per rigid part.
// No temporary MeshBuilder meshes, multi-material submeshes or per-frame merging.
class Shell {
  private positions: number[] = [];
  private indices: number[] = [];
  private colors: number[] = [];
  private uvs: number[] = [];

  loft(hex: string, rings: Ring[], power = 0.76, sides = 12): this {
    const start = this.positions.length / 3;
    const c = Color3.FromHexString(hex).toLinearSpace();
    const shape = (n: number) => Math.sign(n) * Math.abs(n) ** power;
    for (let j = 0; j < rings.length; j++) {
      const [y, w, d, x = 0, z = 0] = rings[j];
      for (let i = 0; i < sides; i++) {
        const a = ((i + 0.5) * 2 * Math.PI) / sides;
        this.positions.push(x + (w * shape(Math.cos(a))) / 2, y, z + (d * shape(Math.sin(a))) / 2);
        this.colors.push(c.r, c.g, c.b, 1);
        this.uvs.push(i / sides, (y - rings[0][0]) / 0.38);
        if (!j) continue;
        const lo = start + (j - 1) * sides;
        const l = lo + i,
          r = lo + ((i + 1) % sides);
        this.indices.push(l, r, l + sides, r, r + sides, l + sides);
      }
    }
    const end = start + (rings.length - 1) * sides;
    for (let i = 1; i < sides - 1; i++) {
      this.indices.push(start, start + i + 1, start + i, end, end + i, end + i + 1);
    }
    return this;
  }

  plate(color: string, x: number, y: number, z: number, w: number, h: number, d: number): this {
    const bevel = Math.min(h * 0.2, 0.012);
    return this.loft(
      color,
      [
        [y - h / 2, w * 0.85, d * 0.85, x, z],
        [y - h / 2 + bevel, w, d, x, z],
        [y + h / 2 - bevel, w, d, x, z],
        [y + h / 2, w * 0.85, d * 0.85, x, z],
      ],
      0.24,
      8,
    );
  }

  mesh(parent: TransformNode, name: string, material: Material, group: number): Mesh {
    const mesh = new Mesh(name, parent.getScene());
    mesh.setVerticesData('position', this.positions);
    mesh.setVerticesData('color', this.colors);
    mesh.setVerticesData('uv', this.uvs);
    mesh.setIndices(this.indices);
    mesh.createNormals(false);
    mesh.material = material;
    mesh.parent = parent;
    mesh.checkCollisions = mesh.isPickable = false;
    mesh.renderingGroupId = group;
    return mesh;
  }
}

function joint(parent: TransformNode, name: string, x = 0, y = 0, z = 0) {
  const node = new TransformNode(name, parent.getScene());
  node.parent = parent;
  node.position.set(x, y, z);
  return node;
}

const finite = (n: number) => (Number.isFinite(n) ? n : 0);
type Stance = 'stand' | 'crouch' | 'slide' | 'sprint';
export interface OperatorMotion {
  update(
    dt: number,
    speed?: number,
    stance?: Stance,
    pitch?: number,
    alive?: boolean,
    reload?: number,
    roll?: number,
    lateral?: number,
  ): void;
  fire(): void;
  reset(): void;
  setGrip(weapon: WeaponId): void;
  loadVisual(): void;
}

interface Mount {
  id: string;
  characterId: CharacterId;
  palette: OperatorPalette;
  root: TransformNode;
  pivot: TransformNode;
  upper: TransformNode;
  bodyMat: PBRMaterial;
  headMat: PBRMaterial;
  group: number;
  menu: boolean;
  initialWeaponId: WeaponId;
}

export function buildOperatorVisual(m: Mount) {
  const { id, characterId, palette, root, pivot, upper, bodyMat, headMat, group } = m;
  const heavy = characterId === 'breacher',
    recon = characterId === 'marksman';
  const fast = characterId === 'vanguard',
    assault = characterId === 'assault';
  const accent = CHARACTERS[characterId].accentHex;
  const shell = palette.shellMat;
  const cloth = recon ? '#51594f' : heavy ? '#333f4d' : fast ? '#485766' : '#565d59';
  const trim = recon ? olive : heavy ? '#697989' : fast ? '#96a2a4' : sand;
  const width = heavy ? 0.49 : fast ? 0.384 : 0.43;
  const chest = joint(upper, 'op_chest_' + id);
  const head = joint(chest, 'op_neck_' + id, 0, 0.735, 0.008);
  const draw = (s: Shell, part: string, parent = chest, mat: Material = shell) =>
    s.mesh(parent, 'op_' + part + '_' + id, mat, group);

  // Pelvis, belt, sidearm and staggered thigh pockets.
  const belt = new Shell()
    .loft(cloth, [
      [-0.046, 0.35, 0.22],
      [0.035, 0.424, 0.277],
      [0.165, 0.365, 0.24],
    ])
    .plate(ink, 0, 0.103, 0, 0.418, 0.075, 0.292)
    .plate(steel, 0, 0.105, 0.152, 0.079, 0.048, 0.025)
    .plate(ink, 0, 0.105, 0.166, 0.044, 0.029, 0.009);
  for (const sign of [-1, 1]) {
    belt
      .plate(web, sign * 0.137, 0.11, 0.142, 0.075, 0.097, 0.061)
      .plate(rubber, sign * 0.137, 0.135, 0.174, 0.077, 0.026, 0.012);
  }
  draw(belt, 'belt');
  const leg = (side: number) => {
    const sign = side < 0 ? 'L' : 'R';
    const hip = joint(pivot, 'op_hip_' + sign + '_' + id, side * (heavy ? 0.123 : 0.108), 0.83);
    const knee = joint(hip, 'op_knee_' + sign + '_' + id, 0, -0.388);
    const foot = joint(knee, 'op_ankle_' + sign + '_' + id, 0, -0.337);
    const w = heavy ? 0.218 : fast ? 0.177 : 0.197;
    const thigh = new Shell()
      .loft(cloth, [
        [-0.4, 0.14, 0.147],
        [-0.344, 0.173, 0.17],
        [-0.31, 0.156, 0.162],
        [-0.17, w, 0.212],
        [0.012, w, 0.223],
        [0.054, 0.135, 0.155],
      ])
      .plate(rubber, 0, -0.17, 0, w + 0.005, 0.034, 0.221)
      .plate(ink, side * w * 0.46, -0.18, -0.008, 0.073, 0.191, 0.139)
      .plate(side > 0 ? rubber : trim, side * w * 0.57, -0.186, 0, 0.047, 0.143, 0.138)
      .plate(web, side * w * 0.58, -0.133, 0, 0.052, 0.044, 0.144);
    if (side > 0) thigh.plate(ink, 0.12, -0.064, -0.017, 0.045, 0.096, 0.082);
    draw(thigh, 'thigh_' + sign, hip);
    draw(
      new Shell()
        .loft(cloth, [
          [-0.337, 0.122, 0.132],
          [-0.276, 0.154, 0.165],
          [-0.25, 0.138, 0.152],
          [-0.141, 0.168, 0.193, 0, -0.015],
          [-0.055, 0.143, 0.17],
          [0.052, 0.142, 0.142],
        ])
        .plate(ink, 0, -0.05, 0, 0.164, 0.079, 0.187)
        .loft(
          web,
          [
            [-0.111, 0.081, 0.052, 0, 0.079],
            [-0.059, 0.144, 0.073, 0, 0.087],
            [0.025, 0.158, 0.078, 0, 0.092],
            [0.064, 0.11, 0.048, 0, 0.085],
          ],
          0.52,
          8,
        )
        .plate(rubber, 0, -0.017, 0.128, 0.091, 0.078, 0.018)
        .plate(trim, 0, -0.025, 0.139, 0.063, 0.01, 0.005),
      'shin_' + sign,
      knee,
    );
    const boot = new Shell()
      .loft(
        ink,
        [
          [-0.105, 0.139, 0.279, 0, 0.043],
          [-0.076, 0.155, 0.29, 0, 0.043],
          [-0.018, 0.152, 0.267, 0, 0.04],
          [0.029, 0.137, 0.184],
          [0.122, 0.142, 0.164],
        ],
        0.54,
      )
      .plate(rubber, 0, -0.082, 0.042, 0.153, 0.028, 0.295)
      .plate(web, 0, 0.098, 0, 0.152, 0.031, 0.176);
    for (let i = 0; i < 4; i++) boot.plate(web, 0, 0.012 + i * 0.021, 0.091 - i * 0.003, 0.087, 0.009, 0.016);
    draw(boot, 'boot_' + sign, foot);
    foot.rotation.y = side * 0.13;
    return { hip, knee, foot, side };
  };
  const left = leg(-1),
    right = leg(1);
  const legs = [left, right];

  // Fitted shirt under an angular hard plate. Trim remains readable at distance.
  draw(
    new Shell().loft(white, [
      [0.11, 0.345, 0.238],
      [0.28, width * 0.86, 0.252],
      [0.525, width, 0.291],
      [0.633, width + 0.036, 0.241],
      [0.697, 0.209, 0.172],
    ]),
    'shirt',
    chest,
    bodyMat,
  );
  const vest = new Shell()
    .loft(
      cloth,
      [
        [0.18, width * 0.86, 0.283],
        [0.25, width, 0.33],
        [0.51, width + 0.018, 0.346],
        [0.613, width * 0.81, 0.311],
        [0.642, 0.276, 0.245],
      ],
      0.42,
    )
    .loft(
      rubber,
      [
        [0.244, 0.318, 0.066, 0, 0.158],
        [0.46, 0.354, 0.074, 0, 0.159],
        [0.599, 0.229, 0.066, 0, 0.147],
      ],
      0.28,
    )
    .plate(web, 0, 0.54, 0.197, 0.197, 0.059, 0.016)
    .plate(ink, 0, 0.539, 0.207, 0.161, 0.038, 0.008);
  for (const side of [-1, 1]) {
    vest
      .loft(
        ink,
        [
          [0.216, 0.043, 0.039, side * 0.16, 0.17],
          [0.44, 0.056, 0.054, side * 0.165, 0.17],
          [0.624, 0.071, 0.09, side * 0.143, 0.11],
          [0.667, 0.067, 0.153, side * 0.135, 0.036],
        ],
        0.4,
      )
      .plate(trim, side * 0.158, 0.507, 0.19, 0.059, 0.05, 0.02)
      .plate(ink, side * 0.158, 0.507, 0.204, 0.042, 0.024, 0.011);
    for (let i = 0; i < 4; i++) vest.plate(web, side * 0.191, 0.265 + i * 0.049, 0.04, 0.059, 0.023, 0.236);
  }
  draw(vest, fast ? 'vPlate' : heavy ? 'gorget' : recon ? 'cowlMantle' : 'shoulderStrap');
  const mags = new Shell();
  for (let i = 0; i < (fast ? 5 : 3); i++) {
    const x = fast ? (i - 2) * 0.063 : (i - 1) * 0.11,
      w = fast ? 0.055 : 0.099;
    mags
      .plate(ink, x, 0.373, 0.205, w * 0.9, fast ? 0.222 : 0.18, 0.06)
      .plate(trim, x, 0.327, 0.22, w, 0.153, 0.067)
      .plate(cloth, x, 0.371, 0.232, w + 0.004, 0.07, 0.068)
      .plate(rubber, x, 0.338, 0.268, w * 0.32, 0.052, 0.014)
      .plate(steel, x, 0.328, 0.276, 0.013, 0.012, 0.005);
  }
  draw(mags, fast ? 'smgPouch' : 'magazinePanel');
  const pack = new Shell()
    .plate(rubber, 0, 0.42, -0.199, width * 0.82, 0.438, fast ? 0.1 : 0.156)
    .plate(cloth, 0, 0.389, -0.262, width * 0.78, 0.302, 0.113)
    .plate(ink, -0.179, 0.517, -0.15, 0.093, 0.225, 0.11)
    .plate(web, -0.18, 0.64, -0.154, 0.054, 0.048, 0.067)
    .plate(ink, -0.183, 0.745, -0.154, 0.014, fast ? 0.407 : 0.247, 0.014);
  if (fast) {
    pack
      .loft(ink, [
        [0.615, 0.026, 0.026, -0.18, -0.154],
        [0.804, 0.017, 0.017, -0.214, -0.15],
        [0.942, 0.012, 0.012, -0.243, -0.134],
      ])
      .plate(accent, -0.242, 0.937, -0.134, 0.02, 0.032, 0.02);
  }
  for (const sign of [-1, 1]) pack.plate(ink, sign * 0.096, 0.398, -0.319, 0.033, 0.288, 0.018);
  draw(pack, 'radioPack');
  // Keep the shoulder straps visible above a raised rifle, even when the
  // entire operator spans only about 24 pixels at the end of the street.
  const markings = new Shell().plate(white, 0, 0.54, 0.213, 0.151, 0.033, 0.012);
  for (const side of [-1, 1]) {
    markings.loft(white, [
      [0.54, 0.062, 0.031, side * 0.152, 0.176],
      [0.602, 0.072, 0.037, side * 0.147, 0.155],
      [0.651, 0.069, 0.092, side * 0.145, 0.09],
    ], 0.34, 8);
  }
  draw(markings, 'iffChest', chest, palette.beaconMat);
  draw(new Shell().plate(white, 0, 0.485, -0.358, 0.235, 0.074, 0.014), 'iffBack', chest, palette.beaconMat);

  // Masks, headset and helmet profiles share the same 30 cm head volume.
  draw(
    new Shell()
      .loft(recon ? olive : heavy ? web : assault ? sand : ink, [
        [0.608, 0.317, 0.258],
        [0.648, heavy ? 0.43 : 0.342, 0.315],
        [0.69, 0.32, 0.28, 0, 0.005],
        [0.712, 0.268, 0.267],
        [0.754, 0.284, 0.255],
      ])
      .loft(cloth, [
        [0.673, 0.31, 0.31],
        [0.689, 0.315, 0.312],
        [0.71, 0.296, 0.296],
      ]),
    heavy ? 'breacherCollar' : fast ? 'vCollar' : recon ? 'ghillieLayer' : 'scarf',
  );
  const mask = new Shell()
    .loft(
      ink,
      [
        [-0.031, 0.144, 0.149],
        [0.022, 0.172, 0.191, 0, 0.015],
        [0.066, 0.201, 0.219, 0, 0.012],
        [0.154, 0.232, 0.243],
        [0.236, 0.22, 0.219],
        [0.271, 0.135, 0.14],
      ],
      0.8,
    )
    .loft(
      rubber,
      [
        [0.016, 0.086, 0.08, 0, 0.071],
        [0.074, 0.172, 0.082, 0, 0.102],
        [0.118, 0.16, 0.055, 0, 0.111],
        [0.159, 0.048, 0.046, 0, 0.12],
      ],
      0.55,
    );
  for (let i = 0; i < 3; i++) mask.plate(ink, 0, 0.064 + 0.014 * i, 0.145, 0.075 + i * 0.009, 0.006, 0.007);
  for (const side of [-1, 1]) {
    mask
      .plate(rubber, side * 0.121, 0.146, -0.013, 0.064, 0.124, 0.106)
      .plate(trim, side * 0.148, 0.144, -0.016, 0.018, 0.078, 0.062)
      .plate(ink, side * 0.088, 0.132, 0.092, 0.029, 0.089, 0.063);
  }
  draw(mask, heavy ? 'mandible' : 'balaclava', head);
  const crown = new Shell().loft(
    white,
    [
      [0.178, 0.257, 0.259, 0, -0.009],
      [0.222, heavy ? 0.314 : 0.282, 0.303, 0, -0.012],
      [0.27, heavy ? 0.3 : 0.265, 0.279, 0, -0.018],
      [0.303, 0.201, 0.21, 0, -0.021],
      [0.318, 0.098, 0.121, 0, -0.021],
    ],
    0.9,
    16,
  );
  draw(crown, fast ? 'capCrown' : recon ? 'hoodTop' : 'helmet', head, headMat);
  const rails = new Shell().loft(
    recon ? olive : cloth,
    [
      [0.206, 0.272, 0.294],
      [0.224, 0.295, 0.319],
      [0.264, 0.277, 0.293],
      [0.304, 0.194, 0.205],
      [0.321, 0.101, 0.118],
    ],
    0.86,
    16,
  );
  for (const sign of [-1, 1]) {
    rails
      .plate(ink, sign * 0.136, 0.221, -0.01, 0.029, 0.045, 0.19)
      .plate(web, sign * 0.145, 0.222, 0.021, 0.021, 0.027, 0.095);
  }
  if (!fast && !recon) {
    rails
      .plate(ink, 0, 0.247, 0.151, 0.076, 0.076, 0.031)
      .plate(steel, 0, 0.249, 0.17, 0.044, 0.042, 0.014)
      .plate(rubber, 0, 0.25, 0.18, 0.022, 0.024, 0.012);
  }
  draw(rails, fast ? 'vVisorRail' : heavy ? 'faceplateReinforcement' : 'helmetRails', head);
  draw(
    new Shell()
      .plate(white, 0, 0.214, -0.161, 0.102, 0.024, 0.01)
      .plate(white, 0.084, 0.218, 0.132, 0.069, 0.016, 0.017)
      .plate(white, -0.084, 0.218, 0.132, 0.069, 0.016, 0.017)
      .plate(white, -0.153, 0.222, 0.017, 0.011, 0.014, 0.066),
    'beacon',
    head,
    palette.beaconMat,
  );
  const frame = new Shell(),
    glass = new Shell();
  if (heavy) {
    frame.plate(ink, 0, 0.148, 0.116, 0.309, 0.155, 0.095);
    glass.loft(
      '#95bfde',
      [
        [0.088, 0.213, 0.083, 0, 0.129],
        [0.149, 0.289, 0.13, 0, 0.118],
        [0.207, 0.276, 0.12, 0, 0.116],
      ],
      0.59,
    );
    const loops = new Shell();
    for (let i = 0; i < 5; i++) {
      const x = 0.14 - i * 0.029;
      loops
        .plate('#ae3223', x, 0.227, 0.204, 0.023, 0.079, 0.027)
        .plate('#ecbb60', x, 0.263, 0.205, 0.024, 0.013, 0.028);
    }
    draw(loops, 'shellLoop');
    draw(new Shell().plate(white, 0, 0.181, 0.184, 0.199, 0.008, 0.01), 'visorGlint', head, palette.visorMat);
  } else {
    for (const side of [-1, 1]) {
      frame.plate(ink, side * 0.054, 0.164, 0.118, 0.127, 0.081, 0.061);
      glass.loft(
        white,
        [
          [0.137, 0.076, 0.03, side * 0.055, 0.14],
          [0.169, 0.113, 0.04, side * 0.056, 0.14],
          [0.191, 0.101, 0.037, side * 0.055, 0.14],
        ],
        0.5,
      );
    }
    draw(
      new Shell()
        .plate(white, -0.052, 0.176, 0.161, 0.072, 0.008, 0.006)
        .plate(white, 0.052, 0.176, 0.161, 0.072, 0.008, 0.006),
      'lensReflection',
      head,
      palette.visorMat,
    );
  }
  draw(frame, 'goggleFrame', head);
  draw(glass, 'goggles', head, palette.scopeLensMat);
  if (assault) {
    draw(
      new Shell().loft('#463733', [
        [0.168, 0.218, 0.075, 0, -0.091],
        [0.202, 0.241, 0.086, 0, -0.098],
        [0.227, 0.214, 0.053, 0, -0.111],
      ]),
      'hairTop',
      head,
    );
    draw(
      new Shell()
        .plate(ink, -0.132, 0.116, 0.081, 0.014, 0.013, 0.154)
        .plate(web, -0.095, 0.11, 0.154, 0.088, 0.014, 0.015)
        .plate(ink, -0.056, 0.105, 0.157, 0.057, 0.031, 0.024),
      'boomMic',
      head,
    );
  } else if (fast) {
    draw(
      new Shell()
        .plate(ink, 0, 0.214, 0.139, 0.251, 0.024, 0.162)
        .plate(accent, 0, 0.221, 0.22, 0.184, 0.009, 0.008)
        .plate(web, 0, 0.259, 0.144, 0.091, 0.047, 0.021)
        .plate(accent, 0, 0.256, 0.158, 0.055, 0.014, 0.009),
      'capPeak',
      head,
    );
    draw(
      new Shell()
        .loft('#723f2f', [
          [-0.17, 0.037, 0.043, 0.126, -0.222],
          [-0.056, 0.092, 0.091, 0.081, -0.26],
          [0.13, 0.101, 0.106, 0.03, -0.223],
          [0.194, 0.08, 0.139, 0, -0.157],
        ])
        .plate(accent, 0.019, 0.137, -0.219, 0.105, 0.028, 0.108),
      'ponytailMid',
      head,
    );
  } else if (recon) {
    const cape = new Shell().loft(olive, [
      [-0.326, 0.459, 0.091, 0, -0.313],
      [0.16, 0.515, 0.145, 0, -0.267],
      [0.536, 0.53, 0.184, 0, -0.245],
      [0.716, 0.42, 0.199, 0, -0.145],
    ]);
    for (let i = -2; i <= 2; i++)
      cape.loft(i % 2 ? cloth : trim, [
        [-0.365 + 0.035 * Math.abs(i), 0.054, 0.065, i * 0.09, -0.345],
        [0.017, 0.091, 0.074, i * 0.089, -0.32],
        [0.27, 0.087, 0.068, i * 0.09, -0.322],
      ]);
    draw(cape, 'coatTail');
    const hood = new Shell().loft(olive, [
      [0.219, 0.332, 0.377],
      [0.29, 0.286, 0.334],
      [0.33, 0.155, 0.2],
    ]);
    for (const side of [-1, 1])
      hood.loft(olive, [
        [-0.123, 0.195, 0.403, side * 0.17, -0.017],
        [0.053, 0.093, 0.335, side * 0.145, 0.007],
        [0.221, 0.083, 0.313, side * 0.126, 0.012],
        [0.286, 0.053, 0.205, side * 0.105, 0],
      ]);
    draw(hood, 'hoodFold', head);
    draw(
      new Shell()
        .plate(rubber, 0.053, 0.165, 0.179, 0.103, 0.099, 0.097)
        .plate(steel, 0.053, 0.165, 0.222, 0.082, 0.081, 0.026),
      'opticGlint',
      head,
    );
    draw(new Shell().plate(accent, 0.053, 0.165, 0.237, 0.066, 0.062, 0.015), 'opticGlow', head, palette.visorMat);
  }

  // Upper arm and forearm run down local -Y. Fit each segment between its two
  // joints so support hand stays on the moving foregrip during recoil and aim.
  const arm = (side: number) => {
    const label = side < 0 ? 'L' : 'R';
    const shoulder = joint(chest, 'op_arm_' + label + '_' + id, side * (width * 0.5 + 0.035), 0.592);
    const elbow = joint(chest, 'op_elbow_' + label + '_' + id);
    const glove = joint(chest, 'op_hand_' + label + '_' + id);
    const w = heavy ? 0.21 : fast ? 0.138 : 0.161;
    draw(
      new Shell().loft(white, [
        [-0.302, w * 0.71, 0.124],
        [-0.244, w * 0.95, 0.149],
        [-0.164, w, 0.16],
        [-0.041, w, 0.176],
        [0.043, w * 0.91, 0.156],
        [0.075, 0.079, 0.096],
      ]),
      'sleeve_' + label,
      shoulder,
      bodyMat,
    );
    draw(
      new Shell()
        .loft(
          heavy ? web : cloth,
          [
            [-0.115, w * 1.04, 0.197, side * 0.008],
            [-0.024, w * 1.12, 0.212, side * 0.014],
            [0.047, w, 0.187],
            [0.079, w * 0.55, 0.116],
          ],
          0.61,
        )
        .plate(ink, side * 0.027, -0.039, 0.102, w * 0.62, 0.074, 0.018)
        .plate(accent, side * 0.025, -0.037, 0.113, w * 0.36, 0.018, 0.006),
      'shoulderArmor_' + label,
      shoulder,
    );
    draw(
      new Shell().loft(white, [
        [-0.198, w * 1.02, 0.171],
        [-0.127, w * 1.07, 0.183],
      ]),
      'band_' + label,
      shoulder,
      palette.beaconMat,
    );
    draw(
      new Shell()
        .loft(cloth, [
          [-0.302, 0.091, 0.083],
          [-0.213, 0.114, 0.132],
          [-0.128, 0.141, 0.144],
          [-0.086, 0.126, 0.132],
          [0, 0.139, 0.148],
          [0.049, 0.081, 0.085],
        ])
        .plate(rubber, 0, -0.245, 0, 0.123, 0.063, 0.119)
        .plate(ink, 0, -0.227, 0, 0.125, 0.017, 0.132)
        .plate(web, side * 0.047, -0.064, 0, 0.063, 0.146, 0.137),
      'forearm_' + label,
      elbow,
    );
    const hand = new Shell()
      .plate(rubber, 0, 0, 0, 0.11, 0.096, 0.133)
      .plate(web, -side * 0.038, 0.04, 0.02, 0.052, 0.047, 0.083);
    for (let j = 0; j < 4; j++) hand.plate(ink, side * 0.045, -0.007, -0.041 + j * 0.029, 0.044, 0.081, 0.025);
    draw(hand, 'glove_' + label, glove);
    return { side, shoulder, elbow, glove };
  };
  const arms = [arm(-1), arm(1)];
  const weapon = joint(upper, 'op_weapon_' + id);
  let grip = m.initialWeaponId;
  let recoil = 0,
    phase = 0,
    clock = 0,
    fallen = false;
  let model: ModelInstance | null = null;
  const manager = modelManifest[characterId].glbUrl ? ModelAssetManager.forScene(root.getScene()) : null;
  let loading = false;

  function loadVisual() {
    if (!manager || model || loading || root.isDisposed()) return;
    loading = true;
    void manager.instantiate(characterId).then((copy) => {
      loading = false;
      if (!copy) return;
      if (root.isDisposed()) {
        copy.dispose();
        return;
      }
      model = copy;
      copy.root.parent = pivot;
      chest.setEnabled(false);
      for (const leg of legs) leg.hip.setEnabled(false);
      copy.root.onDisposeObservable.addOnce(() => {
        model = null;
        if (!root.isDisposed()) {
          chest.setEnabled(true);
          for (const leg of legs) leg.hip.setEnabled(true);
        }
      });
    });
  }

  function align(node: TransformNode, end: TransformNode) {
    const dx = end.position.x - node.position.x,
      dy = end.position.y - node.position.y,
      dz = end.position.z - node.position.z;
    const length = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(length) || length < 0.0001) return;
    node.rotation.set(-Math.atan2(Math.hypot(dx, dz), -dy), Math.atan2(dx, dz), 0);
    node.scaling.y = length / 0.3;
  }

  function reset() {
    phase = recoil = clock = 0;
    fallen = false;
    pivot.rotation.setAll(0);
    pivot.position.setAll(0);
    upper.rotation.setAll(0);
    upper.position.y = 0.8;
    for (const { hip, knee, foot } of legs) hip.rotation.x = knee.rotation.x = foot.rotation.x = 0;
    if (model) model.play('idle');
  }

  const motion: OperatorMotion = {
    loadVisual,
    setGrip: (id) => {
      grip = id;
    },
    fire: () => {
      recoil = 1;
    },
    reset: () => {
      reset();
      motion.update(0);
    },
    update(dt, speed = 0, stance = 'stand', pitch = 0, alive = true, reload = 0, roll = 1, lateral = 0) {
      dt = Math.min(0.05, Math.max(0, finite(dt)));
      speed = Math.min(15, Math.max(0, finite(speed)));
      reload = Math.max(0, Math.min(1, finite(reload)));
      if (alive && fallen) reset();
      fallen = !alive;
      const crouch = stance === 'crouch',
        slide = stance === 'slide';
      const moving = speed > 0.35;
      const blend = 1 - Math.exp(-14 * dt);
      if (!alive) {
        pivot.rotation.x = Math.min(Math.PI * 0.47, pivot.rotation.x + dt * 8.5);
        pivot.rotation.z += (finite(roll) * 0.25 - pivot.rotation.z) * Math.min(1, dt * 8);
        pivot.position.y = Math.max(-0.08, pivot.position.y - dt * 0.6);
        recoil = 0;
      } else {
        pivot.position.y += ((slide ? -0.42 : crouch ? -0.24 : 0) - pivot.position.y) * blend;
        pivot.rotation.x += ((slide ? -0.44 : crouch ? 0.08 : 0) - pivot.rotation.x) * blend;
        pivot.rotation.z *= Math.exp(-12 * dt);
        upper.rotation.x = Math.min(0.65, Math.max(-0.65, finite(pitch)));
      }
      clock += dt;
      if (moving && alive) phase += dt * (crouch ? 8 : Math.min(14, speed * 2.15));
      const stride = moving && alive ? Math.sin(phase) * Math.min(crouch ? 0.24 : 0.62, speed * 0.12) : 0;
      const walkHeight = 0.8 + Math.abs(Math.cos(phase)) * 0.032;
      if (alive && moving && !slide && !crouch) upper.position.y = walkHeight;
      else if (alive)
        upper.position.y += ((slide ? 0.76 : crouch ? 0.78 : 0.8) - upper.position.y) * (1 - Math.exp(-12 * dt));
      const lean = Math.max(-1, Math.min(1, finite(lateral)));
      for (const { side, hip, knee, foot } of legs) {
        const bend = !alive ? side * 0.31 : slide ? side * 0.89 - 0.16 : (crouch ? -0.91 : -0.105) + stride * side;
        hip.rotation.x += (bend - hip.rotation.x) * (alive && moving && !crouch && !slide ? 1 : blend);
        hip.rotation.z = side * 0.084 + lean * stride * side * 0.37;
        const flex = !alive ? 0.31 : slide ? 0.53 : (crouch ? 1.72 : 0.205) + Math.max(0, -stride * side) * 0.78;
        knee.rotation.x += (flex - knee.rotation.x) * blend;
        foot.rotation.x = -(hip.rotation.x + knee.rotation.x) * 0.86;
      }
      const breath = alive ? Math.sin(clock * 1.9) * 0.008 : 0;
      chest.position.y = breath;
      chest.rotation.y = -stride * 0.12;
      chest.rotation.z = lean * 0.054;
      head.rotation.y = m.menu ? 0.15 + 0.081 * Math.sin(clock * 0.74) : -chest.rotation.y;
      const gesture = Math.sin(reload * Math.PI);
      const rest = m.menu && grip !== 'knife';
      // Menu presents the weapon across the chest. In play retain the original firing line.
      weapon.rotation.x = (rest ? 0.29 : 0) - recoil * 0.097 + gesture * 0.37;
      weapon.rotation.z = -gesture * 0.48;
      const angle = weapon.rotation.y,
        sin = Math.sin(angle),
        cos = Math.cos(angle);
      for (const { side, shoulder, elbow, glove } of arms) {
        const support = side < 0;
        const short = grip === 'knife' || grip === 'pistol';
        const along = support ? (short ? -0.062 : grip === 'smg' ? 0.17 : 0.21) : -0.096;
        const reach = short && support ? 0.028 : 0;
        const handX = weapon.position.x + sin * along - reach;
        const handY = weapon.position.y - (support ? 0.05 : 0.069) - Math.sin(weapon.rotation.x) * along;
        const handZ = weapon.position.z + cos * along - recoil * 0.025;
        const t = support ? gesture : 0;
        glove.position.set(handX + (-0.113 - handX) * t, handY + (0.217 - handY) * t, handZ + (0.307 - handZ) * t);
        glove.rotation.y = angle;
        elbow.position.set(
          shoulder.position.x * 0.63 + glove.position.x * 0.37 + side * 0.074,
          0.302 + (support ? 0.021 : 0) + side * stride * 0.034 - t * 0.085,
          glove.position.z * 0.48 - side * stride * 0.033,
        );
        align(shoulder, elbow);
        align(elbow, glove);
      }
      if (model)
        model.play(
          !alive
            ? 'death'
            : reload
              ? 'reload'
              : recoil > 0.04
                ? 'fire'
                : crouch || slide
                  ? 'crouch'
                  : moving
                    ? 'run'
                    : 'idle',
        );
      recoil *= Math.exp(-19 * dt);
    },
  };
  loadVisual();
  root.onDisposeObservable.addOnce(() => model?.dispose());
  return { motion, weaponAssembly: weapon, legLPivot: left.hip, legRPivot: right.hip };
}
