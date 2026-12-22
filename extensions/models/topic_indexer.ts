/**
 * Find where each topic of `_data/topics.yml` is discussed in the transcripts.
 *
 * Writes `_data/topic_index/<slug>.json`, rendered by `_layouts/topic.html`,
 * and creates the `_topics/<slug>.md` page when it does not exist yet.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { parse as parseYaml } from "npm:yaml@2.8.1";

const GlobalArgsSchema = z.object({});
const IndexArgsSchema = z.object({
  topics: z.array(z.string().regex(/^[a-z0-9-]+$/)).default([]).describe(
    "Topic slugs to index; empty means every topic",
  ),
});
const TopicSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  area: z.string(),
  aliases: z.array(z.string().min(1)).min(1),
  episodes: z.array(z.number().int().positive()).default([]),
});
const ChaptersSchema = z.array(z.object({ t: z.number(), title: z.string() }));
const ResultSchema = z.object({
  topics: z.array(z.object({
    slug: z.string(),
    dedicated: z.number(),
    others: z.number(),
  })),
  written: z.array(z.string()),
  unchanged: z.number().int().nonnegative(),
  orphans: z.array(z.string()).describe("Pages whose topic no longer exists"),
  indexedAt: z.iso.datetime(),
});

type Topic = z.infer<typeof TopicSchema>;
type Chapters = z.infer<typeof ChaptersSchema>;
type Paragraph = { t: number; at: number };
type Transcript = { text: string; plain: string; paragraphs: Paragraph[] };
type Mention = { t: number; start: number; end: number };
type Context = {
  repoDir: string;
  logger: { info(message: string, ...args: unknown[]): void };
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
};

/** Fewer mentions than this are treated as passing remarks. */
const MIN_MENTIONS = 3;
/** Mentions closer than this belong to the same moment. */
const MOMENT_GAP_SECONDS = 90;
const MOMENTS_PER_EPISODE = 8;
/** Links start a little early, since mention times are interpolated. */
const LEAD_SECONDS = 5;
const PARAGRAPH_SECONDS = 30;
const RELATED_TOPICS = 6;
const RECURRING_GUESTS = 8;

/** Lowercase and drop accents, keeping one output unit per input unit. */
function fold(text: string): string {
  return [...text.normalize("NFC").replace(/’/g, "'")].map((char) => {
    const plain = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    return plain.length === char.length ? plain : char;
  }).join("");
}

function clock(seconds: number): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${
    pad(seconds % 60)
  }`;
}

/** Join `[H:MM:SS] text` lines, dropping sound tags and speaker markers. */
function parseTranscript(source: string): Transcript {
  const paragraphs: Paragraph[] = [];
  let text = "";
  for (const line of source.split("\n")) {
    const match = line.match(/^\[(\d+):(\d\d):(\d\d)\] (.*)$/);
    if (!match) continue;
    const clean = match[4].replace(/\[[^\]]*\]|>>/g, " ").replace(/\s+/g, " ")
      .trim().normalize("NFC");
    if (!clean) continue;
    paragraphs.push({
      t: Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]),
      at: text.length,
    });
    text += `${clean} `;
  }
  return { text, plain: fold(text), paragraphs };
}

function aliasPattern(aliases: string[]): RegExp {
  const words = aliases.map((alias) =>
    fold(alias).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  ).sort((a, b) => b.length - a.length);
  return new RegExp(`(?<![a-z0-9])(?:${words.join("|")})(?![a-z0-9])`, "g");
}

function findMentions(transcript: Transcript, pattern: RegExp): Mention[] {
  const { plain, paragraphs } = transcript;
  let index = 0;
  return [...plain.matchAll(pattern)].map((match) => {
    const start = match.index;
    while (paragraphs[index + 1]?.at <= start) index += 1;
    const { t, at } = paragraphs[index];
    const next = paragraphs[index + 1] ??
      { t: t + PARAGRAPH_SECONDS, at: plain.length };
    const span = Math.min(next.t - t, 2 * PARAGRAPH_SECONDS);
    return {
      t: Math.floor(t + span * (start - at) / (next.at - at)),
      start,
      end: start + match[0].length,
    };
  });
}

/** Text around a mention, cut at word boundaries. */
function excerpt(text: string, { start, end }: Mention) {
  const from = Math.max(0, start - 70);
  const to = Math.min(text.length, end + 90);
  const before = text.slice(from, start);
  const after = text.slice(end, to);
  return {
    before: from === 0 ? before : `…${before.replace(/^\S*\s/, "")}`,
    match: text.slice(start, end),
    after: to === text.length
      ? after.trimEnd()
      : `${after.replace(/\s\S*$/, "")}…`,
  };
}

/** The densest moments of an episode, in chronological order. */
function pickMoments(
  transcript: Transcript,
  mentions: Mention[],
  chapters: Chapters,
) {
  const groups: Mention[][] = [];
  for (const mention of mentions) {
    const last = groups[groups.length - 1];
    if (last && mention.t - last[last.length - 1].t <= MOMENT_GAP_SECONDS) {
      last.push(mention);
    } else groups.push([mention]);
  }
  return groups.sort((a, b) => b.length - a.length || a[0].t - b[0].t)
    .slice(0, MOMENTS_PER_EPISODE)
    .sort((a, b) => a[0].t - b[0].t)
    .map(([first]) => {
      const t = Math.max(0, first.t - LEAD_SECONDS);
      const chapter = chapters.filter((item) => item.t <= first.t).pop();
      return {
        t,
        time: clock(t),
        chapter: chapter?.title ?? null,
        ...excerpt(transcript.text, first),
      };
    });
}

/** Topics sharing the most episodes, relative to how common each one is. */
function relatedTopics(slug: string, listed: Map<string, Set<number>>) {
  const own = listed.get(slug) ?? new Set();
  return [...listed].filter(([other]) => other !== slug).map(([other, set]) => {
    const shared = [...own].filter((n) => set.has(n)).length;
    return {
      other,
      shared,
      score: shared / Math.sqrt(own.size * set.size || 1),
    };
  }).filter(({ shared }) => shared >= 2)
    .sort((a, b) => b.score - a.score || a.other.localeCompare(b.other))
    .slice(0, RELATED_TOPICS).map(({ other }) => other);
}

async function readOptional(path: string): Promise<string | null> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  }
}

async function listStems(dir: string, extension: string): Promise<string[]> {
  const stems: string[] = [];
  for await (const { name } of Deno.readDir(dir)) {
    if (name.endsWith(extension)) stems.push(name.slice(0, -extension.length));
  }
  return stems.sort();
}

function renderPage({ slug, name }: Topic): string {
  const description =
    `Le puntate de La Brigata dei Geek Estinti in cui si parla di ${name}, con i link al momento giusto.`;
  return `---\nlayout: topic\ntopic: ${slug}\ntitle: ${
    JSON.stringify(name)
  }\ndescription: ${JSON.stringify(description)}\n---\n`;
}

async function indexTopics(
  args: z.infer<typeof IndexArgsSchema>,
  context: Context,
) {
  const { repoDir } = context;
  await Deno.mkdir(`${repoDir}/_topics`, { recursive: true });
  await Deno.mkdir(`${repoDir}/_data/topic_index`, { recursive: true });

  const topics = z.array(TopicSchema).parse(
    parseYaml(await Deno.readTextFile(`${repoDir}/_data/topics.yml`)),
  );
  const bySlug = new Map(topics.map((topic) => [topic.slug, topic]));
  const slugs = args.topics.length > 0
    ? [...new Set(args.topics)]
    : [...bySlug.keys()];
  const unknown = slugs.filter((slug) => !bySlug.has(slug));
  if (unknown.length > 0) {
    throw new Error(`not in _data/topics.yml: ${unknown.join(", ")}`);
  }

  const transcripts = new Map<number, Transcript>();
  for (const stem of await listStems(`${repoDir}/_transcripts`, ".txt")) {
    transcripts.set(
      Number(stem),
      parseTranscript(
        await Deno.readTextFile(`${repoDir}/_transcripts/${stem}.txt`),
      ),
    );
  }
  const mentions = new Map<string, Map<number, Mention[]>>();
  const listed = new Map<string, Set<number>>();
  for (const { slug, aliases, episodes } of topics) {
    const pattern = aliasPattern(aliases);
    const found = new Map<number, Mention[]>();
    for (const [n, transcript] of transcripts) {
      const hits = findMentions(transcript, pattern);
      if (episodes.includes(n) || hits.length >= MIN_MENTIONS) {
        found.set(n, hits);
      }
    }
    for (const n of episodes) if (!found.has(n)) found.set(n, []);
    mentions.set(slug, found);
    listed.set(slug, new Set(found.keys()));
  }

  const written: string[] = [];
  let unchanged = 0;
  const save = async (path: string, content: string) => {
    if (await readOptional(`${repoDir}/${path}`) === content) {
      unchanged += 1;
      return;
    }
    await Deno.writeTextFile(`${repoDir}/${path}`, content);
    written.push(path);
  };

  const summary: z.infer<typeof ResultSchema>["topics"] = [];
  for (const slug of slugs) {
    const topic = bySlug.get(slug)!;
    const episodes: Record<string, unknown> = {};
    const guests = new Map<string, number>();
    const numbers = [...mentions.get(slug)!.keys()].sort((a, b) => a - b);
    for (const n of numbers) {
      const page = await Deno.readTextFile(`${repoDir}/_episodes/${n}.md`);
      const front = parseYaml(page.split(/^---\s*$/m)[1]);
      for (const guest of front.guests ?? []) {
        guests.set(guest, (guests.get(guest) ?? 0) + 1);
      }
      const chapters = ChaptersSchema.parse(
        parseYaml(
          await readOptional(`${repoDir}/_data/chapters/${n}.yml`) ?? "[]",
        ),
      );
      const hits = mentions.get(slug)!.get(n)!;
      const transcript = transcripts.get(n);
      episodes[n] = {
        dedicated: topic.episodes.includes(n),
        mentions: hits.length,
        moments: transcript ? pickMoments(transcript, hits, chapters) : [],
      };
    }
    const dedicated = topic.episodes.length;
    const others = numbers.length - dedicated;
    const index = {
      name: topic.name,
      area: topic.area,
      dedicated,
      others,
      episodes,
      guests: [...guests].filter(([, count]) => count > 1)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "it"))
        .slice(0, RECURRING_GUESTS).map(([name, count]) => ({ name, count })),
      related: relatedTopics(slug, listed).map((other) => ({
        slug: other,
        name: bySlug.get(other)!.name,
      })),
    };
    await save(
      `_data/topic_index/${slug}.json`,
      `${JSON.stringify(index, null, 1)}\n`,
    );
    // Existing pages are kept: their body may hold a hand-written intro.
    if (await readOptional(`${repoDir}/_topics/${slug}.md`) === null) {
      await save(`_topics/${slug}.md`, renderPage(topic));
    }
    summary.push({ slug, dedicated, others });
  }

  // Reported, not deleted: they may hold hand-written text.
  const orphans = (await listStems(`${repoDir}/_topics`, ".md"))
    .filter((slug) => !bySlug.has(slug));
  context.logger.info(
    "Indexed {topics} topics: {written} files written, {unchanged} unchanged",
    slugs.length,
    written.length,
    unchanged,
  );
  const handle = await context.writeResource("result", "index-current", {
    topics: summary,
    written,
    unchanged,
    orphans,
    indexedAt: new Date().toISOString(),
  });
  return { dataHandles: [handle] };
}

/** BGE topic index model. */
export const model = {
  type: "@alvagante/topic-indexer",
  version: "2026.12.22.3",
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
      description: "Topics indexed and files written by the last run",
      schema: ResultSchema,
      lifetime: "infinite",
      garbageCollection: 10,
    },
  },
  methods: {
    index: {
      description:
        "Index where topics are discussed and create their missing pages",
      arguments: IndexArgsSchema,
      execute: indexTopics,
    },
  },
};

/** Pure helpers exposed for local unit tests. */
export const testing = {
  aliasPattern,
  findMentions,
  fold,
  parseTranscript,
  pickMoments,
  relatedTopics,
};
