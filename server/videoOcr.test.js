import test from "node:test";
import assert from "node:assert/strict";
import { deduplicateConfirmedCues, extractClearSubtitleText } from "./videoOcr.js";

test("OCR extraction function is available", () => {
  assert.equal(typeof extractClearSubtitleText, "function");
});

test("near-identical consecutive OCR repeats are merged", () => {
  const cues = [
    { text: "他终于回来了", timestampSeconds: 1, lastSeenSeconds: 2, confirmations: 2, confidence: 0.8 },
    { text: "他终于回来了", timestampSeconds: 3, lastSeenSeconds: 4, confirmations: 2, confidence: 0.9 }
  ];
  const result = deduplicateConfirmedCues(cues, 1);
  assert.equal(result.length, 1);
  assert.equal(result[0].lastSeenSeconds, 4);
  assert.equal(result[0].confirmations, 4);
  assert.equal(result[0].confidence, 0.9);
});

test("a later genuine reappearance of the same subtitle is retained", () => {
  const cues = [
    { text: "他终于回来了", timestampSeconds: 1, lastSeenSeconds: 2, confirmations: 2, confidence: null },
    { text: "他终于回来了", timestampSeconds: 8, lastSeenSeconds: 9, confirmations: 2, confidence: null }
  ];
  assert.equal(deduplicateConfirmedCues(cues, 1).length, 2);
});
