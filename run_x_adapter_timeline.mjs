#!/usr/bin/env node

import { runXUserTimelineAdapterCapture } from "./x_slow_capture.mjs";

function readArg(name, fallback = null) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  if (found) return found.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index !== -1 && process.argv[index + 1]) return process.argv[index + 1];
  return fallback;
}

function readNumberArg(name, fallback) {
  const value = readArg(name, null);
  if (value == null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`--${name} must be a number`);
  return parsed;
}

function readBooleanArg(name, fallback) {
  const value = readArg(name, null);
  if (value == null) return fallback;
  return !["0", "false", "no"].includes(String(value).toLowerCase());
}

const positional = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const username = readArg("username", positional[0] || null);
if (!username) {
  console.error("Usage: node run_x_adapter_timeline.mjs <x_username>");
  process.exit(1);
}
const outputDir = readArg("output-dir", null);

const result = await runXUserTimelineAdapterCapture({
  username,
  outputDir,
  progress: readBooleanArg("progress", true),
  adapterTimeline: {
    command: readArg("command", process.env.X_CAPTURE_BROWSER_COMMAND || "bb-chrome"),
    pageSize: readNumberArg("page-size", 100),
    maxPages: readNumberArg("max-pages", 100),
    maxTweets: readNumberArg("max-tweets", null),
    cursor: readArg("cursor", null),
    resume: readBooleanArg("resume", true),
    maxEmptyPages: readNumberArg("max-empty-pages", 12),
    minDelayMs: readNumberArg("min-delay-ms", 15000),
    maxDelayMs: readNumberArg("max-delay-ms", 30000),
    timeoutMs: readNumberArg("timeout-ms", 180000),
  },
});

console.log(JSON.stringify(result, null, 2));
