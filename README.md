# <img src="icon.svg" alt="" width="32" height="32"> YouTube Phrase Blocker

A Firefox extension that hides YouTube videos that contain the phrases you block.

![Before and after: the phrase "doomscroll" is added, and the matching videos disappear](docs/demo.webp)

<img src="docs/panel.png" alt="The main panel, with the phrases to block and to always show" width="420">

## Main features: phrase blocking

- **Checks more than the title:** it also checks the description and the transcript. You can turn off each check.
- **Finds word forms:** "code" also matches "codes" and "coding". "rocket league" also matches "#RocketLeague".
- **Full words only:** "war" does not match "software".
- **Mentions needed:** set how many times the transcript must contain a phrase before the video is hidden. Each video length has its own number.
- **Always show:** add phrases that keep a video visible. A match in the title or description wins over a blocked phrase.

## Bonus features

- **Shorts:** one switch hides all Shorts.
- **Channels:** block or always show a channel, by full name or @handle. A channel rule wins over all other rules, except the Shorts switch.
- **Categories:** block or always show a YouTube category, such as Gaming.
- **Log:** shows each video that matched a rule, and the reason.

The rules apply to all pages of `www.youtube.com`, such as the home page, search results, channel pages, playlists, subscriptions, and the videos next to a video. They do not apply to playlist cards, or to the suggestions that show in the player when a video ends.

## Install for development

You need Firefox 142 or later, on a computer.

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and select `manifest.json`.

Firefox removes a temporary extension when it closes. For a permanent installation, Mozilla must sign the extension.

## Build

There is no build step. Make a zip file and upload it to [addons.mozilla.org](https://addons.mozilla.org/developers/):

```sh
mkdir -p zip && zip -r zip/youtube-phrase-blocker-firefox.zip manifest.json icon.svg content popup
```

Increase `version` in `manifest.json` before each upload.

## Code

The files in `content/` run on YouTube pages. They share one global scope, so `manifest.json` must load them in this order:

- `page.js`: YouTube page structure. If the filter stops working, look here first.
- `rules.js`: phrase matching, and the decision to block or show.
- `youtube.js`: requests to YouTube.
- `sources.js`: queues, stored results, and pauses.
- `main.js`: scans the page and hides the videos.

The files in `popup/` are for the popup: `helpers.js`, `log.js`, `lists.js`, and `popup.js`.

## Privacy

The extension stores rules, results, and the log only in your browser. It sends video IDs only to YouTube, without your cookies.

## Limits

- It uses requests that the YouTube page itself sends, not an official API. YouTube can change or limit them at any time.
- If YouTube refuses a request, that check stops for 30 minutes. The popup shows a message.
- If a check takes more than 10 seconds, the video shows.
- It does not work on the mobile site or in the YouTube app.

This project is not connected to YouTube or Google.
