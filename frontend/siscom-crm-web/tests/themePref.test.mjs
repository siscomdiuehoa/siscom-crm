// Run: node --test tests/themePref.test.mjs   (cũng chạy trong CI qua import ở tests/mobilePwa.test.mjs).
// Owner 14/12/2026: giao diện mặc định là giao diện SÁNG. Người dùng vẫn tự chọn Tối / Theo hệ thống.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readTheme, storedTheme, THEME_KEY } from '../src/themePref.js';

test('chưa lưu gì / giá trị lạ => Sáng', () => {
  assert.equal(THEME_KEY, 'siscom-crm-theme');
  for (const v of [null, undefined, '', 'blue']) assert.equal(readTheme(v), 'light', String(v));
});
test('"system" cũ (bản trước tự ghi khi mở, không phải người dùng chọn) => Sáng', () => {
  assert.equal(readTheme('system'), 'light');
});
test('người dùng đã chọn Sáng / Tối được giữ; chọn "Theo hệ thống" lưu dạng mới "auto" và đọc lại đúng', () => {
  assert.equal(readTheme('dark'), 'dark');
  assert.equal(readTheme('light'), 'light');
  assert.equal(storedTheme('system'), 'auto');
  assert.equal(readTheme(storedTheme('system')), 'system');
  assert.equal(storedTheme('dark'), 'dark');
});
