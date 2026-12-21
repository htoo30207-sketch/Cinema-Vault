/**
 * Waveform-based narration timing cleanup.
 *
 * Detects low-energy leading/trailing silence from the actual PCM waveform
 * before measuring cue duration. This makes each narration cue begin at its
 * first audible speech and end after its final audible speech, rather than
 * including encoder/TTS padding in the video timing calculation.
 */
export function buildWaveformSyncFilters(options = {}) {
  const thresholdDb = Number.isFinite(options.thresholdDb) ? options.thresholdDb : -48;
  const startDuration = Number.isFinite(options.startDuration) ? options.startDuration : 0.06;
  const stopDuration = Number.isFinite(options.stopDuration) ? options.stopDuration : 0.12;
  if (thresholdDb < -90 || thresholdDb > -10 ||
      startDuration < 0.02 || startDuration > 1 ||
      stopDuration < 0.02 || stopDuration > 1) {
    throw new Error("Invalid waveform sync settings.");
  }
  return [
    "silenceremove=start_periods=1:start_duration=" + startDuration.toFixed(2) +
      ":start_threshold=" + thresholdDb + "dB:stop_periods=1:stop_duration=" +
      stopDuration.toFixed(2) + ":stop_threshold=" + thresholdDb +
      "dB:detection=rms:window=0.02"
  ];
}
