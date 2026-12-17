import test from "node:test";
import assert from "node:assert/strict";
import { evaluateWhisperSegment } from "./audioAsr.js";

const timed = (text, tokens = [{ p: 0.4 }]) => ({
  text,
  tokens,
  timestamps: { from: "00:00:01.000", to: "00:00:02.000" }
});

test("keeps low-confidence speech as a review-required candidate", () => {
  const result = evaluateWhisperSegment(timed("spoken words", [{ p: 0.42 }, { p: 0.51 }]));
  assert.equal(result.candidate.text, "spoken words");
  assert.equal(result.candidate.verification, "needs-review");
  assert.equal(result.reason, "low-confidence-review");
});

test("keeps speech without token scores for manual review", () => {
  const result = evaluateWhisperSegment(timed("possible dialogue", []));
  assert.equal(result.candidate.text, "possible dialogue");
  assert.equal(result.candidate.confidence, null);
  assert.equal(result.candidate.verification, "needs-review");
  assert.equal(result.reason, "unscored-review");
});

test("excludes music-only annotations", () => {
  assert.equal(evaluateWhisperSegment(timed("[MUSIC]")).reason, "non-speech");
});

test("excludes invalid timestamps", () => {
  const result = evaluateWhisperSegment({
    text: "spoken words",
    tokens: [{ p: 0.9 }],
    timestamps: { from: "00:00:02.000", to: "00:00:01.000" }
  });
  assert.equal(result.reason, "invalid-timing");
});

test("marks high-confidence speech as screened", () => {
  const result = evaluateWhisperSegment(timed("clear dialogue", [{ p: 0.91 }, { p: 0.87 }]));
  assert.equal(result.candidate.verification, "token-confidence-screened");
  assert.equal(result.candidate.confidence, 89);
});

test("excludes Whisper foreign-language placeholder annotations", () => {
  for (const label of ["[speaking in foreign language]", "[speaking in a foreign language]", "[speaking foreign language]", "[foreign language]"]) {
    assert.equal(evaluateWhisperSegment(timed(label)).reason, "non-speech", label);
  }
});

test("excludes common Whisper music annotations", () => {
  for (const label of ["[MUSIC PLAYING]", "[music playing]", "[background music]", "[instrumental music]", "[music continues]"]) {
    assert.equal(evaluateWhisperSegment(timed(label)).reason, "non-speech", label);
  }
});
