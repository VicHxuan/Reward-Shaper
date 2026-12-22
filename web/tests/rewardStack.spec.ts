import { test, expect } from "@playwright/test";
import { rewardStack } from "../src/rewardStack";
import type { Episode, Frame } from "../src/types";

const episode = {
  frames: [
    null,
    { a: 3, b: -2, c: 1 },
    { a: -4, b: 2, c: -1 },
    { a: 0, b: 0, c: 0 },
  ].map(
    (rewards, i) =>
      ({
        t_ns: i * 20_000_000,
        rewards,
      }) as Frame,
  ),
} as Episode;

test("signed layers preserve each contribution, cross zero, and sum to the net", () => {
  const stack = rewardStack(episode, ["a", "b", "c"], false);
  expect(stack.net).toEqual([null, 2, -3, 0]);
  for (let i = 1; i < episode.frames.length; i++) {
    let net = 0;
    for (const layer of stack.layers) {
      const positive = layer.positiveTop[i]! - layer.positiveBottom[i]!;
      const negative = layer.negativeBottom[i]! - layer.negativeTop[i]!;
      expect(positive).toBeGreaterThanOrEqual(0);
      expect(negative).toBeLessThanOrEqual(0);
      expect(positive + negative).toBe(episode.frames[i].rewards![layer.key]);
      net += positive + negative;
    }
    expect(net).toBe(stack.net[i]);
  }
  expect(stack.layers[2].positiveBottom[1]).toBe(3);
  expect(stack.layers[2].negativeTop[2]).toBe(-4);
  expect(
    stack.layers.every((layer) => layer.positiveTop[0] === null),
  ).toBeTruthy();
});

test("filtering and cumulative mode recompute signed contributions without inventing missing data", () => {
  expect(rewardStack(episode, ["a", "c"], false).net).toEqual([null, 4, -5, 0]);
  const cumulative = rewardStack(episode, ["a", "b", "c"], true);
  expect(cumulative.net).toEqual([null, 2, -1, -1]);
  expect(cumulative.layers[0].values).toEqual([null, 3, -1, -1]);
  expect(rewardStack(episode, [], false).net).toEqual([null, null, null, null]);
  const missing = {
    ...episode,
    frames: [
      ...episode.frames,
      { t_ns: 80_000_000, rewards: { a: 5 } } as Frame,
    ],
  };
  const stack = rewardStack(missing, ["a", "b"], false);
  expect(stack.net[4]).toBeNull();
  expect(stack.layers[0].positiveTop[4]).toBeNull();
});

test("stacked chart preserves individual plots and shares seeking, filtering, cumulative mode and comparison", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const catalog = await (await request.get("/api/catalog")).json();
  const run = catalog.runs.find(
    (run: any) => run.metadata.source === "synthetic",
  );
  expect(run).toBeTruthy();
  const data = await (
    await request.get("/api/episode", {
      params: { path: run.episodes[0].path },
    })
  ).json();
  const format = (value: number) =>
    value.toLocaleString("en-US", {
      minimumFractionDigits: 4,
      maximumFractionDigits: 4,
    });
  await page.goto("/");
  await page.locator("#run-select").selectOption(run.id);
  const stack = page.getByTestId("reward-stack");
  await expect(stack).toBeVisible();
  const count = Object.keys(data.header.rewards).length + 1;
  await expect(page.getByTestId("plot")).toHaveCount(count);
  await expect(page.getByTestId("stack-net")).toHaveText("—");
  await page.getByLabel("回放时间轴").fill("1.000");
  const frame = data.frames[50];
  await expect(page.getByTestId("stack-net")).toHaveText(
    format(frame.total_reward),
  );
  const legend = stack.getByRole("button", {
    name: "堆叠分项 Energy",
    exact: true,
  });
  await legend.click();
  await expect(legend).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("plot")).toHaveCount(count - 1);
  await expect(page.getByTestId("stack-net")).toHaveText(
    format(frame.total_reward - frame.rewards.energy),
  );
  await legend.click();
  await page.getByLabel("累计", { exact: true }).check();
  await expect(page.getByTestId("stack-net")).toHaveText(
    format(
      data.frames
        .slice(1, 51)
        .reduce((sum: number, f: Frame) => sum + f.total_reward!, 0),
    ),
  );
  await page.getByLabel("累计", { exact: true }).uncheck();
  const over = stack.locator(".u-over");
  await over.click({ position: { x: 60, y: 35 } });
  expect(await page.getByTestId("sample-time").innerText()).not.toContain(
    "1.000",
  );
  const bounds = (await over.boundingBox())!;
  await page.mouse.move(bounds.x + 5, bounds.y + 20);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.65, bounds.y + 20, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(
    page.getByRole("button", { name: "重置范围", exact: true }),
  ).toBeVisible();
  await page.getByLabel("回放时间轴").fill("4.000");
  await page.screenshot({
    path: "test-results/stacked-rewards.png",
    fullPage: true,
  });
  await over.dblclick({ position: { x: 70, y: 35 } });
  await expect(
    page.getByRole("button", { name: "重置范围", exact: true }),
  ).toHaveCount(0);
  const other = catalog.runs.find(
    (r: any) => r.metadata.source === "synthetic" && r.id !== run.id,
  );
  await page.locator("#compare-select").selectOption(other.episodes[0].path);
  await page.getByLabel("堆叠图回合").selectOption("B");
  await page.getByLabel("回放时间轴").fill("1.000");
  const b = await (
    await request.get("/api/episode", {
      params: { path: other.episodes[0].path },
    })
  ).json();
  await expect(page.getByTestId("stack-net")).toHaveText(
    format(b.frames[50].total_reward),
  );
  await page.getByLabel("堆叠", { exact: true }).uncheck();
  await expect(stack).toHaveCount(0);
  await expect(page.getByTestId("plot")).toHaveCount(count);
  await page.getByLabel("堆叠", { exact: true }).check();
  await page.setViewportSize({ width: 390, height: 844 });
  await stack.scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: "test-results/stacked-rewards-mobile.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
