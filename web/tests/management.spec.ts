import { test, expect } from "@playwright/test";

test("terminal arrows use recorded velocity, stationary target has no direction", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { runs } = await (await request.get("/api/catalog")).json();
  const run = runs.find((r: any) => r.metadata.source === "pokrion");
  test.skip(!run, "Needs a POKRION recording");
  await page.goto("/");
  await page.locator("#run-select").selectOption(run.id);
  const row = run.episodes.find((e: any) => e.episode_id === "stationary_01");
  test.skip(!row, "Needs the six-mode fixture");
  await page.getByRole("button").filter({ hasText: "stationary_01" }).click();
  await page.getByRole("button", { name: "查看末帧与方向" }).click();
  await expect(page.getByTestId("scene")).toHaveAttribute(
    "data-velocity-arrows",
    "1",
  );
  await expect(page.getByTestId("terminal-velocity-target")).toContainText(
    "静止，无方向",
  );
  await expect(page.getByTestId("terminal-velocity-vehicle")).toContainText(
    "记录值",
  );
  await page.getByLabel("末帧速度", { exact: true }).uncheck();
  await expect(page.getByTestId("scene")).toHaveAttribute(
    "data-velocity-arrows",
    "0",
  );
  await page.getByLabel("末帧速度", { exact: true }).check();
  await page.getByLabel("回到起点").click();
  await expect(page.getByTestId("scene")).toHaveAttribute(
    "data-velocity-arrows",
    "0",
  );
  for (let i = 0; i < 3; i++) {
    await page.locator("#run-select").selectOption(runs[0].id);
    await expect(page.getByTestId("step-value")).toBeVisible();
    await page.locator("#run-select").selectOption(run.id);
    await expect(page.getByTestId("step-value")).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("deletion cancels safely, removes selected bag, then removes the whole run", async ({
  page,
  request,
}) => {
  test.skip(
    !process.env.REWARD_SHAPER_DELETION_TEST,
    "Only delete disposable test fixtures",
  );
  const { runs } = await (await request.get("/api/catalog")).json();
  const run = runs.find((r: any) => r.id.startsWith("z-delete-test"));
  expect(run).toBeTruthy();
  await page.goto("/");
  await page.locator("#run-select").selectOption(run.id);
  await expect(page.locator(".episode-item")).toHaveCount(2);
  await page.getByRole("button", { name: "删除当前 bag" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "取消", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".episode-item")).toHaveCount(2);
  await page.getByRole("button", { name: "删除当前 bag" }).click();
  await page.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".episode-item")).toHaveCount(1);
  await expect(page.getByRole("status")).toContainText("已移入回收目录");
  await expect(page.getByTestId("scene")).toBeVisible();
  await page.getByRole("button", { name: "删除整组录制", exact: true }).click();
  await page.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#run-select")).not.toHaveValue(run.id);
  expect(
    (await (await request.get("/api/catalog")).json()).runs.some(
      (r: any) => r.id === run.id,
    ),
  ).toBe(false);
});
