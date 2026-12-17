// The site's safety video (decision 0089), added the way Setup sends it, for
// the suites that need a site with one.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';

export const MP4 = readFileSync(
  new URL('../../api/test/fixtures/safety-video.mp4', import.meta.url),
);

/** The fixture video, straight to the bucket as the Setup screen sends it. */
export async function addVideoByRequest(owner: Page) {
  const origin = new URL(test.info().project.use.baseURL ?? '').origin;
  const ticket = await owner.request.post('/api/staff/safety-video/uploads', {
    headers: { origin },
    data: { contentType: 'video/mp4', size: MP4.length },
  });
  expect(ticket.status(), await ticket.text()).toBe(200);
  const t = (await ticket.json()) as {
    uploadId: string;
    url: string;
    headers: Record<string, string>;
  };
  const put = await owner.request.put(t.url, { headers: t.headers, data: MP4 });
  expect(put.status()).toBe(200);
  const saved = await owner.request.post('/api/staff/safety-video', {
    headers: { origin },
    data: { uploadId: t.uploadId },
  });
  expect(saved.status(), await saved.text()).toBe(200);
}
