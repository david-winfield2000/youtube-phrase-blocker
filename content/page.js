"use strict";

// YouTube page structure. If the filter stops working, repair this section first.
const CARDS = [
  "ytd-rich-item-renderer", // home
  "ytd-video-renderer", // search
  "ytd-grid-video-renderer", // search shelves
  "ytd-playlist-video-renderer", // older playlist pages
  "ytd-playlist-panel-video-renderer", // playlist next to a video
  "yt-lockup-view-model", // sidebar, channel and playlist pages
  "ytm-shorts-lockup-view-model", // Shorts
].join(",");
const LINK = 'a[href*="/watch?v="], a[href*="/shorts/"]';
const VIDEO_ID = /(?:[?&]v=|\/shorts\/)([\w-]{11})/;
const TITLE = "h3, #video-title";
// A playlist or a mix, not one video.
const COLLECTION = "yt-collection-thumbnail-view-model";
// The first match; Shorts have none.
const CHANNEL = 'ytd-channel-name #text, ytd-playlist-panel-video-renderer #byline, [class*="MetadataRow"]';
const CHANNEL_LINK = 'a[href^="/@"]'; // not all cards have one
// On a channel page, the videos of its owner do not show the channel.
const CHANNEL_PAGE = 'ytd-browse[page-subtype="channels"]';
const PAGE_NAME = "yt-page-header-view-model h1";
const PAGE_DETAILS = 'yt-page-header-view-model [class*="MetadataRow"] > span';

function readPageOwner(page) {
  const details = [...page.querySelectorAll(PAGE_DETAILS)].map((span) => span.textContent.trim());
  return {
    channel: page.querySelector(PAGE_NAME)?.textContent.trim(),
    handle: details.find((text) => text.startsWith("@")),
  };
}

function readCardOwner(card) {
  const link = card.querySelector(CHANNEL_LINK)?.getAttribute("href");
  const page = !link && card.closest(CHANNEL_PAGE);
  if (page) return readPageOwner(page);
  return {
    channel: card.querySelector(CHANNEL)?.textContent.trim(),
    handle: /@[^/?]+/.exec(link)?.[0],
  };
}

function readCard(card) {
  if (card.querySelector(COLLECTION)) return null;
  const id = VIDEO_ID.exec(card.querySelector(LINK)?.getAttribute("href"))?.[1];
  const title = card.querySelector(TITLE)?.textContent.trim();
  return id && title ? { id, title, ...readCardOwner(card) } : null;
}
