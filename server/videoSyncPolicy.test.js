import test from "node:test";
import assert from "node:assert/strict";
import {
  getVideoStretchPolicy,
  getVideoSyncStatus,
  assertAudioFitsVideo,
  isAcceptablePerSceneVideoTiming
} from "./videoSyncPolicy.js";

test("allows unrestricted positive video speed changes in either direction", () => {
  assert.deepEqual(getVideoStretchPolicy(0.55), {
    factor: 0.55, requestedFactor: 0.55, limited: false
  });
  assert.deepEqual(getVideoStretchPolicy(1.82), {
    factor: 1.82, requestedFactor: 1.82, limited: false
  });
});

test("rejects invalid stretch factors", () => {
  assert.throws(() => getVideoStretchPolicy(0), /positive finite/i);
  assert.throws(() => getVideoStretchPolicy(Number.NaN), /positive finite/i);
});

test("allows per-scene timing to speed up or slow down without a percentage cap", () => {
  assert.equal(isAcceptablePerSceneVideoTiming([
    { source: 0, target: 0 }, { source: 10, target: 18.2 }
  ]), true);
  assert.equal(isAcceptablePerSceneVideoTiming([
    { source: 0, target: 0 }, { source: 10, target: 5.5 }
  ]), true);
  assert.equal(isAcceptablePerSceneVideoTiming([
    { source: 0, target: 0 }, { source: 10, target: 0 }
  ]), false);
});

test("blocks export when narration would continue after the video endpoint", () => {
  assert.equal(getVideoSyncStatus(100, 120), "video-shorter-than-narration");
  assert.equal(assertAudioFitsVideo(100, 100.05), true);
  assert.throws(() => assertAudioFitsVideo(100, 120), /Video နဲ့ အသံကြာချိန်/);
  assert.throws(() => assertAudioFitsVideo(-1, 5), /non-negative/i);
});
