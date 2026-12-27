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
const CHANNEL = 'ytd-channel-name #text, [class*="MetadataRow"]'; // the first match; Shorts have none
const CHANNEL_LINK = 'a[href^="/@"]'; // only in search

const ATTRIBUTE = "data-phrase-blocker";
const STEP_ATTRIBUTE = "data-phrase-blocker-step"; // text in the grey box
const SHORTS_ATTRIBUTE = "data-phrase-blocker-no-shorts"; // on <html>; content.css hides the Shorts
const TIME_LIMIT_MS = 10 * 1000; // after this, show the video

// The requests that the YouTube page itself sends. They are not an official API.
const API = "https://www.youtube.com/youtubei/v1/";
const FALLBACK_CLIENT_VERSION = "2.20261222.00.00";
const TRANSCRIPT_PANEL = "PAmodern_transcript_view";
const MAX_REQUESTS = 2; // at the same time, for each source
const PAUSE_MS = 30 * 60 * 1000;
const BLOCK_STATUSES = [0, 403, 429]; // 0 is a redirect to the "sorry" page
const MAX_FAILED_VIDEOS = 3; // in sequence, before a pause

const ABOUT_KEY = "about:"; // storage key prefix for the description and channel
const PLAYER_KEY = "info:"; // storage key prefix for the category
const COUNTS_KEY = "matches:"; // storage key prefix for the number of matches
// popup.js has the same defaults.
const MENTION_DEFAULTS = { upTo5: 2, upTo10: 2, upTo30: 3, over30: 5 }; // video length in minutes

let phrases = []; // blacklist: [{ text, regex }]
let whitelist = []; // [{ text, regex }]
let allTags = []; // the two lists together, to count matches in transcripts
let channels = { whitelist: [], blacklist: [] }; // names or @handles
let categories = { whitelist: [], blacklist: [] };
let levels = {}; // filter -> false if it is off
let mentions = MENTION_DEFAULTS; // necessary number for each video length
let enabled = true;
let blockShorts = false;
let scanPlanned = false;
const timedOut = new Set(); // video IDs
const nearby = new WeakSet(); // cards on the screen, or near it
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

function startTimeLimit(id) {
  if (timers.has(id)) return;
  timers.add(id);
  setTimeout(() => {
    timedOut.add(id);
    planScan();
  }, TIME_LIMIT_MS);
}

async function callYouTube(endpoint, body) {
  const clientVersion =
    window.wrappedJSObject?.ytcfg?.get("INNERTUBE_CLIENT_VERSION") ?? FALLBACK_CLIENT_VERSION;
  const response = await fetch(`${API}${endpoint}?prettyPrint=false`, {
    method: "POST",
    credentials: "omit", // not connected to the user's account, so no effect on the feed
    redirect: "manual",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion, hl: "en" } },
      ...body,
    }),
  });
  if (!response.ok) {
    const error = new Error(`YouTube rejected the request (${response.status || "redirect"})`);
    error.isBlock = BLOCK_STATUSES.includes(response.status);
    throw error;
  }
  return response.text();
}

function makeFinalError(message) {
  return Object.assign(new Error(message), { noRetry: true }); // the answer would be the same
}

async function fetchAbout(id) {
  const { contents } = JSON.parse(await callYouTube("next", { videoId: id }));
  const about = contents?.twoColumnWatchNextResults?.results?.results?.contents?.find(
    (item) => item.videoSecondaryInfoRenderer,
  )?.videoSecondaryInfoRenderer;
  if (!about) throw makeFinalError("YouTube sent no description");
  const owner = about.owner?.videoOwnerRenderer;
  const url = owner?.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl;
  const result = {
    description: about.attributedDescription?.content ?? "",
    channel: owner?.title?.runs?.[0]?.text ?? "",
    handle: /@[^/]+$/.exec(url)?.[0] ?? "",
  };
  browser.storage.local.set({ [ABOUT_KEY + id]: result });
  return result;
}

// YouTube often refuses this request, so use it only for data that no other request has.
async function fetchPlayer(id) {
  const { videoDetails, microformat, playabilityStatus } = JSON.parse(
    await callYouTube("player", { videoId: id }),
  );
  // Ignore the playability status if there are details: it applies only to playback.
  if (!videoDetails) throw makeFinalError(playabilityStatus?.reason ?? "YouTube sent no category");
  const result = {
    category: microformat?.playerMicroformatRenderer?.category ?? "", // in English: hl is "en"
  };
  browser.storage.local.set({ [PLAYER_KEY + id]: result });
  return result;
}

async function fetchTranscript(id) {
  const response = await callYouTube("get_panel", {
    panelId: TRANSCRIPT_PANEL,
    params: btoa(`\xaa\x09\x0f\x0a\x0b${id}\x18\x04`), // protobuf that contains the video ID
  });
  const segments = [];
  let seconds = 0; // start of the last segment, which is almost the video length
  JSON.parse(response, (key, value) => {
    if (key === "transcriptSegmentViewModel" && value.simpleText) {
      segments.push(value.simpleText);
      seconds = (value.timestamp ?? "0").split(":").reduce((total, n) => total * 60 + Number(n), 0);
    }
    return value;
  });
  // Remove notes such as "[music]", because they can split a phrase.
  const text = segments.join(" ").replace(/\[[^\]]*\]/g, " ");
  const counts = Object.fromEntries(
    allTags.map((p) => [p.text, text.match(new RegExp(p.regex, "giu"))?.length ?? 0]),
  );
  const result = { counts, seconds };
  // Do not store an empty result: YouTube can add a transcript later.
  if (text) browser.storage.local.set({ [COUNTS_KEY + id]: result });
  return result;
}

function makeSource(properties) {
  return {
    ...properties,
    error: null, // { message, until }
    active: 0,
    failedVideos: 0,
    queue: [], // video IDs
    requested: new Set(), // video IDs
    results: new Map(), // video ID -> result
  };
}

// canChange tells if the data can change a decision that is already possible without it.
const about = makeSource({
  errorKey: "aboutError",
  storageKey: ABOUT_KEY,
  load: fetchAbout, // -> { description, channel, handle }
  isNeeded: (cardData) =>
    (isOn("description") && allTags.length > 0) || (isOn("channel") && needsChannel(cardData)),
  canChange: ({ list }) =>
    list === "whitelist"
      ? isOn("channel") && channels.blacklist.length > 0
      : (isOn("channel") && channels.whitelist.length > 0) ||
        (isOn("description") && whitelist.length > 0),
  isComplete: () => true,
  empty: { description: "", channel: "", handle: "" },
  step: "Checking description",
});
const player = makeSource({
  errorKey: "detailsError",
  storageKey: PLAYER_KEY,
  load: fetchPlayer, // -> { category }
  isNeeded: () => isOn("category") && hasNames(categories),
  canChange: ({ list }) =>
    list === "blacklist" && isOn("category") && categories.whitelist.length > 0,
  isComplete: () => true,
  empty: { category: "" },
  step: "Checking category",
});
const transcripts = makeSource({
  errorKey: "transcriptError",
  storageKey: COUNTS_KEY,
  load: fetchTranscript, // -> { counts: { phrase: number }, seconds }
  // Without a blacklist phrase, a transcript cannot hide a video.
  isNeeded: () => isOn("transcript") && phrases.length > 0,
  canChange: () => false,
  isComplete: ({ counts }) => allTags.every((p) => p.text in counts),
  empty: { counts: {}, seconds: 0 },
  step: "Checking transcript",
});
const SOURCES = [about, player, transcripts]; // in this order

const isOn = (level) => levels[level] !== false;
const hasNames = ({ whitelist, blacklist }) => whitelist.length + blacklist.length > 0;

// Tells if the card does not show enough to check the channel rules.
function needsChannel({ channel, handle }) {
  const names = [...channels.whitelist, ...channels.blacklist];
  return names.some((name) => (name.startsWith("@") ? !handle : !channel));
}

const isPaused = (source) => Date.now() < source.error?.until;

// YouTube sometimes rejects a good request, so try one more time.
async function loadWithRetry(source, id) {
  try {
    return await source.load(id);
  } catch (error) {
    if (error.isBlock || error.noRetry) throw error;
    return source.load(id);
  }
}

async function check(source, id) {
  // resetSource replaces these, so a result for old lists has no effect.
  const { requested, results } = source;
  const key = source.storageKey + id;
  let result = (await browser.storage.local.get(key))[key];
  if (!result || !source.isComplete(result)) {
    if (isPaused(source)) {
      requested.delete(id); // try again after the pause
      return;
    }
    try {
      result = await loadWithRetry(source, id);
      source.failedVideos = 0;
      if (source.error) browser.storage.local.remove(source.errorKey); // it works again
    } catch (error) {
      source.failedVideos++;
      if (error.isBlock || source.failedVideos >= MAX_FAILED_VIDEOS) {
        source.failedVideos = 0;
        requested.delete(id); // try again after the pause
        source.error = { message: error.message, until: Date.now() + PAUSE_MS };
        browser.storage.local.set({ [source.errorKey]: source.error });
        return;
      }
      result = source.empty; // only this video failed, so it passes
    }
  }
  results.set(id, result);
}

function runQueue(source) {
  while (source.active < MAX_REQUESTS && source.queue.length) {
    source.active++;
    check(source, source.queue.shift()).finally(() => {
      source.active--;
      runQueue(source);
      planScan();
    });
  }
}

function request(source, id) {
  if (source.requested.has(id)) return;
  source.requested.add(id);
  source.queue.push(id);
  runQueue(source);
}

function resetSource(source) {
  source.queue = [];
  source.requested = new Set();
  source.results = new Map();
}

function getLengthRange(minutes) {
  if (minutes <= 5) return "upTo5";
  if (minutes <= 10) return "upTo10";
  return minutes <= 30 ? "upTo30" : "over30";
}

function findTranscriptReasons(list, id) {
  if (!transcripts.results.has(id)) return [];
  const { counts, seconds } = transcripts.results.get(id);
  const minimum = mentions[getLengthRange(seconds / 60)];
  return list
    .filter((p) => counts[p.text] >= minimum)
    .map((p) => `transcript (${counts[p.text]}x): "${p.text}"`);
}

function readCard(card) {
  const id = VIDEO_ID.exec(card.querySelector(LINK)?.getAttribute("href"))?.[1];
  const title = card.querySelector(TITLE)?.textContent.trim();
  const channel = card.querySelector(CHANNEL)?.textContent.trim();
  const link = card.querySelector(CHANNEL_LINK)?.getAttribute("href");
  const handle = /@[^/?]+/.exec(link)?.[0];
  return id && title ? { id, title, channel, handle } : null;
}

// Returns the sources that can still give data for this video.
function getMissingSources(cardData) {
  return SOURCES.filter(
    (s) => s.isNeeded(cardData) && !s.results.has(cardData.id) && !isPaused(s),
  );
}

function findNames(level, names, values) {
  const found = values.map((value) => value?.toLowerCase());
  return names
    .filter((name) => isOn(level) && found.includes(name.toLowerCase()))
    .map((name) => `${level}: "${name}"`);
}

// Returns the list that decides, with the reasons, or null.
// The transcript is last because it needs a request for each video.
// The whitelist wins, but a channel rule wins over all others.
function decide({ id, title, channel, handle }) {
  const { category } = player.results.get(id) ?? {};
  const { description = "", ...owner } = about.results.get(id) ?? {};
  const findChannels = (list) =>
    findNames("channel", channels[list], [channel, handle, owner.channel, owner.handle]);
  const findOthers = (list) => {
    const words = list === "whitelist" ? whitelist : phrases;
    return [
      ...findNames("category", categories[list], [category]),
      ...(isOn("title") ? findReasons(words, "title", title) : []),
      ...(isOn("description") ? findReasons(words, "description", description) : []),
    ];
  };
  const findInTranscript = (list) =>
    isOn("transcript") ? findTranscriptReasons(list === "whitelist" ? whitelist : phrases, id) : [];
  for (const find of [findChannels, findOthers, findInTranscript]) {
    for (const list of ["whitelist", "blacklist"]) {
      const reasons = find(list);
      if (reasons.length) return { list, reasons };
    }
  }
  return null;
}

// Returns the attribute values for a card. null removes the attribute.
function checkCard(card) {
  const visible = { state: null, step: null };
  const cardData = readCard(card);
  if (!cardData) return visible;
  const { id, title } = cardData;

  const decision = decide(cardData);
  const missing = getMissingSources(cardData);
  // No data can change a channel decision.
  const isFinal = decision?.reasons[0].startsWith("channel: ");
  const source = decision ? !isFinal && missing.find((s) => s.canChange(decision)) : missing[0];
  if (decision && (!source || timedOut.has(id))) {
    writeLog(id, title, decision.list, decision.reasons);
    return decision.list === "whitelist" ? visible : { state: "blocked", step: null };
  }
  if (!source) return visible;
  if (!nearby.has(card) && !timedOut.has(id)) return { state: "checking", step: null };
  request(source, id);
  startTimeLimit(id);
  if (timedOut.has(id)) return visible;
  return { state: "checking", step: source.queue.includes(id) ? "Waiting" : source.step };
}

function setAttribute(card, name, value) {
  if (value === card.getAttribute(name)) return;
  if (value) card.setAttribute(name, value);
  else card.removeAttribute(name);
}

// Request data only for cards that the user sees or will see soon.
const cardObserver = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) nearby.add(target);
      else nearby.delete(target);
    }
    planScan();
  },
  { rootMargin: "600px 0px" },
);

function scan() {
  scanPlanned = false;
  const hasRules = phrases.length || channels.blacklist.length || categories.blacklist.length;
  const active = enabled && hasRules && PAGES.includes(location.pathname);
  for (const card of document.querySelectorAll(CARDS)) {
    if (card.parentElement.closest(CARDS)) continue; // the outer card controls it
    cardObserver.observe(card); // no effect if it already observes the card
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

function applyShorts() {
  document.documentElement.toggleAttribute(SHORTS_ATTRIBUTE, enabled && blockShorts);
}

function setRules(stored) {
  phrases = (stored.phrases ?? []).map(compile);
  whitelist = (stored.whitelist ?? []).map(compile);
  allTags = [...phrases, ...whitelist];
  channels = { whitelist: stored.allowedChannels ?? [], blacklist: stored.blockedChannels ?? [] };
  categories = {
    whitelist: stored.allowedCategories ?? [],
    blacklist: stored.blockedCategories ?? [],
  };
  levels = stored.levels ?? {};
  mentions = { ...MENTION_DEFAULTS, ...stored.mentions };
  planScan();
}

const RULE_KEYS = [
  "phrases", "whitelist", "allowedChannels", "blockedChannels",
  "allowedCategories", "blockedCategories", "levels", "mentions",
];

browser.storage.onChanged.addListener((changes) => {
  if (changes.enabled) enabled = changes.enabled.newValue ?? true;
  if (changes.blockShorts) blockShorts = changes.blockShorts.newValue ?? false;
  applyShorts();
  for (const source of SOURCES) {
    if (changes[source.errorKey]) source.error = changes[source.errorKey].newValue ?? null;
  }
  if (RULE_KEYS.some((key) => changes[key])) {
    browser.storage.local.get(RULE_KEYS).then((stored) => {
      setRules(stored);
      if (changes.phrases || changes.whitelist) resetSource(transcripts); // count again
    });
  } else if (changes.enabled) planScan();
});
browser.storage.local.get(null).then((stored) => {
  enabled = stored.enabled ?? true;
  blockShorts = stored.blockShorts ?? false;
  applyShorts();
  for (const source of SOURCES) source.error = stored[source.errorKey] ?? null;
  setRules(stored);

  // Remove data that only older versions used.
  const old = Object.keys(stored).filter((key) =>
    /^((description|details|transcript|counts|video):|(apiKey|apiError|allowMusic|transcriptSettings)$)/.test(key),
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
