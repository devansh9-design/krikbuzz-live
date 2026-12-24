// Shows where the time goes between a ball being due and the network taking it.

/** In the order they happen. Each one is the time since the step before it. */
const STEPS = ['connect', 'begin', 'lock', 'write', 'commit', 'broadcast', 'flush'] as const;

export type Step = (typeof STEPS)[number];
export type Mark = (step: Step) => void;

export interface BallTiming {
  seq: number;
  /** Live clients the ball was sent to. */
  clients: number;
  /** Milliseconds between the ball being due and the server starting on it. */
  late: number;
  steps: Partial<Record<Step, number>>;
}

export function stopwatch() {
  const steps: BallTiming['steps'] = {};
  let previous = performance.now();
  const mark: Mark = (step) => {
    const now = performance.now();
    steps[step] = now - previous;
    previous = now;
  };
  return { steps, mark };
}

/** One line of whole milliseconds. */
export function timingLine({ seq, clients, late, steps }: BallTiming): string {
  const times = STEPS.map((step) => `${step}=${Math.round(steps[step] ?? 0)}`);
  return `timing seq=${seq} clients=${clients} late=${Math.round(late)} ${times.join(' ')}`;
}
