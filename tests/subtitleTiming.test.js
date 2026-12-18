import test from "node:test";
import assert from "node:assert/strict";
import { buildSubtitleTimingsFromAudioTracks } from "../server/subtitleTiming.js";

test("maps each subtitle to its matching narration track start and end", () => {
  const subtitles = [{ text: "first" }, { text: "second" }];
  const tracks = [
    { startSeconds: 0, endSeconds: 2.35 },
    { startSeconds: 2.8, endSeconds: 5.1 }
  ];
  assert.deepEqual(buildSubtitleTimingsFromAudioTracks(subtitles, tracks), [
    { startMs: 0, endMs: 2350, text: "first" },
    { startMs: 2800, endMs: 5100, text: "second" }
  ]);
});

test("returns null when audio track count does not match subtitle cue count", () => {
  assert.equal(buildSubtitleTimingsFromAudioTracks([{ text: "one" }, { text: "two" }], [
    { startSeconds: 0, endSeconds: 1 }
  ]), null);
});

test("returns null when narration tracks overlap beyond the 50ms tolerance", () => {
  assert.equal(buildSubtitleTimingsFromAudioTracks([{ text: "one" }, { text: "two" }], [
    { startSeconds: 0, endSeconds: 2 },
    { startSeconds: 1.8, endSeconds: 3 }
  ]), null);
});

test("returns null for invalid audio track timing", () => {
  assert.equal(buildSubtitleTimingsFromAudioTracks([{ text: "one" }], [
    { startSeconds: 2, endSeconds: 1 }
  ]), null);
});
