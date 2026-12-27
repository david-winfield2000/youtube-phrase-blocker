"use strict";

const MAX_LOG_ROWS = 100;
const DATE_FORMAT = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
const storage = browser.storage.local;
const $ = (id) => document.getElementById(id);
const LISTS = {
  phrases: {
    category: "blacklist",
    placeholder: "Block: ai, chatgpt, elon musk",
    log: "Blocked",
  },
  whitelist: {
    category: "whitelist",
    placeholder: "Always show: lofi, minecraft",
    log: "Allowed",
  },
};
let list = "phrases"; // the list on the screen; "phrases" is the blacklist
let selected = null; // tag that filters the log

function make(tag, text, properties = {}) {
  return Object.assign(document.createElement(tag), { textContent: text }, properties);
}

const hasTag = (video, tag) => video.reasons.some((reason) => reason.endsWith(`: "${tag}"`));

async function getTags(key) {
  return (await storage.get(key))[key] ?? [];
}

function showMessage(text, undo) {
  $("message").replaceChildren(text);
  if (undo) $("message").append(" ", make("button", "Undo", { className: "quiet", onclick: undo }));
}

async function addTags(key, newTags) {
  const tags = await getTags(key);
  const added = [...new Set(newTags)].filter((tag) => !tags.includes(tag));
  if (added.length) await storage.set({ [key]: [...tags, ...added] });
  return added;
}

async function deleteTag(key, tag) {
  if (selected === tag) selected = null;
  await storage.set({ [key]: (await getTags(key)).filter((t) => t !== tag) });
  showMessage(`Deleted "${tag}".`, async () => {
    await addTags(key, [tag]);
    showMessage("");
    $("phrase").focus();
  });
  $("phrase").focus();
}

function renderStatus(enabled, apiKey, apiError, transcriptError) {
  const errors = [apiKey && apiError, transcriptError].filter(Boolean);
  let text = "Checking titles, video tags, descriptions, and transcripts";
  if (!enabled) text = "Off: all videos show";
  else if (errors.length) {
    text = errors
      .map((e) => {
        const time = new Date(e.until).toLocaleTimeString([], { timeStyle: "short" });
        const state = Date.now() < e.until ? `paused until ${time}` : "failed the last time";
        return `${e === transcriptError ? "Transcripts" : "Video tags and descriptions"} ${state}: ${e.message}`;
      })
      .join(" ");
  } else if (!apiKey) text = "Checking titles and transcripts. For video tags and descriptions, add a key in Settings.";
  $("status").textContent = text;
  $("status").classList.toggle("problem", enabled && errors.length > 0);
  $("enabled").checked = enabled;
  $("key").placeholder = apiKey ? "Key saved" : "Paste your key";
}

function makeDeleteButton(phrase, onclick) {
  const button = make("button", "", {
    className: "delete",
    title: "Delete",
    ariaLabel: `Delete ${phrase}`,
    onclick,
  });
  button.append($("delete-icon").content.cloneNode(true));
  return button;
}

// A tag shows its count and filters the log.
function makeTag(text, videos) {
  const tag = make("button", text, {
    className: "tag",
    title: `Show only videos that match "${text}"`,
    ariaPressed: String(text === selected),
    onclick: () => {
      selected = text === selected ? null : text;
      render();
    },
  });
  tag.append(make("span", videos.filter((video) => hasTag(video, text)).length));
  return tag;
}

function renderTags(tags, videos) {
  const { category, placeholder } = LISTS[list];
  $("show-phrases").ariaPressed = String(list === "phrases");
  $("show-whitelist").ariaPressed = String(list === "whitelist");
  $("music-row").hidden = list !== "whitelist";
  $("phrase").placeholder = placeholder;
  $("phrase").ariaLabel = `Tags for the ${category}, separated by commas`;
  const items = [...tags].sort((a, b) => a.localeCompare(b)).map((tag) => {
    const item = make("li", "", { className: tag === selected ? "selected" : "" });
    item.append(makeTag(tag, videos), makeDeleteButton(tag, () => deleteTag(list, tag)));
    return item;
  });
  $("phrases").replaceChildren(
    ...(items.length ? items : [make("li", "No tags. Add one to start.", { className: "empty" })]),
  );
}

function renderLog(videos) {
  const shown = selected ? videos.filter((video) => hasTag(video, selected)) : videos;
  $("log-title").textContent = selected
    ? `${LISTS[list].log} by "${selected}" (${shown.length})`
    : `${LISTS[list].log} videos (${shown.length})`;
  $("show-all").hidden = !selected;
  $("clear").hidden = Boolean(selected) || !videos.length;
  const rows = shown.slice(0, MAX_LOG_ROWS).map(({ id, title, reasons, date }) => {
    const row = make("li", "");
    const href = `https://www.youtube.com/watch?v=${id}`;
    const link = make("a", title, { href, target: "_blank", title: `Video ID: ${id}` });
    const details = make("small", "");
    details.append(
      make("span", reasons.join(", ")),
      make("time", new Date(date).toLocaleString([], DATE_FORMAT)),
    );
    link.append(details);
    row.append(link);
    return row;
  });
  $("log").replaceChildren(
    ...(rows.length ? rows : [make("li", "No videos.", { className: "empty" })]),
  );
}

async function render() {
  const { phrases = [], whitelist = [], allowMusic = true, enabled = true, apiKey, apiError, transcriptError, ...rest } = await storage.get(null);
  const videos = Object.entries(rest)
    .filter(([key]) => key.startsWith("log:"))
    .map(([key, video]) => ({ id: key.slice("log:".length), list: "blacklist", ...video }))
    .filter((video) => video.list === LISTS[list].category)
    .sort((a, b) => b.date - a.date);
  renderStatus(enabled, apiKey, apiError, transcriptError);
  renderTags({ phrases, whitelist }[list], videos);
  $("allow-music").checked = allowMusic;
  renderLog(videos);
}

$("add").addEventListener("submit", async (event) => {
  event.preventDefault();
  const newTags = $("phrase").value.toLowerCase().split(",").map((t) => t.trim()).filter(Boolean);
  if (!newTags.length) return;
  $("phrase").value = "";
  const added = await addTags(list, newTags);
  showMessage(added.length ? `Added ${added.length}.` : "Already in this list.");
});

function showList(key) {
  list = key;
  selected = null;
  showMessage("");
  render();
  $("phrase").focus();
}
$("show-phrases").addEventListener("click", () => showList("phrases"));
$("show-whitelist").addEventListener("click", () => showList("whitelist"));

$("allow-music").addEventListener("change", () => storage.set({ allowMusic: $("allow-music").checked }));

$("enabled").addEventListener("change", () => storage.set({ enabled: $("enabled").checked }));

function showSettings(open) {
  $("settings-view").hidden = !open;
  $("main-view").hidden = open;
  $("open-settings").hidden = open;
  $(open ? "key" : "phrase").focus();
}
$("open-settings").addEventListener("click", () => showSettings(true));
$("close-settings").addEventListener("click", () => showSettings(false));

$("show-all").addEventListener("click", () => {
  selected = null;
  render();
});

// Clears only the log of the list on the screen.
$("clear").addEventListener("click", async () => {
  const stored = Object.entries(await storage.get(null));
  const keys = stored
    .filter(([key, video]) => key.startsWith("log:") && (video.list ?? "blacklist") === LISTS[list].category)
    .map(([key]) => key);
  await storage.remove(keys);
});

// Returns an error message, or null if the key works.
async function testKey(apiKey) {
  try {
    const url = "https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ";
    const response = await fetch(url, { headers: { "X-Goog-Api-Key": apiKey } });
    if (response.ok) return null;
    return (await response.json()).error?.message ?? `HTTP ${response.status}`;
  } catch (error) {
    return error.message;
  }
}

$("key-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const apiKey = $("key").value.trim();
  $("key").value = "";
  await storage.remove("apiError");
  if (!apiKey) {
    await storage.remove("apiKey");
    $("key-result").textContent = "Key removed.";
    return;
  }
  await storage.set({ apiKey });
  $("key-result").textContent = "Testing the key…";
  const error = await testKey(apiKey);
  $("key-result").textContent = error ? `Google rejected the key: ${error}` : "The key works.";
});

storage.onChanged.addListener((changes) => {
  if (Object.keys(changes).some((key) => !/^(video|matches):/.test(key))) render();
});
render();
