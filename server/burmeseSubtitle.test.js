import test from "node:test";
import assert from "node:assert/strict";
import { getSubtitleFontFamily, getSubtitleFontSize, normalizeBurmeseSubtitleText } from "./burmeseSubtitle.js";

test("normalizes subtitle line endings and removes a leading BOM", () => {
  assert.equal(normalizeBurmeseSubtitleText("\uFEFFမြန်မာစာ\r\nစာတန်း"), "မြန်မာစာ\nစာတန်း");
});

test("preserves Myanmar shaping joiners", () => {
  const value = "က\u200Dြ";
  assert.equal(normalizeBurmeseSubtitleText(value), value);
});

test("supports 1L and larger 2L subtitle sizes", () => {
  assert.equal(getSubtitleFontSize(22, "1L"), 22);
  assert.equal(getSubtitleFontSize(22, "2L"), 33);
  assert.equal(getSubtitleFontSize(42, "2L"), 42);
});

test("clamps invalid and out-of-range font sizes", () => {
  assert.equal(getSubtitleFontSize(2, "1L"), 14);
  assert.equal(getSubtitleFontSize(80, "1L"), 42);
  assert.equal(getSubtitleFontSize(Number.NaN, "1L"), 22);
});

test("subtitle font selection defaults to Noto Sans Myanmar and allows Padauk", () => {
  assert.equal(getSubtitleFontFamily(), "Noto Sans Myanmar");
  assert.equal(getSubtitleFontFamily("Noto Sans Myanmar"), "Noto Sans Myanmar");
  assert.equal(getSubtitleFontFamily("Padauk"), "Padauk");
  assert.equal(getSubtitleFontFamily("unknown"), "Noto Sans Myanmar");
});
