#!/usr/bin/env node

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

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

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitter(minMs, maxMs) {
  const min = Math.max(0, Number(minMs) || 0);
  const max = Math.max(min, Number(maxMs) || min);
  return Math.floor(min + Math.random() * (max - min + 1));
}

function csvEscape(value) {
  const text = String(value ?? "");
  if (!/[",\n\r]/.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

function jsonLine(value) {
  return `${JSON.stringify(value)}\n`;
}

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

function addMonths(date, count) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1));
}

function addDays(date, count) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + count));
}

function monthRanges(startDate, endDate) {
  const ranges = [];
  let cursor = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1));
  while (cursor < endDate) {
    const next = addMonths(cursor, 1);
    ranges.push({
      kind: "month",
      since: ymd(cursor < startDate ? startDate : cursor),
      until: ymd(next > endDate ? endDate : next),
    });
    cursor = next;
  }
  return ranges;
}

function dayRanges(since, until) {
  const ranges = [];
  let cursor = new Date(`${since}T00:00:00.000Z`);
  const end = new Date(`${until}T00:00:00.000Z`);
  while (cursor < end) {
    const next = addDays(cursor, 1);
    ranges.push({ kind: "day", since: ymd(cursor), until: ymd(next) });
    cursor = next;
  }
  return ranges;
}

async function loadJsonl(filePath) {
  const byId = new Map();
  try {
    const contents = await fs.readFile(filePath, "utf8");
    for (const line of contents.split("\n")) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        if (item?.id) byId.set(String(item.id), item);
      } catch {}
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return [...byId.values()];
}

async function loadState(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
}

async function saveState(filePath, patch) {
  const prior = await loadState(filePath);
  const next = { ...prior, ...patch, updatedAt: new Date().toISOString() };
  await fs.writeFile(filePath, JSON.stringify(next, null, 2), "utf8");
  return next;
}

function compareTweetIdsDesc(a, b) {
  try {
    const aa = BigInt(a.id);
    const bb = BigInt(b.id);
    if (aa > bb) return -1;
    if (aa < bb) return 1;
    return 0;
  } catch {
    return String(b.id).localeCompare(String(a.id));
  }
}

async function writeCsv(filePath, tweets) {
  const header = [
    "id",
    "url",
    "username",
    "type",
    "created_at",
    "createdAtISO",
    "text",
    "likes",
    "retweets",
    "replies",
    "in_reply_to",
    "source",
    "capturedAt",
  ];
  const rows = tweets.sort(compareTweetIdsDesc).map((tweet) =>
    [
      tweet.id,
      tweet.url,
      tweet.username,
      tweet.type,
      tweet.created_at,
      tweet.createdAtISO,
      tweet.text,
      tweet.likes,
      tweet.retweets,
      tweet.replies,
      tweet.in_reply_to,
      tweet.source,
      tweet.capturedAt,
    ]
      .map(csvEscape)
      .join(","),
  );
  await fs.writeFile(filePath, `${header.join(",")}\n${rows.join("\n")}\n`, "utf8");
}

function parseTwitterDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function normalizeSearchTweet(tweet, username, range, query) {
  const id = String(tweet.id ?? "");
  return {
    id,
    url: tweet.url || `https://x.com/${username}/status/${id}`,
    username: tweet.author || username,
    type: tweet.in_reply_to ? "reply" : "tweet",
    created_at: tweet.created_at || null,
    createdAtISO: parseTwitterDate(tweet.created_at),
    displayTime: tweet.created_at || null,
    timeText: tweet.created_at || null,
    text: tweet.text || "",
    likes: tweet.likes ?? null,
    retweets: tweet.retweets ?? null,
    replies: tweet.replies ?? null,
    in_reply_to: tweet.in_reply_to || null,
    metrics: [
      tweet.replies != null ? `${tweet.replies} replies` : null,
      tweet.retweets != null ? `${tweet.retweets} reposts` : null,
      tweet.likes != null ? `${tweet.likes} likes` : null,
    ]
      .filter(Boolean)
      .join(", "),
    pinned: false,
    hasShowMore: false,
    mediaUrls: [],
    externalUrls: [],
    source: "twitter-search-adapter",
    searchRange: range,
    searchQuery: query,
  };
}

async function runSearch(command, query, count, timeoutMs) {
  const { stdout } = await execFileAsync(command, [
    "site",
    "twitter/search",
    query,
    String(count),
    "latest",
    "--json",
  ], {
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

async function captureRange(options, range, seenIds, completedKeys, saturatedRanges) {
  const key = `${range.kind}:${range.since}:${range.until}`;
  if (options.resume && completedKeys.has(key)) return { skipped: true, key, fresh: 0, count: 0 };

  const query = `from:${options.username} since:${range.since} until:${range.until}`;
  const result = await runSearch(options.command, query, options.count, options.timeoutMs);
  if (!result.success) {
    throw new Error(`search failed for ${key}: ${result.error || JSON.stringify(result)}`);
  }

  const tweets = (result.data?.tweets || []).map((tweet) =>
    normalizeSearchTweet(tweet, options.username, range, query),
  );
  const fresh = tweets
    .filter((tweet) => tweet.id && !seenIds.has(tweet.id))
    .map((tweet) => ({ ...tweet, capturedAt: new Date().toISOString(), runId: options.runId }));

  if (fresh.length) {
    await fs.appendFile(options.tweetsJsonl, fresh.map(jsonLine).join(""), "utf8");
    for (const tweet of fresh) seenIds.add(tweet.id);
  }

  completedKeys.add(key);
  if (tweets.length >= options.count) saturatedRanges.push({ ...range, count: tweets.length });

  const total = (await loadJsonl(options.tweetsJsonl)).length;
  await writeCsv(options.tweetsCsv, await loadJsonl(options.tweetsJsonl));
  await saveState(options.searchStateJson, {
    runId: options.runId,
    lastRange: range,
    lastRangeKey: key,
    lastRangeCount: tweets.length,
    lastRangeFresh: fresh.length,
    completedRanges: [...completedKeys],
    saturatedRanges,
    totalKnownTweets: total,
  });
  console.log(`[search-backfill] ${key} got=${tweets.length} fresh=${fresh.length} total=${total}`);

  return { key, count: tweets.length, fresh: fresh.length };
}

const positional = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const username = readArg("username", positional[0] || null);
if (!username) {
  console.error("Usage: node run_x_search_backfill.mjs <x_username>");
  process.exit(1);
}
const rootDir = process.cwd();
const outputDir = readArg("output-dir", path.join(rootDir, "x-capture-output", "users", `${username}-bb`));
await fs.mkdir(outputDir, { recursive: true });

const options = {
  username,
  outputDir,
  command: readArg("command", process.env.X_CAPTURE_BROWSER_COMMAND || "bb-chrome"),
  count: readNumberArg("count", 50),
  startDate: readArg("start-date", "2021-01-01"),
  endDate: readArg("end-date", ymd(addDays(new Date(), 1))),
  minDelayMs: readNumberArg("min-delay-ms", 20000),
  maxDelayMs: readNumberArg("max-delay-ms", 40000),
  timeoutMs: readNumberArg("timeout-ms", 180000),
  resume: readBooleanArg("resume", true),
  runId: `search-backfill-${Date.now()}`,
};
options.tweetsJsonl = path.join(outputDir, "tweets.jsonl");
options.tweetsCsv = path.join(outputDir, "tweets.csv");
options.searchStateJson = path.join(outputDir, "search_state.json");

const seenIds = new Set((await loadJsonl(options.tweetsJsonl)).map((tweet) => String(tweet.id)));
const priorState = await loadState(options.searchStateJson);
const completedKeys = new Set(options.resume ? priorState.completedRanges || [] : []);
const saturatedRanges = options.resume ? priorState.saturatedRanges || [] : [];

const start = new Date(`${options.startDate}T00:00:00.000Z`);
const end = new Date(`${options.endDate}T00:00:00.000Z`);
const months = monthRanges(start, end).reverse();

await saveState(options.searchStateJson, {
  runId: options.runId,
  startedAt: new Date().toISOString(),
  username,
  startDate: options.startDate,
  endDate: options.endDate,
  stopReason: null,
});

let processed = 0;
try {
  for (const month of months) {
    const monthResult = await captureRange(options, month, seenIds, completedKeys, saturatedRanges);
    processed += monthResult.skipped ? 0 : 1;
    if (!monthResult.skipped && monthResult.count >= options.count) {
      for (const day of dayRanges(month.since, month.until).reverse()) {
        await delay(jitter(options.minDelayMs, options.maxDelayMs));
        const dayResult = await captureRange(options, day, seenIds, completedKeys, saturatedRanges);
        processed += dayResult.skipped ? 0 : 1;
      }
    }
    await delay(jitter(options.minDelayMs, options.maxDelayMs));
  }

  const total = (await loadJsonl(options.tweetsJsonl)).length;
  const state = await saveState(options.searchStateJson, {
    finishedAt: new Date().toISOString(),
    stopReason: "complete",
    processedRangesThisRun: processed,
    totalKnownTweets: total,
  });
  console.log(JSON.stringify({ username, totalKnownTweets: total, processedRangesThisRun: processed, state }, null, 2));
} catch (error) {
  await saveState(options.searchStateJson, {
    finishedAt: new Date().toISOString(),
    stopReason: "error",
    error: error?.message ?? String(error),
    processedRangesThisRun: processed,
  });
  throw error;
}
