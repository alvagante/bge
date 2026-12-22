import { testing } from "./episode_text_importer.ts";

function assertEquals(actual: unknown, expected: unknown) {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== e) throw new Error(`expected ${e}, got ${a}`);
}
function assertThrows(run: () => unknown, text: string) {
  let message = "";
  try {
    run();
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  if (!message.includes(text)) throw new Error(`expected "${text}" error`);
}

Deno.test("timeline is parsed and rendered with quoted titles", () => {
  const chapters = testing.parseTimeline(
    '\uFEFF0:00:00 Sigla\n1:02:03 Il "caso": AI\n',
    4000,
  );
  assertEquals(chapters, [{ t: 0, title: "Sigla" }, {
    t: 3723,
    title: 'Il "caso": AI',
  }]);
  assertEquals(
    testing.renderChapters(chapters.slice(1)),
    '- t: 3723\n  time: "1:02:03"\n  title: "Il \\"caso\\": AI"\n',
  );
});

Deno.test("bad timelines are rejected", () => {
  assertThrows(() => testing.parseTimeline("Sigla", 10), "invalid");
  assertThrows(
    () => testing.parseTimeline("0:05 a\n0:05 b", 10),
    "out of order",
  );
  assertThrows(() => testing.parseTimeline("0:10 a", 10), "beyond");
  assertThrows(() => testing.parseTimeline("\n", 10), "empty");
});

Deno.test("rolling captions are collapsed into timed paragraphs", () => {
  const cues = testing.parseVtt(
    "WEBVTT\nKind: captions\nLanguage: it\n\n" +
      "00:00:01.000 --> 00:00:03.000 align:start\n \nciao<00:00:01.500><c> a</c>\n\n" +
      "00:00:03.000 --> 00:00:03.010\nciao a\n \n\n" +
      "00:00:03.010 --> 00:00:05.000\nciao a\ntutti [&nbsp;__&nbsp;]\n\n" +
      "00:00:31.000 --> 00:00:33.000\ntutti [&nbsp;__&nbsp;]\nfine\n",
  );
  assertEquals(
    testing.renderTranscript(cues),
    "[0:00:01] ciao a tutti [ __ ]\n[0:00:31] fine\n",
  );
});

Deno.test("YouTube chapters skip placeholders and may be missing", () => {
  const info = (chapters: unknown) =>
    JSON.stringify({ duration: 60, chapters });
  assertEquals(
    testing.parseVideoInfo(info([
      { start_time: 0, title: "<Untitled Chapter 1>" },
      { start_time: 5.0, title: "Intro " },
    ])),
    [{ t: 5, title: "Intro" }],
  );
  assertEquals(testing.parseVideoInfo(info(null)), []);
  assertThrows(
    () => testing.parseVideoInfo(info([{ start_time: 60, title: "a" }])),
    "beyond",
  );
});

Deno.test("pending episodes lack a transcript or have recent chapter gaps", () => {
  const episodes = [1, 2, 3, 4, 5, 6, 7];
  assertEquals(
    testing.selectPending(episodes, [1, 3, 4, 5, 6], [2, 3, 4, 5]),
    [2, 6, 7],
  );
});
