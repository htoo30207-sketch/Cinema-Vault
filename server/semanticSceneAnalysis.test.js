import test from "node:test";
import assert from "node:assert/strict";
import { selectUniqueBestAssignments, splitGroqVisionParts } from "./semanticSceneAnalysis.js";

test("finds a global unique assignment when top choices collide", () => {
  const rows = [
    { cueIndex: 0, matches: [
      { sceneIndex: 0, confidence: 0.94, reason: "primary" },
      { sceneIndex: 1, confidence: 0.82, reason: "alternative" }
    ] },
    { cueIndex: 1, matches: [
      { sceneIndex: 0, confidence: 0.93, reason: "primary" },
      { sceneIndex: 2, confidence: 0.79, reason: "alternative" }
    ] }
  ];
  const result = selectUniqueBestAssignments(rows, 2, 3);
  assert.equal(result.length, 2);
  assert.equal(new Set(result.map(item => item.sceneIndex)).size, 2);
  assert.deepEqual(result.map(item => item.sceneIndex), [1, 0]);
});

test("accepts grounded alternative matches above the relaxed evidence floor", () => {
  const result = selectUniqueBestAssignments([
    { cueIndex: 0, matches: [{ sceneIndex: 0, confidence: 0.61 }] }
  ], 1, 1);
  assert.equal(result[0].sceneIndex, 0);
});

test("still rejects a cue with no visually grounded candidate", () => {
  assert.throws(() => selectUniqueBestAssignments([
    { cueIndex: 0, matches: [] }
  ], 1, 1), /မတူညီတဲ့ Scene/);
});

test("never assigns one source scene to multiple narration cues", () => {
  assert.throws(() => selectUniqueBestAssignments([
    { cueIndex: 0, matches: [{ sceneIndex: 0, confidence: 0.9 }] },
    { cueIndex: 1, matches: [{ sceneIndex: 0, confidence: 0.8 }] }
  ], 2, 1), /Scene/);
});

test("splits Groq vision requests into groups of at most three images", () => {
  const parts = [{ text: "Analyze the numbered frames." }];
  for (let index = 1; index <= 7; index += 1) {
    parts.push({ text: "Frame " + index });
    parts.push({ inline_data: { mime_type: "image/jpeg", data: "frame-" + index } });
  }
  const groups = splitGroqVisionParts(parts, 3);
  assert.deepEqual(groups.map(group => group.filter(part => part.type === "image_url").length), [3, 3, 1]);
  assert.ok(groups.every(group => group[0].text === "Analyze the numbered frames."));
});
