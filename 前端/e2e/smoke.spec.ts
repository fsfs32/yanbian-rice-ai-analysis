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

  test('县级下钻：选中市州 → 查看下辖县 → 返回全省', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('市州排名')).toBeVisible();

    await page.getByRole('button', { name: /长春市/ }).first().click();
    await expect(page.getByRole('button', { name: '查看下辖县' })).toBeVisible();
    await page.getByRole('button', { name: '查看下辖县' }).click();

    await expect(page.getByRole('heading', { name: '长春市 · 县级产量' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('县级排名')).toBeVisible();

    await page.getByRole('button', { name: '返回全省视图' }).click();
    await expect(page.getByRole('heading', { name: '市州产量分布' })).toBeVisible();
  });

  test('CSV：上传后进入本地数据画像', async ({ page }) => {
    await page.goto('/');
    const fileInput = page.locator('input[type="file"][accept=".csv,text/csv"]');
    await fileInput.setInputFiles('e2e/fixtures/rice_farm_sample.csv');

    await expect(page.getByText(/当前分析.*rice_farm_sample\.csv/)).toBeVisible({
      timeout: 30_000,
    });
  });

  test('拍照识别：面板可以打开，关闭后消失', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: '拍照识别病虫害', exact: true }).click();

    const panel = page.locator('#photo-diagnose-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByText('拍照识别病虫害')).toBeVisible();

    await panel.getByRole('button', { name: '关闭拍照识别' }).click();
    await expect(panel).toHaveCount(0);
  });
});
