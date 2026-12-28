"use strict";

// The requests that the YouTube page itself sends. They are not an official API.
const API = "https://www.youtube.com/youtubei/v1/";
const FALLBACK_CLIENT_VERSION = "2.20261222.00.00";
const TRANSCRIPT_PANEL = "PAmodern_transcript_view";
const EMPTY_TRANSCRIPT_MS = 24 * 60 * 60 * 1000; // then look again: YouTube can add one later
const BLOCK_STATUSES = [0, 403, 429]; // 0 is a redirect to the "sorry" page

const ABOUT_KEY = "about:"; // storage key prefix for the description and channel
const PLAYER_KEY = "info:"; // storage key prefix for the category
const COUNTS_KEY = "matches:"; // storage key prefix for the number of matches

let clientVersion;

// A content script cannot read the variables of the page, so read the text of its scripts.
function getClientVersion() {
  for (const script of clientVersion ? [] : document.scripts) {
    clientVersion = /"INNERTUBE_CLIENT_VERSION":"([\d.]+)"/.exec(script.textContent)?.[1];
    if (clientVersion) break;
  }
  return clientVersion ?? FALLBACK_CLIENT_VERSION;
}

async function callYouTube(endpoint, body) {
  const response = await fetch(`${API}${endpoint}?prettyPrint=false`, {
    method: "POST",
    credentials: "omit", // not connected to the user's account, so no effect on the feed
    redirect: "manual",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion: getClientVersion(), hl: "en" } },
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
  chrome.storage.local.set({ [ABOUT_KEY + id]: result });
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
  chrome.storage.local.set({ [PLAYER_KEY + id]: result });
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
  if (!text) result.emptyUntil = Date.now() + EMPTY_TRANSCRIPT_MS;
  chrome.storage.local.set({ [COUNTS_KEY + id]: result });
  return result;
}
