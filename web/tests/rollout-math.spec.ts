import { expect, test } from "@playwright/test";
import { analyze, contributionRow, defaultOptions } from "../src/rollout/math";
import type { Episode, Frame } from "../src/types";

function episode(rewards = [1, 2, 3], values = [1, 2, 4, 10], terminated = true): Episode {
  const frames: Frame[] = [0, ...rewards].map((r, i) => ({
    t_ns: i * 1e8,
    step_index: i - 1,
    entities: {},
    rewards: { main: r },
    total_reward: i === 0 ? null : r,
    rl: i > 0 ? { value: values[i - 1], next_value: values[i] } : undefined,
    signals: {},
    actions: {},
    events: [],
    terminated: i === rewards.length && terminated,
    truncated: i === rewards.length && !terminated,
  }));
  return {
    header: {
      metadata: { rollout: { gamma: 0.9, gae_lambda: 0.5, boundaries_known: true } },
      label: "sample",
      episode_id: "case",
      scene: { entities: [] },
      rewards: {},
      signal_definitions: {},
      run_metadata: {},
      config: {},
    },
    summary: {
      episode_id: "case",
      env_id: 1,
      steps: rewards.length,
      duration_s: rewards.length / 10,
      return: 0,
      complete: true,
      reason: "",
      path: "",
    },
    frames,
  };
}

test("hand-calculated TD, GAE, return, target and contributions", () => {
  const ep = episode();
  delete ep.frames.at(-1)!.rl!.next_value;
  const result = analyze(ep, defaultOptions(ep));
  const { columns: c } = result;
  for (const values of Object.values(c)) expect(values[0]).toBeNull();
  expect(c.bootstrapMask).toEqual([null, 1, 1, 0]);
  expect(c.traceMask).toEqual([null, 1, 1, 0]);
  for (const [i, d] of [1.8, 3.6, -1].entries()) expect(c.delta[i + 1]).toBeCloseTo(d, 12);
  for (const [i, a] of [3.2175, 3.15, -1].entries()) {
    expect(c.gae[i + 1]).toBeCloseTo(a, 12);
    expect(c.target[i + 1]).toBeCloseTo(a + c.value[i + 1]!, 12);
    const row = contributionRow(result, i, 100);
    expect(row.length).toBe(3 - i);
    expect(row.reduce<number>((s, x) => s + x!, 0)).toBeCloseTo(a, 12);
    expect(contributionRow(result, i, 1, 1)).toEqual(row.slice(1, 2));
  }
  expect(c.discounted[1]).toBeCloseTo(5.23);
  expect(c.bootstrapped).toEqual(c.discounted);
});

test("selection is inclusive, with independent tail bootstrap and original context", () => {
  const ep = episode();
  const opts = { ...defaultOptions(ep), end: 1 };
  const w = analyze(ep, opts).columns;
  expect(w.delta[2]).toBeCloseTo(3.6);
  expect(w.gae[1]).toBeCloseTo(3.42);
  expect(w.discounted[1]).toBeCloseTo(2.8);
  expect(w.bootstrapped[1]).toBeCloseTo(6.04);
  expect(w.gae[3]).toBeNull();
  const o = analyze(ep, { ...opts, mode: "original", lambda: 0, gamma: 0, bootstrap: false }).columns;
  expect(o.gae[1]).toBeCloseTo(3.2175);
  expect(o.gae[3]).toBeNull();
  const single = analyze(ep, { ...opts, start: 1, bootstrap: false }).columns;
  expect(single.gae).toEqual([null, null, 0, null]);
  expect(single.bootstrapped).toEqual(single.discounted);
  expect(() => analyze(ep, { ...opts, end: -1 })).toThrow(RangeError);
  expect(() => analyze(ep, { ...opts, end: 3 })).toThrow(RangeError);
});

test("truncated tail bootstraps its own next value, never the reset observation", () => {
  const ep = episode(undefined, undefined, false);
  const opts = defaultOptions(ep);
  expect(analyze(ep, opts).columns.gae[3]).toBeCloseTo(8);
  expect(analyze(ep, opts).columns.bootstrapped[1]).toBeCloseTo(12.52);
  delete ep.frames[3].rl!.next_value;
  const c = analyze(ep, opts).columns;
  expect(c.gae).toEqual([null, null, null, null]);
  expect(c.discounted[1]).toBeCloseTo(5.23);
  expect(c.bootstrapped[1]).toBeNull();
  expect(analyze(ep, { ...opts, lambda: 0 }).columns.gae[2]).toBeCloseTo(3.6);
  expect(analyze(ep, { ...opts, gamma: 0 }).columns.gae[3]).toBe(-1);
  ep.frames[2].truncated = true;
  delete ep.frames[2].rl!.next_value;
  expect(analyze(ep, opts).columns.nextValue[2]).toBeNull();
});

test("explicit masks override defaults and stop propagation across a cut", () => {
  const ep = episode();
  ep.frames[2].rl!.trace_mask = 0;
  ep.frames[3].rl!.bootstrap_mask = 1;
  const result = analyze(ep, defaultOptions(ep));
  expect(result.columns.delta[3]).toBeCloseTo(8);
  expect(result.columns.gae[1]).toBeCloseTo(3.42);
  expect(result.columns.discounted[1]).toBeCloseTo(2.8);
  expect(result.columns.bootstrapped[1]).toBeCloseTo(6.04);
  expect(contributionRow(result, 0, 3)[2]).toBe(0);
  expect(contributionRow(result, 0, 1, 2)).toEqual([0]);
  delete ep.frames[2].rl!.next_value;
  expect(analyze(ep, defaultOptions(ep)).columns.delta[2]).toBeNull();
});

test("full-rollout training replay matches independent forward expansion", () => {
  const n = 97;
  const r = Array.from({ length: n }, (_, i) => Math.sin(i * 0.23) * 2 - 0.3);
  const v = Array.from({ length: n + 1 }, (_, i) => Math.cos(i * 0.16) * 3);
  const ep = episode(r, v, false);
  const gamma = 0.986,
    lambda = 0.912;
  ep.header.metadata.rollout = { gamma, gae_lambda: lambda, boundaries_known: false };
  for (let i = 1; i <= n; i++) {
    ep.frames[i].rl!.bootstrap_mask = i % 11 === 0 ? 0 : 1;
    ep.frames[i].rl!.trace_mask = i % 11 === 0 || i % 7 === 0 || i === n ? 0 : 1;
  }
  const full = analyze(ep, { ...defaultOptions(ep), mode: "original" });
  expect(full.canUseOriginal).toBe(true);
  for (let i = 0; i < n; i++) {
    let reference = 0;
    for (let j = i; j < n; j++) {
      const m = ep.frames[j + 1].rl!;
      reference += (gamma * lambda) ** (j - i) * (r[j] + gamma * m.bootstrap_mask! * v[j + 1] - v[j]);
      if (!m.trace_mask) break;
    }
    expect(full.columns.gae[i + 1]).toBeCloseTo(reference, 11);
  }
});

test("unrecorded boundaries, missing reward or critic stay unavailable", () => {
  const ep = episode();
  ep.header.metadata.rollout = { boundaries_known: false };
  const opts = defaultOptions(ep);
  const old = analyze(ep, opts);
  expect(old.canUseOriginal).toBe(false);
  expect(old.columns.gae[1]).toBeNull();
  expect(old.columns.delta[1]).toBeNull();
  expect(old.columns.discounted[1]).toBeCloseTo(1 + 0.99 * 2 + 0.99 ** 2 * 3);
  delete ep.header.metadata.rollout;
  expect(analyze(ep, opts).columns.bootstrapped[1]).toBeNull();
  ep.header.metadata.rollout = { boundaries_known: true };
  ep.frames[2].total_reward = null;
  expect(analyze(ep, opts).columns.discounted[1]).toBeNull();
  expect(analyze(ep, opts).columns.gae[1]).toBeNull();
  delete ep.frames[1].rl;
  expect(analyze(ep, opts).columns.value[1]).toBeNull();
});

test("recorded GAE is a reference, never substituted for a candidate", () => {
  const ep = episode();
  for (let i = 1; i < ep.frames.length; i++) ep.frames[i].rl!.advantage = 40 + i;
  const opts = { ...defaultOptions(ep), mode: "original" as const };
  const raw = analyze(ep, opts);
  expect(raw.usesRecorded).toBe(true);
  expect(raw.columns.gae[1]).toBe(41);
  expect(analyze(ep, { ...opts, mode: "window" }).columns.gae[1]).toBeCloseTo(3.2175);
  ep.analysis = { profile: { id: "tuned", mode: "weight" }, capabilities: {}, identity: {} };
  ep.frames[1].original_total_reward = 1;
  ep.frames[1].total_reward = 2;
  const candidate = analyze(ep, opts);
  expect(candidate.usesRecorded).toBe(false);
  expect(candidate.columns.gae[1]).toBeCloseTo(4.2175);
  expect(candidate.columns.recordedAdvantage[1]).toBe(41);
  expect(candidate.columns.recordedReward[1]).toBe(1);
});

test("stored training values stand alone and partial records never override a recurrence", () => {
  const ep = episode();
  const opts = { ...defaultOptions(ep), mode: "original" as const };
  ep.frames[1].rl!.advantage = 32;
  expect(analyze(ep, opts).columns.gae[1]).toBeCloseTo(3.2175);
  delete ep.header.metadata.rollout;
  for (let i = 1; i < ep.frames.length; i++) ep.frames[i].rl = { advantage: 10 * i };
  const raw = analyze(ep, opts);
  expect(raw.usesRecorded).toBe(true);
  expect(raw.columns.gae).toEqual([null, 10, 20, 30]);
  expect(raw.columns.target).toEqual([null, null, null, null]);
  expect(raw.columns.delta).toEqual([null, null, null, null]);
});

test("head discounts, weights, normalization order, recorded training fusion", () => {
  const ep = episode([1, 2], [0, 0, 0]);
  ep.header.metadata.rollout!.heads = {
    a: { reward_terms: ["main"], weight: 2, gamma: 0.75, gae_lambda: 1 },
    b: { reward_terms: ["cost"], weight: 0.5, gamma: 0 },
  };
  for (let i = 1; i <= 2; i++) {
    ep.frames[i].rewards!.cost = i === 1 ? -3 : -1;
    ep.frames[i].rl!.heads = { a: { value: 0, next_value: 0 }, b: { value: 0, next_value: 0 } };
    ep.frames[i].rl!.advantage = 8;
  }
  const opts = defaultOptions(ep);
  const fused = analyze(ep, opts);
  expect(fused.columns.gae).toEqual([null, 3.5, 3.5]);
  expect(fused.columns.recordedAdvantage[1]).toBe(8);
  expect(fused.columns.target[1]).toBe(3.5);
  expect(contributionRow(fused, 0, 2)).toEqual([0.5, 3]);
  expect(analyze(ep, { ...opts, head: "a" }).columns.gae[1]).toBe(2.5);
  expect(analyze(ep, { ...opts, normalization: "before_fusion" }).columns.normalized[1]).toBeCloseTo(
    1.5,
    6,
  );
  expect(analyze(ep, { ...opts, normalization: "after_fusion" }).columns.normalized[1]).toBe(0);
  expect(analyze(ep, { ...opts, start: 1, normalization: "before_fusion" }).columns.normalized[2]).toBe(
    0,
  );
  delete ep.frames[2].rewards!.cost;
  expect(analyze(ep, opts).columns.gae[2]).toBeNull();
  expect(analyze(ep, { ...opts, normalization: "before_fusion" }).columns.normalized[1]).toBeNull();
  expect(() => analyze(ep, { ...opts, head: "unknown" })).toThrow(RangeError);
});
