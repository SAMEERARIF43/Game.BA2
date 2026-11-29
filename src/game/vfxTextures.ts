import { DynamicTexture, Scene, Texture } from '@babylonjs/core';

export interface VfxTextures {
  bulletDecal: DynamicTexture;
  smokePuff: DynamicTexture;
  spark: DynamicTexture;
  muzzleFlash: DynamicTexture;
}

function createTexture(
  scene: Scene,
  name: string,
  size: number,
  draw: (ctx: CanvasRenderingContext2D) => void
): DynamicTexture {
  const texture = new DynamicTexture(
    name,
    { width: size, height: size },
    scene,
    true,
    Texture.TRILINEAR_SAMPLINGMODE
  );
  texture.hasAlpha = true;
  const ctx = texture.getContext() as unknown as CanvasRenderingContext2D;
  if (typeof ctx.createRadialGradient !== 'function') return texture;
  ctx.clearRect(0, 0, size, size);
  draw(ctx);
  texture.update(false);
  return texture;
}

export function createBulletDecalTexture(scene: Scene): DynamicTexture {
  return createTexture(scene, 'bulletImpactDecal', 128, (ctx) => {
    const center = 64;
    const halo = ctx.createRadialGradient(center, center, 8, center, center, 60);
    halo.addColorStop(0, 'rgba(20, 17, 15, 0.96)');
    halo.addColorStop(0.35, 'rgba(33, 27, 23, 0.88)');
    halo.addColorStop(0.62, 'rgba(51, 40, 31, 0.54)');
    halo.addColorStop(0.82, 'rgba(48, 37, 29, 0.2)');
    halo.addColorStop(1, 'rgba(35, 29, 25, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, 128, 128);

    ctx.save();
    ctx.translate(center, center);
    ctx.beginPath();
    for (let i = 0; i < 32; i++) {
      const angle = (i / 32) * Math.PI * 2;
      const jitter = 23 + Math.sin(i * 12.9898) * 3.2 + Math.cos(i * 4.141) * 1.8;
      const x = Math.cos(angle) * jitter;
      const y = Math.sin(angle) * jitter;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(20, 17, 15, 0.96)';
    ctx.fill();

    ctx.strokeStyle = 'rgba(12, 11, 10, 0.88)';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.399963;
      const inner = 11 + (i % 3) * 2;
      const outer = 25 + (i % 2) * 5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
      ctx.lineTo(Math.cos(angle + 0.08) * (inner + outer) * 0.56, Math.sin(angle + 0.08) * (inner + outer) * 0.56);
      ctx.lineTo(Math.cos(angle - 0.04) * outer, Math.sin(angle - 0.04) * outer);
      ctx.stroke();
    }
    ctx.restore();
  });
}

export function createSmokePuffTexture(scene: Scene): DynamicTexture {
  return createTexture(scene, 'softSmokePuff', 128, (ctx) => {
    const lobes = [
      [49, 65, 36, 34],
      [76, 62, 31, 30],
      [62, 43, 29, 28],
      [40, 47, 22, 23],
      [84, 79, 20, 21],
      [43, 83, 24, 21],
    ];
    for (let i = 0; i < lobes.length; i++) {
      const [x, y, rx, ry] = lobes[i];
      const gradient = ctx.createRadialGradient(x, y, 2, x, y, Math.max(rx, ry));
      gradient.addColorStop(0, 'rgba(225, 219, 205, 0.42)');
      gradient.addColorStop(0.42, 'rgba(190, 185, 176, 0.32)');
      gradient.addColorStop(0.76, 'rgba(160, 157, 151, 0.16)');
      gradient.addColorStop(1, 'rgba(145, 145, 145, 0)');
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
      ctx.translate(-x, -y);
      ctx.fillStyle = gradient;
      ctx.fillRect(x - rx, y - ry, rx * 2, ry * 2);
      ctx.restore();
    }
  });
}

export function createSparkTexture(scene: Scene): DynamicTexture {
  return createTexture(scene, 'directionalSpark', 64, (ctx) => {
    ctx.save();
    ctx.translate(32, 32);
    const streak = ctx.createLinearGradient(-30, 0, 30, 0);
    streak.addColorStop(0, 'rgba(255, 104, 28, 0)');
    streak.addColorStop(0.38, 'rgba(255, 151, 49, 0.72)');
    streak.addColorStop(0.78, 'rgba(255, 223, 142, 0.96)');
    streak.addColorStop(1, 'rgba(255, 255, 246, 1)');
    ctx.fillStyle = streak;
    ctx.beginPath();
    ctx.moveTo(-30, 0);
    ctx.lineTo(22, -4.5);
    ctx.lineTo(31, 0);
    ctx.lineTo(22, 4.5);
    ctx.closePath();
    ctx.fill();

    const core = ctx.createLinearGradient(-15, 0, 31, 0);
    core.addColorStop(0, 'rgba(255, 232, 175, 0)');
    core.addColorStop(0.65, 'rgba(255, 244, 211, 0.85)');
    core.addColorStop(1, 'rgba(255, 255, 255, 1)');
    ctx.fillStyle = core;
    ctx.fillRect(-15, -1.15, 46, 2.3);
    ctx.restore();
  });
}

export function createMuzzleFlashTexture(scene: Scene): DynamicTexture {
  return createTexture(scene, 'muzzleFlashBurst', 128, (ctx) => {
    const center = 64;
    const glow = ctx.createRadialGradient(center, center, 2, center, center, 62);
    glow.addColorStop(0, 'rgba(255, 255, 239, 1)');
    glow.addColorStop(0.12, 'rgba(255, 248, 208, 0.98)');
    glow.addColorStop(0.36, 'rgba(255, 183, 70, 0.88)');
    glow.addColorStop(0.68, 'rgba(245, 93, 19, 0.46)');
    glow.addColorStop(1, 'rgba(225, 67, 14, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 128);

    ctx.save();
    ctx.translate(center, center);
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * Math.PI * 2;
      const longTip = i % 4 === 0;
      const radius = longTip ? 58 : 25 + Math.sin(i * 5.31) * 5;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius * (0.72 + Math.cos(angle) * 0.12);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    const flame = ctx.createRadialGradient(0, 0, 4, 0, 0, 58);
    flame.addColorStop(0, 'rgba(255, 255, 244, 0.98)');
    flame.addColorStop(0.24, 'rgba(255, 228, 145, 0.96)');
    flame.addColorStop(0.62, 'rgba(255, 151, 43, 0.84)');
    flame.addColorStop(1, 'rgba(238, 76, 18, 0.08)');
    ctx.fillStyle = flame;
    ctx.fill();
    ctx.restore();
  });
}

export function createVfxTextures(scene: Scene): VfxTextures {
  return {
    bulletDecal: createBulletDecalTexture(scene),
    smokePuff: createSmokePuffTexture(scene),
    spark: createSparkTexture(scene),
    muzzleFlash: createMuzzleFlashTexture(scene),
  };
}
