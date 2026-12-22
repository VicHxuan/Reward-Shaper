import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { readFile } from "node:fs/promises";

async function openRun(page: Page, request: APIRequestContext, variant = 0) {
  const { runs } = await (await request.get("/api/catalog")).json();
  const run = runs.find(
    (r: any) =>
      r.metadata.source === "synthetic" &&
      r.metadata.variant === variant &&
      r.schema === "reward-shaper/2" &&
      r.episodes[0]?.steps >= 100,
  );
  test.skip(!run, "Generate a v2 demo with at least 100 steps");
  const path = run.episodes[0].path;
  const ep = await (
    await request.get("/api/episode", { params: { path } })
  ).json();
  await page.goto("/?" + new URLSearchParams({ run: run.id, bag: path }));
  await expect(page.getByTestId("scene")).toBeVisible();
  return { run, ep, path };
}

test("spatial layers, GAE window, endpoint, heatmap and CSV share one clock", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { ep } = await openRun(page, request);
  for (const layer of ["点云", "障碍物", "当前速度"]) {
    const toggle = page.getByLabel(layer, { exact: true });
    await toggle.uncheck();
    await toggle.check();
  }
  await page.getByLabel("主轨迹").selectOption("marker");
  await page.getByLabel("主轨迹").selectOption("robot");
  await page.getByRole("button", { name: "Rollout", exact: true }).click();
  const panel = page.getByTestId("rollout-panel");
  await panel.getByLabel("起始 step", { exact: true }).fill("40");
  await panel.getByLabel("结束 step", { exact: true }).fill("88");
  await panel.getByLabel("Gamma").fill("0.8");
  await panel.getByLabel("Lambda").fill("0.7");
  await panel.getByText("定位起点").click();
  await expect(page.getByTestId("sample-time")).toContainText("0.820");
  await expect(panel.getByLabel("Rollout 曲线")).toHaveValue("gae");
  await page
    .getByLabel("轨迹着色", { exact: true })
    .selectOption("rollout:gae");
  await expect(page.locator(".reward-color-legend")).toContainText(
    "选区 · GAE",
  );
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByText("导出 CSV").click(),
  ]);
  const csv = (await readFile(await download.path(), "utf8"))
    .trim()
    .split(/\r?\n/);
  expect(csv.length).toBe(50);
  const fields = csv[0].split(",");
  const values = csv[1].replace(/"(?:[^"]|"")*"/g, "critics").split(",");
  let adv = 0;
  for (let k = 88; k >= 40; k--) {
    const f = ep.frames[k + 1];
    adv = f.total_reward + 0.8 * f.rl.next_value - f.rl.value + 0.8 * 0.7 * adv;
  }
  expect(+values[fields.indexOf("gae")]).toBeCloseTo(adv, 10);
  await panel.locator("summary").filter({ hasText: "GAE 贡献热力图" }).click();
  await expect(panel.getByTestId("credit-map")).toBeVisible();
  await panel.getByLabel("Rollout 模式").selectOption("original");
  await expect(panel.getByLabel("Gamma")).toBeDisabled();
  await page.getByLabel("轨迹色阶").selectOption("log");
  await page.reload();
  await expect(panel.getByLabel("起始 step", { exact: true })).toHaveValue(
    "40",
  );
  await expect(panel.getByLabel("结束 step", { exact: true })).toHaveValue(
    "88",
  );
  await expect(panel.getByLabel("Rollout 模式")).toHaveValue("original");
  await expect(page.getByLabel("轨迹色阶")).toHaveValue("log");
  await expect(page.getByLabel("轨迹着色", { exact: true })).toHaveValue(
    "rollout:gae",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.getByTestId("rollout-inspector")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test("multi-critic selection and outcome means", async ({ page, request }) => {
  const { run } = await openRun(page, request, 1);
  await page.getByRole("button", { name: "Rollout", exact: true }).click();
  await page.getByLabel("Critic", { exact: true }).selectOption("control");
  await page.getByLabel("Rollout 曲线").selectOption("delta");
  await page.getByRole("button", { name: "统计", exact: true }).click();
  const stats = page.getByTestId("statistics");
  await expect(stats).toContainText("总回报");
  if (run.episodes.length > 1) {
    await expect(stats.getByLabel("第 1 组任务结果")).toHaveValue("success");
    await expect(stats.getByLabel("第 2 组任务结果")).toHaveValue("failure");
  }
});

test("live preview updates GAE and saves additive profile on disposable runs only", async ({
  page,
  request,
}) => {
  test.skip(
    !process.env.REWARD_SHAPER_PROFILE_TEST,
    "Writes a new profile to an isolated test run",
  );
  const { run, ep, path } = await openRun(page, request);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("比较同一轨迹").click();
  await page.getByLabel("回放时间轴").fill("1");
  await button("调权").click();
  await page.getByLabel("energy 倍率").fill("2.5");
  await expect(page.getByTestId("reward-value")).toHaveText(
    (ep.frames[50].total_reward + 1.5 * ep.frames[50].rewards.energy).toFixed(
      4,
    ),
  );
  await button("Rollout").click();
  await expect(page.getByTestId("rollout-panel")).toContainText("候选奖励");
  await button("调权").click();
  await page.getByLabel("新配置 ID").fill("lab_energy");
  await page.getByLabel("应用到本组所有回合").check();
  await button("另存配置").click();
  await expect(page.locator(".notice")).toContainText(
    "已计算 " + run.episodes.length,
  );
  await expect(page.getByLabel("A 奖励配置")).toHaveValue(/~lab_energy$/);
  await expect(page.getByLabel("B 奖励配置")).toHaveValue("");
  await expect(page.getByTestId("sample-time")).toContainText("1.000");
  await button("Reward").click();
  await expect(page.getByTestId("difference").first()).toBeVisible();
  const after = await (
    await request.get("/api/episode", { params: { path } })
  ).json();
  expect(after.summary.return).toBe(ep.summary.return);
});

test("load a portable reward list and navigate between scene and analysis on a phone", async ({
  page,
  request,
}) => {
  test.skip(
    !process.env.REWARD_SHAPER_PROFILE_TEST,
    "Writes only to the isolated test library",
  );
  await openRun(page, request);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("button", { name: /切换回合/ }).click();
  await expect(page.locator(".episode-list")).toBeVisible();
  await page.getByRole("button", { name: /收起目录/ }).click();
  await page.getByRole("link", { name: "查看分析" }).click();
  await page.getByRole("button", { name: "调权", exact: true }).click();
  const profile = {
    schema: "reward-shaper/reward-profile/1",
    id: "lab_progress",
    mode: "scale",
    terms: [{ id: "progress", weight: 0.25 }],
  };
  await page.getByText("从 JSON 载入奖励清单").click();
  await page.getByLabel("奖励清单文件").setInputFiles({
    name: "progress.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(profile)),
  });
  await expect(page.getByLabel("新配置 ID")).toHaveValue(profile.id);
  await page.getByRole("button", { name: "另存配置" }).click();
  await expect(page.getByLabel("A 奖励配置")).toHaveValue(/~lab_progress$/);
  await expect(page.getByLabel("progress 倍率")).toHaveValue("0.25");
  await page.getByRole("link", { name: "回到轨迹" }).click();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});
