import test from "node:test";
import assert from "node:assert/strict";
import { alignCuesToWordTimestamps } from "./audioAlignment.js";

test("aligns Burmese subtitle cues to measured speech word timings", () => {
  const cues = [{ id: 1, text: "သူ အိမ်ကို သွားတယ်" }, { id: 2, text: "ပြီးတော့ ပြန်လာတယ်" }];
  const words = [
    { text: "သူ", startMs: 100, endMs: 280 }, { text: "အိမ်ကို", startMs: 300, endMs: 650 },
    { text: "သွားတယ်", startMs: 680, endMs: 1050 }, { text: "ပြီးတော့", startMs: 1300, endMs: 1700 },
    { text: "ပြန်လာတယ်", startMs: 1720, endMs: 2200 }
  ];
  const result = alignCuesToWordTimestamps(cues, words);
  assert.deepEqual(result.map(cue => [cue.startMs, cue.endMs]), [[100, 1050], [1300, 2200]]);
});
test("does not guess when transcript and subtitle text differ", () => {
  assert.equal(alignCuesToWordTimestamps([{ text: "မတူညီတဲ့စာသား" }], [{ text: "တခြားစာသား", startMs: 0, endMs: 1000 }]), null);
});
test("rejects overlapping word timing", () => {
  assert.equal(alignCuesToWordTimestamps([{ text: "ပထမ" }, { text: "ဒုတိယ" }], [
    { text: "ပထမ", startMs: 0, endMs: 1000 }, { text: "ဒုတိယ", startMs: 900, endMs: 1500 }
  ]), null);
});
