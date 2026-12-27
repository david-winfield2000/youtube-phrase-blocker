"use strict";

// YouTube page structure. If the filter stops working, repair this section first.
const PAGES = ["/", "/watch", "/results"];
const CARDS = [
  "ytd-rich-item-renderer", // home
  "ytd-video-renderer", // search
  "ytd-grid-video-renderer", // search shelves
  "yt-lockup-view-model", // sidebar
  "ytm-shorts-lockup-view-model", // Shorts
].join(",");
const LINK = 'a[href*="/watch?v="], a[href*="/shorts/"]';
const VIDEO_ID = /(?:[?&]v=|\/shorts\/)([\w-]{11})/;
const TITLE = "h3";

const ATTRIBUTE = "data-phrase-blocker";
const STEP_ATTRIBUTE = "data-phrase-blocker-step"; // text in the grey box
const API = "https://www.googleapis.com/youtube/v3/videos";
const MUSIC_CATEGORY = "10";
const BATCH_SIZE = 50; // API maximum
const BATCH_DELAY_MS = 200;
const TIME_LIMIT_MS = 10 * 1000; // after this, show the video
const PAUSE_MS = 5 * 60 * 1000;

// The request that the "Show transcript" button sends. It is not an official API.
const TRANSCRIPT_URL = "https://www.youtube.com/youtubei/v1/get_panel?prettyPrint=false";
const TRANSCRIPT_PANEL = "PAmodern_transcript_view";
const FALLBACK_CLIENT_VERSION = "2.20261222.00.00";
const COUNTS_KEY = "matches:"; // storage key prefix for the number of matches
const MIN_TRANSCRIPT_MATCHES = 3;
const MIN_SHORT_VIDEO_MATCHES = 2;
const SHORT_VIDEO_SECONDS = 10 * 60;
const MAX_TRANSCRIPT_REQUESTS = 2;
const TRANSCRIPT_PAUSE_MS = 30 * 60 * 1000;
const BLOCK_STATUSES = [0, 403, 429]; // 0 is a redirect to the "sorry" page
const MAX_FAILED_VIDEOS = 3; // in sequence, before a pause

let phrases = []; // blacklist: [{ text, regex }]
let whitelist = []; // [{ text, regex }]
let allTags = []; // the two lists together, to count matches in transcripts
let allowMusic = true;
let enabled = true;
let scanPlanned = false;
let apiKey = "";
let apiError = null; // { message, until }
let batchTimer = null;
const queue = new Set(); // video IDs that wait for a request
const requested = new Set(); // video IDs
const timedOut = new Set(); // video IDs
const details = new Map(); // video ID -> { isMusic, tags, description }
let transcriptError = null; // { message, until }
let activeTranscripts = 0;
let failedVideos = 0;
const transcriptQueue = []; // video IDs
const transcriptRequested = new Set(); // video IDs
const transcriptCounts = new Map(); // video ID -> { counts: { phrase: number }, seconds }
const timers = new Set(); // video IDs with a time limit
const logged = new Map(); // video ID -> reasons already written

// Returns a pattern for the forms of a word: "code" -> code, codes, coded, coder, coding.
function wordForms(word) {
  const start = RegExp.escape(word.slice(0, -1));
  const last = RegExp.escape(word.slice(-1));
  const endsInY = /[^aeiou]y$/i.test(word);
  // Short words get plurals only: "car" must not match "caring".
  if (!/[a-z]{4}$/i.test(word)) return endsInY ? `${start}(?:y|ys|ies)` : `${start}${last}(?:s|es)?`;
  if (endsInY) return `${start}(?:y|ys|ies|ied|iers?|ying)`;
  if (/e$/i.test(word)) return `${start}(?:e|es|ed|ers?|ings?)`;
  // The last letter can double: "scam" -> "scammer".
  return `${start}${last}(?:s|es|${last}?(?:ed|ers?|ings?))?`;
}

// If you change these rules, also change COUNTS_KEY, because stored counts use them.
function compile(text) {
  const words = text.trim().split(/\s+/);
  const forms = wordForms(words.pop());
  // Words can also be joined: "rocket league" -> "#RocketLeague", "rocket-league".
  const pattern = [...words.map(RegExp.escape), forms].join("[\\s_-]*");
  // Full words only: "war" must not match "software".
  return { text, regex: new RegExp(`(?<![\\p{L}\\p{N}_])${pattern}(?![\\p{L}\\p{N}_])`, "iu") };
}

function findReasons(list, source, text) {
  return list.filter((p) => p.regex.test(text)).map((p) => `${source}: "${p.text}"`);
}

// Each video has one entry, in the category of the list that matched.
function writeLog(id, title, list, reasons) {
  const key = [list, ...reasons].join();
  if (logged.get(id) === key) return;
  logged.set(id, key);
  // One storage key for each video, so that tabs do not overwrite each other.
  browser.storage.local.set({ [`log:${id}`]: { title, list, reasons, date: Date.now() } });
}

async function fetchDetails(ids) {
  const query = new URLSearchParams({
    part: "snippet",
    fields: "items(id,snippet(categoryId,description,tags))",
    id: ids.join(),
  });
  const response = await fetch(`${API}?${query}`, {
    credentials: "omit",
    headers: { "X-Goog-Api-Key": apiKey },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? `HTTP ${response.status}`);
  return new Map(
    body.items.map(({ id, snippet }) => [
      id,
      {
        isMusic: snippet.categoryId === MUSIC_CATEGORY,
        tags: (snippet.tags ?? []).join(", "), // the comma prevents a match across two tags
        description: snippet.description ?? "",
      },
    ]),
  );
}

async function runBatch(ids) {
  const stored = await browser.storage.local.get(ids.map((id) => `video:${id}`));
  const missing = [];
  for (const id of ids) {
    const video = stored[`video:${id}`];
    if (video) details.set(id, video);
    else missing.push(id);
  }
  if (missing.length) {
    const key = apiKey;
    try {
      const found = await fetchDetails(missing);
      if (apiError) browser.storage.local.remove("apiError"); // it works again
      for (const id of missing) details.set(id, found.get(id) ?? { isMusic: false, tags: "", description: "" });
      browser.storage.local.set(
        Object.fromEntries([...found].map(([id, video]) => [`video:${id}`, video])),
      );
    } catch (error) {
      for (const id of missing) requested.delete(id); // try again after the pause
      if (key === apiKey) {
        apiError = { message: error.message, until: Date.now() + PAUSE_MS };
        browser.storage.local.set({ apiError });
      }
    }
  }
  planScan();
}

function sendQueue() {
  batchTimer = null;
  const ids = [...queue];
  queue.clear();
  for (let i = 0; i < ids.length; i += BATCH_SIZE) runBatch(ids.slice(i, i + BATCH_SIZE));
}

function requestDetails(id) {
  if (requested.has(id)) return;
  requested.add(id);
  queue.add(id);
  batchTimer ??= setTimeout(sendQueue, BATCH_DELAY_MS);
}

function startTimeLimit(id) {
  if (timers.has(id)) return;
  timers.add(id);
  setTimeout(() => {
    timedOut.add(id);
    planScan();
  }, TIME_LIMIT_MS);
}

async function fetchTranscript(id) {
  const clientVersion =
    window.wrappedJSObject?.ytcfg?.get("INNERTUBE_CLIENT_VERSION") ?? FALLBACK_CLIENT_VERSION;
  const response = await fetch(TRANSCRIPT_URL, {
    method: "POST",
    credentials: "omit", // not connected to the user's account
    redirect: "manual",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion, hl: "en" } },
      panelId: TRANSCRIPT_PANEL,
      params: btoa(`\xaa\x09\x0f\x0a\x0b${id}\x18\x04`), // protobuf that contains the video ID
    }),
  });
  if (!response.ok) {
    const error = new Error(`YouTube rejected the request (${response.status || "redirect"})`);
    error.isBlock = BLOCK_STATUSES.includes(response.status);
    throw error;
  }
  const segments = [];
  let seconds = 0; // start of the last segment, which is almost the video length
  JSON.parse(await response.text(), (key, value) => {
    if (key === "transcriptSegmentViewModel" && value.simpleText) {
      segments.push(value.simpleText);
      seconds = (value.timestamp ?? "0").split(":").reduce((total, n) => total * 60 + Number(n), 0);
    }
    return value;
  });
  // Remove notes such as "[music]", because they can split a phrase.
  return { text: segments.join(" ").replace(/\[[^\]]*\]/g, " "), seconds };
}

// YouTube sometimes rejects a good request, so try one more time.
async function fetchTranscriptWithRetry(id) {
  try {
    return await fetchTranscript(id);
  } catch (error) {
    if (error.isBlock) throw error;
    return fetchTranscript(id);
  }
}

async function checkTranscript(id) {
  const key = COUNTS_KEY + id;
  const current = allTags;
  let result = (await browser.storage.local.get(key))[key];
  if (!result || !current.every((p) => p.text in result.counts)) {
    if (Date.now() < transcriptError?.until) {
      transcriptRequested.delete(id);
      return;
    }
    try {
      const { text, seconds } = await fetchTranscriptWithRetry(id);
      failedVideos = 0;
      if (transcriptError) browser.storage.local.remove("transcriptError"); // it works again
      const counts = Object.fromEntries(
        current.map((p) => [p.text, text.match(new RegExp(p.regex, "giu"))?.length ?? 0]),
      );
      result = { counts, seconds };
      // Do not store an empty result: YouTube can add a transcript later.
      if (text) browser.storage.local.set({ [key]: result });
    } catch (error) {
      failedVideos++;
      if (!error.isBlock && failedVideos < MAX_FAILED_VIDEOS) {
        result = { counts: {}, seconds: 0 }; // only this video failed, so it passes
      } else {
        failedVideos = 0;
        transcriptRequested.delete(id); // try again after the pause
        transcriptError = { message: error.message, until: Date.now() + TRANSCRIPT_PAUSE_MS };
        browser.storage.local.set({ transcriptError });
        return;
      }
    }
  }
  if (current === allTags) transcriptCounts.set(id, result);
}

function runTranscriptQueue() {
  while (activeTranscripts < MAX_TRANSCRIPT_REQUESTS && transcriptQueue.length) {
    activeTranscripts++;
    checkTranscript(transcriptQueue.shift()).finally(() => {
      activeTranscripts--;
      runTranscriptQueue();
      planScan();
    });
  }
}

function requestTranscript(id) {
  if (transcriptRequested.has(id)) return;
  transcriptRequested.add(id);
  transcriptQueue.push(id);
  runTranscriptQueue();
}

function findTranscriptReasons(list, id) {
  if (!transcriptCounts.has(id)) return [];
  const { counts, seconds } = transcriptCounts.get(id);
  const minimum = seconds < SHORT_VIDEO_SECONDS ? MIN_SHORT_VIDEO_MATCHES : MIN_TRANSCRIPT_MATCHES;
  return list
    .filter((p) => counts[p.text] >= minimum)
    .map((p) => `transcript (${counts[p.text]}x): "${p.text}"`);
}

function readCard(card) {
  const id = VIDEO_ID.exec(card.querySelector(LINK)?.getAttribute("href"))?.[1];
  const title = card.querySelector(TITLE)?.textContent.trim();
  return id && title ? { id, title } : null;
}

function getStep(id) {
  if (!details.has(id) && apiKey && !(Date.now() < apiError?.until)) return "details";
  if (!transcriptCounts.has(id) && !(Date.now() < transcriptError?.until)) return "transcript";
  return null; // no check remains, or the remaining checks are not available
}

// Returns the attribute values for a card. null removes the attribute.
// At each step, try the whitelist, then the blacklist. The first match decides.
function decide(id, title, video) {
  if (allowMusic && video?.isMusic) {
    return { list: "whitelist", reasons: ["YouTube category: music"] };
  }
  const steps = [
    (tags) => findReasons(tags, "title", title),
    (tags) => findReasons(tags, "video tag", video?.tags ?? ""),
    (tags) => findReasons(tags, "description", video?.description ?? ""),
    (tags) => findTranscriptReasons(tags, id),
  ];
  for (const findStepReasons of steps) {
    for (const [list, tags] of [["whitelist", whitelist], ["blacklist", phrases]]) {
      const reasons = findStepReasons(tags);
      if (reasons.length) return { list, reasons };
    }
  }
  return null;
}

function checkCard(card) {
  const visible = { state: null, step: null };
  const cardData = readCard(card);
  if (!cardData) return visible;
  const { id, title } = cardData;

  const video = details.get(id);
  const decision = decide(id, title, video);
  const step = getStep(id);
  // The music category comes first, so wait for it before a block.
  const waitForCategory = decision?.list === "blacklist" && allowMusic && step === "details";
  if (decision && (!waitForCategory || timedOut.has(id))) {
    writeLog(id, title, decision.list, decision.reasons);
    return decision.list === "whitelist" ? visible : { state: "blocked", step: null };
  }
  if (!step) return visible;
  if (step === "details") requestDetails(id);
  else requestTranscript(id);
  startTimeLimit(id);
  if (timedOut.has(id)) return visible;
  if (step === "details") return { state: "checking", step: "Checking tags and description" };
  const waiting = transcriptQueue.includes(id);
  return { state: "checking", step: waiting ? "Waiting for transcript" : "Checking transcript" };
}

function setAttribute(card, name, value) {
  if (value === card.getAttribute(name)) return;
  if (value) card.setAttribute(name, value);
  else card.removeAttribute(name);
}

function scan() {
  scanPlanned = false;
  const active = enabled && phrases.length > 0 && PAGES.includes(location.pathname);
  for (const card of document.querySelectorAll(CARDS)) {
    if (card.parentElement.closest(CARDS)) continue; // the outer card controls it
    const { state, step } = active ? checkCard(card) : { state: null, step: null };
    setAttribute(card, ATTRIBUTE, state);
    setAttribute(card, STEP_ATTRIBUTE, step);
  }
}

function planScan() {
  if (scanPlanned) return;
  scanPlanned = true;
  requestAnimationFrame(scan); // before the next paint, so that no card flashes
}

function setLists(blacklistTags = [], whitelistTags = []) {
  phrases = blacklistTags.map(compile);
  whitelist = whitelistTags.map(compile);
  allTags = [...phrases, ...whitelist];
  transcriptQueue.length = 0;
  transcriptRequested.clear();
  transcriptCounts.clear();
  planScan();
}

browser.storage.onChanged.addListener((changes) => {
  if (changes.enabled) enabled = changes.enabled.newValue ?? true;
  if (changes.apiKey) apiKey = changes.apiKey.newValue ?? "";
  if (changes.apiError) apiError = changes.apiError.newValue ?? null;
  if (changes.transcriptError) transcriptError = changes.transcriptError.newValue ?? null;
  if (changes.allowMusic) allowMusic = changes.allowMusic.newValue ?? true;
  if (changes.phrases || changes.whitelist) {
    browser.storage.local
      .get(["phrases", "whitelist"])
      .then((stored) => setLists(stored.phrases, stored.whitelist));
  } else if (changes.apiKey || changes.enabled || changes.allowMusic) planScan();
});
browser.storage.local.get(null).then((stored) => {
  enabled = stored.enabled ?? true;
  apiKey = stored.apiKey ?? "";
  apiError = stored.apiError ?? null;
  transcriptError = stored.transcriptError ?? null;
  allowMusic = stored.allowMusic ?? true;
  setLists(stored.phrases, stored.whitelist);

  // Remove data that older versions stored in a different format.
  const old = Object.keys(stored).filter((key) =>
    /^(description|details|transcript|counts):/.test(key),
  );
  if (old.length) browser.storage.local.remove(old);
});

// YouTube uses cards again for other videos, so also look for link and text changes.
new MutationObserver(planScan).observe(document, {
  subtree: true,
  childList: true,
  characterData: true,
  attributeFilter: ["href"],
});
