import { testing } from "./topic_indexer.ts";

function assertEquals(actual: unknown, expected: unknown) {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== e) throw new Error(`expected ${e}, got ${a}`);
}

Deno.test("folding keeps offsets aligned", () => {
  const text = "Città 😀 İ Colibrì";
  assertEquals(testing.fold(text).length, text.length);
  assertEquals(testing.fold("Colibrì"), "colibri");
});

Deno.test("aliases match whole words, accents and symbols", () => {
  const count = (aliases: string[], text: string) =>
    [...testing.fold(text).matchAll(testing.aliasPattern(aliases))].length;
  assertEquals(count(["c++"], "il C++, non c+"), 1);
  assertEquals(count(["colibrì"], "Colibrì, colibri, colibrini"), 2);
  assertEquals(count(["llm"], "LLM llms"), 1);
});

Deno.test("mentions are timed, grouped and given their chapter", () => {
  const transcript = testing.parseTranscript(
    "[0:00:00] [musica] aaaa bbbb cccc dddd amiga >> eeee\n" +
      "[0:00:30] amiga ancora\n[0:10:00] poi l'Amiga torna\n",
  );
  const mentions = testing.findMentions(
    transcript,
    testing.aliasPattern(["amiga"]),
  );
  assertEquals(mentions.map(({ t }) => t), [19, 30, 610]);
  const moments = testing.pickMoments(transcript, mentions, [
    { t: 0, title: "Intro" },
    { t: 600, title: "Ritorno" },
  ]);
  assertEquals(moments.map(({ time, chapter }) => [time, chapter]), [
    ["0:00:14", "Intro"],
    ["0:10:05", "Ritorno"],
  ]);
  assertEquals(moments[1].match, "Amiga");
});

Deno.test("related topics need two shared episodes", () => {
  const listed = new Map([
    ["a", new Set([1, 2, 3])],
    ["b", new Set([1, 2])],
    ["c", new Set([3])],
    ["d", new Set([1, 2, 3, 4, 5, 6, 7, 8, 9])],
  ]);
  assertEquals(testing.relatedTopics("a", listed), ["b", "d"]);
});
