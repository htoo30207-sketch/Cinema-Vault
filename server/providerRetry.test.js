import test from "node:test";
import assert from "node:assert/strict";
import { getProviderRetryDelayMs } from "./providerRetry.js";

test("parses Groq compound minute-and-second retry windows", () => {
  const delay = getProviderRetryDelayMs(429, "Rate limit reached. Please try again in 7m34.895999999s.", "", 1);
  assert.equal(delay, 455896);
});

test("parses simple seconds retry windows", () => {
  assert.equal(getProviderRetryDelayMs(429, "Please try again in 12.5s.", "", 1), 13500);
});

test("prefers numeric Retry-After headers", () => {
  assert.equal(getProviderRetryDelayMs(429, "try again in 7m34s", "9", 1), 9000);
});

test("caps very long retry windows at fifteen minutes", () => {
  assert.equal(getProviderRetryDelayMs(429, "try again in 90m", "", 1), 900000);
});

test("uses bounded fallback for unstructured rate-limit errors", () => {
  assert.equal(getProviderRetryDelayMs(429, "rate limit reached", "", 2), 30000);
});

test("uses short incremental backoff for server errors", () => {
  assert.equal(getProviderRetryDelayMs(503, "temporarily unavailable", "", 3), 6000);
});
