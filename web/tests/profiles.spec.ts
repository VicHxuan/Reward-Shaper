import { test, expect } from "@playwright/test";

test("GRAFT profiles compare the same trajectory and keep the cursor", async ({
  page,
  request,
}) => {
  const { runs } = await (await request.get("/api/catalog")).json();
  const run = runs.find((r: any) => r.id === "graft/native_static");
  test.skip(!run, "Requires GRAFT native acceptance recordings");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.locator("#run-select").selectOption(run.id);
  await expect(page.getByLabel("A 奖励配置")).toBeVisible();
  const a = page.getByLabel("A 奖励配置");
  await expect(a.locator("option")).toHaveCount(3);
  const keys = await a
    .locator("option")
    .evaluateAll((nodes) => nodes.map((n) => (n as HTMLOptionElement).value));
  await page.getByLabel("回放时间轴").fill("0.45");
  await expect(page.getByTestId("sample-time")).toContainText("0.400");
  await a.selectOption(keys[1]);
  await expect(page.locator(".analysis-status").first()).toContainText(
    "captured_reward_inputs",
  );
  await expect(page.getByTestId("sample-time")).toContainText("0.400");
  await page.getByRole("button", { name: "比较同一轨迹" }).click();
  await expect(page.getByTestId("scene")).toHaveCount(2);
  const b = page.getByLabel("B 奖励配置");
  await expect(b.locator("option")).toHaveCount(3);
  await b.selectOption(keys[2]);
  await page.getByLabel("轨迹着色", { exact: true }).selectOption("height");
  await expect(page.locator(".reward-color-legend")).toContainText(
    "A/B 共享色标",
  );
  await expect(page.getByTestId("scene")).toHaveCount(2);
  await page.reload();
  await expect(page.getByLabel("A 奖励配置")).toHaveValue(keys[1]);
  await expect(page.getByLabel("B 奖励配置")).toHaveValue(keys[2]);
  await expect(page.getByTestId("sample-time")).toContainText("0.400");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  expect(errors).toEqual([]);
});

test("non-spatial state channels are usable without a 3D scene", async ({
  page,
  request,
}) => {
  const { runs } = await (await request.get("/api/catalog")).json();
  const run = runs.find((r: any) => r.metadata.source === "reference_pendulum");
  test.skip(!run, "Requires state-only reference adapter");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.locator("#run-select").selectOption(run.id);
  await expect(page.getByTestId("signal-scene")).toBeVisible();
  await expect(page.getByTestId("scene")).toHaveCount(0);
  const a = page.getByLabel("A 奖励配置");
  await expect(a.locator("option")).toHaveCount(3);
  await a.selectOption({ index: 1 });
  await page.getByLabel("下一步", { exact: true }).click();
  await expect(page.getByTestId("reward-value")).not.toHaveText("—");
  await page.getByLabel("状态字段").selectOption("state.angular_velocity");
  await expect(page.getByTestId("signal-scene")).toContainText(
    "state.angular_velocity",
  );
  await page.getByRole("button", { name: "查看末帧", exact: true }).click();
  await expect(page.getByTestId("sample-time")).toContainText("4.000");
  expect(errors).toEqual([]);
});
