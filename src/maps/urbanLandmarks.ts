import { Color3, DynamicTexture, Mesh, MeshBuilder, StandardMaterial, Vector3 } from '@babylonjs/core';
import type { MapBuildContext } from './mapHelpers';
import type { BombSiteDef } from './types';

const trim = { collisions: false, pickable: false, castShadow: false, receiveShadows: false };

// One sign and one pavement stencil per site. Each sign serves both approaches and a lane wall.
function lettering(ctx: MapBuildContext, id: BombSiteDef['id'], color: string, floor: boolean) {
  const name = 'urbanSite' + id + (floor ? 'Paint' : 'Sign');
  const mat = ctx.trackMaterial(new StandardMaterial(name, ctx.scene));
  mat.disableLighting = true;
  mat.emissiveColor = Color3.White();
  if (!ctx.scene.getEngine().getRenderingCanvas()) {
    mat.emissiveColor = Color3.FromHexString(color);
    return mat;
  }
  const texture = ctx.trackTexture(new DynamicTexture(name, { width: 512, height: floor ? 512 : 160 }, ctx.scene, true));
  const c = texture.getContext() as unknown as CanvasRenderingContext2D;
  if (floor) {
    c.strokeStyle = c.fillStyle = color;
    c.lineWidth = 7;
    c.beginPath();
    c.arc(256, 256, 241, 0, 2 * Math.PI);
    c.stroke();
    c.setLineDash(id === 'A' ? [6, 7] : [68, 18]);
    c.lineWidth = 16;
    c.beginPath();
    c.arc(256, 256, 220, 0, 2 * Math.PI);
    c.stroke();
    c.font = '900 268px Arial';
    c.textAlign = 'center';
    c.fillText(id, 256, 349);
    texture.hasAlpha = true;
    mat.useAlphaFromDiffuseTexture = true;
    mat.transparencyMode = StandardMaterial.MATERIAL_ALPHATEST;
  } else {
    c.fillStyle = '#111e2c';
    c.fillRect(0, 0, 512, 160);
    c.fillStyle = color;
    c.fillRect(6, 6, 146, 148);
    c.fillRect(166, 124, 334, 4);
    c.font = '900 54px Arial';
    c.fillText(id === 'A' ? 'FOUNDRY' : 'TRANSIT', 168, 108);
    c.font = 'bold 24px monospace';
    c.fillText(id === 'A' ? 'WEST   /   01' : 'EAST   /   02', 170, 46);
    c.fillStyle = '#10192a';
    c.font = '900 150px Arial';
    c.fillText(id, 25, 134);
    c.fillStyle = color;
    for (let i = 0; i < 5; i++) {
      c.save();
      c.translate(410 + i * 19, 24);
      c.transform(1, 0, id === 'A' ? -0.5 : 0, 1, 0, 0);
      c.fillRect(0, 0, 11, 24);
      c.restore();
    }
  }
  texture.update();
  mat.diffuseTexture = texture;
  return mat;
}

export function buildUrbanLandmarks(ctx: MapBuildContext, sites: BombSiteDef[]): void {
  const steel = ctx.createFlatMaterial('urbanGantrySteel', '#344154', 0.42, 0.46);
  for (const { id, position, radius } of sites) {
    const { x, y, z } = position;
    if (![x, y, z, radius].every(Number.isFinite) || radius <= 0 || radius > 30) continue;
    const west = id === 'A';
    const side = west ? -1 : 1;
    const color = west ? '#ffad38' : '#45def9';
    const name = 'urbanSite' + id;
    const lamp = ctx.createEmissiveMaterial(name + 'Beacon', color, 1.25);
    const sign = lettering(ctx, id, color, false);
    const paint = lettering(ctx, id, color, true);
    const panel = (mat: StandardMaterial, width: number, height: number, pos: Vector3, yaw: number) => {
      const face = ctx.trackNode(MeshBuilder.CreatePlane(mat.name, { width, height }, ctx.scene));
      face.material = mat;
      face.position.copyFrom(pos);
      face.rotation.y = yaw;
      face.checkCollisions = false;
      face.isPickable = false;
      return face;
    };
    // East sidewalk is 20 cm above the street. Keep the paint clear of the Bomb overlay.
    panel(paint, radius * 2, radius * 2, new Vector3(x, y + (west ? 0.018 : 0.218), z), 0)
      .rotation.x = Math.PI / 2;

    // Cantilever from the perimeter above head height. No supports in the lanes.
    const end = x - side * 3.4;
    const width = 29 - Math.abs(end);
    const mid = end + side * width / 2;
    const railZ = z + 3.6;
    const box = (cx: number, cy: number, cz: number, w: number, h: number, d: number, lit = false, roll = 0) =>
      ctx.createBox(name + (lit ? 'Light' : 'Frame'), new Vector3(cx, cy, cz), new Vector3(w, h, d),
        lit ? lamp : steel, { ...trim, rot: new Vector3(0, 0, roll) });
    box(mid, 6.46, railZ, width, 0.25, 1.22);
    box(mid, 7.68, railZ, width, 0.2, 1.22);
    if (west) {
      const bays = Math.ceil(width / 1.3);
      for (let i = 0; i < bays; i++) {
        box(end + side * width * (i + 0.5) / bays, 7.07, railZ, Math.hypot(width / bays, 1.2),
          0.15, 0.42, false, Math.atan2(1.2, width / bays) * (i % 2 ? 1 : -1));
      }
    } else {
      for (let i = 0; i < 9; i++) box(end + i * width / 9, 7.05, railZ, 0.18, 1.08, 2.4);
      box(mid, 7.82, railZ, width, 0.15, 2.65);
    }
    box(mid, 6.29, railZ, width, 0.09, 1.2, true);
    box(x, 5.43, railZ, 5.66, 1.84, 0.32);
    for (const dir of [-1, 1]) {
      panel(sign, 5.55, 1.73, new Vector3(x, 5.43, railZ + dir * 0.17), dir === 1 ? Math.PI : 0);
      box(x + dir * 2.92, 5.43, railZ, 0.14, 1.64, 0.36, true);
    }
    // Repeat the identity at the two existing corner buildings, visible from spawn.
    panel(sign, 4.8, 1.5, new Vector3(side * 22, 4.8, -side * 10.91), west ? 0 : Math.PI);
    box(side * 28.85, 3.9, 0, 0.12, 0.09, 55, true);
    const light = ctx.addAreaPointLight(name + 'Wash', new Vector3(x, 3.8, z + 1),
      Color3.FromHexString(color), 11, 8);
    // Limit the two local accents to the relevant deck, within its existing six-light budget.
    light.includedOnlyMeshes = ctx.resources.nodes.filter((n): n is Mesh =>
      n instanceof Mesh && n.name === (west ? 'urban_ground' : 'sidewalk_e'));
    light.renderPriority = 1;
  }
}
