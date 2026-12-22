/**
 * BUG-008 baseline: headless World.step() cost micro-benchmark.
 *
 * Usage: npx tsx scripts/qa/bug008-world-bench.ts
 * Fixed seed, real STARTER_MAP (PvE camps/sanctums active), N players casting
 * continuously, warmup 60 ticks, then 600 measured ticks.
 */
import {
  INPUT_HELD,
  INPUT_PRESSED,
  SIM_DT_SEC,
  STARTER_MAP,
  type InputFrame,
  type LmbSpellId,
  type Vec2,
} from '@spellrune/shared';
import { World } from '../../packages/server/src/sim/World.ts';

const WARMUP_TICKS = 60;
const MEASURED_TICKS = 600;
const SEEDS = [0x51c0ffee, 0x12345678, 0x0badf00d];
const SPELLS: LmbSpellId[] = ['arcane-bolt', 'flame-wave', 'star-dust', 'cinder-bomb'];

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[idx]!;
}

function summarize(values: number[]): Record<string, number> {
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    n: sorted.length,
    mean: Number((sum / sorted.length).toFixed(4)),
    p50: Number(quantile(sorted, 0.5).toFixed(4)),
    p95: Number(quantile(sorted, 0.95).toFixed(4)),
    p99: Number(quantile(sorted, 0.99).toFixed(4)),
    max: Number(sorted[sorted.length - 1]!.toFixed(4)),
  };
}

function anchorPositions(): Vec2[] {
  const anchors: Vec2[] = [];
  for (const camp of STARTER_MAP.camps) {
    const spawn = camp.mobSpawns[0];
    if (spawn !== undefined) anchors.push({ x: spawn.x, y: spawn.y });
  }
  for (const sanctum of STARTER_MAP.sanctums) {
    anchors.push({ x: sanctum.center.x, y: sanctum.center.y });
  }
  if (anchors.length === 0) {
    anchors.push({ x: 0, y: 0 });
  }
  return anchors;
}

function runScenario(playerCount: number) {
  const perSeed = [];
  const pooled: number[] = [];
  for (const seed of SEEDS) {
    const world = new World({ seed });
    const anchors = anchorPositions();
    const playerIds: number[] = [];
    for (let i = 0; i < playerCount; i += 1) {
      const anchor = anchors[i % anchors.length]!;
      // Deterministic spread around the anchor so players are near PvE targets.
      const offset = (i / anchors.length) * Math.PI * 2;
      const spawn = {
        x: anchor.x + Math.cos(offset) * 60,
        y: anchor.y + Math.sin(offset) * 60,
      };
      const player = world.addPlayer(`p${i}`, spawn);
      world.setLmbSpell(player.id, SPELLS[i % SPELLS.length]!);
      world.setRmbSpell(player.id, 'counter');
      playerIds.push(player.id);
    }

    const seqs = new Map<number, number>();
    let maxProjectiles = 0;
    let maxMobs = 0;
    let maxMobProjectiles = 0;
    let maxPuddles = 0;
    let _castsInput = 0;

    const tickOnce = (record: boolean): number => {
      // Drive inputs: hold LMB, aim at nearest living mob (or map centre).
      const mobs = [...world.mobs.values()].filter((m) => m.alive);
      for (const id of playerIds) {
        const player = world.players.get(id);
        if (player === undefined) continue;
        if (!player.alive) {
          const revived = world.revivePlayer(id);
          if (!revived) {
            player.alive = true;
            player.spawned = true;
            player.hp = player.maxHp;
            player.stamina = player.maxStamina;
            player.overloaded = false;
            player.respawnAt = null;
          }
        }
        let target: Vec2 = { x: 0, y: 0 };
        let best = Number.POSITIVE_INFINITY;
        for (const mob of mobs) {
          const d = (mob.x - player.x) ** 2 + (mob.y - player.y) ** 2;
          if (d < best) {
            best = d;
            target = { x: mob.x, y: mob.y };
          }
        }
        const seq = seqs.get(id) ?? 0;
        seqs.set(id, seq + 1);
        const frame: InputFrame = {
          seq,
          heldMask: INPUT_HELD.LMB,
          pressedMask: INPUT_PRESSED.LMB,
          moveX: 0,
          moveY: 0,
          aimX: target.x,
          aimY: target.y,
          swapSlot: null,
        };
        world.enqueueInput(id, frame);
        _castsInput += 1;
      }

      const t0 = process.hrtime.bigint();
      world.step(SIM_DT_SEC);
      const t1 = process.hrtime.bigint();
      if (record) {
        maxProjectiles = Math.max(maxProjectiles, world.projectiles.size);
        maxMobs = Math.max(maxMobs, world.mobs.size);
        maxMobProjectiles = Math.max(maxMobProjectiles, world.mobProjectiles.size);
        maxPuddles = Math.max(maxPuddles, world.puddles.size);
      }
      return Number(t1 - t0) / 1e6;
    };

    for (let i = 0; i < WARMUP_TICKS; i += 1) tickOnce(false);
    const samples: number[] = [];
    for (let i = 0; i < MEASURED_TICKS; i += 1) samples.push(tickOnce(true));
    pooled.push(...samples);

    perSeed.push({
      seed,
      stepMs: summarize(samples),
      maxProjectiles,
      maxMobs,
      maxMobProjectiles,
      maxPuddles,
      alivePlayers: [...world.players.values()].filter((p) => p.alive).length,
      totalTicks: world.tick,
    });
  }
  return {
    players: playerCount,
    ticksMeasuredPerSeed: MEASURED_TICKS,
    seeds: perSeed,
    pooledAllSeeds: summarize(pooled),
    budgetMsPerTick: Number((SIM_DT_SEC * 1000).toFixed(2)),
  };
}

const results = {
  note: 'World.step only (no Colyseus syncState / serialization); fixed seed x3, 600 measured ticks each after 60 warmup ticks; players hold LMB and aim at nearest alive mob; dead players revived.',
  scenario2: runScenario(2),
  scenario8: runScenario(8),
};
console.log(JSON.stringify(results, null, 2));
