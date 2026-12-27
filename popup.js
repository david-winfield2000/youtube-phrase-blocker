"use strict";

const MAX_PANEL_ROWS = 100; // the global log has no limit
const DATE_FORMAT = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
const storage = browser.storage.local;
const $ = (id) => document.getElementById(id);
const $$ = (selector) => document.querySelectorAll(selector);

// content.js has the same defaults.
const MENTION_DEFAULTS = { upTo5: 2, upTo10: 2, upTo30: 3, over30: 5 }; // video length in minutes
const LISTS = [
  { key: "phrases", kind: "phrases", list: "blacklist" },
  { key: "whitelist", kind: "phrases", list: "whitelist" },
  { key: "blockedChannels", kind: "channels", list: "blacklist" },
  { key: "allowedChannels", kind: "channels", list: "whitelist" },
  { key: "blockedCategories", kind: "categories", list: "blacklist" },
  { key: "allowedCategories", kind: "categories", list: "whitelist" },
];
const HEADINGS = { blacklist: "Block", whitelist: "Always show" };
const PLACEHOLDERS = { phrases: "Phrases, separated by commas", channels: "Channel name or @handle" };
const CATEGORIES = [
  "Autos & Vehicles", "Comedy", "Education", "Entertainment", "Film & Animation", "Gaming",
  "Howto & Style", "Music", "News & Politics", "Nonprofits & Activism", "People & Blogs",
  "Pets & Animals", "Science & Technology", "Sports", "Travel & Events",
];

// The reasons that each panel shows in its own log.
const PANEL_REASONS = {
  phrases: /^(title|description|transcript|video tag)\b/, // older versions checked video tags
  channels: /^channel: /,
  categories: /^(YouTube )?category: /, // older versions wrote "YouTube category"
};

let logList = "blacklist"; // the list that the log shows
let selected = null; // { kind, tag } that filters the log

function make(tag, text, properties = {}) {
  return Object.assign(document.createElement(tag), { textContent: text }, properties);
}

// A channel and a phrase can have the same text, so also compare the type.
function hasTag(video, { kind, tag }) {
  if (kind === "channels") return video.reasons.includes(`channel: "${tag}"`);
  if (kind === "categories") return video.reasons.includes(`category: "${tag}"`);
  return video.reasons.some((r) => !/^(channel|category): /.test(r) && r.endsWith(`: "${tag}"`));
}

function getVideos(stored) {
  return Object.entries(stored)
    .filter(([key]) => key.startsWith("log:"))
    .map(([key, video]) => ({ id: key.slice("log:".length), list: "blacklist", ...video }))
    .sort((a, b) => b.date - a.date);
}

async function getTags(key) {
  return (await storage.get(key))[key] ?? [];
}

async function addTags(key, newTags) {
  const tags = await getTags(key);
  const known = new Set(tags.map((tag) => tag.toLowerCase()));
  const added = [...new Set(newTags)].filter((tag) => !known.has(tag.toLowerCase()));
  if (added.length) await storage.set({ [key]: [...tags, ...added] });
  return added;
}

function showPanel(name) {
  for (const panel of $$("main")) panel.hidden = panel.id !== name;
  for (const button of $$("[data-panel]")) button.ariaCurrent = String(button.dataset.panel === name);
}

function showLog(list, tag = null) {
  logList = list;
  selected = tag;
  showPanel("log");
  render();
}

// Lists

// A channel name can contain a comma, so only phrases are split.
function readTags(kind, text) {
  const parts = kind === "phrases" ? text.toLowerCase().split(",") : [text];
  return parts.map((part) => part.trim()).filter(Boolean);
}

function buildList(config) {
  const { key, kind, list } = config;
  const section = $("list-template").content.cloneNode(true).firstElementChild;
  const [heading, form, message, chips] = section.children;
  const [input, select] = form.children;
  heading.textContent = HEADINGS[list];
  section.classList.add(list);
  select.append(...CATEGORIES.map((name) => make("option", name)));
  if (kind === "categories") input.remove();
  else select.remove();
  const field = kind === "categories" ? select : input;
  field.ariaLabel = `${HEADINGS[list]}: ${kind}`;
  if (kind !== "categories") field.placeholder = PLACEHOLDERS[kind];

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const newTags = readTags(kind, field.value);
    if (!newTags.length) return;
    field.value = "";
    const added = await addTags(key, newTags);
    message.textContent = added.length ? "" : "Already in this list.";
  });

  async function deleteTag(tag) {
    await storage.set({ [key]: (await getTags(key)).filter((t) => t !== tag) });
    const onclick = () => {
      message.textContent = "";
      addTags(key, [tag]);
    };
    message.replaceChildren(`Deleted "${tag}". `, make("button", "Undo", { className: "quiet", onclick }));
    field.focus();
  }

  config.render = (stored, videos) => {
    const tags = [...(stored[key] ?? [])].sort((a, b) => a.localeCompare(b));
    const items = tags.map((tag) => {
      const count = videos.filter((v) => v.list === list && hasTag(v, { kind, tag })).length;
      const open = make("button", tag, {
        className: "tag",
        title: "Show these videos in the global log",
        onclick: () => showLog(list, { kind, tag }),
      });
      open.append(make("span", count));
      const remove = make("button", "", {
        className: "delete",
        title: "Delete",
        ariaLabel: `Delete ${tag}`,
        onclick: () => deleteTag(tag),
      });
      remove.append($("delete-icon").content.cloneNode(true));
      const item = make("li", "");
      item.append(open, remove);
      return item;
    });
    chips.replaceChildren(...items);
    if (kind !== "categories") return;
    // A category in one of the two lists is not available in the dropdowns.
    const used = [...(stored.blockedCategories ?? []), ...(stored.allowedCategories ?? [])];
    for (const option of select.options) option.hidden = !option.value || used.includes(option.value);
    if (used.includes(select.value)) select.value = "";
  };
  document.querySelector(`[data-lists="${kind}"]`).append(section);
}

// Rendering

function renderStatus(enabled, videos, errorList) {
  const errors = errorList.filter(([, error]) => Date.now() < error?.until);
  let text = `Blocked videos in the global log: ${videos.filter((v) => v.list === "blacklist").length}`;
  if (!enabled) text = "Off: all videos show";
  else if (errors.length) {
    text = errors
      .map(([name, { message, until }]) => {
        const time = new Date(until).toLocaleTimeString([], { timeStyle: "short" });
        return `${name} paused until ${time}: ${message}`;
      })
      .join(" ");
  }
  $("status").textContent = text;
  $("status").classList.toggle("problem", enabled && errors.length > 0);
  $("enabled").checked = enabled;
}

function renderVideos(ul, videos, showList = false) {
  const rows = videos.map(({ id, title, list, reasons, date }) => {
    const row = make("li", "");
    const href = `https://www.youtube.com/watch?v=${id}`;
    const link = make("a", title, { href, target: "_blank", title: `Video ID: ${id}` });
    const details = make("small", "");
    const reason = make("span", reasons.join(", "));
    if (showList) {
      const label = list === "blacklist" ? "Blocked" : "Always shown";
      reason.prepend(make("b", label, { className: list }), " · ");
    }
    details.append(reason, make("time", new Date(date).toLocaleString([], DATE_FORMAT)));
    link.append(details);
    row.append(link);
    return row;
  });
  ul.replaceChildren(...(rows.length ? rows : [make("li", "No videos.", { className: "empty" })]));
}

function renderPanelLogs(videos) {
  for (const log of $$("[data-source]")) {
    const pattern = PANEL_REASONS[log.dataset.source];
    const shown = videos.filter((video) => video.reasons.some((reason) => pattern.test(reason)));
    const [summary, ul] = log.children;
    summary.textContent = `Log (${shown.length})`;
    renderVideos(ul, shown.slice(0, MAX_PANEL_ROWS), true);
  }
}

function renderLog(allVideos) {
  const videos = allVideos.filter((video) => video.list === logList);
  const shown = selected ? videos.filter((video) => hasTag(video, selected)) : videos;
  for (const button of $$("[data-log]")) button.ariaPressed = String(button.dataset.log === logList);
  $("log-title").textContent = selected
    ? `Matches for "${selected.tag}" (${shown.length})`
    : `All videos (${shown.length})`;
  $("show-all").hidden = !selected;
  $("clear").hidden = Boolean(selected) || !videos.length;
  renderVideos(document.querySelector("#log .videos"), shown);
}

async function render() {
  const stored = await storage.get(null);
  const { enabled = true, blockShorts = false, levels = {}, aboutError, detailsError, transcriptError } = stored;
  const videos = getVideos(stored);
  const isOn = (level) => levels[level] !== false;
  renderStatus(enabled, videos, [
    ["Descriptions", aboutError],
    ["Categories", detailsError],
    ["Transcripts", transcriptError],
  ]);
  $("block-shorts").checked = blockShorts;
  for (const config of LISTS) config.render(stored, videos);
  for (const box of $$("[data-level]")) box.checked = isOn(box.dataset.level);
  for (const label of $$("[data-off]")) label.hidden = isOn(label.dataset.off);
  const mentions = { ...MENTION_DEFAULTS, ...stored.mentions };
  for (const input of $$("[data-mentions]")) {
    if (input !== document.activeElement) input.value = mentions[input.dataset.mentions];
  }
  renderPanelLogs(videos);
  if (!$("log").hidden) renderLog(videos); // it can be long
}

// Events

for (const button of $$("[data-panel]")) {
  const { panel } = button.dataset;
  button.addEventListener("click", () => (panel === "log" ? showLog(logList) : showPanel(panel)));
}
for (const button of $$("[data-log]")) {
  button.addEventListener("click", () => showLog(button.dataset.log));
}
$("show-all").addEventListener("click", () => showLog(logList));

$("enabled").addEventListener("change", () => storage.set({ enabled: $("enabled").checked }));
$("block-shorts").addEventListener("change", () =>
  storage.set({ blockShorts: $("block-shorts").checked }),
);

for (const box of $$("[data-level]")) {
  box.addEventListener("change", async () => {
    const { levels = {} } = await storage.get("levels");
    await storage.set({ levels: { ...levels, [box.dataset.level]: box.checked } });
  });
}

// "input", not "change", because the popup can close before a "change" event.
for (const input of $$("[data-mentions]")) {
  input.addEventListener("input", async () => {
    if (!input.validity.valid) return; // keep the last correct value
    const value = input.valueAsNumber;
    const { mentions = {} } = await storage.get("mentions");
    await storage.set({ mentions: { ...mentions, [input.dataset.mentions]: value } });
  });
  input.addEventListener("blur", render); // replaces an incorrect value
}

// Clears only the log of the list on the screen.
$("clear").addEventListener("click", async () => {
  const videos = getVideos(await storage.get(null)).filter((video) => video.list === logList);
  await storage.remove(videos.map(({ id }) => `log:${id}`));
});

storage.onChanged.addListener((changes) => {
  if (Object.keys(changes).some((key) => !/^(about|info|matches):/.test(key))) render();
});

LISTS.forEach(buildList);
showPanel("phrases");
document.querySelector("#phrases input").focus();
render();
