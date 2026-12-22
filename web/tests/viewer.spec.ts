import { test, expect } from "@playwright/test";

test("exact steps, seeking, chart interaction, comparison and mobile layout", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByTestId("step-value")).toContainText("0");
  await expect(page.getByTestId("reward-value")).toHaveText("—");
  await page.getByLabel("下一步", { exact: true }).click();
  await expect(page.getByTestId("sample-time")).toContainText("0.020");
  await expect(page.getByTestId("reward-value")).not.toHaveText("—");
  await page.getByLabel("回放时间轴").fill("4.123");
  await expect(page.getByTestId("sample-time")).toContainText("4.120");
  await page.getByRole("button", { name: "播放", exact: true }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "暂停", exact: true }).click();
  expect(
    Number((await page.getByTestId("sample-time").innerText()).split(" ")[0]),
  ).toBeGreaterThan(4.12);
  await page.getByLabel("回到起点").click();
  await expect(page.getByTestId("reward-value")).toHaveText("—");
  const compare = page.locator("#compare-select");
  const choices = await compare.locator("option").all();
  await compare.selectOption((await choices[1].getAttribute("value")) ?? "");
  await expect(page.getByTestId("scene")).toHaveCount(2);
  const over = page.getByTestId("plot").first().locator(".u-over");
  await over.click({ position: { x: 80, y: 20 } });
  await expect(page.getByTestId("step-value")).not.toContainText(/^0 /);
  const bounds = (await over.boundingBox())!;
  await page.mouse.move(bounds.x + 30, bounds.y + 20);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 130, bounds.y + 20, { steps: 8 });
  await page.mouse.up();
  await expect(
    page.getByRole("button", { name: "重置范围", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "重置范围", exact: true }).click();
  await page.getByRole("button", { name: "跟随", exact: true }).click();
  await page.getByRole("button", { name: "俯视", exact: true }).click();
  await page.getByRole("button", { name: "状态 / 动作", exact: true }).click();
  const signals = page.getByTestId("plot");
  for (const name of ["Speed", "Height", "forward", "turn"])
    await expect(signals.filter({hasText: name}).first()).toBeVisible();
  await page.getByRole("button", { name: "Reward", exact: true }).click();
  await page.screenshot({
    path: "test-results/studio-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel("回放时间轴")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: "test-results/studio-mobile.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("real project recording uses exact server reward and endpoint time", async ({
  page,
  request,
}) => {
  const catalog = await (await request.get("/api/catalog")).json();
  const run = catalog.runs.find(
    (r: any) => r.metadata.source === "pokrion" && r.episodes.length,
  );
  test.skip(!run, "No POKRION recording available in this viewer root");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const selected = run.episodes[0];
  const data = await (
    await request.get("/api/episode", { params: { path: selected.path } })
  ).json();
  await page.goto("/");
  await page.locator("#run-select").selectOption(run.id);
  await expect(page.getByTestId("step-value")).toContainText("0");
  await page.getByLabel("回放时间轴").fill(String(data.frames[10].t_ns / 1e9));
  await expect(page.getByTestId("sample-time")).toContainText(
    (data.frames[10].t_ns / 1e9).toFixed(3),
  );
  await expect(page.getByTestId("reward-value")).toHaveText(
    data.frames[10].total_reward.toLocaleString("en-US", {
      minimumFractionDigits: 4,
      maximumFractionDigits: 4,
    }),
  );
  await page.getByLabel("回放时间轴").fill(String(data.summary.duration_s));
  await expect(page.getByTestId("step-value")).toContainText(
    String(data.summary.steps),
  );
  await expect(page.getByTestId("plot")).toHaveCount(9);
  await page.screenshot({
    path: "test-results/pokrion-desktop.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});
