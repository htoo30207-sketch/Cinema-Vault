import test from "node:test";
import assert from "node:assert/strict";
import { buildAudioTrackTimeline } from "./audioTimeline.js";

test("audio tracks default to sequential positions in their uploaded order", () => {
  const result = buildAudioTrackTimeline([2.5, 4, 1.5]);
  assert.deepEqual(result.tracks.map(track => track.startSeconds), [0, 2.5, 6.5]);
  assert.equal(result.duration, 8);
});

test("manual track start times allow overlap and automatic tracks continue after the latest end", () => {
  const result = buildAudioTrackTimeline([5, 3, 2], [
    { startSeconds: 0, volume: 1 },
    { startSeconds: 1.25, volume: 0.5 },
    { startSeconds: null, volume: 1.2 }
  ]);
  assert.deepEqual(result.tracks.map(track => track.startSeconds), [0, 1.25, 8]);
  assert.equal(result.duration, 10);
});

test("invalid durations, offsets, and volumes are rejected", () => {
  assert.throws(() => buildAudioTrackTimeline([0]), /invalid duration/i);
  assert.throws(() => buildAudioTrackTimeline([1], [{ startSeconds: -1 }]), /start time/i);
  assert.throws(() => buildAudioTrackTimeline([1], [{ volume: 2.1 }]), /volume/i);
});
