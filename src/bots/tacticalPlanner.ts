// Shared simulation math. Positions are feet unless the argument is a sight endpoint.
export interface Point { x: number; z: number }
export interface Position extends Point { y: number }
export interface Obstacle {
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
}
interface Cloud extends Position { radius: number }
interface Clouds { values(): Iterable<Cloud> }
type Move = Point & { kind: 'cover' | 'peek' | 'flank' | 'escape' | 'hold' | 'recover' };
export const BOT_RADIUS = 0.4;
const MEMORY = 4;
const MAX_CANDIDATES = 12;
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z);
const finite = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.z);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function segmentHits(from: Position, to: Point, b: Obstacle, pad: number, endY?: number): boolean {
  const dx = to.x - from.x, dz = to.z - from.z;
  let enter = 0, exit = 1;
  if (dx === 0) {
    if (from.x < b.minX - pad || from.x > b.maxX + pad) return false;
  } else {
    const a = (b.minX - pad - from.x) / dx, c = (b.maxX + pad - from.x) / dx;
    enter = Math.max(enter, Math.min(a, c));
    exit = Math.min(exit, Math.max(a, c));
  }
  if (dz === 0) {
    if (from.z < b.minZ - pad || from.z > b.maxZ + pad) return false;
  } else {
    const a = (b.minZ - pad - from.z) / dz, c = (b.maxZ + pad - from.z) / dz;
    enter = Math.max(enter, Math.min(a, c));
    exit = Math.min(exit, Math.max(a, c));
  }
  if (enter > exit) return false;
  // Match the navigation graph's ground band across both pavement and raised sidewalks.
  if (endY === undefined) return b.minY < 1.8 && b.maxY > 0.25;
  const y0 = from.y + (endY - from.y) * enter, y1 = from.y + (endY - from.y) * exit;
  return Math.max(y0, y1) >= b.minY && Math.min(y0, y1) <= b.maxY;
}

export function walkClear(from: Position, to: Point, walls: readonly Obstacle[], limit: number): boolean {
  if (!finite(from) || !Number.isFinite(from.y) || !finite(to) || !Number.isFinite(limit)
    || Math.abs(to.x) > limit || Math.abs(to.z) > limit) return false;
  for (const b of walls) {
    if (segmentHits(from, to, b, BOT_RADIUS)) return false;
  }
  return true;
}

function rangeToSegment(c: Cloud, from: Point, to: Point): number {
  const dx = to.x - from.x, dz = to.z - from.z;
  const size = dx * dx + dz * dz;
  const t = size > 1e-8 ? clamp(((c.x - from.x) * dx + (c.z - from.z) * dz) / size, 0, 1) : 0;
  return Math.hypot(c.x - from.x - dx * t, c.z - from.z - dz * t);
}

export function smokeBetween(clouds: Clouds, lift: number, x: number, y: number, z: number,
  tx: number, ty: number, tz: number): boolean {
  const dx = tx - x, dy = ty - y, dz = tz - z;
  const lengthSq = dx * dx + dy * dy + dz * dz;
  if (!Number.isFinite(lengthSq)) return true;
  for (const c of clouds.values()) {
    const cx = c.x - x, cy = c.y + lift - y, cz = c.z - z;
    const t = lengthSq > 1e-8 ? clamp((cx * dx + cy * dy + cz * dz) / lengthSq, 0, 1) : 0;
    if (Math.hypot(dx * t - cx, dy * t - cy, dz * t - cz) <= c.radius * 0.92) return true;
  }
  return false;
}

// Use the same clearance for every tactical step, including combat strafes.
// When enveloped, allow outward progress instead of trapping the bot at its origin.
export function smokeSafe(from: Point, to: Point, clouds: Clouds): boolean {
  for (const c of clouds.values()) {
    const start = distance(c, from);
    if (start < c.radius + 0.2) {
      if ((from.x - c.x) * (to.x - from.x) + (from.z - c.z) * (to.z - from.z) < -1e-8
        || distance(c, to) <= start) return false;
    } else if (rangeToSegment(c, from, to) < c.radius + 0.2) return false;
  }
  return true;
}

// Offline maps have Babylon colliders instead of the server navigation graph.
// Bake clear corner links once at map load. Reuse the resulting route until
// combat diverts the bot or its assigned goal changes.
export class LaneRoutes {
  private readonly nodes: Position[] = [];
  private readonly links: { index: number; length: number }[][] = [];

  constructor(private readonly walls: readonly Obstacle[], private readonly limit: number) {
    const pad = BOT_RADIUS + 0.1;
    for (const b of walls) {
      if (b.maxY <= 0.25 || b.minY >= 1.8) continue;
      for (const x of [b.minX - pad, b.maxX + pad]) {
        for (const z of [b.minZ - pad, b.maxZ + pad]) {
          const p = { x, y: 0, z };
          if (!walkClear(p, p, walls, limit)) continue;
          const index = this.nodes.length;
          this.links.push([]);
          for (let i = 0; i < index; i++) {
            const other = this.nodes[i];
            if (!walkClear(p, other, walls, limit)) continue;
            const length = distance(p, other);
            this.links[index].push({ index: i, length });
            this.links[i].push({ index, length });
          }
          this.nodes.push(p);
        }
      }
    }
  }

  path(from: Position, goal: Point): Point[] {
    if (walkClear(from, goal, this.walls, this.limit)) return [goal];
    const costs = this.nodes.map(p => walkClear(p, goal, this.walls, this.limit) ? distance(p, goal) : Infinity);
    const parents = new Int32Array(costs.length).fill(-1);
    const visited = new Uint8Array(costs.length);
    for (let n = 0; n < costs.length; n++) {
      let index = -1, best = Infinity;
      for (let i = 0; i < costs.length; i++) {
        if (visited[i] || costs[i] >= best) continue;
        const estimate = costs[i] + distance(this.nodes[i], from);
        if (estimate < best) { best = estimate; index = i; }
      }
      if (index < 0) break;
      if (walkClear(from, this.nodes[index], this.walls, this.limit)) {
        const path: Point[] = [];
        for (let i = index; i !== -1; i = parents[i]) path.push(this.nodes[i]);
        path.push(goal);
        return path;
      }
      visited[index] = 1;
      for (const link of this.links[index]) {
        const next = costs[index] + link.length;
        if (next >= costs[link.index]) continue;
        costs[link.index] = next;
        parents[link.index] = index;
      }
    }
    return [];
  }
}

export class TacticalPlanner {
  readonly role: 'pusher' | 'flanker' | 'anchor' | 'independent';
  readonly side: number;
  target: Move | null = null;
  lastThreatPos: Position | null = null;
  lastSeenTargetAt = -Infinity;
  lastDamagedAt = -Infinity;
  private time = 0;
  private nextDecision = 0;
  private coverReady = 0;
  private moveUntil = 0;
  private holdUntil = 0;
  private returnPoint: Point | null = null;
  private lastDistance = Infinity;
  private stalled = 0;
  private lane = 0;
  private lastSmoke: Cloud | undefined;
  private reloading = false;
  private readonly nearby: Obstacle[] = [];

  constructor(readonly slot: number, independent: boolean, readonly limit: number, readonly smokeLift: number,
    private readonly occluded?: (p: Point, y: number, threat: Position) => boolean) {
    this.role = independent ? 'independent' : (['pusher', 'flanker', 'anchor'] as const)[slot % 3];
    this.side = slot % 2 === 0 ? -1 : 1;
  }

  // Snapshot coordinates, never keep a live reference to a hidden player.
  remember(p: Position, damaged = false, lift = 0): void {
    if (!finite(p) || !Number.isFinite(p.y + lift)) return;
    const threat = this.lastThreatPos ??= { x: 0, y: 0, z: 0 };
    threat.x = p.x;
    threat.y = p.y + lift;
    threat.z = p.z;
    if (damaged) {
      if (this.time - this.lastDamagedAt > 0.35) this.nextDecision = 0;
      this.lastDamagedAt = this.time;
    } else this.lastSeenTargetAt = this.time;
  }

  // Score authored waypoints only. Let each runtime keep its own route follower.
  laneIndex(from: Position, points: readonly Point[], walls: readonly Obstacle[], objective?: Point): number {
    const turn = this.lane++;
    const dir = from.z > 0 ? -1 : 1;
    const spread = this.role === 'flanker' ? 20 : this.role === 'anchor' ? 13 : 7;
    const x = objective ? objective.x + this.side * (spread - 3)
      : this.side * spread * (turn % 2 ? -1 : 1);
    const z = objective ? objective.z + (this.role === 'anchor' ? -dir * 5 : 0)
      : dir * (this.role === 'anchor' ? 2 : 9 + turn % 3 * 3);
    let best = Infinity, index = -1;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const score = Math.hypot(p.x - x, p.z - z);
      if (score >= best || distance(from, p) < 3) continue;
      if (!walkClear({ x: p.x, y: from.y, z: p.z }, p, walls, this.limit)) continue;
      best = score;
      index = i;
    }
    return index;
  }

  private assign(move: Move, from: Position, seconds: number): Move {
    this.target = move;
    this.moveUntil = this.time + seconds;
    this.holdUntil = 0;
    this.lastDistance = distance(from, move);
    this.stalled = 0;
    return move;
  }

  private cover(from: Position, threat: Position, walls: readonly Obstacle[], clouds: Clouds): Move | null {
    // Keep the closest three chest-high obstacles. At most four samples per obstacle.
    const nearest = this.nearby;
    nearest.length = 0;
    const range = (b: Obstacle) => Math.hypot(from.x - clamp(from.x, b.minX, b.maxX),
      from.z - clamp(from.z, b.minZ, b.maxZ));
    for (const b of walls) {
      if (b.maxY < from.y + 1.25 || b.minY > from.y + 1.25 || range(b) > 9) continue;
      let i = 0;
      while (i < nearest.length && range(nearest[i]) <= range(b)) i++;
      if (i >= 3) continue;
      nearest.splice(i, 0, b);
      if (nearest.length > 3) nearest.pop();
    }
    let best: Move | null = null, score = Infinity;
    for (const b of nearest) {
      const margin = BOT_RADIUS + 0.24;
      const x = threat.x < (b.minX + b.maxX) / 2 ? b.maxX + margin : b.minX - margin;
      const z = threat.z < (b.minZ + b.maxZ) / 2 ? b.maxZ + margin : b.minZ - margin;
      for (let i = 0; i < 4; i++) {
        const p = i < 2 ? { x, z: i ? (b.minZ + b.maxZ) / 2 : clamp(from.z, b.minZ, b.maxZ) }
          : { x: i === 3 ? (b.minX + b.maxX) / 2 : clamp(from.x, b.minX, b.maxX), z };
        const cost = distance(from, p);
        if (cost > 10 || cost >= score || !walkClear(from, p, walls, this.limit)
          || !smokeSafe(from, p, clouds) || !segmentHits(threat, p, b, 0, from.y + 1.25)
          || (this.occluded && !this.occluded(p, from.y + 1.25, threat))) continue;
        best = { ...p, kind: 'cover' };
        score = cost;
      }
    }
    return best;
  }

  private bypass(from: Position, c: Cloud, goal: Point, walls: readonly Obstacle[], clouds: Clouds): Move | null {
    const inside = distance(from, c) < c.radius + 0.2;
    const angle = Math.atan2(from.z - c.z, from.x - c.x);
    const width = c.radius * (this.role === 'flanker' ? 1.65 : 1.46);
    let best: Move | null = null, score = Infinity;
    for (let i = 0; i < MAX_CANDIDATES; i++) {
      const sign = (i % 2 ? -1 : 1) * this.side;
      // Reserve the final pair for wider angles when walls block the near arc.
      const wide = !inside && i >= MAX_CANDIDATES - 2;
      const theta = wide ? Math.atan2(c.z - goal.z, c.x - goal.x) + sign * Math.PI / 3
        : angle + sign * (Math.floor(i / 2) + 0.5) * Math.PI / 6;
      const r = inside ? c.radius + 0.9 : wide ? c.radius * 2.32 : width;
      const p = { x: c.x + Math.cos(theta) * r, z: c.z + Math.sin(theta) * r };
      if (inside) {
        // Extend the ray past overlapping clouds without sampling more points.
        const dx = p.x - from.x, dz = p.z - from.z, len = Math.hypot(dx, dz);
        if (len < 1e-5) continue;
        let reach = len;
        for (const other of clouds.values()) {
          if (distance(from, other) > other.radius + 0.2) continue;
          const along = ((other.x - from.x) * dx + (other.z - from.z) * dz) / len;
          reach = Math.max(reach, along + other.radius + 0.65);
        }
        p.x = from.x + dx * reach / len;
        p.z = from.z + dz * reach / len;
      }
      if (!walkClear(from, p, walls, this.limit) || !smokeSafe(from, p, clouds)) continue;
      const threat = this.lastThreatPos;
      const blocked = threat && (smokeBetween(clouds, this.smokeLift, p.x, from.y + 1.35, p.z,
        threat.x, threat.y, threat.z) || (this.occluded?.(p, from.y + 1.35, threat)
          ?? walls.some(b => segmentHits(threat, p, b, 0, from.y + 1.35))));
      const cost = distance(from, p) + (inside ? 0 : 1.3 * distance(p, goal))
        + (blocked ? 20 : 0) + (i % 2) * 0.55;
      if (cost < score) {
        score = cost;
        best = { ...p, kind: inside ? 'escape' : 'flank' };
      }
    }
    return best;
  }

  // Call once per simulation step. Only geometry changes, damage, reload or a
  // blocked move can interrupt the decision interval.
  update(dt: number, from: Position, goal: Point, walls: readonly Obstacle[], clouds: Clouds,
    hp: number, reload: number, visible: boolean, urgent = false): Move | null {
    if (!Number.isFinite(dt) || dt <= 0 || !finite(from) || !Number.isFinite(from.y) || !finite(goal)) {
      this.target = null;
      return null;
    }
    this.time += dt;
    if (this.time - Math.max(this.lastSeenTargetAt, this.lastDamagedAt) > MEMORY) this.lastThreatPos = null;
    const threat = this.lastThreatPos;
    if (urgent) {
      this.target = null;
      this.lastSmoke = undefined;
      return null;
    }

    let smoke: Cloud | undefined;
    let active = false;
    for (const c of clouds.values()) {
      if (!finite(c) || !Number.isFinite(c.y) || !Number.isFinite(c.radius) || c.radius <= 0) continue;
      active = true;
      if (distance(from, c) < c.radius + 0.2) { smoke = c; break; }
      if (!visible && !smoke && ((threat && rangeToSegment(c, from, threat) < c.radius)
        || (distance(from, c) < c.radius + 7 && rangeToSegment(c, from, goal) < c.radius + 0.35))) smoke = c;
    }
    const trigger = smoke !== this.lastSmoke || (reload > 0 && !this.reloading);
    this.lastSmoke = smoke;
    this.reloading = reload > 0;
    const current = this.target;
    if (current) {
      const d = distance(from, current);
      const arrived = d <= 0.05;
      // Pause at a clear angle long enough for a fresh scan and normal reaction delay.
      if (((current.kind === 'flank' && active && (visible || arrived)) || (current.kind === 'peek' && arrived && !smoke))
        && walkClear(from, from, walls, this.limit) && smokeSafe(from, from, clouds)) {
        return this.assign({ x: from.x, z: from.z, kind: 'hold' }, from, this.role === 'anchor' ? 1.4 : 0.85);
      }
      const sheltered = current.kind === 'cover';
      if (arrived && sheltered && !this.holdUntil) {
        this.holdUntil = this.time + Math.min(2.6, Math.max(0.85, reload));
      }
      if (arrived && sheltered && this.time < this.holdUntil && !smoke) return current;
      if (arrived && current.kind === 'hold' && this.time < this.moveUntil
        && (!trigger || (visible && !smoke && reload <= 0))) return current;
      if (d < this.lastDistance - 0.12) {
        this.lastDistance = d;
        this.stalled = 0;
      } else this.stalled += dt;
      const finishingFlank = current.kind === 'flank' && active && !smoke && !visible;
      if (!arrived && (!trigger || finishingFlank) && this.time < this.moveUntil && this.stalled < 0.7
        && (!smoke || current.kind === 'escape' || current.kind === 'flank' || current.kind === 'recover')
        && (!active || smokeSafe(from, current, clouds))) return current;

      this.target = null;
      if (!arrived && this.stalled >= 0.7) return this.recover(from, current, walls, clouds);
      if (arrived && sheltered && !smoke && this.returnPoint && walkClear(from, this.returnPoint, walls, this.limit)
        && smokeSafe(from, this.returnPoint, clouds)) {
        this.coverReady = this.time + 3;
        return this.assign({ ...this.returnPoint, kind: 'peek' }, from, 2.6);
      }
    }
    if (!trigger && this.time < this.nextDecision) return null;
    this.nextDecision = this.time + 0.35 + (this.slot % 4) * 0.05;
    if (smoke) {
      const move = this.bypass(from, smoke, threat ?? goal, walls, clouds);
      if (move) return this.assign(move, from, 4);
      if (walkClear(from, from, walls, this.limit) && smokeSafe(from, from, clouds)) {
        return this.assign({ x: from.x, z: from.z, kind: 'hold' }, from, 0.6);
      }
      return null;
    }
    if (threat && this.time >= this.coverReady && (hp < 40 || reload > 0
      || (!visible && this.time - this.lastDamagedAt < 1.2))) {
      const move = this.cover(from, threat, walls, clouds);
      if (move) {
        this.returnPoint = { x: from.x, z: from.z };
        this.coverReady = this.time + 4;
        return this.assign(move, from, 3);
      }
    }
    return null;
  }

  recover(from: Position, goal: Point, walls: readonly Obstacle[], clouds: Clouds): Move | null {
    this.target = null;
    this.nextDecision = this.time + 0.5;
    const theta = Math.atan2(goal.z - from.z, goal.x - from.x);
    for (const offset of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const a = theta + offset * this.side;
      const p = { x: from.x + 1.6 * Math.cos(a), z: from.z + 1.6 * Math.sin(a) };
      if (walkClear(from, p, walls, this.limit) && smokeSafe(from, p, clouds) && smokeSafe(p, p, clouds)) {
        return this.assign({ ...p, kind: 'recover' }, from, 0.7);
      }
    }
    return null;
  }
}
