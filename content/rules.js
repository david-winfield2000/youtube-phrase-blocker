"use strict";

// popup/popup.js has the same defaults.
const MENTION_DEFAULTS = { upTo5: 2, upTo10: 2, upTo30: 3, over30: 5 }; // video length in minutes

let phrases = []; // blacklist: [{ text, regex }]
let whitelist = []; // [{ text, regex }]
let allTags = []; // the two lists together, to count matches in transcripts
let channels = { whitelist: [], blacklist: [] }; // names or @handles
let categories = { whitelist: [], blacklist: [] };
let levels = {}; // filter -> false if it is off
let mentions = MENTION_DEFAULTS; // necessary number for each video length

const RULE_KEYS = [
  "phrases", "whitelist", "allowedChannels", "blockedChannels",
  "allowedCategories", "blockedCategories", "levels", "mentions",
];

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

const isOn = (level) => levels[level] !== false;
const hasNames = ({ whitelist, blacklist }) => whitelist.length + blacklist.length > 0;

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

function findNames(level, names, values) {
  const found = values.map((value) => value?.toLowerCase());
  return names
    .filter((name) => isOn(level) && found.includes(name.toLowerCase()))
    .map((name) => `${level}: "${name}"`);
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

// Tells if the card does not show enough to check the channel rules.
function needsChannel({ channel, handle }) {
  const names = [...channels.whitelist, ...channels.blacklist];
  return names.some((name) => (name.startsWith("@") ? !handle : !channel));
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
