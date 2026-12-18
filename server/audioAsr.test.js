import test from "node:test";
import assert from "node:assert/strict";
import { evaluateOpenAITranscript, evaluateTranscriptPayload } from "./audioAsr.js";

test("ASR transcript candidates always require manual verification", () => {
  const result = evaluateOpenAITranscript("  他终于回来了  ", 1000, 15000);
  assert.equal(result.candidate.text, "他终于回来了");
  assert.equal(result.candidate.startMs, 1000);
  assert.equal(result.candidate.endMs, 15000);
  assert.equal(result.candidate.confidence, null);
  assert.equal(result.candidate.verification, "needs-review");
});
test("empty or non-speech transcripts are excluded", () => {
  assert.equal(evaluateOpenAITranscript("", 0, 15000).reason, "empty");
  assert.equal(evaluateOpenAITranscript("[music playing]", 0, 15000).reason, "non-speech");
});
test("invalid timing is rejected", () => {
  assert.equal(evaluateOpenAITranscript("possible dialogue", 5000, 1000).reason, "invalid-timing");
});


test("provider segment timestamps are converted to absolute video timestamps", () => {
  const result = evaluateTranscriptPayload({
    text: "他回来了",
    segments: [
      { text: "他", start: 0.25, end: 0.62 },
      { text: "回来了", start: 0.7, end: 1.8 }
    ]
  }, 15000, 30000);
  assert.equal(result.timingPrecision, "provider-segment");
  assert.deepEqual(result.candidates.map(item => [item.startMs, item.endMs]), [[15250, 15620], [15700, 16800]]);
  assert.ok(result.candidates.every(item => item.verification === "needs-review"));
});

test("providers without segment timestamps keep a clearly marked chunk estimate", () => {
  const result = evaluateTranscriptPayload({ text: "他终于回来了" }, 30000, 45000);
  assert.equal(result.timingPrecision, "chunk-estimate");
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].startMs, 30000);
  assert.equal(result.candidates[0].endMs, 45000);
  assert.equal(result.candidates[0].timingPrecision, "chunk-estimate");
});
