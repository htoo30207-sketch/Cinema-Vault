import test from "node:test";
import assert from "node:assert/strict";
import { assignScenesInSourceOrder, validateUniqueSceneIntervals } from "./semanticSceneSync.js";

test("assigns one unique scene per cue in source order", () => {
  const scenes = [
    { id: "a", startSeconds: 0, endSeconds: 3 },
    { id: "b", startSeconds: 3, endSeconds: 6 },
    { id: "c", startSeconds: 6, endSeconds: 9 }
  ];
  const cues = [{ text: "စားနေသည်" }, { text: "ပြေးသွားသည်" }];
  const result = assignScenesInSourceOrder(scenes, cues, [[0.9, 0.1, 0.2], [0.1, 0.8, 0.7]]);
  assert.deepEqual(result.map(item => item.scene.id), ["a", "b"]);
  assert.equal(validateUniqueSceneIntervals(result), true);
});

test("does not reuse a scene when there are fewer scenes than narration cues", () => {
  assert.throws(
    () => assignScenesInSourceOrder(
      [{ id: "only", startSeconds: 0, endSeconds: 4 }],
      [{ text: "one" }, { text: "two" }],
      [[1], [1]]
    ),
    /သီးခြား Scene မလုံလောက်ပါ/
  );
});

test("rejects low-relevance scene matches instead of silently substituting footage", () => {
  assert.throws(
    () => assignScenesInSourceOrder(
      [{ id: "a", startSeconds: 0, endSeconds: 2 }, { id: "b", startSeconds: 2, endSeconds: 4 }],
      [{ text: "စားနေသည်" }],
      [[0.1]]
    ),
    /ကိုက်ညီတဲ့ Video Scene မတွေ့ပါ/
  );
});

test("rejects overlapping or repeated source intervals", () => {
  assert.equal(validateUniqueSceneIntervals([
    { sceneIndex: 0, scene: { id: "a", startSeconds: 0, endSeconds: 3 } },
    { sceneIndex: 1, scene: { id: "b", startSeconds: 2.5, endSeconds: 5 } }
  ]), false);
  assert.equal(validateUniqueSceneIntervals([
    { sceneIndex: 0, scene: { id: "a", startSeconds: 0, endSeconds: 3 } },
    { sceneIndex: 1, scene: { id: "a", startSeconds: 3, endSeconds: 5 } }
  ]), false);
});
