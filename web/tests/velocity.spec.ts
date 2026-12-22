import { test, expect } from "@playwright/test";
import { terminalVelocity } from "../src/velocity";
import type { Episode, SceneEntity } from "../src/types";
const entity: SceneEntity = {
  id: "vehicle",
  size: [1, 1, 1],
  velocity_signals: ["velocity_x", "velocity_y", "velocity_z"],
};
function episode(signals: Record<string, number> = {}, single = false) {
  const frames = [
    { t_ns: 0, signals: {}, entities: { vehicle: { position: [0, 0, 0] } } },
    {
      t_ns: 500_000_000,
      signals,
      entities: { vehicle: { position: [1, 2, 0] } },
    },
  ];
  return { frames: single ? [frames[1]] : frames } as unknown as Episode;
}
test("terminal vectors use world velocity, preserve zero and mark fallbacks", () => {
  const v = terminalVelocity(
    episode({ velocity_x: 3, velocity_y: 4, velocity_z: 0 }),
    entity,
  );
  expect(v.speed).toBe(5);
  expect(v.direction).toEqual([0.6, 0.8, 0]);
  expect(v.source).toBe("recorded");
  const zero = terminalVelocity(
    episode({ velocity_x: 0, velocity_y: 0, velocity_z: 0 }),
    entity,
  );
  expect(zero.speed).toBe(0);
  expect(zero.direction).toBeNull();
  expect(zero.source).toBe("recorded");
  expect(terminalVelocity(episode(), entity)).toMatchObject({
    vector: [2, 4, 0],
    source: "estimated",
  });
  expect(terminalVelocity(episode({}, true), entity).source).toBe(
    "unavailable",
  );
  expect(
    terminalVelocity(episode({ a: 0, b: -2, c: 0 }), {
      ...entity,
      velocity_signals: ["a", "b", "c"],
    }),
  ).toMatchObject({ direction: [0, -1, 0], source: "recorded" });
});
