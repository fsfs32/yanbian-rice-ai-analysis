import { expect, test } from '@playwright/test';

// 端到端冒烟：真实浏览器 + 真实后端（无密钥时为演示模式，可离线跑通）
test.describe('吉林省水稻看板 · E2E 冒烟', () => {
  test('首屏：地图、预警区、排名都渲染', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByLabel('吉林省水稻产量一张图')).toBeVisible();
    await expect(page.getByText('产量异常预警')).toBeVisible();
    await expect(page.getByText('市州排名')).toBeVisible();
  });

  test('预警区：展开 → 点异常条目 → 出现处置建议', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: '展开预警清单' }).click();
    await page.getByText(/通化市/).first().click();

    await expect(page.getByText('处置建议')).toBeVisible();
    await expect(page.getByRole('button', { name: /问 AI 这条异常的原因/ })).toBeVisible();
  });

  test('问答：输入问题并发送，能收到带数据来源的回答', async ({ page }) => {
    await page.goto('/');
    const input = page.getByLabel('输入关于水稻产量或农技的问题');
    await input.fill('2016 到 2025 年产量趋势');
    await input.press('Enter');

    await expect(page.getByText(/数据来源\s*·/)).toBeVisible({ timeout: 40_000 });
  });
});
