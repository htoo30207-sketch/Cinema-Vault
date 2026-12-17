import test from "node:test";
import assert from "node:assert/strict";
import { extractClearSubtitleText } from "./videoOcr.js";

test("OpenAI OCR module exposes the extraction function", () => {
  assert.equal(typeof extractClearSubtitleText, "function");
});
