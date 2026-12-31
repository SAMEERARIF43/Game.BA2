import { Material, Mesh, MeshBuilder, Scene, TransformNode, Vector3 } from '@babylonjs/core';

// Group 1 is shared with knife trails and does not clear world depth in EngineManager.
export const AK_LAYER = 2;
export const SIGHT_HEIGHT = 0.092;

interface Finishes {
  steel: Material;
  bright: Material;
  rubber: Material;
  wood: Material;
  fabric: Material;
  brass: Material;
  lens: Material;
  dot: Material;
}

export function buildAk(scene: Scene, pivot: TransformNode, finishes: Finishes) {
  const { steel, bright, rubber, wood, fabric, brass, lens, dot } = finishes;
  const root = new TransformNode('vm_ak47', scene);
  root.parent = pivot;
  scene.setRenderingAutoClearDepthStencil(AK_LAYER, true, true, false);

  const joint = (name: string, x = 0, y = 0, z = 0) => {
    const node = new TransformNode(name, scene);
    node.parent = root;
    node.position.set(x, y, z);
    return node;
  };
  // Build in joint-local space. Merge only equal finishes on the same rigid part.
  const batches = new Map<Material, Mesh[]>();
  function part(mesh: Mesh, mat: Material, x: number, y: number, z: number, rx: number, rz: number) {
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, 0, rz);
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat)!.push(mesh);
    return mesh;
  }
  const box = (m: Material, x: number, y: number, z: number,
    width: number, height: number, depth: number, rx = 0, rz = 0) =>
    part(MeshBuilder.CreateBox('blank', { width, height, depth }, scene), m, x, y, z, rx, rz);
  const tube = (m: Material, x: number, y: number, z: number, length: number,
    diameter: number, tip = diameter, rx = Math.PI / 2, rz = 0) =>
    part(MeshBuilder.CreateCylinder('turning', {
      height: length, diameterBottom: diameter, diameterTop: tip, tessellation: 16,
    }, scene), m, x, y, z, rx, rz);
  const pad = (m: Material, x: number, y: number, z: number,
    diameterX: number, diameterY: number, diameterZ: number, rx = 0, rz = 0) =>
    part(MeshBuilder.CreateSphere('pad', { diameterX, diameterY, diameterZ, segments: 6 }, scene),
      m, x, y, z, rx, rz);
  function finish(node: TransformNode, name: string) {
    for (const [mat, pieces] of batches) {
      const mesh = pieces.length === 1 ? pieces[0] : Mesh.MergeMeshes(pieces, true, true)!;
      mesh.name = name + '_' + mat.name;
      mesh.parent = node;
      mesh.material = mat;
      mesh.renderingGroupId = AK_LAYER;
      mesh.isPickable = false;
      mesh.checkCollisions = false;
    }
    batches.clear();
  }

  // Stamped receiver, domed cover, rear latch, cooling ribs and side rivets.
  box(steel, 0, 0, 0, .046, .066, .24);
  tube(steel, 0, .026, -.012, .215, .043);
  box(rubber, 0, .03, -.121, .023, .016, .008);
  box(bright, 0, .03, -.126, .016, .011, .009);
  for (const y of [.027, .03, .033]) box(steel, 0, y, -.131, .014, .001, .001);
  for (let i = 0; i < 5; i++) tube(steel, 0, .026, -.101 + .039 * i, .005, .048);
  for (const side of [-1, 1]) {
    box(bright, side * .023, -.014, .057, .002, .005, .077);
    for (const z of [-.103, -.068, .01, .097]) {
      tube(bright, side * .023, -.004, z, .004, .007, .006, 0, Math.PI / 2);
    }
  }
  box(rubber, .023, .016, .016, .003, .018, .131);
  box(steel, 0, -.055, -.033, .013, .004, .052);
  box(steel, 0, -.043, -.009, .013, .026, .004);
  box(bright, 0, -.042, -.039, .006, .019, .005, .25);
  box(rubber, 0, -.079, -.079, .034, .106, .045, .28);
  box(wood, 0, -.023, -.224, .042, .069, .217, -.13);
  box(steel, 0, -.01, -.132, .045, .071, .022, -.13);
  tube(bright, 0, .019, -.161, .004, .009, .009, 0);
  box(rubber, 0, -.037, -.336, .046, .082, .013, -.13);

  // Walnut furniture, gas block, stepped barrel and ported brake.
  box(wood, 0, -.005, .204, .049, .042, .17);
  tube(wood, 0, .026, .2, .147, .038);
  tube(steel, 0, .027, .304, .075, .018);
  tube(steel, 0, .008, .39, .338, .021, .016);
  tube(bright, 0, -.008, .397, .218, .005);
  for (const z of [.128, .28, .326]) box(steel, 0, .009, z, z === .326 ? .022 : .051, .059, .014);
  for (const z of [.157, .187, .217, .247]) box(rubber, 0, .014, z, .05, .007, .02);
  box(steel, 0, .027, .49, .015, .045, .019);
  for (const side of [-1, 1]) box(steel, side * .009, .05, .49, .003, .015, .013, 0, -.27 * side);
  tube(steel, 0, .008, .559, .057, .028);
  for (const z of [.547, .561, .575]) tube(bright, 0, .008, z, .004, .03);
  finish(root, 'ak_receiver');

  const bolt = joint('ak_bolt', 0, 0, .03);
  box(bright, .025, .016, 0, .006, .016, .077);
  tube(bright, .041, .016, 0, .032, .013, .008, 0, Math.PI / 2);
  tube(steel, .056, .016, 0, .013, .016, .016, 0, Math.PI / 2);
  finish(bolt, 'ak_carrier');

  // Sweep the spine and reinforcing ribs around the same arc as the magazine body.
  const magazine = joint('ak_magazine', 0, -.028, .058);
  for (let i = 0; i < 8; i++) {
    const a = (i + .5) * .079;
    const y = -.28 * Math.sin(a);
    const z = .28 * (1 - Math.cos(a));
    box(steel, 0, y, z, .032, .026, .066, -a);
    for (const rib of [-.028, -.014, 0, .014, .028]) {
      box(steel, 0, y + rib * Math.sin(a), z + rib * Math.cos(a), .036, .026, .005, -a);
    }
  }
  box(bright, 0, -.166, .054, .037, .008, .071, -.63);
  box(rubber, 0, -.17, .057, .039, .007, .073, -.63);
  finish(magazine, 'ak_mag');

  // Chamfered reflex window. The HUD takes over the illuminated dot during ADS.
  box(steel, -.025, .023, 0, .008, .066, .094);
  box(rubber, -.03, .027, 0, .003, .024, .078);
  for (const z of [-.031, .031]) tube(bright, -.032, .027, z, .004, .011, .011, 0, Math.PI / 2);
  box(steel, -.006, .051, 0, .044, .009, .14);
  for (let i = 0; i < 9; i++) box(bright, 0, .056, -.06 + i * .015, .032, .004, .009);
  box(rubber, 0, .063, .02, .057, .012, .063);
  box(steel, 0, .063, -.012, .039, .01, .004);
  for (const x of [-.011, .011]) {
    tube(rubber, x, .063, -.015, .003, .008);
    box(bright, x, .063, -.017, .004, .0008, .001);
  }
  for (const side of [-1, 1]) {
    box(steel, side * .026, .088, .02, .006, .041, .027);
    box(steel, side * .022, .111, .02, .006, .014, .027, 0, side * .785);
    box(bright, side * .026, .083, .006, .002, .014, .001);
    tube(brass, side * .026, .064, .02, .013, .012, .012, 0, Math.PI / 2);
  }
  box(steel, 0, .115, .02, .038, .006, .027);
  box(lens, 0, SIGHT_HEIGHT, .024, .046, .041, .001);
  pad(dot, 0, SIGHT_HEIGHT, .022, .0024, .0024, .0024);
  finish(root, 'ak_optic');
  const reticle = root.getChildMeshes().find(m => m.material === dot)!;
  reticle.name = 'ak_red_dot_reticle';

  // Palms and bent fingers stay in grip space. The wrist and sleeve follow the hand.
  const support = joint('ak_support_hand', 0, -.007, .207);
  const firing = joint('ak_firing_hand', 0, -.071, -.077);
  function glove(node: TransformNode, side: number) {
    const left = side < 0;
    pad(rubber, side * .033, -.008, 0, .045, .081, .097, left ? -.3 : .28);
    pad(fabric, side * .048, -.012, -.002, .021, .057, .079);
    for (let i = 0; i < 4; i++) {
      const f = (i - 1.5) * .018;
      if (left) {
        pad(rubber, -.004, -.028, f, .075, .023, .02, 0, .09);
        pad(rubber, .028, -.011, f, .019, .049, .019, 0, -.12);
        pad(rubber, -.049, -.021, f, .022, .032, .016);
      } else {
        const reach = i === 3 ? .012 : 0;
        pad(rubber, .006, f, .024 + reach, .064, .019, .026);
        pad(rubber, -.019, f, .013 + reach, .021, .018, .039);
        pad(rubber, .046, f, .021, .022, .017, .032);
      }
    }
    pad(rubber, side * .025, .018, left ? .032 : -.023, .028, .029, .077, left ? -.23 : .19);
    pad(fabric, side * .034, .024, left ? .027 : -.022, .017, .022, .049);
    finish(node, node.name);
  }
  glove(support, -1);
  glove(firing, 1);

  function sleeve(name: string) {
    const arm = joint(name);
    tube(fabric, 0, 0, .56, .88, .088, .148);
    tube(rubber, 0, 0, .074, .15, .071, .09);
    tube(fabric, 0, 0, .046, .011, .082);
    tube(steel, 0, 0, .097, .038, .089);
    tube(rubber, 0, 0, .097, .028, .091);
    box(rubber, 0, -.043, .098, .042, .013, .055);
    box(fabric, 0, -.05, .098, .035, .005, .042);
    box(steel, 0, -.053, .098, .028, .004, .036);
    // Overlapping, oblique fabric folds around the rolled cuff.
    tube(fabric, 0, 0, .16, .084, .099, .107, 1.47);
    pad(fabric, -.004, -.005, .203, .105, .102, .117, .48);
    tube(fabric, .003, -.003, .252, .102, .098, .112, 1.78);
    pad(fabric, .002, .004, .32, .114, .121, .172, -.25);
    finish(arm, name);
    return arm;
  }
  const leftArm = sleeve('ak_left_sleeve');
  const rightArm = sleeve('ak_right_sleeve');
  const muzzlePoint = joint('ak_muzzle', 0, .008, .59);
  const ejectionPort = joint('ak_eject', .036, .02, .03);
  return {
    root, magazine, bolt, support, firing, leftArm, rightArm, reticle, muzzlePoint, ejectionPort,
    hipPos: new Vector3(.155, -.139, .402), adsPos: new Vector3(0, -SIGHT_HEIGHT, .272),
    adsRot: Vector3.Zero(),
  };
}

export type AkRig = ReturnType<typeof buildAk>;
