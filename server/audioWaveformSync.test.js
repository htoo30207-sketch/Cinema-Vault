import test from "node:test";
import assert from "node:assert/strict";
import { buildWaveformSyncFilters } from "./audioWaveformSync.js";

test("waveform sync trims leading and trailing low-energy silence", () => {
  const filters = buildWaveformSyncFilters();
  assert.equal(filters.length, 1);
  assert.match(filters[0], /silenceremove=/);
  assert.match(filters[0], /start_periods=1/);
  assert.match(filters[0], /stop_periods=1/);
  assert.match(filters[0], /detection=rms/);
});

test("waveform sync rejects unsafe thresholds and durations", () => {
  assert.throws(() => buildWaveformSyncFilters({ thresholdDb: -100 }));
  assert.throws(() => buildWaveformSyncFilters({ startDuration: 2 }));
});
