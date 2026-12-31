import { TransformNode, Vector3 } from '@babylonjs/core';
import type { AkRig } from './AkViewmodel';
import type { AudioEngine } from './AudioEngine';
import type { PlayerController } from './PlayerController';

const RELEASE = .19;
const SEAT = .59;
const RACK = .84;

function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : 0;
}

function ramp(t: number, start: number, end: number): number {
  const u = clamp((t - start) / (end - start), 0, 1);
  return u * u * (3 - 2 * u);
}

// Exact critically damped solution over a frame with a constant target.
class Spring {
  value = 0;
  speed = 0;

  step(target: number, rate: number, dt: number) {
    const displacement = this.value - target;
    const c = this.speed + rate * displacement;
    const decay = Math.exp(-rate * dt);
    this.speed = (this.speed - rate * c * dt) * decay;
    return this.value = target + (displacement + c * dt) * decay;
  }

  reset() {
    this.speed = this.value = 0;
  }
}

export class ViewmodelAnimator {
  private readonly kick = new Spring();
  private readonly lateral = new Spring();
  private readonly vertical = new Spring();
  private readonly roll = new Spring();
  private readonly sprint = new Spring();
  private readonly walk = new Spring();
  private readonly axes = { right: 0, forward: 0 };
  private readonly elbow = new Vector3();
  private phase = 0;
  private lastYaw?: number;
  private lastPitch?: number;
  private cycle = 1;
  private empty = false;
  private stage = 0;

  constructor(private readonly rig: AkRig, private readonly pivot: TransformNode) {
    this.reset();
  }

  reset() {
    this.kick.reset();
    this.lateral.reset();
    this.vertical.reset();
    this.roll.reset();
    this.sprint.reset();
    this.walk.reset();
    this.lastYaw = this.lastPitch = undefined;
    this.phase = this.stage = 0;
    this.cycle = 1;
    this.empty = false;
    this.pivot.position.copyFrom(this.rig.hipPos);
    this.pivot.rotation.setAll(0);
    this.rig.reticle.setEnabled(true);
    this.pose(0);
  }

  fire() {
    this.kick.speed = Math.min(106, this.kick.speed + 88);
    this.cycle = 0;
  }

  beginReload(empty: boolean) {
    this.empty = empty;
    this.stage = 0;
  }

  // No timeouts or ammo writes. Corrections to the server clock cannot replay a cue.
  cues(progress: number, audio: AudioEngine) {
    if (progress >= RELEASE && this.stage < 1) {
      this.stage = 1;
      audio.playMagRelease();
    }
    if (progress >= SEAT && this.stage < 2) {
      this.stage = 2;
      audio.playMagSeat();
    }
    if (this.empty && progress >= RACK && this.stage < 3) {
      this.stage = 3;
      audio.playBoltRack();
    }
  }

  private sleeve(arm: TransformNode, hand: TransformNode, side: number) {
    arm.position.copyFrom(hand.position);
    arm.position.x += side * .035;
    arm.position.y -= .027;
    arm.position.z -= .024;
    this.elbow.set(side * .355, -.34, -.21);
    arm.scaling.z = Vector3.Distance(arm.position, this.elbow);
    arm.lookAt(this.elbow);
  }

  private pose(t: number) {
    const { magazine, bolt, support, firing, leftArm, rightArm } = this.rig;
    const out = ramp(t, RELEASE, .36) - ramp(t, .42, SEAT);
    const grip = ramp(t, .03, RELEASE) - ramp(t, SEAT, this.empty ? .75 : .81);
    const rackGrip = this.empty ? ramp(t, SEAT, .75) - ramp(t, RACK, .97) : 0;
    const pull = this.empty ? ramp(t, .75, .82) - ramp(t, .82, RACK) : 0;
    const cycle = this.cycle < 1 ? Math.sin(this.cycle * Math.PI) : 0;
    bolt.position.z = .03 - .066 * Math.max(pull, cycle);
    // Remove and replace below the frame. Keep the grasp in the magazine's local arc.
    magazine.position.set(-.043 * out, -.028 - .39 * out, .058 - .086 * out);
    magazine.rotation.x = -.27 * out;
    const free = 1 - grip - rackGrip;
    support.position.set(
      magazine.position.x * grip + .056 * rackGrip,
      -.007 * free + (magazine.position.y - .089) * grip + .044 * rackGrip,
      .207 * free + (magazine.position.z + .017 + .024 * out) * grip + bolt.position.z * rackGrip
    );
    support.rotation.set(-1.33 * grip + magazine.rotation.x, .12 * grip, 1.6 * rackGrip);
    this.sleeve(leftArm, support, -1);
    this.sleeve(rightArm, firing, 1);
  }

  update(delta: number, player: PlayerController, progress: number, drop: number) {
    const dt = clamp(delta, 0, .05);
    const t = clamp(progress, 0, 1);
    const stance = player.getStance();
    const grounded = player.getIsGrounded();
    const movement = grounded && stance !== 'slide' ? clamp(player.getHorizontalSpeed() / 7, 0, 1) : 0;
    const yaw = clamp(player.getYawRad(), -1e6, 1e6);
    const pitch = clamp(player.camera.rotation.x, -1.6, 1.6);
    const turn = clamp((yaw - (this.lastYaw ?? yaw)) / dt, -6, 6);
    const look = clamp((pitch - (this.lastPitch ?? pitch)) / dt, -5, 5);
    this.lastYaw = yaw;
    this.lastPitch = pitch;
    player.getLocalMoveAxes(this.axes);
    const strafe = clamp(this.axes.right / 7, -1, 1);
    const run = this.sprint.step(stance === 'sprint' ? movement : 0, 21, dt);
    const stride = this.walk.step(movement, 24, dt);
    const tilt = stance === 'slide' ? .21 : stance === 'crouch' ? -.075 : 0;
    const roll = this.roll.step(tilt - .083 * strafe - .011 * turn, 22, dt);
    const sway = this.lateral.step(-.005 * turn - .013 * strafe, 23, dt);
    const dip = clamp(player.getLandDip(), 0, .14);
    const lift = this.vertical.step((grounded ? 0 : .024) - .52 * dip + .005 * look, 27, dt);
    const k = clamp(this.kick.step(0, 35, dt), 0, 1.2);
    this.cycle = Math.min(1, this.cycle + dt / .082);
    this.phase = (this.phase + dt * (8 + 5 * run)) % (Math.PI * 2);
    const bob = stride * (.008 + .005 * run);

    const change = ramp(t, 0, .2) - ramp(t, this.empty ? .84 : .71, 1);
    const rack = this.empty ? ramp(t, SEAT, .75) - ramp(t, RACK, .98) : 0;
    const ads = ramp(player.getAdsBlend(), 0, .98) * (1 - change);
    const hip = 1 - ads;
    const { hipPos, adsPos, reticle } = this.rig;
    const cant = hip * (roll + .23 * run - .035 + k * .024) - change * .9 - rack * .33;
    // Fully aimed: translate only on the optical axis. The camera owns the firing ray.
    this.pivot.position.set(
      hip * (hipPos.x + sway + Math.cos(this.phase) * bob) - change * .07,
      hip * (hipPos.y + lift - .061 * run + Math.sin(2 * this.phase) * bob - clamp(drop, 0, .2)) +
        ads * adsPos.y + .098 * change,
      hip * hipPos.z + ads * adsPos.z - k * (.026 + .035 * hip) + .054 * change
    );
    this.pivot.rotation.set(
      hip * (-.065 + .19 * run - .086 * k - lift * .65) - .12 * change,
      hip * (-.119 + sway * 1.4 - .34 * run) - .43 * change,
      cant
    );
    reticle.setEnabled(ads < .3);
    this.pose(t);
  }
}
