import test from "node:test";
import assert from "node:assert/strict";
import { evaluateOpenAITranscript } from "./audioAsr.js";

test("OpenAI transcript candidates always require manual verification", () => {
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
