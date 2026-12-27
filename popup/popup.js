"use strict";

// content/rules.js has the same defaults.
const MENTION_DEFAULTS = { upTo5: 2, upTo10: 2, upTo30: 3, over30: 5 }; // video length in minutes

function showPanel(name) {
  for (const panel of $$("main")) panel.hidden = panel.id !== name;
  for (const button of $$("[data-panel]")) button.ariaCurrent = String(button.dataset.panel === name);
}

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
