import test from "node:test";
import assert from "node:assert/strict";
import { parseTesseractTsv } from "./videoOcr.js";

const header = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";

function row(wordNum, confidence, text, lineNum = 1) {
  return ["5", "1", "1", "1", String(lineNum), String(wordNum), "100", "200", "40", "30", String(confidence), text].join("\t");
}

test("parses clear Chinese subtitle words from Tesseract TSV", () => {
  const tsv = [
    header,
    row(1, 96.4, "他"),
    row(2, 93.2, "终于"),
    row(3, 92.3, "回到"),
    row(4, 96.7, "家")
  ].join("\n");

  const cues = parseTesseractTsv(tsv, 4);

  assert.equal(cues.length, 1);
  assert.equal(cues[0].text, "他 终于 回到 家");
  assert.equal(cues[0].timestampSeconds, 4);
  assert.ok(cues[0].confidence >= 80);
});

test("rejects OCR words below the clear-text confidence threshold", () => {
  const tsv = [header, row(1, 79.9, "待"), row(2, 65, "他")].join("\n");
  assert.deepEqual(parseTesseractTsv(tsv, 2), []);
});

test("keeps separate OCR lines separate", () => {
  const tsv = [
    header,
    row(1, 95, "他", 1),
    row(2, 94, "回家", 1),
    row(1, 93, "所有人", 2),
    row(2, 92, "都在等待", 2)
  ].join("\n");

  const cues = parseTesseractTsv(tsv, 7);
  assert.deepEqual(cues.map(cue => cue.text), ["他 回家", "所有人 都在等待"]);
});
