import test from "node:test";
import assert from "node:assert/strict";
import { cleanNarrationForSubtitles, splitNarrationIntoCues } from "./narrationCues.js";

test("splits Burmese narration into one cue per sentence", () => {
  const cues = splitNarrationIntoCues("သူ အိမ်ထဲဝင်လာတယ်။\nပြီးတော့ တံခါးပိတ်လိုက်တယ်။");
  assert.deepEqual(cues.map(cue => cue.text), [
    "သူ အိမ်ထဲဝင်လာတယ်။",
    "ပြီးတော့ တံခါးပိတ်လိုက်တယ်။"
  ]);
});

test("removes storytelling metadata and source line markers before subtitles and TTS", () => {
  const source = "[CHECK 8C81] OK\n\n[CAST] မင်းသား၊ အမေ\n\n[WHO] -\n\n[1] L1 သူ အိမ်ထဲဝင်လာတယ်။\n\nL1 ပြီးတော့ တံခါးပိတ်လိုက်တယ်။\n\n[END]";
  assert.equal(cleanNarrationForSubtitles(source), "သူ အိမ်ထဲဝင်လာတယ်။\nပြီးတော့ တံခါးပိတ်လိုက်တယ်။");
  assert.deepEqual(splitNarrationIntoCues(source).map(cue => cue.text), [
    "သူ အိမ်ထဲဝင်လာတယ်။",
    "ပြီးတော့ တံခါးပိတ်လိုက်တယ်။"
  ]);
});

test("repeats a character label on every sentence so each cue resolves the same voice", () => {
  const cues = splitNarrationIntoCues("မင်းသား: ငါ ဒီကိုလာခဲ့တယ်။ မင်းဘယ်မှာလဲ?");
  assert.deepEqual(cues.map(cue => cue.text), [
    "မင်းသား: ငါ ဒီကိုလာခဲ့တယ်။",
    "မင်းသား: မင်းဘယ်မှာလဲ?"
  ]);
});

test("keeps speaker labels on newline-separated dialogue cues", () => {
  const cues = splitNarrationIntoCues("မင်းသား: ဒီမှာစောင့်။\nမင်းသမီး: ငါလာပြီ။");
  assert.deepEqual(cues.map(cue => cue.text), [
    "မင်းသား: ဒီမှာစောင့်။",
    "မင်းသမီး: ငါလာပြီ။"
  ]);
});

test("splits long sentences into readable bounded subtitle cues", () => {
  const longText = "က".repeat(920);
  const cues = splitNarrationIntoCues(longText);
  assert.equal(cues.length, 22);
  assert.ok(cues.every(cue => Array.from(cue.text).length <= 42));
  assert.equal(cues.map(cue => cue.text).join(""), longText);
});

test("rejects narration requiring more than 400 cues", () => {
  const text = Array.from({ length: 401 }, () => "စမ်းသပ်စာ။").join("\n");
  assert.deepEqual(splitNarrationIntoCues(text), []);
});

test("prefers natural Myanmar phrase boundaries when splitting long captions", () => {
  const text = "သူဟာ အိမ်ထဲကို အမြန်ဝင်လာပြီး တံခါးကို ပိတ်လိုက်တယ်၊ ပြီးတော့ အခန်းထဲမှာ တစ်ယောက်ယောက် ရှိနေမလားဆိုတာကို သတိထားပြီး လိုက်ရှာနေခဲ့တယ်။";
  const cues = splitNarrationIntoCues(text);
  assert.ok(cues.length >= 1);
  assert.equal(cues.map(cue => cue.text).join(" "), text);
  assert.ok(cues.every(cue => Array.from(cue.text).length <= 42));
});
