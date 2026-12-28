"use strict";

const ATTRIBUTE = "data-phrase-blocker";
const STEP_ATTRIBUTE = "data-phrase-blocker-step"; // text in the grey box
const SHORTS_ATTRIBUTE = "data-phrase-blocker-no-shorts"; // on <html>; content.css hides the Shorts
const TIME_LIMIT_MS = 10 * 1000; // after this, show the video

let enabled = true;
let blockShorts = false;
let scanPlanned = false;
const timedOut = new Set(); // video IDs
const nearby = new WeakSet(); // cards on the screen, or near it
const timers = new Set(); // video IDs with a time limit
const logged = new Map(); // video ID -> reasons already written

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
      // Count again only if the stored counts do not give a verdict.
      if (changes.phrases || changes.whitelist || changes.mentions) dropIncomplete(transcripts);
    });
  } else if (changes.enabled) planScan();
});
browser.storage.local.get(null).then((stored) => {
  enabled = stored.enabled ?? true;
  blockShorts = stored.blockShorts ?? false;
  applyShorts();
  for (const source of SOURCES) source.error = stored[source.errorKey] ?? null;
  setRules(stored);
  for (const source of SOURCES) loadStored(source, stored); // after setRules: it needs the phrases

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
