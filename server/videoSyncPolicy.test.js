import test from "node:test";
import assert from "node:assert/strict";
import {
  getVideoStretchPolicy,
  getVideoSyncStatus,
  assertAudioFitsVideo,
  isAcceptablePerSceneVideoTiming
} from "./videoSyncPolicy.js";

test("never speeds up video and keeps slowdown within the 15 percent limit", () => {
  assert.deepEqual(getVideoStretchPolicy(0.8), {
    factor: 1, requestedFactor: 0.8, limited: false
  });
  assert.deepEqual(getVideoStretchPolicy(1.1), {
    factor: 1.1, requestedFactor: 1.1, limited: false
  });
  assert.deepEqual(getVideoStretchPolicy(1.5), {
    factor: 1.15, requestedFactor: 1.5, limited: true
  });
});

test("rejects invalid stretch factors", () => {
  assert.throws(() => getVideoStretchPolicy(0), /positive finite/i);
  assert.throws(() => getVideoStretchPolicy(Number.NaN), /positive finite/i);
});

test("allows per-scene timing only when it never speeds up or exceeds the slowdown cap", () => {
  assert.equal(isAcceptablePerSceneVideoTiming([
    { source: 0, target: 0 }, { source: 10, target: 11.5 }
  ]), true);
  assert.equal(isAcceptablePerSceneVideoTiming([
    { source: 0, target: 0 }, { source: 10, target: 12 }
  ]), false);
  assert.equal(isAcceptablePerSceneVideoTiming([
    { source: 0, target: 0 }, { source: 10, target: 9 }
  ]), false);
});

test("blocks export when narration would continue after the video endpoint", () => {
  assert.equal(getVideoSyncStatus(100, 120), "video-shorter-than-narration");
  assert.equal(assertAudioFitsVideo(100, 100.05), true);
  assert.throws(() => assertAudioFitsVideo(100, 120), /Video ကို အများဆုံး ၁၅%/);
  assert.throws(() => assertAudioFitsVideo(-1, 5), /non-negative/i);
});
