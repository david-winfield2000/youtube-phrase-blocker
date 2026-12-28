"use strict";

const MAX_REQUESTS = 2; // at the same time, for each source
const PAUSE_MS = 30 * 60 * 1000;
const MAX_FAILED_VIDEOS = 3; // in sequence, before a pause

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

// Tells if the stored counts are sufficient to show or block the video with the current rules.
function hasTranscriptVerdict({ counts, seconds, emptyUntil }) {
  // A video without a transcript has no matches for new phrases either.
  if (emptyUntil) return Date.now() < emptyUntil;
  const minimum = mentions[getLengthRange(seconds / 60)];
  const matches = (list) => list.some((p) => counts[p.text] >= minimum);
  const isCounted = (list) => list.every((p) => p.text in counts);
  // The whitelist wins. After that, one blocked phrase is sufficient.
  return matches(whitelist) || (isCounted(whitelist) && (matches(phrases) || isCounted(phrases)));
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
  load: fetchTranscript, // -> { counts: { phrase: number }, seconds, emptyUntil }
  // Without a blacklist phrase, a transcript cannot hide a video.
  isNeeded: () => isOn("transcript") && phrases.length > 0,
  canChange: () => false,
  isComplete: hasTranscriptVerdict,
  empty: { counts: {}, seconds: 0 },
  step: "Checking transcript",
});
const SOURCES = [about, player, transcripts]; // in this order

const isPaused = (source) => Date.now() < source.error?.until;

// Returns the sources that can still give data for this video.
function getMissingSources(cardData) {
  return SOURCES.filter(
    (s) => s.isNeeded(cardData) && !s.results.has(cardData.id) && !isPaused(s),
  );
}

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
  // dropIncomplete replaces these, so a result for old lists has no effect.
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

// Uses the stored results immediately, so that known videos do not wait in the queue.
function loadStored(source, stored) {
  for (const [key, result] of Object.entries(stored)) {
    if (key.startsWith(source.storageKey) && source.isComplete(result)) {
      source.results.set(key.slice(source.storageKey.length), result);
    }
  }
}

// After a rule change, keeps the results that also answer the new rules.
function dropIncomplete(source) {
  source.queue = [];
  source.requested = new Set();
  source.results = new Map([...source.results].filter(([, result]) => source.isComplete(result)));
}
