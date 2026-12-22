export type Definition = {
  label?: string;
  color?: string;
  unit?: string;
  group?: string;
  kind?: "continuous" | "discrete";
};
export type Pose = {
  position: [number, number, number];
  orientation: [number, number, number, number];
  scale: [number, number, number];
};
export type SceneEntity = {
  id: string;
  label?: string;
  shape?: string;
  size: [number, number, number];
  color?: string;
  asset?: string;
  velocity_signals?: [string, string, string];
};
export type Frame = {
  t_ns: number;
  step_index: number;
  entities: Record<string, Pose>;
  rewards: Record<string, number | null> | null;
  total_reward: number | null;
  signals: Record<string, number>;
  actions: Record<string, number>;
  events: string[];
  task_outcome?: string | null;
  candidate_outcome?: string | null;
  candidate_events?: string[];
  coverage?: number;
  known_sum?: number;
  terminated: boolean;
  truncated: boolean;
};
export type Summary = {
  episode_id: string;
  env_id: number;
  steps: number;
  duration_s: number;
  return: number | null;
  complete: boolean;
  reason: string;
  path: string;
};
export type Run = {
  id: string;
  label: string;
  metadata: Record<string, unknown>;
  episodes: Summary[];
};
export type ProfileOption = {
  id: string;
  label: string;
  mode: string;
  ready?: boolean;
};
export type Episode = {
  analysis?: {
    profile: {
      id: string;
      label?: string;
      mode: string;
      display?: { visible_terms?: string[]; trajectory_color?: string };
      provenance?: Record<string, unknown>;
    };
    capabilities: Record<string, { available: boolean; missing: string[] }>;
    identity: Record<string, unknown>;
  };
  header: {
    label: string;
    episode_id: string;
    scene: { entities: SceneEntity[] };
    rewards: Record<string, Definition>;
    signal_definitions: Record<string, Definition>;
    run_metadata: Record<string, unknown>;
    metadata: Record<string, unknown>;
    config: Record<string, unknown>;
  };
  summary: Summary;
  frames: Frame[];
};

export function indexAt(frames: Frame[], seconds: number) {
  let lo = 0,
    hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid].t_ns / 1e9 <= seconds + 1e-9) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}
export function number(value: number | null | undefined, digits = 4) {
  if (value == null) return "—";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function series(
  episode: Episode,
  key: string,
  cumulative: boolean,
): (number | null)[] {
  let sum = 0;
  let missing = false;
  return episode.frames.map((f, i) => {
    const value =
      key === "total"
        ? f.total_reward
        : key.startsWith("signal:")
          ? f.signals[key.slice(7)]
          : key.startsWith("action:")
            ? f.actions[key.slice(7)]
            : f.rewards?.[key];
    if (value == null || (i === 0 && !key.startsWith("signal:"))) {
      if (i > 0 && value == null) missing = true;
      return null;
    }
    if (
      cumulative &&
      !key.startsWith("signal:") &&
      !key.startsWith("action:")
    ) {
      if (missing) return null;
      sum += value;
      return sum;
    }
    return value;
  });
}

// Align drawing by sample-and-hold without extending an episode's lifetime.
export function alignSeries(
  times: number[],
  values: (number | null)[],
  union: number[],
): (number | null)[] {
  let index = -1;
  return union.map((t) => {
    while (index + 1 < times.length && times[index + 1] <= t) index++;
    return index < 0 || t > times[times.length - 1] ? null : values[index];
  });
}

// Preserve extrema and missing-data boundaries; inspectors still use full data.
export function extremaIndices(
  values: (number | null)[][],
  length: number,
  budget = 2000,
): number[] {
  if (length <= budget) return Array.from({ length }, (_, i) => i);
  const selected = new Set<number>([0, length - 1]);
  for (const channel of values)
    for (let i = 1; i < length; i++) {
      if ((channel[i] == null) !== (channel[i - 1] == null)) {
        selected.add(i - 1);
        selected.add(i);
      }
    }
  const width = Math.ceil(length / (budget / (values.length * 2 + 2)));
  for (let start = 0; start < length; start += width) {
    const end = Math.min(length, start + width);
    selected.add(start);
    selected.add(end - 1);
    for (const channel of values) {
      let min = -1,
        max = -1;
      for (let i = start; i < end; i++)
        if (channel[i] != null) {
          if (min < 0 || channel[i]! < channel[min]!) min = i;
          if (max < 0 || channel[i]! > channel[max]!) max = i;
        }
      if (min >= 0) selected.add(min);
      if (max >= 0) selected.add(max);
    }
  }
  return [...selected].sort((a, b) => a - b);
}
