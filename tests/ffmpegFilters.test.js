import test from "node:test";
import assert from "node:assert/strict";
import { joinFilterChain, joinFilterGraph } from "../server/ffmpegFilters.js";

test("joinFilterChain removes optional empty filter entries", () => {
  assert.equal(joinFilterChain(["fps=30", "", null, "  ", "subtitles=filename='captions.srt'"]), "fps=30,subtitles=filename='captions.srt'");
  assert.equal(joinFilterChain(["", null, undefined]), "");
  assert.equal(joinFilterChain([["atempo=1.1", ""], ["volume=0.9"]]), "atempo=1.1,volume=0.9");
});

test("joinFilterGraph removes blank graph sections and rejects an empty graph", () => {
  assert.equal(joinFilterGraph(["[0:v]fps=30[out]", "", "[out]null[vout]"]), "[0:v]fps=30[out];[out]null[vout]");
  assert.throws(() => joinFilterGraph(["", "  "]), /empty filter component/);
  assert.throws(() => joinFilterGraph(["[0:v]fps=30[out]", "[out],,null[vout]"]), /empty filter component/);
});
