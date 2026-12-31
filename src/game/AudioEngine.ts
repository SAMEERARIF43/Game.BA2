import { MapId } from '../maps/types';
import type { WeaponId } from './types';
import type { LobbyPlayerInfo } from '../multiplayer/types';

type Point = { x: number; y: number; z: number };
type SoundProbe = (x: number, y: number, z: number) => boolean;
type Emitter = Point & { stride: number; lastMotion: number; lastShot: number; lastStep: number; seen: boolean };
type SpatialVoice = {
  id: string;
  input: GainNode;
  nodes: AudioNode[];
  sources: Set<AudioScheduledSourceNode>;
  timeout?: ReturnType<typeof setTimeout>;
};

const MAX_VOICES = 16;
const STEP_PITCH = { concrete: 210 };
const validPoint = (v: Point) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z) &&
  Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) <= 1000;
const volume = (n: number) => Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;

// Babylon uses +Z forward. Reflect Z for both the listener and all emitters.
function position(node: AudioListener | PannerNode, x: number, y: number, z: number): void {
  if (node.positionX) {
    node.positionX.value = x;
    node.positionY.value = y;
    node.positionZ.value = -z;
  } else {
    node.setPosition(x, y, -z);
  }
}

export type AmbientEnvironment = 'menu' | MapId;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambientNoiseBuffer: AudioBuffer | null = null;

  private masterVolume = 0.65;
  private sfxVolume = 0.85;
  private sfxEnabled = true;
  private musicVolume = 0.35;
  private muted = false;

  private ambientEnv: AmbientEnvironment = 'menu';
  private ambientStarted = false;
  private ambientNoiseSrc: AudioBufferSourceNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private ambientNoiseGain: GainNode | null = null;
  private ambientOscA: OscillatorNode | null = null;
  private ambientOscB: OscillatorNode | null = null;
  private ambientOscGain: GainNode | null = null;

  private readonly voices = new Set<SpatialVoice>();
  private readonly emitters = new Map<string, Emitter>();
  private readonly ear = { x: 0, y: 0, z: 0 };
  private listening = false;
  private spatialBus: DynamicsCompressorNode | null = null;
  private burstTokens = 10;
  private lastRefill = 0;
  private resuming = false;

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      try {
        this.ctx = new AudioCtx();
      } catch {
        return;
      }

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
      this.masterGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxEnabled ? this.sfxVolume : 0;
      this.sfxGain.connect(this.masterGain);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVolume;
      this.musicGain.connect(this.masterGain);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 0.4);
      this.ambientNoiseBuffer = this.createNoiseBuffer(this.ctx, 2.5);
    }

    if (this.ctx.state === 'suspended' && !this.resuming) {
      this.resuming = true;
      try {
        void this.ctx.resume().catch(() => {}).finally(() => { this.resuming = false; });
      } catch {
        this.resuming = false;
      }
    }

    if (!this.ambientStarted && this.ctx && this.musicGain && this.ambientNoiseBuffer) {
      this.startAmbientLoop();
    }
  }

  public setVolumes(
    masterVolume: number,
    sfxVolume: number,
    musicVolume: number,
    muted: boolean,
    sfxEnabled = true
  ): void {
    this.masterVolume = volume(masterVolume);
    this.sfxVolume = volume(sfxVolume);
    this.musicVolume = volume(musicVolume);
    this.muted = muted;
    this.sfxEnabled = sfxEnabled;
    if (muted || !sfxEnabled) this.stopVoices();

    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, t, 0.02);
    }
    if (this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(this.sfxEnabled ? this.sfxVolume : 0, t, 0.02);
    }
    if (this.musicGain) {
      this.musicGain.gain.setTargetAtTime(this.musicVolume, t, 0.03);
    }
  }

  public getVolumeState() {
    return {
      masterVolume: this.masterVolume,
      sfxVolume: this.sfxVolume,
      sfxEnabled: this.sfxEnabled,
      musicVolume: this.musicVolume,
      muted: this.muted,
      effectiveMasterGain: this.muted ? 0 : this.masterVolume,
      effectiveSfxGain: this.muted || !this.sfxEnabled ? 0 : this.sfxVolume * this.masterVolume,
      effectiveMusicGain: this.muted ? 0 : this.musicVolume * this.masterVolume,
    };
  }

  public setAmbientEnvironment(env: AmbientEnvironment): void {
    if (env !== this.ambientEnv) this.clearSpatial();
    this.ambientEnv = env;
    this.applyAmbientProfile();
  }

  private getPitchVariance(range = 0.035): number {
    return 1 + (Math.random() * 2 - 1) * range;
  }

  public playGunshot(weaponId: WeaponId): void {
    if (weaponId === 'knife') {
      this.playKnifeSlash();
      return;
    }

    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;

    this.synthesizeShot(weaponId, this.ctx.currentTime);
  }

  private synthesizeShot(weaponId: WeaponId, now: number, voice?: SpatialVoice): void {
    const p = this.getPitchVariance(0.035);

    if (weaponId === 'shotgun') {
      // Heavy 12-gauge blast + chambered pump-action rack at +220ms
      this.triggerNoiseBurst(now, 0.22, 1180 * p, 0.52, 0.96, voice);
      this.triggerTone(now, 138 * p, 34 * p, 0.18, 'triangle', 0.82, voice);
      this.triggerTone(now, 240 * p, 58 * p, 0.09, 'sawtooth', 0.36, voice);
      this.triggerTone(now + 0.22, 520 * p, 780 * p, 0.04, 'triangle', 0.18, voice);
      this.triggerTone(now + 0.28, 760 * p, 480 * p, 0.045, 'square', 0.14, voice);
    } else if (weaponId === 'ak47') {
      // Heavy 7.62mm supersonic crack + deep metallic bolt punch
      this.triggerNoiseBurst(now, 0.16, 1620 * p, 0.68, 0.88, voice);
      this.triggerTone(now, 152 * p, 39 * p, 0.13, 'triangle', 0.72, voice);
      this.triggerTone(now, 285 * p, 95 * p, 0.06, 'sawtooth', 0.3, voice);
    } else if (weaponId === 'smg') {
      // Fast tight 9mm vector submachine snap
      this.triggerNoiseBurst(now, 0.075, 1320 * p, 1.35, 0.56, voice);
      this.triggerTone(now, 175 * p, 64 * p, 0.06, 'triangle', 0.44, voice);
    } else if (weaponId === 'sniper') {
      // High-caliber .50 BMG sniper blast: explosive crack + sub-bass shockwave
      this.triggerNoiseBurst(now, 0.26, 2100 * p, 0.65, 0.92, voice);
      this.triggerTone(now, 115 * p, 28 * p, 0.3, 'triangle', 0.82, voice);
      this.triggerTone(now, 260 * p, 52 * p, 0.16, 'sawtooth', 0.42, voice);
    } else {
      // Crisp tactical .45 ACP sidearm snap
      this.triggerNoiseBurst(now, 0.13, 1780 * p, 0.95, 0.74, voice);
      this.triggerTone(now, 205 * p, 54 * p, 0.1, 'sawtooth', 0.42, voice);
    }
  }

  public syncListener(eye: Point, forward: Point, up: Point): void {
    const listener = this.ctx?.listener;
    this.listening = false;
    if (!listener || this.ctx?.state !== 'running' || !validPoint(eye) ||
        !validPoint(forward) || !validPoint(up)) return;
    const cross = Math.hypot(forward.y * up.z - forward.z * up.y,
      forward.z * up.x - forward.x * up.z, forward.x * up.y - forward.y * up.x);
    if (cross < 1e-5) return;
    position(listener, eye.x, eye.y, eye.z);
    if (listener.forwardX) {
      listener.forwardX.value = forward.x;
      listener.forwardY.value = forward.y;
      listener.forwardZ.value = -forward.z;
      listener.upX.value = up.x;
      listener.upY.value = up.y;
      listener.upZ.value = -up.z;
    } else {
      listener.setOrientation(forward.x, forward.y, -forward.z, up.x, up.y, -up.z);
    }
    this.ear.x = eye.x;
    this.ear.y = eye.y;
    this.ear.z = eye.z;
    this.listening = true;
  }

  public syncRemotePlayers(
    players: readonly LobbyPlayerInfo[], localId: string, grounded: SoundProbe, blocked: SoundProbe
  ): void {
    const now = this.ctx?.currentTime ?? 0;
    for (const actor of this.emitters.values()) actor.seen = false;
    for (const p of players) {
      if (p.id === localId || !p.isAlive || !validPoint(p)) continue;
      const actor = this.emitters.get(p.id);
      if (!actor) {
        this.emitters.set(p.id, {
          x: p.x, y: p.y, z: p.z, stride: 0, lastMotion: now, lastShot: -Infinity, lastStep: -Infinity, seen: true,
        });
        continue;
      }
      actor.seen = true;
      const distance = Math.hypot(p.x - actor.x, p.z - actor.z);
      const rise = p.y - actor.y;
      actor.x = p.x;
      actor.y = p.y;
      actor.z = p.z;
      // Room poses are sampled at 20 Hz. Ignore network jitter, slides and discontinuities.
      if (now - actor.lastMotion > 0.25) actor.stride = 0;
      if (distance > 2 || Math.abs(rise) > 0.25 || p.stance === 'slide') {
        actor.stride = 0;
        continue;
      }
      // Pose sends and room patches are not phase locked. A duplicate patch
      // between real movements must not erase the footfall in progress.
      if (distance < 0.01) continue;
      actor.lastMotion = now;
      const sprint = p.stance === 'sprint', crouch = p.stance === 'crouch';
      const stride = sprint ? 2.55 : crouch ? 1.75 : 2.05;
      actor.stride += distance;
      if (actor.stride < stride) continue;
      actor.stride -= stride;
      // No grounded bit in the protocol. Probe the actual floor only on a potential footfall.
      if (!this.listening || !grounded(p.x, p.y, p.z)) {
        actor.stride = 0;
        continue;
      }
      const voice = this.openVoice(p.id, actor, true, blocked);
      if (voice) this.synthesizeStep(sprint, crouch, this.ctx!.currentTime, voice);
    }
    for (const [id, actor] of this.emitters) {
      if (actor.seen) continue;
      this.stopVoices(id);
      this.emitters.delete(id);
    }
  }

  public playRemoteShot(id: string, weapon: WeaponId, blocked: SoundProbe): void {
    const actor = this.emitters.get(id);
    if (!actor || weapon === 'knife') return;
    const voice = this.openVoice(id, actor, false, blocked);
    if (voice) this.synthesizeShot(weapon, this.ctx!.currentTime, voice);
  }

  private openVoice(id: string, actor: Emitter, step: boolean, blocked: SoundProbe): SpatialVoice | null {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.listening || !this.sfxGain || !this.noiseBuffer ||
        this.muted || !this.sfxEnabled || !this.masterVolume || !this.sfxVolume ||
        this.voices.size >= MAX_VOICES) return null;
    const now = ctx.currentTime;
    const y = actor.y + (step ? 0.15 : 1.35);
    const distance = Math.hypot(actor.x - this.ear.x, y - this.ear.y, actor.z - this.ear.z);
    const range = step ? 26 : 75;
    if (!Number.isFinite(distance) || distance >= range ||
        (step ? now - actor.lastStep < 0.16 : now - actor.lastShot < 0.05)) return null;

    // Ten simultaneous onsets, then 144/s across the entire room. Seven SMGs need 112/s.
    this.burstTokens = Math.min(10, this.burstTokens + Math.max(0, now - this.lastRefill) * 144);
    this.lastRefill = now;
    if (this.burstTokens < 1) return null;
    this.burstTokens--;
    if (step) actor.lastStep = now;
    else actor.lastShot = now;

    if (!this.spatialBus) {
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.ratio.value = 12;
      limiter.knee.value = 6;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.12;
      limiter.connect(this.sfxGain);
      this.spatialBus = limiter;
    }
    const pan = ctx.createPanner();
    pan.panningModel = 'HRTF';
    pan.distanceModel = 'inverse';
    pan.refDistance = step ? 2 : 3;
    pan.maxDistance = range;
    pan.rolloffFactor = 1;
    position(pan, actor.x, y, actor.z);
    pan.connect(this.spatialBus);
    const input = ctx.createGain();
    const voice: SpatialVoice = { id, input, nodes: [input, pan], sources: new Set() };
    const occluded = blocked(actor.x, y, actor.z);
    input.gain.value = (step ? 0.72 : 0.32) * (occluded ? 0.35 : 1);
    if (occluded) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1100;
      filter.Q.value = 0.7;
      voice.nodes.push(filter);
      input.connect(filter);
      filter.connect(pan);
    } else {
      input.connect(pan);
    }
    this.voices.add(voice);
    // The longest profile ends at 335 ms. Also release if autoplay suspension stalls the audio clock.
    voice.timeout = setTimeout(() => this.releaseVoice(voice), 600);
    return voice;
  }

  private trackSource(voice: SpatialVoice, src: AudioScheduledSourceNode, gain: GainNode, filter?: BiquadFilterNode): void {
    voice.nodes.push(src, gain);
    if (filter) voice.nodes.push(filter);
    voice.sources.add(src);
    src.onended = () => {
      voice.sources.delete(src);
      if (!voice.sources.size) this.releaseVoice(voice);
    };
  }

  private releaseVoice(voice: SpatialVoice): void {
    if (!this.voices.delete(voice)) return;
    clearTimeout(voice.timeout);
    for (const source of voice.sources) {
      source.onended = null;
      source.stop();
    }
    for (const node of voice.nodes) node.disconnect();
  }

  private stopVoices(id?: string): void {
    for (const voice of this.voices) {
      if (id === undefined || voice.id === id) this.releaseVoice(voice);
    }
  }

  public clearSpatial(): void {
    this.stopVoices();
    this.spatialBus?.disconnect();
    this.spatialBus = null;
    this.listening = false;
    this.emitters.clear();
    this.burstTokens = 10;
    this.lastRefill = 0;
  }

  public playKnifeSlash(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;

    const now = this.ctx.currentTime;
    const p = this.getPitchVariance(0.05);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(620 * p, now);
    filter.frequency.exponentialRampToValueAtTime(2800 * p, now + 0.09);
    filter.frequency.exponentialRampToValueAtTime(750 * p, now + 0.18);
    filter.Q.setValueAtTime(1.8, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.02, now);
    gain.gain.linearRampToValueAtTime(0.38, now + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.002, now + 0.19);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.21);

    this.triggerTone(now + 0.02, 1650 * p, 920 * p, 0.06, 'triangle', 0.08);
  }

  public playKnifeHit(hitTarget: boolean): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;

    const now = this.ctx.currentTime;
    const p = this.getPitchVariance(0.04);

    if (hitTarget) {
      // Visceral close-quarters blade impact + low chest thud
      this.triggerNoiseBurst(now, 0.08, 1450 * p, 1.1, 0.48);
      this.triggerTone(now, 190 * p, 48 * p, 0.09, 'triangle', 0.56);
      this.triggerTone(now, 920 * p, 420 * p, 0.05, 'sawtooth', 0.2);
    } else {
      // Metallic spark scrape against cover/concrete
      this.triggerNoiseBurst(now, 0.06, 2400 * p, 1.8, 0.3);
      this.triggerTone(now, 2150 * p, 1180 * p, 0.08, 'triangle', 0.24);
    }
  }

  public playPlayerHurt(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    const p = this.getPitchVariance(0.04);
    // Ballistic blunt trauma impact + sharp visceral breath intake
    this.triggerNoiseBurst(now, 0.11, 420 * p, 1.25, 0.38);
    this.triggerTone(now, 320 * p, 110 * p, 0.10, 'triangle', 0.32);
    this.triggerTone(now + 0.02, 140 * p, 45 * p, 0.14, 'sine', 0.45);
  }

  private lastMechanism = -1;
  private lastHit = -1;

  private cueTime(hit = false): number | null {
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running' || !this.sfxGain || this.muted || !this.sfxEnabled) return null;
    const now = this.ctx.currentTime;
    if (!Number.isFinite(now) || now < 0 || now - (hit ? this.lastHit : this.lastMechanism) < .03) return null;
    if (hit) this.lastHit = now;
    else this.lastMechanism = now;
    return now;
  }

  public playDryFire(): void {
    const now = this.cueTime();
    if (now === null) return;
    this.triggerTone(now, 1950, 900, .028, 'square', .15);
    this.triggerNoiseBurst(now, .019, 2750, 1.8, .19);
  }

  public playMagRelease(): void {
    const now = this.cueTime();
    if (now === null) return;
    this.triggerTone(now, 880, 325, .038, 'triangle', .23);
    this.triggerNoiseBurst(now, .065, 2300, 1.45, .23);
  }

  public playMagSeat(): void {
    const now = this.cueTime();
    if (now === null) return;
    this.triggerTone(now, 245, 88, .065, 'triangle', .36);
    this.triggerNoiseBurst(now, .04, 1470, 1.8, .39);
  }

  public playBoltRack(): void {
    const now = this.cueTime();
    if (now === null) return;
    this.triggerNoiseBurst(now, .082, 3050, .86, .42);
    this.triggerTone(now, 1320, 620, .046, 'triangle', .28);
  }

  public playReloadStart(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    // Magazine release latch click + slide out
    this.triggerTone(now, 480, 260, 0.05, 'triangle', 0.24);
    this.triggerTone(now + 0.085, 720, 520, 0.035, 'square', 0.12);
  }

  public playReloadMagIn(): void {
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    // Crisp magazine seat thud + lock click
    this.triggerTone(now, 240, 110, 0.055, 'triangle', 0.25);
    this.triggerTone(now + 0.035, 1120, 860, 0.03, 'square', 0.14);
  }

  public playReloadComplete(staged = false): void {
    if (staged) return; // The AK's bolt sounds only at the empty-reload rack milestone.
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    // Bolt / slide rack snap
    this.triggerTone(now, 560, 780, 0.045, 'triangle', 0.24);
    this.triggerTone(now + 0.07, 980, 1360, 0.045, 'square', 0.19);
  }

  public playHitMarker(headshot: boolean): void {
    const now = this.cueTime(true);
    if (now === null) return;
    const p = this.getPitchVariance(headshot ? 0.02 : 0.03);
    if (headshot) {
      // Crisp metallic headshot ping chime
      this.triggerTone(now, 1950 * p, 2550 * p, .052, 'sine', .36);
      this.triggerTone(now + .009, 2750 * p, 3150 * p, .062, 'triangle', .24);
    } else {
      // Tactical body hitmarker thud + tick
      this.triggerTone(now, 1560 * p, 840 * p, .026, 'triangle', .29);
      this.triggerTone(now, 180 * p, 68 * p, 0.055, 'sine', 0.32);
    }
  }

  public playKillConfirmation(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    // Resonant elimination confirm chime (punchy mid-bass into high crystalline bell chime)
    this.triggerTone(now, 260, 440, 0.08, 'triangle', 0.32);
    this.triggerTone(now + 0.04, 780, 1180, 0.12, 'sine', 0.36);
    this.triggerTone(now + 0.08, 1480, 1920, 0.16, 'sine', 0.28);
  }

  public playWeaponEquip(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerNoiseBurst(now, 0.04, 380, 1.2, 0.14);
    this.triggerTone(now + 0.025, 480, 720, 0.035, 'triangle', 0.18);
  }

  public playUiClick(variant: 'click' | 'toggle' = 'click'): void {
    this.unlock();
    if (
      !this.ctx ||
      !this.sfxGain ||
      this.muted ||
      !this.sfxEnabled ||
      this.masterVolume <= 0 ||
      this.sfxVolume <= 0
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    if (variant === 'toggle') {
      this.triggerTone(now, 680, 960, 0.032, 'triangle', 0.12);
      this.triggerTone(now + 0.024, 960, 1180, 0.028, 'sine', 0.09);
    } else {
      this.triggerTone(now, 880, 620, 0.026, 'triangle', 0.11);
    }
  }

  public playLowAmmoWarning(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerTone(now, 840, 620, 0.025, 'triangle', 0.15);
  }

  public playHeartbeatPulse(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerTone(now, 68, 38, 0.12, 'sine', 0.38);
    this.triggerTone(now + 0.14, 62, 34, 0.10, 'sine', 0.32);
  }

  public playFootstep(sprinting: boolean, crouching = false, surface: keyof typeof STEP_PITCH = 'concrete'): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;
    this.synthesizeStep(sprinting, crouching, this.ctx.currentTime, undefined, surface);
  }

  private synthesizeStep(sprinting: boolean, crouching: boolean, now: number, voice?: SpatialVoice,
    surface: keyof typeof STEP_PITCH = 'concrete'): void {
    const pitch = (crouching ? 165 : STEP_PITCH[surface]) + Math.random() * 55;
    const gain = crouching ? 0.08 : sprinting ? 0.24 : 0.15;
    this.triggerNoiseBurst(now, 0.055, pitch, 1.15, gain, voice);
    this.triggerTone(now, 92, 48, 0.04, 'sine', gain * 0.7, voice);
  }

  public playJump(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerNoiseBurst(now, 0.075, 340, 1.0, 0.17);
    this.triggerTone(now, 140, 190, 0.06, 'sine', 0.12);
  }

  public playLand(impactStrength: number): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    const gain = Math.min(0.42, Math.max(0.12, impactStrength * 0.042));
    this.triggerNoiseBurst(now, 0.095, 215, 0.9, gain);
    this.triggerTone(now, 95, 40, 0.085, 'sine', gain * 0.95);
  }

  public playSlide(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.ambientNoiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;

    // Swept gravel/concrete skid noise on sfxGain
    const src = this.ctx.createBufferSource();
    src.buffer = this.ambientNoiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1150, now);
    filter.frequency.exponentialRampToValueAtTime(340, now + 0.56);
    filter.Q.setValueAtTime(1.1, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.002, now + 0.58);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    src.start(now);
    src.stop(now + 0.6);

    // Subtle gear/boot friction low thump
    this.triggerTone(now, 125, 52, 0.14, 'triangle', 0.22);
  }

  public playKillstreakReady(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerTone(now, 660, 880, 0.09, 'triangle', 0.24);
    this.triggerTone(now + 0.09, 880, 1175, 0.12, 'sine', 0.26);
  }

  public playUavSweep(): void {
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerTone(now, 1340, 980, 0.14, 'sine', 0.12);
  }

  public playAirstrikeIncoming(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.ambientNoiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.ambientNoiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1450, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.72);
    filter.Q.setValueAtTime(2.6, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.25);
    gain.gain.exponentialRampToValueAtTime(0.002, now + 0.75);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.78);
  }

  public playExplosion(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.ambientNoiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.ambientNoiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(680, now);
    filter.frequency.exponentialRampToValueAtTime(95, now + 0.65);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.002, now + 0.7);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.72);

    this.triggerTone(now, 110, 32, 0.38, 'triangle', 0.45);
  }

  public playOverdriveActivate(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerTone(now, 220, 660, 0.24, 'sawtooth', 0.16);
    this.triggerTone(now + 0.08, 440, 880, 0.28, 'sine', 0.22);
  }

  public playPing(isEnemy: boolean): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    if (isEnemy) {
      // Sharp two-tone hostile spot alert
      this.triggerTone(now, 1480, 1760, 0.055, 'triangle', 0.26);
      this.triggerTone(now + 0.065, 1760, 1320, 0.08, 'sine', 0.24);
    } else {
      // Clean tactical waypoint blip
      this.triggerTone(now, 1040, 1380, 0.065, 'sine', 0.2);
      this.triggerTone(now + 0.05, 1380, 1560, 0.05, 'triangle', 0.12);
    }
  }

  public playBombBeep(urgency01 = 0): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0, Math.min(1, urgency01));
    const freq = 1520 + clamped * 560;
    this.triggerTone(now, freq, freq * 0.96, 0.06, 'square', 0.12 + clamped * 0.08);
    this.triggerTone(now, freq * 1.5, freq * 1.48, 0.05, 'sine', 0.10 + clamped * 0.06);
  }

  public playBombPlanted(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerTone(now, 660, 880, 0.08, 'triangle', 0.24);
    this.triggerTone(now + 0.09, 880, 1320, 0.12, 'square', 0.18);
    this.triggerTone(now + 0.22, 1320, 1760, 0.14, 'sine', 0.22);
  }

  public playBombDefused(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerTone(now, 520, 780, 0.09, 'sine', 0.24);
    this.triggerTone(now + 0.09, 780, 1040, 0.11, 'sine', 0.26);
    this.triggerTone(now + 0.2, 1040, 1560, 0.18, 'triangle', 0.22);
  }

  public playBombExplosion(): void {
    this.playExplosion();
    this.unlock();
    if (!this.ctx || !this.sfxGain || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerTone(now, 90, 26, 0.72, 'sawtooth', 0.5);
  }

  public playGrenadeThrow(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    const p = this.getPitchVariance(0.05);
    // Metallic pin pull + sleeve whoosh
    this.triggerTone(now, 1480 * p, 2100 * p, 0.04, 'triangle', 0.16);
    this.triggerNoiseBurst(now + 0.03, 0.12, 820 * p, 1.3, 0.28);
  }

  public playSmokeDeploy(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.ambientNoiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerTone(now, 240, 140, 0.08, 'triangle', 0.22);

    const src = this.ctx.createBufferSource();
    src.buffer = this.ambientNoiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(620, now + 0.9);
    filter.Q.setValueAtTime(0.9, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.002, now + 0.95);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.98);
  }

  public playFlashbangDetonate(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerNoiseBurst(now, 0.2, 2400, 0.55, 0.85);
    this.triggerTone(now, 190, 52, 0.16, 'triangle', 0.65);
    this.triggerTone(now + 0.03, 3400, 2950, 0.45, 'sine', 0.14);
  }

  public playStunDetonate(): void {
    this.unlock();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer || this.muted || !this.sfxEnabled) return;
    const now = this.ctx.currentTime;
    this.triggerNoiseBurst(now, 0.18, 1250, 0.7, 0.72);
    this.triggerTone(now, 360, 68, 0.28, 'sawtooth', 0.42);
    this.triggerTone(now + 0.02, 920, 420, 0.22, 'sine', 0.22);
  }

  private startAmbientLoop(): void {
    if (!this.ctx || !this.musicGain || !this.ambientNoiseBuffer || this.ambientStarted) return;
    this.ambientStarted = true;

    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = this.ambientNoiseBuffer;
    noiseSrc.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 320;
    filter.Q.value = 0.75;

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.value = 0.05;

    noiseSrc.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.musicGain);
    noiseSrc.start();

    const oscA = this.ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.value = 65;

    const oscB = this.ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 97.5;

    const oscGain = this.ctx.createGain();
    oscGain.gain.value = 0.04;

    oscA.connect(oscGain);
    oscB.connect(oscGain);
    oscGain.connect(this.musicGain);
    oscA.start();
    oscB.start();

    this.ambientNoiseSrc = noiseSrc;
    this.ambientFilter = filter;
    this.ambientNoiseGain = noiseGain;
    this.ambientOscA = oscA;
    this.ambientOscB = oscB;
    this.ambientOscGain = oscGain;

    this.applyAmbientProfile();
  }

  private applyAmbientProfile(): void {
    if (!this.ctx || !this.ambientFilter || !this.ambientNoiseGain || !this.ambientOscA || !this.ambientOscB || !this.ambientOscGain) {
      return;
    }

    const t = this.ctx.currentTime;
    let noiseFreq = 320;
    let noiseQ = 0.8;
    let noiseLevel = 0.045;
    let oscAFreq = 65;
    let oscBFreq = 97.5;
    let oscLevel = 0.035;

    switch (this.ambientEnv) {
      case 'menu':
        noiseFreq = 240;
        noiseQ = 0.9;
        noiseLevel = 0.03;
        oscAFreq = 65;
        oscBFreq = 97.5;
        oscLevel = 0.055;
        break;
      case 'urban':
        noiseFreq = 260;
        noiseQ = 0.7;
        noiseLevel = 0.065;
        oscAFreq = 58;
        oscBFreq = 87;
        oscLevel = 0.02;
        break;
      case 'desert':
        noiseFreq = 460;
        noiseQ = 1.2;
        noiseLevel = 0.085;
        oscAFreq = 73;
        oscBFreq = 110;
        oscLevel = 0.015;
        break;
      case 'industrial':
        noiseFreq = 310;
        noiseQ = 1.5;
        noiseLevel = 0.055;
        oscAFreq = 55;
        oscBFreq = 110;
        oscLevel = 0.045;
        break;
      case 'forest':
        noiseFreq = 620;
        noiseQ = 0.65;
        noiseLevel = 0.065;
        oscAFreq = 82;
        oscBFreq = 123;
        oscLevel = 0.012;
        break;
    }

    this.ambientFilter.frequency.setTargetAtTime(noiseFreq, t, 0.25);
    this.ambientFilter.Q.setTargetAtTime(noiseQ, t, 0.25);
    this.ambientNoiseGain.gain.setTargetAtTime(noiseLevel, t, 0.25);
    this.ambientOscA.frequency.setTargetAtTime(oscAFreq, t, 0.25);
    this.ambientOscB.frequency.setTargetAtTime(oscBFreq, t, 0.25);
    this.ambientOscGain.gain.setTargetAtTime(oscLevel, t, 0.25);
  }

  private triggerNoiseBurst(
    startTime: number,
    duration: number,
    filterFreq: number,
    q: number,
    peakGain: number,
    voice?: SpatialVoice
  ): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, startTime);
    filter.Q.setValueAtTime(q, startTime);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(voice?.input ?? this.sfxGain);
    if (voice) this.trackSource(voice, src, gain, filter);

    src.start(startTime);
    src.stop(startTime + duration + 0.01);
  }

  private triggerTone(
    startTime: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    peakGain: number,
    voice?: SpatialVoice
  ): void {
    if (!this.ctx || !this.sfxGain) return;

    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(gain);
    gain.connect(voice?.input ?? this.sfxGain);
    if (voice) this.trackSource(voice, osc, gain);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public dispose(): void {
    this.clearSpatial();
    try {
      this.ambientNoiseSrc?.stop();
      this.ambientOscA?.stop();
      this.ambientOscB?.stop();
    } catch {
      // Ignore already stopped sources
    }
    this.ambientNoiseSrc = null;
    this.ambientOscA = null;
    this.ambientOscB = null;
    this.ambientStarted = false;

    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
      this.masterGain = null;
      this.sfxGain = null;
      this.musicGain = null;
    }
  }
}

let sharedAudioEngineInstance: AudioEngine | null = null;
export function getSharedAudioEngine(): AudioEngine {
  if (!sharedAudioEngineInstance) {
    sharedAudioEngineInstance = new AudioEngine();
  }
  return sharedAudioEngineInstance;
}

export function previewMapAmbient(mapId: MapId): void {
  try {
    const engine = getSharedAudioEngine();
    engine.unlock();
    engine.setAmbientEnvironment(mapId);
  } catch {
    // Ignore audio restrictions
  }
}

