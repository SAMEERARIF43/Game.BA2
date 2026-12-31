import { getMapCollisionBoxes, hasLineOfSight } from './mapCollision.ts';
import type { ServerMapId, Vec3Tuple } from './mapSpawns.ts';

interface Point { x: number; z: number }
const radius = 0.4;

function groundObstacles(map: ServerMapId) {
  return (getMapCollisionBoxes(map) ?? []).filter(b => b.minY < 1.8 && b.maxY > 0.25).map(b => ({
    minX: b.minX - radius, maxX: b.maxX + radius,
    minZ: b.minZ - radius, maxZ: b.maxZ + radius,
  }));
}

// Prefer unoccupied authored starts. Extra slots are spread along the back line.
export function chooseSpawn(
  map: ServerMapId, starts: Vec3Tuple[], occupied: Point[], enemies: Point[]
): Vec3Tuple {
  const walls = groundObstacles(map);
  function choose(candidates: Vec3Tuple[]) {
    let best: Vec3Tuple | undefined;
    let bestScore = -Infinity;
    for (const p of candidates) {
      if (walls.some(b => p.x >= b.minX && p.x <= b.maxX && p.z >= b.minZ && p.z <= b.maxZ)) continue;
      if (occupied.some(q => Math.hypot(p.x - q.x, p.z - q.z) < 1.6)) continue;
      let score = 80;
      for (const q of enemies) {
        const exposed = hasLineOfSight(p.x, 1.5, p.z, q.x, 1.25, q.z, map);
        score = Math.min(score, Math.hypot(p.x - q.x, p.z - q.z) - (exposed ? 12 : 0));
      }
      score += Math.random() * 0.1;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }
  const preferred = choose(starts);
  if (preferred) return preferred;
  const extra: Vec3Tuple[] = [];
  for (const side of new Set(starts.map(s => Math.sign(s.z)))) {
    for (const row of [25, 27]) {
      for (let x = -26; x <= 26; x += 2) extra.push({ x, y: 0, z: side * row });
    }
  }
  return choose(extra) ?? starts[0];
}

// The maps are static. Build a visibility graph once per collision layout and
// reuse paths until the bot changes destination or leaves its current segment.
type Wall = ReturnType<typeof groundObstacles>[number];
export interface Route { goal: Point; steps: Point[] }

function clear(walls: Wall[], from: Point, to: Point): boolean {
  const dx = to.x - from.x, dz = to.z - from.z;
  for (const b of walls) {
    if ((from.x < b.minX && to.x < b.minX) || (from.x > b.maxX && to.x > b.maxX) ||
        (from.z < b.minZ && to.z < b.minZ) || (from.z > b.maxZ && to.z > b.maxZ)) continue;
    if (!dx || !dz) return false;
    const x0 = (b.minX - from.x) / dx, x1 = (b.maxX - from.x) / dx;
    const z0 = (b.minZ - from.z) / dz, z1 = (b.maxZ - from.z) / dz;
    if (Math.max(0, Math.min(x0, x1), Math.min(z0, z1)) <=
        Math.min(1, Math.max(x0, x1), Math.max(z0, z1))) return false;
  }
  return true;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const graphs = new Map<ServerMapId, ReturnType<typeof buildGraph>>();

function buildGraph(map: ServerMapId) {
  const walls = groundObstacles(map);
  const nodes: Point[] = [];
  for (const b of walls) {
    for (const x of [b.minX - 0.06, b.maxX + 0.06]) {
      for (const z of [b.minZ - 0.06, b.maxZ + 0.06]) {
        if (Math.abs(x) < 28 && Math.abs(z) < 28 && clear(walls, {x, z}, {x, z})) nodes.push({x, z});
      }
    }
  }
  const edges = nodes.map(a => nodes.flatMap((b, i) =>
    a !== b && clear(walls, a, b) ? [{ i, cost: distance(a, b) }] : []));
  return { nodes, edges, walls, source: getMapCollisionBoxes(map) };
}

function graphFor(map: ServerMapId) {
  let graph = graphs.get(map);
  if (!graph || graph.source !== getMapCollisionBoxes(map)) {
    graph = buildGraph(map);
    graphs.set(map, graph);
  }
  return graph;
}

// Search from the goal so the bot can follow the parent chain directly.
function route(graph: ReturnType<typeof buildGraph>, from: Point, goal: Point): Point[] {
  const { nodes, edges, walls } = graph;
  if (clear(walls, from, goal)) return [goal];
  const costs = nodes.map(n => clear(walls, goal, n) ? distance(goal, n) : Infinity);
  const parent = nodes.map(() => -1);
  const visited = new Set<number>();
  while (visited.size < nodes.length) {
    let best = Infinity, index = -1;
    for (let i = 0; i < nodes.length; i++) {
      if (visited.has(i) || costs[i] >= best) continue;
      const estimate = costs[i] + distance(nodes[i], from);
      if (estimate < best) { best = estimate; index = i; }
    }
    if (index === -1) return [];
    if (clear(walls, from, nodes[index])) {
      const steps: Point[] = [];
      for (let i = index; i !== -1; i = parent[i]) steps.push(nodes[i]);
      return [...steps, goal];
    }
    visited.add(index);
    for (const edge of edges[index]) {
      const next = costs[index] + edge.cost;
      if (next < costs[edge.i]) {
        costs[edge.i] = next;
        parent[edge.i] = index;
      }
    }
  }
  return [];
}

export function navigate(map: ServerMapId, bot: Point & { rotY: number },
  brain: { route?: Route }, goal: Point, stride: number) {
  const graph = graphFor(map);
  if (!brain.route || distance(brain.route.goal, goal) > 0.01 ||
      (brain.route.steps.length && !clear(graph.walls, bot, brain.route.steps[0]))) {
    brain.route = { goal, steps: route(graph, bot, goal) };
  }
  const next = brain.route.steps[0];
  if (!next) return;
  const dist = distance(bot, next);
  bot.rotY = Math.atan2(next.x - bot.x, next.z - bot.z);
  if (dist <= stride) {
    bot.x = next.x;
    bot.z = next.z;
    brain.route.steps.shift();
  } else {
    bot.x += (next.x - bot.x) * stride / dist;
    bot.z += (next.z - bot.z) * stride / dist;
  }
}

export function strafe(map: ServerMapId, bot: Point, x: number, z: number) {
  if (clear(graphFor(map).walls, bot, {x, z})) {
    bot.x = x;
    bot.z = z;
  }
}
