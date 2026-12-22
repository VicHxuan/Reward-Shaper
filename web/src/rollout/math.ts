import type { Episode, Frame, RolloutConfig } from "../types";

export type Sample = number | null;
export type Columns = Record<string, Sample[]>;
export type Normalization = NonNullable<RolloutConfig["normalization"]>;
export type Mode = "window" | "original";
type Head = NonNullable<RolloutConfig["heads"]>[string];
export type Options = {
  start: number;
  end: number;
  mode: Mode;
  bootstrap: boolean;
  // Undefined keeps each critic's recorded setting, including separate discounts.
  gamma?: number;
  lambda?: number;
  reference?: Record<string, Pick<Head, "gamma" | "gae_lambda" | "weight">>;
  head: string;
  normalization?: Normalization;
};

export const labels: Record<string, string> = {
  reward: "Reward",
  recordedReward: "记录的奖励",
  discounted: "折扣回报",
  bootstrapped: "含尾值的回报",
  value: "Value",
  nextValue: "Next value",
  delta: "TD error",
  gae: "GAE",
  target: "Value target",
  normalized: "归一化优势",
  recordedAdvantage: "记录的优势",
  logProb: "Log probability",
  entropy: "Entropy",
  bootstrapMask: "Bootstrap mask",
  traceMask: "Trace mask",
};

export function descriptor(episode?: Episode | null): RolloutConfig {
  return episode?.header.metadata.rollout ?? {};
}

export function defaultOptions(episode?: Episode | null): Options {
  return {
    start: 0,
    end: Math.max(0, (episode?.frames.length ?? 1) - 2),
    mode: "window",
    bootstrap: true,
    head: "",
  };
}

const finite = (v: unknown): Sample => (typeof v === "number" && Number.isFinite(v) ? v : null);
const parameter = (v: unknown): Sample => (typeof v === "number" && v >= 0 && v <= 1 ? v : null);

// Null means genuinely unavailable. A zero coefficient removes the dependency,
// e.g. terminal transitions never need a successor value.
function plus(a: Sample, factor: Sample, b: Sample): Sample {
  if (a == null || factor == null) return null;
  if (factor === 0) return a;
  return b == null ? null : finite(a + factor * b);
}

function sum(values: Sample[]): Sample {
  let total = 0;
  for (const v of values) {
    if (v == null) return null;
    total += v;
  }
  return finite(total);
}

function reward(frame: Frame, head?: Head, recorded = false): Sample {
  if (!head) return finite(recorded ? frame.original_total_reward : frame.total_reward);
  if (!head.reward_terms?.length) return null;
  const terms = recorded ? frame.original_rewards : frame.rewards;
  return sum(head.reward_terms.map((k) => finite(terms?.[k])));
}

function normalized(values: Sample[], lo: number, hi: number): Sample[] {
  const result = Array<Sample>(values.length).fill(null);
  let mean = 0,
    m2 = 0;
  for (let i = lo; i <= hi; i++) {
    const v = values[i];
    if (v == null) return result;
    const delta = v - mean;
    mean += delta / (i - lo + 1);
    m2 += delta * (v - mean);
  }
  const std = Math.sqrt(Math.max(0, m2 / (hi - lo + 1)));
  for (let i = lo; i <= hi; i++) result[i] = finite((values[i]! - mean) / (std + 1e-8));
  return result;
}

type HeadAnalysis = {
  id: string;
  gamma: Sample;
  lambda: Sample;
  weight: number;
  columns: Columns;
};

function oneHead(
  episode: Episode,
  options: Options,
  useStored: boolean,
  id: string,
  head?: Head,
): HeadAnalysis {
  const config = descriptor(episode);
  const original = options.mode === "original";
  const gamma = parameter(
    original
      ? (head?.gamma ?? config.gamma)
      : (options.gamma ?? options.reference?.[id]?.gamma ?? head?.gamma ?? config.gamma ?? 0.99),
  );
  const lambda = parameter(
    original
      ? (head?.gae_lambda ?? config.gae_lambda)
      : (options.lambda ??
          options.reference?.[id]?.gae_lambda ??
          head?.gae_lambda ??
          config.gae_lambda ??
          0.95),
  );
  const frames = episode.frames;
  const columns: Columns = Object.fromEntries(
    Object.keys(labels).map((key) => [key, Array<Sample>(frames.length).fill(null)]),
  );
  // Transition t is stored at endpoint frame t+1. No value on frame zero
  // represents a transition; do not draw, normalize, or export that row.
  const first = original ? 1 : options.start + 1;
  const last = original ? frames.length - 1 : options.end + 1;
  const get = (frame?: Frame) => (id ? frame?.rl?.heads?.[id] : frame?.rl);
  for (let i = last; i >= first; i--) {
    const frame = frames[i],
      rl = frame.rl,
      samples = get(frame);
    const boundary = frame.terminated || frame.truncated || i === last;
    const known = !!config.boundaries_known || (rl?.bootstrap_mask != null && rl?.trace_mask != null);
    const b =
      known && !original && !options.bootstrap && i === last
        ? 0
        : (rl?.bootstrap_mask ?? (known ? (frame.terminated ? 0 : 1) : null));
    const c = known && boundary ? 0 : (rl?.trace_mask ?? (known ? 1 : null));
    const r = reward(frame, head);
    const v = finite(samples?.value);
    // Never infer terminal next_value from an autoreset or another rollout.
    const next =
      finite(samples?.next_value) ??
      (i + 1 < frames.length && !frame.terminated && !frame.truncated && known && rl?.trace_mask !== 0
        ? finite(get(frames[i + 1])?.value)
        : null);
    const recorded = finite(samples?.advantage);
    const stop = boundary || c === 0;
    const deltaBase = plus(r, b === 0 ? 0 : b === 1 ? gamma : null, next);
    const delta = deltaBase == null || v == null ? null : finite(deltaBase - v);
    const trace =
      c === 0 || gamma === 0 || lambda === 0
        ? 0
        : c == null || gamma == null || lambda == null
          ? null
          : gamma * lambda;
    const gae = useStored ? recorded : known ? plus(delta, trace, columns.gae[i + 1] ?? null) : null;
    const plain = plus(r, stop ? 0 : gamma, columns.discounted[i + 1] ?? null);
    columns.reward[i] = r;
    if (episode.analysis) columns.recordedReward[i] = reward(frame, head, true);
    columns.value[i] = v;
    columns.nextValue[i] = next;
    columns.bootstrapMask[i] = b;
    columns.traceMask[i] = c;
    columns.discounted[i] = plain;
    columns.bootstrapped[i] = !known
      ? null
      : stop
        ? deltaBase
        : plus(r, b === 0 ? 0 : gamma, columns.bootstrapped[i + 1] ?? null);
    columns.delta[i] = known ? delta : null;
    columns.gae[i] = gae;
    columns.target[i] = plus(v, 1, gae);
    columns.recordedAdvantage[i] = recorded;
    columns.logProb[i] = finite(rl?.log_prob);
    columns.entropy[i] = finite(rl?.entropy);
  }
  // In original mode the recurrence above ran over the full capture. Crop only
  // after it has consumed all future credits, never when computing the tail.
  if (original)
    for (const values of Object.values(columns)) {
      values.fill(null, 1, options.start + 1);
      values.fill(null, options.end + 2);
    }
  const weight = options.head ? 1 : (options.reference?.[id]?.weight ?? head?.weight ?? 1);
  return { id, gamma, lambda, weight, columns };
}

export type Analysis = {
  columns: Columns;
  heads: HeadAnalysis[];
  normalization: Normalization;
  canUseOriginal: boolean;
  hasBoundary: boolean;
  usesRecorded: boolean;
  bounds: [number, number];
  mode: Mode;
};

export function analyze(episode: Episode, options: Options): Analysis {
  const { start, end } = options;
  const config = descriptor(episode);
  const n = episode.frames.length - 1;
  if (![start, end].every(Number.isSafeInteger) || start < 0 || end < start || end >= n)
    throw new RangeError("Rollout selection must lie inside the trajectory");
  const allHeads = Object.entries(config.heads ?? {});
  const specs: [string, Head | undefined][] = options.head
    ? allHeads.filter(([id]) => id === options.head)
    : allHeads.length
      ? allHeads
      : [["", undefined]];
  if (!specs.length) throw new RangeError("Unknown value head");
  const hasBoundary =
    !!config.boundaries_known ||
    episode.frames.slice(1).every(({ rl }) => rl?.bootstrap_mask != null && rl.trace_mask != null);
  const hasStored =
    !episode.analysis &&
    episode.frames
      .slice(1)
      .every((f) => specs.every(([id]) => finite((id ? f.rl?.heads?.[id] : f.rl)?.advantage) != null));
  const canUseOriginal =
    hasStored ||
    (hasBoundary &&
      specs.every(
        ([, h]) =>
          parameter(h?.gamma ?? config.gamma) != null &&
          parameter(h?.gae_lambda ?? config.gae_lambda) != null,
      ) &&
      episode.frames
        .slice(1)
        .some((f) => specs.some(([id]) => finite((id ? f.rl?.heads?.[id] : f.rl)?.value) != null)));
  const usesRecorded = options.mode === "original" && hasStored;
  const heads = specs.map(([id, spec]) => oneHead(episode, options, usesRecorded, id, spec));
  const fused = !options.head && allHeads.length > 0;
  const normalization = options.normalization ?? config.normalization ?? "none";
  const columns = { ...heads[0].columns };
  const lo = start + 1,
    hi = end + 1;
  const combine = (values: Sample[][]) => {
    const result = Array<Sample>(episode.frames.length).fill(null);
    for (let i = lo; i <= hi; i++)
      result[i] = sum(values.map((series, h) => plus(0, heads[h].weight, series[i])));
    return result;
  };
  if (fused) {
    for (const k of [
      "reward",
      "recordedReward",
      "discounted",
      "bootstrapped",
      "value",
      "nextValue",
      "delta",
      "gae",
      "target",
    ])
      columns[k] = combine(heads.map((h) => h.columns[k]));
    // The recorded training fusion can use external batch normalization.
    // Do not reconstruct it from one episode or add it to raw V.
    columns.recordedAdvantage = episode.frames.map((f, i) =>
      i < lo || i > hi ? null : finite(f.rl?.advantage),
    );
  }
  if (normalization === "before_fusion" && fused)
    columns.normalized = combine(heads.map((h) => normalized(h.columns.gae, lo, hi)));
  else if (normalization !== "none") columns.normalized = normalized(columns.gae, lo, hi);
  return {
    columns,
    heads,
    normalization,
    canUseOriginal,
    hasBoundary,
    usesRecorded,
    bounds: [start, end],
    mode: options.mode,
  };
}

// Return only the requested area of the credit map, never a dense T × T
// matrix. Each source cell uses the head's own discount and trace boundary.
export function contributionRow(analysis: Analysis, step: number, count: number, skip = 0): Sample[] {
  const [start, end] = analysis.bounds;
  if (step < start || step + skip > end || count < 1 || skip < 0) return [];
  const width = Math.min(count, end - step - skip + 1);
  const factors: Sample[] = analysis.heads.map(({ columns, gamma, lambda }) => {
    if (!skip) return 1;
    if (gamma === 0 || lambda === 0) return 0;
    for (let k = step; k < step + skip; k++) {
      if (columns.traceMask[k + 1] === 0) return 0;
      if (columns.traceMask[k + 1] == null) return null;
    }
    return gamma == null || lambda == null ? null : (gamma * lambda) ** skip;
  });
  return Array.from({ length: width }, (_, offset) => {
    const i = step + skip + offset + 1;
    return sum(
      analysis.heads.map((head, j) => {
        const { gamma, lambda, columns } = head;
        const factor = factors[j];
        const value = plus(0, factor, columns.delta[i]);
        factors[j] =
          factor === 0 || columns.traceMask[i] === 0 || gamma === 0 || lambda === 0
            ? 0
            : gamma == null || lambda == null || factor == null || columns.traceMask[i] == null
              ? null
              : factor * gamma * lambda;
        return plus(0, head.weight, value);
      }),
    );
  });
}
