# Idea

I want more control over my YouTube algorithm.
There are certain topics that I dread on my feed.
I would like to block them.

## MVP

- Create a firefox plugin
- Filter by title
- Filter by transcript content

## User experience

I launch the plugin.
I define the tags to block.
My feed loads normally, without showing me the videos I no longer want to see.

## Tool workflow

1. Launch the extension
2. Define tags for videos to block
3. Maintain a blocklist, showing each video id + list of reasons why it was blocked
4. If video title contains the phrase to block, add it to the blocklist
5. Remaining videos: get transcripts for all suggested videos (asynchronously)
6. If transcript contains the phrase to block at least 3 times, add it to the blocklist

## Blocklist

Maintain this in a cache (in browser).
When blocking a video, need to deterministically document the reason why.
