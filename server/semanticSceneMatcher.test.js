import test from "node:test";
import assert from "node:assert/strict";
import { buildSemanticSceneSegments } from "./semanticSceneMatcher.js";

test("semantic scene plan maps matched clips in narration order and keeps output cue timings", () => {
  const segments = buildSemanticSceneSegments({
    frames: [{ timestamp: 12 }, { timestamp: 35 }, { timestamp: 55 }],
    matches: [
      { cueIndex: 0, sceneIndex: 2, confidence: 0.92 },
      { cueIndex: 1, sceneIndex: 0, confidence: 0.88 }
    ],
    cues: [{ text: "A" }, { text: "B" }, { text: "C" }],
    alignedSubtitles: [
      { startMs: 0, endMs: 3000 },
      { startMs: 3000, endMs: 7000 },
      { startMs: 7000, endMs: 10000 }
    ],
    duration: 90
  });
  assert.equal(segments.length, 3);
  assert.equal(segments[0].matched, true);
  assert.equal(segments[0].sceneIndex, 2);
  assert.equal(segments[0].targetStart, 0);
  assert.equal(segments[1].matched, true);
  assert.equal(segments[1].sceneIndex, 0);
  assert.equal(segments[2].matched, false);
  assert.equal(segments[2].targetStart, 7);
  assert.ok(segments.every(segment => segment.sourceEnd > segment.sourceStart));
});

test("overlapping AI-selected clips fall back to the original chronological scene", () => {
  const segments = buildSemanticSceneSegments({
    frames: [{ timestamp: 10 }, { timestamp: 11 }],
    matches: [
      { cueIndex: 0, sceneIndex: 0, confidence: 0.9 },
      { cueIndex: 1, sceneIndex: 1, confidence: 0.85 }
    ],
    cues: [{ text: "A" }, { text: "B" }],
    alignedSubtitles: [
      { startMs: 0, endMs: 5000 },
      { startMs: 5000, endMs: 10000 }
    ],
    duration: 60
  });
  assert.equal(segments[0].matched, true);
  assert.equal(segments[1].matched, false);
  assert.ok(segments[1].sourceStart >= 0);
});
