"use strict";

// YouTube page structure. If the filter stops working, repair this section first.
const PAGES = ["/", "/watch", "/results"];
const CARDS = [
  "ytd-rich-item-renderer", // home
  "ytd-video-renderer", // search
  "ytd-grid-video-renderer", // search shelves
  "yt-lockup-view-model", // sidebar
  "ytm-shorts-lockup-view-model", // Shorts
].join(",");
const LINK = 'a[href*="/watch?v="], a[href*="/shorts/"]';
const VIDEO_ID = /(?:[?&]v=|\/shorts\/)([\w-]{11})/;
const TITLE = "h3";
const CHANNEL = 'ytd-channel-name #text, [class*="MetadataRow"]'; // the first match; Shorts have none
const CHANNEL_LINK = 'a[href^="/@"]'; // only in search

function readCard(card) {
  const id = VIDEO_ID.exec(card.querySelector(LINK)?.getAttribute("href"))?.[1];
  const title = card.querySelector(TITLE)?.textContent.trim();
  const channel = card.querySelector(CHANNEL)?.textContent.trim();
  const link = card.querySelector(CHANNEL_LINK)?.getAttribute("href");
  const handle = /@[^/?]+/.exec(link)?.[0];
  return id && title ? { id, title, channel, handle } : null;
}
