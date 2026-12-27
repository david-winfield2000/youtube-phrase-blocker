// Checks that research requests with cookies do not change the watch history or the home feed.
// Paste this in the console of a www.youtube.com tab while signed in.
// Use a topic that you never watch. Do not watch videos during the check.
(async (topic = "crochet tutorial", word = /crochet/gi) => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const client = { clientName: "WEB", clientVersion: ytcfg.get("INNERTUBE_CLIENT_VERSION"), hl: "en" };
  const call = async (endpoint, credentials, body) => {
    const response = await fetch(`/youtubei/v1/${endpoint}?prettyPrint=false`, {
      method: "POST",
      credentials,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ context: { client }, ...body }),
    });
    return { status: response.status, text: await response.text() };
  };
  const getIds = (text) =>
    new Set([...text.matchAll(/"(?:videoId|contentId)":"([\w-]{11})"/g)].map((m) => m[1]));
  const getPage = async (path) => (await fetch(path, { cache: "no-store" })).text();
  const look = async () => {
    const [history, home] = await Promise.all([getPage("/feed/history"), getPage("/")]);
    return {
      history: getIds(history),
      home: getIds(home),
      topicWords: (home.match(word) ?? []).length,
      signedIn: /"LOGGED_IN":true/.test(home),
    };
  };

  // Anonymous, so that this search does not go into the search history.
  const videos = [...getIds((await call("search", "omit", { query: topic })).text)].slice(0, 15);
  const before = await look();
  const statuses = [];
  let apiLoggedIn;
  for (const id of videos) {
    const next = await call("next", "include", { videoId: id });
    apiLoggedIn = /"logged_in","value":"(\d)"/.exec(next.text)?.[1];
    const panel = await call("get_panel", "include", {
      panelId: "PAmodern_transcript_view",
      params: btoa(`\xaa\x09\x0f\x0a\x0b${id}\x18\x04`),
    });
    statuses.push(next.status, panel.status);
  }
  await wait(20000);
  const after = await look();
  const isNew = (page) => videos.filter((id) => after[page].has(id) && !before[page].has(id));
  console.log(JSON.stringify({
    signedIn: before.signedIn, // must be true
    apiLoggedIn, // "1": YouTube connected the requests to the account
    videos: videos.length,
    statuses: [...new Set(statuses)],
    historySize: [before.history.size, after.history.size], // 0 means that the check is not valid
    newInHistory: isNew("history"), // must be empty
    newInHome: isNew("home"), // must be empty
    topicWordsInHome: [before.topicWords, after.topicWords],
  }, null, 2));
})();
