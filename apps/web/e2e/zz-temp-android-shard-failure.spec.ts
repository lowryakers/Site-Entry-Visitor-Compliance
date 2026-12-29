// TEMPORARY (reverted in the next commit): proves that one failing Android
// shard turns the required "Browser tests" aggregate red.
import { expect, test } from '@playwright/test';

test('temporary: fails on phone-android only', () => {
  expect(test.info().project.name).not.toBe('phone-android');
});
