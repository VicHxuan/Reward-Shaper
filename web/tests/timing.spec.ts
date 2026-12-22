import { test, expect } from "@playwright/test";
import {
  alignSeries,
  indexAt,
  extremaIndices,
  series,
  type Frame,
  type Episode,
} from "../src/types";

test("different sample clocks align without fabricated zero tails", () => {
  expect(
    alignSeries(
      [0, 0.02, 0.04],
      [null, 5, 7],
      [0, 0.01, 0.02, 0.03, 0.04, 0.05],
    ),
  ).toEqual([null, null, 5, 5, 7, null]);
  expect(
    alignSeries([0, 0.03, 0.06], [1, null, 2], [0, 0.02, 0.03, 0.04, 0.06]),
  ).toEqual([1, 1, null, null, 2]);
});

test("seek is causal on irregular timestamps, initial reward stays absent", () => {
  const frames = [0, 20, 41, 60].map(
    (t, i) =>
      ({
        t_ns: t * 1e6,
        step_index: i - 1,
        total_reward: i === 0 ? null : i,
        rewards: i === 0 ? null : { a: i },
      }) as Frame,
  );
  expect(indexAt(frames, 0.04)).toBe(1);
  expect(indexAt(frames, 0.041)).toBe(2);
  expect(indexAt(frames, 10)).toBe(3);
  expect(indexAt(frames, -1)).toBe(0);
  expect(series({ frames } as Episode, "total", true)).toEqual([null, 1, 3, 6]);
});

test("plot reduction preserves one-step extrema and missing intervals", () => {
  const values: (number | null)[] = Array(10000).fill(0);
  values[2391] = 100;
  values[9001] = -50;
  values[3333] = null;
  const indices = extremaIndices([values], values.length, 1000);
  expect(indices).toContain(2391);
  expect(indices).toContain(9001);
  expect(indices).toContain(3332);
  expect(indices).toContain(3333);
  expect(indices).toContain(3334);
  expect(indices.length).toBeLessThan(1500);
});
