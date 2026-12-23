/**
 * Settlement kernel, ported from wwolf-timesaver. Effects are collected first
 * and resolved in order. A card can be hit by several of them but dies once,
 * with every cause kept, and nobody's lower card wakes up before the window
 * closes. Reaching a victory condition pauses the window; it never ends a game.
 */

export type EffectType = 'wolf-attack' | 'poison';
export type DeathCause = EffectType;
export type Winner = 'good' | 'wolf';
export type Outcome = Winner | 'draw' | 'third-party';

export interface Effect {
  type: EffectType;
  targetKeys: readonly string[];
  /** An antidote was used on this attack. */
  isPrevented: boolean;
  status: 'queued' | 'resolved' | 'prevented';
}

export interface PendingDeath {
  key: string;
  causes: readonly DeathCause[];
}

export interface VictoryCandidate {
  winner: Winner | 'draw';
  /** The effect that decided it. */
  effectIndex: number;
}

export interface SettlementWindow {
  phase: 'night' | 'day';
  status: 'candidate' | 'ready';
  effects: readonly Effect[];
  /** In the order in which the cards died. */
  deaths: readonly PendingDeath[];
  candidate: VictoryCandidate | null;
}

export type VictoryDetector = (
  dyingBefore: readonly string[],
  dyingAfter: readonly string[],
) => Winner | 'draw' | null;

function resolve(
  window: SettlementWindow,
  detect: VictoryDetector,
): SettlementWindow {
  const effects = window.effects.map((effect) => ({ ...effect }));
  const deaths = window.deaths.map((death) => ({ ...death }));

  for (const [effectIndex, effect] of effects.entries()) {
    if (effect.status !== 'queued') continue;
    if (effect.isPrevented) {
      effect.status = 'prevented';
      continue;
    }

    effect.status = 'resolved';
    const before = deaths.map((death) => death.key);
    for (const key of effect.targetKeys) {
      const existing = deaths.find((death) => death.key === key);
      if (!existing) deaths.push({ key, causes: [effect.type] });
      else if (!existing.causes.includes(effect.type)) {
        existing.causes = [...existing.causes, effect.type];
      }
    }

    const after = deaths.map((death) => death.key);
    const winner = after.length > before.length ? detect(before, after) : null;
    if (winner) {
      return {
        ...window,
        status: 'candidate',
        effects,
        deaths,
        candidate: { winner, effectIndex },
      };
    }
  }

  return { ...window, status: 'ready', effects, deaths, candidate: null };
}

export function openSettlement(
  phase: SettlementWindow['phase'],
  effects: readonly Omit<Effect, 'status'>[],
  detect: VictoryDetector,
): SettlementWindow {
  return resolve(
    {
      phase,
      status: 'ready',
      effects: effects.map((effect) => ({ ...effect, status: 'queued' })),
      deaths: [],
      candidate: null,
    },
    detect,
  );
}

/** The host chose to play on; the remaining effects still take place. */
export function continueSettlement(
  window: SettlementWindow,
  detect: VictoryDetector,
): SettlementWindow {
  return window.status === 'candidate' ? resolve(window, detect) : window;
}
