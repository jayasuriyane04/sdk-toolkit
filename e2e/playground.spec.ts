import { expect, test } from '@playwright/test';

test('playground shows the form and mounts the microphone', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('form[data-voicelayer]')).toBeVisible();
  await expect(page.locator('#pincode')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(1);
  await expect(page.locator('#voice-mic vl-mic')).toHaveCount(1);
  await expect(page.locator('vl-devpanel')).toHaveCount(1);
});
