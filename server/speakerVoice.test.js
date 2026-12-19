import test from "node:test";
import assert from "node:assert/strict";
import { parseSpeakerCue, resolveSpeakerVoice, stripSpeakerLabels, validateSpeakerVoiceMap } from "./speakerVoice.js";

test("speaker labels are separated from dialogue for TTS and captions", () => {
  assert.deepEqual(parseSpeakerCue("မေ: ကျွန်မ အိမ်ပြန်မလို့ပါ။"), { speaker: "မေ", text: "ကျွန်မ အိမ်ပြန်မလို့ပါ။" });
  assert.equal(stripSpeakerLabels("ကျော်: မင်္ဂလာပါ။\nမေ: နေကောင်းလား။"), "မင်္ဂလာပါ။နေကောင်းလား။");
});

test("speaker voice mappings accept only Thiha and Nilar", () => {
  assert.deepEqual(validateSpeakerVoiceMap({ ကျော်: "my-MM-ThihaNeural", မေ: "my-MM-NilarNeural" }), { ကျော်: "my-MM-ThihaNeural", မေ: "my-MM-NilarNeural" });
  assert.throws(() => validateSpeakerVoiceMap({ မေ: "gemini:charon" }), /Thiha or Nilar/i);
  assert.throws(() => validateSpeakerVoiceMap(["my-MM-ThihaNeural"]), /object/i);
});

test("unlabelled narration keeps the existing default voice path", () => {
  assert.equal(parseSpeakerCue("မင်္ဂလာပါ။"), null);
  assert.deepEqual(validateSpeakerVoiceMap(undefined), {});
  const map = validateSpeakerVoiceMap({ ကျော်: "my-MM-ThihaNeural", မေ: "my-MM-NilarNeural" });
  assert.equal(resolveSpeakerVoice("ကျော်", map), "my-MM-ThihaNeural");
  assert.equal(resolveSpeakerVoice("မေ", map), "my-MM-NilarNeural");
  assert.equal(resolveSpeakerVoice("", map), "my-MM-ThihaNeural");
});
