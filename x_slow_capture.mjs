const DEFAULT_PLUGIN_ROOT = process.env.X_CAPTURE_CHROME_PLUGIN_ROOT || null;
const DEFAULT_OUTPUT_ROOT =
  process.env.X_CAPTURE_OUTPUT_ROOT || new URL("./x-capture-output", import.meta.url).pathname;
const DEFAULT_BB_CHROME = process.env.X_CAPTURE_BROWSER_COMMAND || "bb-chrome";
const DEFAULT_BB_COMET = process.env.X_CAPTURE_COMET_COMMAND || "bb-comet";
const DEFAULT_BB_BROWSER = process.env.X_CAPTURE_BB_BROWSER_COMMAND || "bb-browser";

const DEFAULT_OPTIONS = {
  username: "example_user",
  targetUrl: null,
  outputRootDir: DEFAULT_OUTPUT_ROOT,
  outputDir: null,
  pluginRoot: DEFAULT_PLUGIN_ROOT,

  // full: keep scrolling until idle/maxScrolls. incremental: stop after known top rounds.
  mode: "full",
  maxScrolls: 200,
  maxIdleRounds: 8,
  stopAfterKnownRounds: 3,
  maxRunMs: null,
  maxNewTweets: null,
  includePinned: false,

  minDelayMs: 8000,
  maxDelayMs: 18000,
  initialDelayMs: 4000,
  emptySnapshotRetryMs: 3000,
  maxEmptySnapshotRetries: 2,
  scrollY: 720,
  saveSnapshots: false,
  progress: true,

  adapterTimeline: {
    command: DEFAULT_BB_CHROME,
    pageSize: 100,
    maxPages: 100,
    maxTweets: null,
    cursor: null,
    resume: true,
    maxEmptyPages: 12,
    minDelayMs: 15000,
    maxDelayMs: 30000,
    timeoutMs: 180000,
  },

  includeReplies: false,
  replies: {
    source: "adapter", // adapter | chrome
    adapterCommand: DEFAULT_BB_CHROME,
    fallbackAdapterCommand: DEFAULT_BB_COMET,
    secondFallbackAdapterCommand: DEFAULT_BB_BROWSER,
    maxPages: 2,
    limit: 20,
    onlyMissing: true,
    force: false,
    minDelayMs: 12000,
    maxDelayMs: 25000,
    maxThreadScrolls: 30,
    adapterTimeoutMs: 180000,
  },
};

const RISK_PATTERNS = [
  /rate limit/i,
  /too many requests/i,
  /temporarily restricted/i,
  /account.*locked/i,
  /unusual activity/i,
  /automated/i,
  /captcha/i,
  /arkose/i,
  /please verify/i,
  /verify.*human/i,
  /suspicious/i,
  /出了点问题/,
  /请稍后再试/,
  /请求过于频繁/,
  /异常活动/,
  /暂时受限/,
  /验证码/,
  /验证你是真人/,
  /账号已锁定/,
];

const LOGIN_PATTERNS = [
  /log in to x/i,
  /sign in to x/i,
  /登录到\s*X/,
  /登入\s*X/,
];

function normalizeWhitespace(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeUsername(value) {
  const raw = String(value ?? "").trim();
  if (!raw) throw new Error("username is required");

  try {
    const url = new URL(raw.startsWith("http") ? raw : `https://x.com/${raw}`);
    const part = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return part.replace(/^@/, "");
  } catch {
    return raw.replace(/^@/, "").replace(/^x\.com\//, "").split("/")[0];
  }
}

function targetUrlFor(username, targetUrl) {
  return targetUrl || `https://x.com/${normalizeUsername(username)}`;
}

function csvEscape(value) {
  const text = String(value ?? "");
  if (!/[",\n\r]/.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

function jsonLine(value) {
  return `${JSON.stringify(value)}\n`;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitter(minMs, maxMs) {
  const min = Math.max(0, Number(minMs) || 0);
  const max = Math.max(min, Number(maxMs) || min);
  return Math.floor(min + Math.random() * (max - min + 1));
}

function log(options, message) {
  if (options.progress) console.log(message);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function lineStartBefore(text, index) {
  const lineStart = text.lastIndexOf("\n", index);
  return lineStart === -1 ? 0 : lineStart + 1;
}

function articleStartBefore(snapshot, index) {
  const start = snapshot.lastIndexOf("- article", index);
  if (start === -1) return -1;
  return lineStartBefore(snapshot, start);
}

function articleEndAfter(snapshot, index) {
  const articleMatch = /\n\s*- article /g;
  articleMatch.lastIndex = index + 1;
  const nextArticle = articleMatch.exec(snapshot);
  if (nextArticle) return nextArticle.index;

  const nextMajor = snapshot
    .slice(index + 1)
    .search(/\n\s*-\s+(complementary|navigation|banner|main):/);
  if (nextMajor !== -1) return index + 1 + nextMajor;

  return snapshot.length;
}

function unquoteSnapshotString(line) {
  const firstQuote = line.indexOf('"');
  if (firstQuote === -1) return "";

  let escaped = false;
  for (let i = firstQuote + 1; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      return line.slice(firstQuote + 1, i).replace(/\\"/g, '"');
    }
  }
  return line.slice(firstQuote + 1).replace(/\\"/g, '"');
}

function extractGenericText(block, username, statusId) {
  const lines = block.split("\n");
  const pieces = [];
  let seenStatusTime = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.includes(`/url: /${username}/status/${statusId}`)) {
      seenStatusTime = true;
      continue;
    }
    if (!seenStatusTime) continue;
    if (line.startsWith("- button ")) continue;
    if (line.startsWith("- group ")) break;
    if (line.startsWith("- link ") && line.includes("/analytics")) break;

    if (line.startsWith("- generic: ")) {
      const value = normalizeWhitespace(line.slice("- generic: ".length).replace(/^"|"$/g, ""));
      if (value && value !== "·" && value !== `@${username}`) {
        pieces.push(value);
      }
    } else if (line.startsWith("- text: ")) {
      const value = normalizeWhitespace(line.slice("- text: ".length));
      if (value) pieces.push(value);
    } else if (line.startsWith("- generic ")) {
      const value = normalizeWhitespace(unquoteSnapshotString(line));
      if (value && !pieces.includes(value)) pieces.push(value);
    }
  }

  return normalizeWhitespace(pieces.join("\n"));
}

function extractTime(block, username, statusId) {
  const escapedUser = escapeRegExp(username);
  const re = new RegExp(
    `- link "([^"]+)":\\n\\s+- /url: /${escapedUser}/status/${statusId}\\n\\s+- time: ([^\\n]+)`,
  );
  const match = block.match(re);
  if (!match) return { displayTime: null, timeText: null };
  return {
    displayTime: normalizeWhitespace(match[1]),
    timeText: normalizeWhitespace(match[2]),
  };
}

function extractMetrics(block) {
  const match = block.match(/- group "([^"]+)":/);
  return match ? normalizeWhitespace(match[1]) : null;
}

function extractUrls(block) {
  const urls = new Set();
  const urlRe = /- \/url: ([^\n]+)/g;
  for (const match of block.matchAll(urlRe)) {
    const url = match[1].trim();
    if (!url || url.startsWith("/i/")) continue;
    urls.add(url);
  }
  return [...urls];
}

function articleBlocksFromSnapshot(snapshot) {
  const articles = [];
  const articleRe = /(^|\n)(\s*)- article /g;
  for (const match of snapshot.matchAll(articleRe)) {
    articles.push({
      start: match.index + (match[1] ? match[1].length : 0),
      indent: match[2].length,
    });
  }

  if (!articles.length) return [];

  const rootIndent = Math.min(...articles.map((article) => article.indent));
  const rootArticles = articles.filter((article) => article.indent === rootIndent);

  return rootArticles.map((article, index) => {
    const start = article.start;
    const end = rootArticles[index + 1]?.start ?? articleEndAfter(snapshot, start);
    return snapshot.slice(start, end);
  });
}

function extractPrimaryStatus(block) {
  const primaryRe =
    /- link "([^"]+)":\n\s+- \/url: \/([A-Za-z0-9_]{1,15})\/status\/(\d+)\n\s+- time: ([^\n]+)/g;
  const match = primaryRe.exec(block);
  if (!match) return null;

  return {
    displayTime: normalizeWhitespace(match[1]),
    username: match[2],
    statusId: match[3],
    timeText: normalizeWhitespace(match[4]),
  };
}

function parseAllTweetsFromSnapshot(snapshot) {
  const tweetsById = new Map();

  for (const block of articleBlocksFromSnapshot(snapshot)) {
    const primary = extractPrimaryStatus(block);
    if (!primary) continue;

    const { username, statusId, displayTime, timeText } = primary;
    if (tweetsById.has(statusId)) continue;

    const urls = extractUrls(block);
    const mediaUrls = urls.filter((url) => url.includes(`/status/${statusId}/photo/`));
    const externalUrls = urls.filter((url) => /^https?:\/\//.test(url));
    const text = extractGenericText(block, username, statusId);

    tweetsById.set(statusId, {
      id: statusId,
      url: `https://x.com/${username}/status/${statusId}`,
      username,
      displayTime,
      timeText,
      text,
      metrics: extractMetrics(block),
      pinned: block.includes("已置顶") || /pinned/i.test(block),
      hasShowMore: block.includes('button "显示更多"') || /show more/i.test(block),
      mediaUrls,
      externalUrls,
      capturedAt: new Date().toISOString(),
    });
  }

  return [...tweetsById.values()];
}

function parseTweetsFromSnapshot(snapshot, username) {
  const normalized = normalizeUsername(username).toLowerCase();
  return parseAllTweetsFromSnapshot(snapshot).filter(
    (tweet) => tweet.username.toLowerCase() === normalized,
  );
}

function findRisk(snapshot, currentUrl = "") {
  const loginUrl = /\/i\/flow\/login/.test(currentUrl);
  if (loginUrl) return "redirected_to_login";

  for (const pattern of LOGIN_PATTERNS) {
    if (pattern.test(snapshot)) return `login_wall:${pattern}`;
  }
  for (const pattern of RISK_PATTERNS) {
    if (pattern.test(snapshot)) return `risk_signal:${pattern}`;
  }
  return null;
}

function compareTweetIdsDesc(a, b) {
  try {
    const aa = BigInt(a.id ?? a);
    const bb = BigInt(b.id ?? b);
    if (aa > bb) return -1;
    if (aa < bb) return 1;
    return 0;
  } catch {
    return String(b.id ?? b).localeCompare(String(a.id ?? a));
  }
}

function resolveOptions(userOptions = {}) {
  const replies = { ...DEFAULT_OPTIONS.replies, ...(userOptions.replies ?? {}) };
  const adapterTimeline = {
    ...DEFAULT_OPTIONS.adapterTimeline,
    ...(userOptions.adapterTimeline ?? {}),
  };
  const options = { ...DEFAULT_OPTIONS, ...userOptions, replies, adapterTimeline };
  options.username = normalizeUsername(options.username);
  options.targetUrl = targetUrlFor(options.username, options.targetUrl);
  return options;
}

async function resolvePaths(fs, path, options) {
  const outputDir =
    options.outputDir || path.join(options.outputRootDir, "users", options.username);
  const paths = {
    outputDir,
    tweetsJsonl: path.join(outputDir, "tweets.jsonl"),
    tweetsCsv: path.join(outputDir, "tweets.csv"),
    stateJson: path.join(outputDir, "state.json"),
    summaryJson: path.join(outputDir, "summary.json"),
    snapshotsDir: path.join(outputDir, "snapshots"),
    threadsDir: path.join(outputDir, "threads"),
    adapterThreadsJsonl: path.join(outputDir, "threads_adapter.jsonl"),
    chromeThreadsJsonl: path.join(outputDir, "threads_chrome.jsonl"),
  };
  await fs.mkdir(paths.outputDir, { recursive: true });
  await fs.mkdir(paths.threadsDir, { recursive: true });
  if (options.saveSnapshots) await fs.mkdir(paths.snapshotsDir, { recursive: true });
  return paths;
}

async function fileExists(fs, filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJson(fs, filePath, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return fallback;
    throw error;
  }
}

async function readExistingIds(fs, jsonlPath) {
  const ids = new Set();
  try {
    const contents = await fs.readFile(jsonlPath, "utf8");
    for (const line of contents.split("\n")) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        if (item?.id) ids.add(String(item.id));
      } catch {
        // Keep going; a partial last line should not destroy a run.
      }
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return ids;
}

async function loadJsonl(fs, jsonlPath, idKey = "id") {
  const byId = new Map();
  try {
    const contents = await fs.readFile(jsonlPath, "utf8");
    for (const line of contents.split("\n")) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        const key = item?.[idKey] ?? item?.id;
        if (key) byId.set(String(key), item);
      } catch {
        // Ignore partial lines.
      }
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return [...byId.values()];
}

async function writeTweetsCsv(fs, csvPath, tweets) {
  const header = [
    "id",
    "url",
    "username",
    "displayTime",
    "timeText",
    "text",
    "metrics",
    "pinned",
    "hasShowMore",
    "mediaUrls",
    "externalUrls",
    "source",
    "capturedAt",
  ];
  const rows = tweets.sort(compareTweetIdsDesc).map((tweet) =>
    [
      tweet.id,
      tweet.url,
      tweet.username,
      tweet.displayTime,
      tweet.timeText,
      tweet.text,
      tweet.metrics,
      tweet.pinned,
      tweet.hasShowMore,
      (tweet.mediaUrls ?? []).join(" "),
      (tweet.externalUrls ?? []).join(" "),
      tweet.source,
      tweet.capturedAt,
    ]
      .map(csvEscape)
      .join(","),
  );
  await fs.writeFile(csvPath, `${header.join(",")}\n${rows.join("\n")}\n`, "utf8");
}

async function writeAdapterTweetsCsv(fs, csvPath, tweets) {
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
      tweet.source,
      tweet.capturedAt,
    ]
      .map(csvEscape)
      .join(","),
  );
  await fs.writeFile(csvPath, `${header.join(",")}\n${rows.join("\n")}\n`, "utf8");
}

async function writeState(fs, paths, patch) {
  const prior = (await readJson(fs, paths.stateJson, {})) ?? {};
  const next = {
    ...prior,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(paths.stateJson, JSON.stringify(next, null, 2), "utf8");
  return next;
}

async function ensureBrowser(options) {
  if (!options.pluginRoot) {
    throw new Error(
      "Chrome visible-page capture requires X_CAPTURE_CHROME_PLUGIN_ROOT. Adapter capture does not need it.",
    );
  }
  if (!globalThis.agent) {
    const { setupAtlasRuntime } = await import(
      `${options.pluginRoot}/scripts/browser-client.mjs`
    );
    await setupAtlasRuntime({ globals: globalThis });
  }
  if (!globalThis.browser) {
    globalThis.browser = await agent.browsers.get("extension");
  }
  await browser.nameSession("🔎 X slow capture");
}

async function ensureTab(targetUrl) {
  let currentUrl = "";
  if (typeof globalThis.tab === "undefined") {
    globalThis.tab = await browser.tabs.new();
  } else {
    try {
      currentUrl = await tab.url();
    } catch {
      globalThis.tab = await browser.tabs.new();
    }
  }
  try {
    if (currentUrl !== targetUrl) await tab.goto(targetUrl);
  } catch {
    globalThis.tab = await browser.tabs.new();
    await tab.goto(targetUrl);
  }
  await tab.playwright
    .waitForLoadState({ state: "domcontentloaded", timeoutMs: 15000 })
    .catch(() => {});
  return globalThis.tab;
}

async function appendFreshTweets(fs, jsonlPath, tweets, seenIds, extra = {}) {
  const fresh = tweets
    .filter((tweet) => !seenIds.has(tweet.id))
    .map((tweet) => ({ ...tweet, ...extra, capturedAt: new Date().toISOString() }));

  if (!fresh.length) return fresh;

  await fs.appendFile(jsonlPath, fresh.map(jsonLine).join(""), "utf8");
  for (const tweet of fresh) seenIds.add(tweet.id);
  return fresh;
}

function parseTwitterDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function normalizeAdapterTweet(tweet, username) {
  const id = String(tweet.id ?? "");
  return {
    id,
    url: tweet.url || `https://x.com/${username}/status/${id}`,
    username: tweet.author || username,
    type: tweet.type || "tweet",
    created_at: tweet.created_at || null,
    createdAtISO: parseTwitterDate(tweet.created_at),
    displayTime: tweet.created_at || null,
    timeText: tweet.created_at || null,
    text: tweet.text || "",
    likes: tweet.likes ?? null,
    retweets: tweet.retweets ?? null,
    replies: tweet.replies ?? null,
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
    source: "twitter-tweets-adapter",
  };
}

export async function runXUserTimelineAdapterCapture(userOptions = {}) {
  const options = resolveOptions(userOptions);
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const paths = await resolvePaths(fs, path, options);
  const startedAt = new Date().toISOString();
  const runId = `adapter-timeline-${Date.now()}`;
  const seenIds = await readExistingIds(fs, paths.tweetsJsonl);
  const priorState = (await readJson(fs, paths.stateJson, {})) ?? {};
  const adapterOptions = options.adapterTimeline;
  let cursor =
    adapterOptions.cursor ??
    (adapterOptions.resume ? priorState.adapterTimelineNextCursor ?? null : null);
  let stopReason = "max_pages_reached";
  let totalFresh = 0;
  let page = 0;
  let pagesProcessed = 0;
  let lastResultId = null;
  let emptyPageStreak = 0;
  const seenCursors = new Set(cursor ? [cursor] : []);

  for (; page < adapterOptions.maxPages; page += 1) {
    pagesProcessed += 1;
    const args = [
      "site",
      "twitter/tweets",
      options.username,
      String(adapterOptions.pageSize),
    ];
    if (cursor) args.push(cursor);
    args.push("--json");

    log(
      options,
      `[adapter-timeline] ${options.username} page=${page + 1} cursor=${cursor ? "yes" : "start"}`,
    );

    let result;
    try {
      result = await execFileJson(adapterOptions.command, args, adapterOptions.timeoutMs);
    } catch (error) {
      stopReason = "adapter_error";
      await writeState(fs, paths, {
        adapterTimelineRunId: runId,
        adapterTimelineStartedAt: startedAt,
        adapterTimelineLastError: error?.message ?? String(error),
        adapterTimelineLastStdout: error?.stdout ?? "",
        adapterTimelineLastStderr: error?.stderr ?? "",
        adapterTimelineNextCursor: cursor,
        adapterTimelineStopReason: stopReason,
      });
      throw error;
    }

    const parsed = result.parsed;
    if (!parsed?.success) {
      stopReason = "adapter_unsuccessful";
      await writeState(fs, paths, {
        adapterTimelineRunId: runId,
        adapterTimelineStartedAt: startedAt,
        adapterTimelineLastResult: parsed ?? result.stdout,
        adapterTimelineNextCursor: cursor,
        adapterTimelineStopReason: stopReason,
      });
      break;
    }

    const data = parsed.data ?? {};
    lastResultId = parsed.id ?? lastResultId;
    const tweets = Array.isArray(data.tweets)
      ? data.tweets.map((tweet) => normalizeAdapterTweet(tweet, options.username))
      : [];
    const fresh = await appendFreshTweets(fs, paths.tweetsJsonl, tweets, seenIds, {
      runId,
    });
    totalFresh += fresh.length;

    const allTweets = await loadJsonl(fs, paths.tweetsJsonl);
    await writeAdapterTweetsCsv(fs, paths.tweetsCsv, allTweets);

    const nextCursor = data.next_cursor || null;
    if (tweets.length) {
      emptyPageStreak = 0;
    } else {
      emptyPageStreak += 1;
    }
    await writeState(fs, paths, {
      adapterTimelineRunId: runId,
      adapterTimelineStartedAt: startedAt,
      adapterTimelineLastPage: page + 1,
      adapterTimelineLastResultId: lastResultId,
      adapterTimelineLastCursor: cursor,
      adapterTimelineNextCursor: nextCursor,
      adapterTimelineLastPageTweetCount: tweets.length,
      adapterTimelineLastPageFreshCount: fresh.length,
      adapterTimelineEmptyPageStreak: emptyPageStreak,
      adapterTimelineTotalKnownTweets: allTweets.length,
      adapterTimelineTotalFreshThisRun: totalFresh,
      adapterTimelineStopReason: null,
    });

    log(
      options,
      `[adapter-timeline] ${options.username} page=${page + 1} got=${tweets.length} fresh=${fresh.length} total=${allTweets.length}`,
    );

    if (adapterOptions.maxTweets && allTweets.length >= adapterOptions.maxTweets) {
      stopReason = "max_tweets_reached";
      break;
    }
    if (!nextCursor) {
      stopReason = "no_next_cursor";
      cursor = null;
      break;
    }

    if (seenCursors.has(nextCursor)) {
      stopReason = "repeated_cursor";
      cursor = nextCursor;
      break;
    }

    if (!tweets.length && emptyPageStreak >= adapterOptions.maxEmptyPages) {
      stopReason = "empty_pages_exhausted";
      cursor = nextCursor;
      break;
    }

    seenCursors.add(nextCursor);
    cursor = nextCursor;
    await delay(jitter(adapterOptions.minDelayMs, adapterOptions.maxDelayMs));
  }

  const allTweets = await loadJsonl(fs, paths.tweetsJsonl);
  await writeAdapterTweetsCsv(fs, paths.tweetsCsv, allTweets);
  const state = await writeState(fs, paths, {
    adapterTimelineRunId: runId,
    adapterTimelineStartedAt: startedAt,
    adapterTimelineFinishedAt: new Date().toISOString(),
    adapterTimelinePagesProcessed: pagesProcessed,
    adapterTimelineNextCursor: cursor,
    adapterTimelineEmptyPageStreak: emptyPageStreak,
    adapterTimelineTotalKnownTweets: allTweets.length,
    adapterTimelineTotalFreshThisRun: totalFresh,
    adapterTimelineStopReason: stopReason,
  });
  const result = {
    username: options.username,
    source: "twitter/tweets",
    command: adapterOptions.command,
    startedAt,
    finishedAt: new Date().toISOString(),
    stopReason,
    pagesProcessed,
    totalFresh,
    totalKnownTweets: allTweets.length,
    nextCursor: cursor,
    files: {
      outputDir: paths.outputDir,
      tweetsJsonl: paths.tweetsJsonl,
      tweetsCsv: paths.tweetsCsv,
      stateJson: paths.stateJson,
      summaryJson: paths.summaryJson,
    },
    state,
  };
  await fs.writeFile(paths.summaryJson, JSON.stringify(result, null, 2), "utf8");
  return result;
}

export async function runXUserTimelineCapture(userOptions = {}) {
  const options = resolveOptions(userOptions);
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const paths = await resolvePaths(fs, path, options);
  const startedAt = new Date().toISOString();
  const runId = `timeline-${Date.now()}`;

  await ensureBrowser(options);
  await ensureTab(options.targetUrl);
  if (options.initialDelayMs) await delay(options.initialDelayMs);

  const seenIds = await readExistingIds(fs, paths.tweetsJsonl);
  let idleRounds = 0;
  let knownRounds = 0;
  let stopReason = "max_scrolls_reached";
  let freshTotal = 0;
  const startMs = Date.now();

  for (let round = 0; round <= options.maxScrolls; round += 1) {
    if (options.maxRunMs && Date.now() - startMs > options.maxRunMs) {
      stopReason = "max_run_ms_reached";
      break;
    }

    let currentUrl = await tab.url().catch(() => "");
    let snapshot = await tab.playwright.domSnapshot();
    let risk = findRisk(snapshot, currentUrl);
    if (risk) {
      stopReason = risk;
      break;
    }

    let tweets = parseTweetsFromSnapshot(snapshot, options.username);
    if (!options.includePinned) {
      tweets = tweets.filter((tweet) => !tweet.pinned);
    }
    for (
      let retry = 0;
      tweets.length === 0 && retry < options.maxEmptySnapshotRetries;
      retry += 1
    ) {
      await delay(options.emptySnapshotRetryMs);
      currentUrl = await tab.url().catch(() => "");
      snapshot = await tab.playwright.domSnapshot();
      risk = findRisk(snapshot, currentUrl);
      if (risk) break;
      tweets = parseTweetsFromSnapshot(snapshot, options.username);
      if (!options.includePinned) {
        tweets = tweets.filter((tweet) => !tweet.pinned);
      }
    }
    if (risk) {
      stopReason = risk;
      break;
    }

    if (options.saveSnapshots) {
      await fs.writeFile(
        path.join(paths.snapshotsDir, `${String(round).padStart(4, "0")}.txt`),
        snapshot,
        "utf8",
      );
    }

    const fresh = await appendFreshTweets(fs, paths.tweetsJsonl, tweets, seenIds, {
      source: "timeline-chrome",
      captureMode: options.mode,
      runId,
    });
    freshTotal += fresh.length;

    if (fresh.length) {
      idleRounds = 0;
      knownRounds = 0;
    } else {
      idleRounds += 1;
      if (tweets.length) knownRounds += 1;
    }

    const allTweets = await loadJsonl(fs, paths.tweetsJsonl);
    await writeTweetsCsv(fs, paths.tweetsCsv, allTweets);
    await writeState(fs, paths, {
      username: options.username,
      targetUrl: options.targetUrl,
      lastMode: options.mode,
      lastRunId: runId,
      lastRound: round,
      totalUniqueTweets: allTweets.length,
      newestTweetId: allTweets.sort(compareTweetIdsDesc)[0]?.id ?? null,
      oldestTweetId: allTweets.sort(compareTweetIdsDesc).at(-1)?.id ?? null,
      freshTweetsThisRun: freshTotal,
      idleRounds,
      knownRounds,
      lastStopReason: null,
    });

    log(
      options,
      `[timeline] ${options.username} round=${round} visible=${tweets.length} fresh=${fresh.length} total=${allTweets.length}`,
    );

    if (options.maxNewTweets && freshTotal >= options.maxNewTweets) {
      stopReason = "max_new_tweets_reached";
      break;
    }
    if (options.mode === "incremental" && knownRounds >= options.stopAfterKnownRounds) {
      stopReason = "known_top_reached";
      break;
    }
    if (options.mode !== "incremental" && idleRounds >= options.maxIdleRounds) {
      stopReason = "no_new_tweets";
      break;
    }
    if (round === options.maxScrolls) break;

    await delay(jitter(options.minDelayMs, options.maxDelayMs));
    await tab.cua.scroll({
      x: 600,
      y: 700,
      scrollX: 0,
      scrollY: options.scrollY,
    });
  }

  const allTweets = await loadJsonl(fs, paths.tweetsJsonl);
  await writeTweetsCsv(fs, paths.tweetsCsv, allTweets);
  const state = await writeState(fs, paths, {
    username: options.username,
    targetUrl: options.targetUrl,
    lastMode: options.mode,
    lastRunId: runId,
    totalUniqueTweets: allTweets.length,
    newestTweetId: allTweets.sort(compareTweetIdsDesc)[0]?.id ?? null,
    oldestTweetId: allTweets.sort(compareTweetIdsDesc).at(-1)?.id ?? null,
    freshTweetsThisRun: freshTotal,
    lastStopReason: stopReason,
  });

  const result = {
    username: options.username,
    mode: options.mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    totalUniqueTweets: allTweets.length,
    freshTweetsThisRun: freshTotal,
    stopReason,
    files: {
      tweetsJsonl: paths.tweetsJsonl,
      tweetsCsv: paths.tweetsCsv,
      stateJson: paths.stateJson,
      summaryJson: paths.summaryJson,
    },
    state,
  };
  await fs.writeFile(paths.summaryJson, JSON.stringify(result, null, 2), "utf8");
  return result;
}

export async function runXThreadChromeCapture(userOptions = {}) {
  const options = resolveOptions(userOptions);
  if (!options.tweetId && !options.tweetUrl) {
    throw new Error("runXThreadChromeCapture requires tweetId or tweetUrl");
  }

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const paths = await resolvePaths(fs, path, options);
  const tweetId = String(options.tweetId || options.tweetUrl.match(/status\/(\d+)/)?.[1]);
  const tweetUrl =
    options.tweetUrl || `https://x.com/${options.username}/status/${tweetId}`;
  const threadJsonl = path.join(paths.threadsDir, `${tweetId}.chrome.jsonl`);
  const seenIds = await readExistingIds(fs, threadJsonl);
  let idleRounds = 0;
  let stopReason = "max_thread_scrolls_reached";
  let freshTotal = 0;

  await ensureBrowser(options);
  await ensureTab(tweetUrl);
  if (options.initialDelayMs) await delay(options.initialDelayMs);

  for (let round = 0; round <= options.replies.maxThreadScrolls; round += 1) {
    let currentUrl = await tab.url().catch(() => "");
    let snapshot = await tab.playwright.domSnapshot();
    let risk = findRisk(snapshot, currentUrl);
    if (risk) {
      stopReason = risk;
      break;
    }

    let parsedItems = parseAllTweetsFromSnapshot(snapshot);
    for (
      let retry = 0;
      parsedItems.length === 0 && retry < options.maxEmptySnapshotRetries;
      retry += 1
    ) {
      await delay(options.emptySnapshotRetryMs);
      currentUrl = await tab.url().catch(() => "");
      snapshot = await tab.playwright.domSnapshot();
      risk = findRisk(snapshot, currentUrl);
      if (risk) break;
      parsedItems = parseAllTweetsFromSnapshot(snapshot);
    }
    if (risk) {
      stopReason = risk;
      break;
    }

    const visibleItems = parsedItems.map((tweet) => ({
      ...tweet,
      rootTweetId: tweetId,
      rootTweetUrl: tweetUrl,
      relation: tweet.id === tweetId ? "root" : "visible_thread_item",
      source: "thread-chrome",
    }));
    const fresh = await appendFreshTweets(fs, threadJsonl, visibleItems, seenIds);
    if (fresh.length) {
      await fs.appendFile(paths.chromeThreadsJsonl, fresh.map(jsonLine).join(""), "utf8");
      freshTotal += fresh.length;
      idleRounds = 0;
    } else {
      idleRounds += 1;
      if (idleRounds >= options.maxIdleRounds) {
        stopReason = "no_new_thread_items";
        break;
      }
    }

    log(
      options,
      `[thread:chrome] ${tweetId} round=${round} visible=${visibleItems.length} fresh=${fresh.length}`,
    );

    if (round === options.replies.maxThreadScrolls) break;
    await delay(jitter(options.replies.minDelayMs, options.replies.maxDelayMs));
    await tab.cua.scroll({
      x: 600,
      y: 700,
      scrollX: 0,
      scrollY: options.scrollY,
    });
  }

  return {
    tweetId,
    tweetUrl,
    source: "chrome",
    freshThreadItems: freshTotal,
    stopReason,
    file: threadJsonl,
  };
}

async function execFileJson(command, args, timeoutMs) {
  const childProcess = await import("node:child_process");
  const util = await import("node:util");
  const execFile = util.promisify(childProcess.execFile);
  const { stdout, stderr } = await execFile(command, args, {
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  let parsed = null;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    // Keep raw stdout for tools that print progress before JSON.
  }
  return { stdout, stderr, parsed };
}

export async function runXThreadAdapterCapture(userOptions = {}) {
  const options = resolveOptions(userOptions);
  if (!options.tweetId && !options.tweetUrl) {
    throw new Error("runXThreadAdapterCapture requires tweetId or tweetUrl");
  }

  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const paths = await resolvePaths(fs, path, options);
  const tweetId = String(options.tweetId || options.tweetUrl.match(/status\/(\d+)/)?.[1]);
  const tweetUrl =
    options.tweetUrl || `https://x.com/${options.username}/status/${tweetId}`;
  const outPath = path.join(paths.threadsDir, `${tweetId}.adapter.json`);
  const commands = [
    options.replies.adapterCommand,
    options.replies.fallbackAdapterCommand,
    options.replies.secondFallbackAdapterCommand,
  ].filter(Boolean);
  const args = ["site", "twitter/thread", tweetUrl, String(options.replies.maxPages), "--json"];
  const startedAt = new Date().toISOString();
  const attempts = [];

  for (const command of commands) {
    try {
      const result = await execFileJson(command, args, options.replies.adapterTimeoutMs);
      const record = {
        tweetId,
        tweetUrl,
        source: "adapter",
        adapterCommand: command,
        args,
        startedAt,
        capturedAt: new Date().toISOString(),
        ok: true,
        attempts,
        stderr: result.stderr,
        result: result.parsed ?? result.stdout,
      };
      await fs.writeFile(outPath, JSON.stringify(record, null, 2), "utf8");
      await fs.appendFile(paths.adapterThreadsJsonl, jsonLine(record), "utf8");
      return { tweetId, tweetUrl, source: "adapter", ok: true, adapterCommand: command, file: outPath };
    } catch (error) {
      attempts.push({
        command,
        ok: false,
        error: error?.message ?? String(error),
        stdout: error?.stdout ?? "",
        stderr: error?.stderr ?? "",
        capturedAt: new Date().toISOString(),
      });
    }
  }

  const record = {
    tweetId,
    tweetUrl,
    source: "adapter",
    adapterCommand: commands[0] ?? null,
    args,
    startedAt,
    capturedAt: new Date().toISOString(),
    ok: false,
    attempts,
    error: attempts.at(-1)?.error ?? "No adapter command configured",
  };
  await fs.writeFile(outPath, JSON.stringify(record, null, 2), "utf8");
  await fs.appendFile(paths.adapterThreadsJsonl, jsonLine(record), "utf8");
  return { tweetId, tweetUrl, source: "adapter", ok: false, file: outPath, error: record.error };
}

export async function runXRepliesForCapturedTweets(userOptions = {}) {
  const options = resolveOptions(userOptions);
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const paths = await resolvePaths(fs, path, options);
  const tweets = (await loadJsonl(fs, paths.tweetsJsonl))
    .filter((tweet) => tweet.username?.toLowerCase() === options.username.toLowerCase())
    .sort(compareTweetIdsDesc);

  const selected = [];
  for (const tweet of tweets) {
    if (selected.length >= options.replies.limit) break;
    const adapterPath = path.join(paths.threadsDir, `${tweet.id}.adapter.json`);
    const chromePath = path.join(paths.threadsDir, `${tweet.id}.chrome.jsonl`);
    const alreadyDone =
      options.replies.source === "adapter"
        ? await fileExists(fs, adapterPath)
        : await fileExists(fs, chromePath);
    if (options.replies.onlyMissing && alreadyDone && !options.replies.force) continue;
    selected.push(tweet);
  }

  const results = [];
  for (const tweet of selected) {
    let result;
    if (options.replies.source === "chrome") {
      result = await runXThreadChromeCapture({
        ...options,
        tweetId: tweet.id,
        tweetUrl: tweet.url,
      });
    } else {
      result = await runXThreadAdapterCapture({
        ...options,
        tweetId: tweet.id,
        tweetUrl: tweet.url,
      });
    }
    results.push(result);
    await delay(jitter(options.replies.minDelayMs, options.replies.maxDelayMs));
  }

  await writeState(fs, paths, {
    lastRepliesRunAt: new Date().toISOString(),
    lastRepliesSource: options.replies.source,
    lastRepliesLimit: options.replies.limit,
    lastRepliesProcessed: results.length,
  });

  return {
    username: options.username,
    source: options.replies.source,
    processed: results.length,
    results,
    files: {
      threadsDir: paths.threadsDir,
      adapterThreadsJsonl: paths.adapterThreadsJsonl,
      chromeThreadsJsonl: paths.chromeThreadsJsonl,
    },
  };
}

export async function runXUserArchive(userOptions = {}) {
  const options = resolveOptions(userOptions);
  const timeline = await runXUserTimelineCapture(options);
  let replies = null;
  if (options.includeReplies) {
    replies = await runXRepliesForCapturedTweets(options);
  }
  return { timeline, replies };
}

// Backward-compatible name from the first version.
export async function runXSlowCapture(userOptions = {}) {
  return runXUserTimelineCapture(userOptions);
}

export { parseTweetsFromSnapshot, parseAllTweetsFromSnapshot, findRisk };
