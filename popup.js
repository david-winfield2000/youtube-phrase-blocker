"use strict";

const MAX_LOG_ROWS = 100;
const DATE_FORMAT = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
const storage = browser.storage.local;
const $ = (id) => document.getElementById(id);
let selected = null; // tag that filters the log

function make(tag, text, properties = {}) {
  return Object.assign(document.createElement(tag), { textContent: text }, properties);
}

const hasTag = (video, tag) => video.reasons.some((reason) => reason.endsWith(`: "${tag}"`));

async function getPhrases() {
  return (await storage.get("phrases")).phrases ?? [];
}

function showMessage(text, undo) {
  $("message").replaceChildren(text);
  if (undo) $("message").append(" ", make("button", "Undo", { className: "quiet", onclick: undo }));
}

async function addPhrases(list) {
  const phrases = await getPhrases();
  const added = [...new Set(list)].filter((phrase) => !phrases.includes(phrase));
  if (added.length) await storage.set({ phrases: [...phrases, ...added] });
  return added;
}

async function deletePhrase(phrase) {
  if (selected === phrase) selected = null;
  await storage.set({ phrases: (await getPhrases()).filter((p) => p !== phrase) });
  showMessage(`Deleted "${phrase}".`, async () => {
    await addPhrases([phrase]);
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

function renderPhrases(phrases, videos) {
  const items = [...phrases].sort((a, b) => a.localeCompare(b)).map((phrase) => {
    const count = videos.filter((video) => hasTag(video, phrase)).length;
    const item = make("li", "", { className: phrase === selected ? "selected" : "" });
    const tag = make("button", phrase, {
      className: "tag",
      title: `Show videos blocked by "${phrase}"`,
      ariaPressed: String(phrase === selected),
      onclick: () => {
        selected = phrase === selected ? null : phrase;
        render();
      },
    });
    tag.append(make("span", count));
    const remove = make("button", "", {
      className: "delete",
      title: "Delete",
      ariaLabel: `Delete ${phrase}`,
      onclick: () => deletePhrase(phrase),
    });
    remove.append($("delete-icon").content.cloneNode(true));
    item.append(tag, remove);
    return item;
  });
  $("phrases").replaceChildren(
    ...(items.length ? items : [make("li", "No tags. Add one to start.", { className: "empty" })]),
  );
}

function renderLog(videos) {
  const shown = selected ? videos.filter((video) => hasTag(video, selected)) : videos;
  $("log-title").textContent = selected
    ? `Blocked by "${selected}" (${shown.length})`
    : `Blocked videos (${shown.length})`;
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
    ...(rows.length ? rows : [make("li", "No blocked videos.", { className: "empty" })]),
  );
}

async function render() {
  const { phrases = [], enabled = true, apiKey, apiError, transcriptError, ...rest } = await storage.get(null);
  const videos = Object.entries(rest)
    .filter(([key]) => key.startsWith("log:"))
    .map(([key, video]) => ({ id: key.slice("log:".length), ...video }))
    .sort((a, b) => b.date - a.date);
  renderStatus(enabled, apiKey, apiError, transcriptError);
  renderPhrases(phrases, videos);
  renderLog(videos);
}

$("add").addEventListener("submit", async (event) => {
  event.preventDefault();
  const list = $("phrase").value.toLowerCase().split(",").map((p) => p.trim()).filter(Boolean);
  if (!list.length) return;
  $("phrase").value = "";
  const added = await addPhrases(list);
  showMessage(added.length ? `Added ${added.length}.` : "Already in your tags.");
});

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

$("clear").addEventListener("click", async () => {
  const keys = Object.keys(await storage.get(null));
  await storage.remove(keys.filter((key) => key.startsWith("log:")));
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
  if (Object.keys(changes).some((key) => !/^(details|matches):/.test(key))) render();
});
render();
