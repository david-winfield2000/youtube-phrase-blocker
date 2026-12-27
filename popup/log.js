"use strict";

const MAX_PANEL_ROWS = 100; // the global log has no limit
const DATE_FORMAT = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };

// The reasons that each panel shows in its own log.
const PANEL_REASONS = {
  phrases: /^(title|description|transcript|video tag)\b/, // older versions checked video tags
  channels: /^channel: /,
  categories: /^(YouTube )?category: /, // older versions wrote "YouTube category"
};

let logList = "blacklist"; // the list that the log shows
let selected = null; // { kind, tag } that filters the log

function getVideos(stored) {
  return Object.entries(stored)
    .filter(([key]) => key.startsWith("log:"))
    .map(([key, video]) => ({ id: key.slice("log:".length), list: "blacklist", ...video }))
    .sort((a, b) => b.date - a.date);
}

// A channel and a phrase can have the same text, so also compare the type.
function hasTag(video, { kind, tag }) {
  if (kind === "channels") return video.reasons.includes(`channel: "${tag}"`);
  if (kind === "categories") return video.reasons.includes(`category: "${tag}"`);
  return video.reasons.some((r) => !/^(channel|category): /.test(r) && r.endsWith(`: "${tag}"`));
}

function showLog(list, tag = null) {
  logList = list;
  selected = tag;
  showPanel("log");
  render();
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
