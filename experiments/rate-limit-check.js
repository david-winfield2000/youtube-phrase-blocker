// Compares research requests without and with cookies.
// Run this when the plugin shows a rate limit error. At other times, both work.
// Paste this in the console of a www.youtube.com tab while signed in.
(async () => {
  const client = { clientName: "WEB", clientVersion: ytcfg.get("INNERTUBE_CLIENT_VERSION"), hl: "en" };
  const id = "uszf3ZRxYMo"; // has a description, a category, and a transcript
  const requests = {
    next: [{ videoId: id }, "videoSecondaryInfoRenderer"],
    player: [{ videoId: id }, '"videoDetails"'],
    get_panel: [
      { panelId: "PAmodern_transcript_view", params: btoa(`\xaa\x09\x0f\x0a\x0b${id}\x18\x04`) },
      "transcriptSegmentViewModel",
    ],
  };
  const result = { omit: {}, include: {} };
  for (let i = 0; i < 3; i++) {
    for (const [endpoint, [body, expected]] of Object.entries(requests)) {
      for (const credentials of ["omit", "include"]) {
        const response = await fetch(`/youtubei/v1/${endpoint}?prettyPrint=false`, {
          method: "POST",
          credentials,
          redirect: "manual",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ context: { client }, ...body }),
        });
        const hasData = (await response.text()).includes(expected);
        (result[credentials][endpoint] ??= []).push(`${response.status} data=${hasData}`);
      }
    }
  }
  console.log(JSON.stringify(result, null, 2));
})();
