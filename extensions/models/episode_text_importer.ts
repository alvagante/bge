/**
 * Write episode chapters and timestamped transcripts into the BGE repository.
 *
 * `fetch` gets both from YouTube through yt-dlp and is meant for new episodes.
 * `import` reads `Highlights/BGE <n> - Timeline.txt` and `Episodes/<n>.vtt`
 * from the archive, for older episodes without chapters on YouTube.
 *
 * Both write `_data/chapters/<n>.yml` and `_transcripts/<n>.txt`, and never
 * delete or blank an output when a source is missing.
 *
 * @module
 */
import { z } from "npm:zod@4";

const GlobalArgsSchema = z.object({
  archiveDir: z.string().min(1),
});
const ImportArgsSchema = z.object({
  // Explicit on purpose: importing everything would replace transcripts that
  // were fetched from YouTube with the archive copies.
  episodes: z.array(z.number().int().positive()).min(1).describe(
    "Episode numbers to import",
  ),
});
const FetchArgsSchema = z.object({
  episodes: z.array(z.number().int().positive()).default([]).describe(
    "Episode numbers to fetch; empty means those without a transcript, plus recent ones without chapters",
  ),
});
const ResultSchema = z.object({
  episodes: z.number().int().nonnegative(),
  chapters: z.number().int().nonnegative(),
  written: z.array(z.string()),
  unchanged: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
  importedAt: z.iso.datetime(),
});

type Chapter = { t: number; title: string };
type Cue = { t: number; text: string };
type Context = {
  repoDir: string;
  globalArgs: z.infer<typeof GlobalArgsSchema>;
  logger: { info(message: string, ...args: unknown[]): void };
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
};

/** Transcript paragraphs are closed once they span this many seconds. */
const PARAGRAPH_SECONDS = 30;
/** Chapters are often added to a video later, so recent gaps are retried. */
const RECENT_EPISODES = 5;

function clock(seconds: number): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const minutes = Math.floor(seconds / 60);
  return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${
    pad(seconds % 60)
  }`;
}

/** Parse `H:MM:SS Title` lines, rejecting anything unexpected. */
function parseTimeline(text: string, duration: number): Chapter[] {
  const parsed: Chapter[] = [];
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = line.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})\s+(.+)$/);
    if (!match) throw new Error(`invalid timeline line "${line}"`);
    const t = Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 +
      Number(match[3]);
    parsed.push({ t, title: match[4] });
  }
  if (parsed.length === 0) throw new Error("empty timeline");
  return checkChapters(parsed, duration);
}

function checkChapters(chapters: Chapter[], duration: number): Chapter[] {
  chapters.forEach(({ t }, index) => {
    if (index > 0 && t <= chapters[index - 1].t) {
      throw new Error(`chapter out of order at ${clock(t)}`);
    }
    if (t >= duration) {
      throw new Error(`chapter beyond episode end at ${clock(t)}`);
    }
  });
  return chapters;
}

const VideoInfoSchema = z.object({
  duration: z.number().positive(),
  chapters: z.array(z.object({ start_time: z.number(), title: z.string() }))
    .nullish(),
});

/** Read chapters from yt-dlp metadata; an empty list means none published. */
function parseVideoInfo(text: string): Chapter[] {
  const info = VideoInfoSchema.parse(JSON.parse(text));
  const chapters = (info.chapters ?? [])
    // yt-dlp fills a gap before the first real chapter with this placeholder.
    .filter(({ title }) => !title.startsWith("<Untitled Chapter"))
    .map(({ start_time, title }) => ({
      t: Math.floor(start_time),
      title: title.trim(),
    }));
  return checkChapters(chapters, info.duration);
}

function renderChapters(chapters: Chapter[]): string {
  // JSON strings are valid YAML double-quoted scalars.
  return chapters.map(({ t, title }) =>
    `- t: ${t}\n  time: "${clock(t)}"\n  title: ${JSON.stringify(title)}\n`
  ).join("");
}

/** Extract cues, collapsing the repeated lines of YouTube rolling captions. */
function parseVtt(text: string): Cue[] {
  const cues: Cue[] = [];
  let t: number | null = null;
  let previous = "";
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^(?:(\d+):)?(\d{2}):(\d{2})\.\d{3} -->/);
    if (match) {
      t = Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 +
        Number(match[3]);
      continue;
    }
    if (t === null) continue;
    const clean = line.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
      .replace(/\s+/g, " ").trim();
    if (!clean || clean === previous) continue;
    previous = clean;
    cues.push({ t, text: clean });
  }
  return cues;
}

/** One `[H:MM:SS] text` line per paragraph, so grep hits carry their time. */
function renderTranscript(cues: Cue[]): string {
  const paragraphs: Cue[] = [];
  for (const cue of cues) {
    const last = paragraphs[paragraphs.length - 1];
    if (last && cue.t - last.t < PARAGRAPH_SECONDS) last.text += ` ${cue.text}`;
    else paragraphs.push({ ...cue });
  }
  return paragraphs.map(({ t, text }) => `[${clock(t)}] ${text}\n`).join("");
}

async function readOptional(path: string): Promise<string | null> {
  try {
    return await Deno.readTextFile(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  }
}

async function listNumbers(dir: string, pattern: RegExp): Promise<number[]> {
  const numbers: number[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const match = entry.name.match(pattern);
    if (match) numbers.push(Number(match[1]));
  }
  return numbers;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Source = {
  /** Null when the source has no chapters. */
  chapters: () => Promise<Chapter[] | null>;
  /** Null when the source has no captions. */
  captions: () => Promise<string | null>;
};

/** Write outputs for each episode, isolating failures as warnings. */
async function writeEpisodes(
  episodes: number[],
  context: Context,
  open: (n: number, page: string) => Promise<Source>,
) {
  const numbers = [...new Set(episodes)].sort((a, b) => a - b);
  const written: string[] = [];
  const warnings: string[] = [];
  let unchanged = 0;
  let chapterCount = 0;
  const save = async (path: string, content: string) => {
    const target = `${context.repoDir}/${path}`;
    if (await readOptional(target) === content) {
      unchanged += 1;
      return;
    }
    await Deno.writeTextFile(target, content);
    written.push(path);
  };
  await Deno.mkdir(`${context.repoDir}/_data/chapters`, { recursive: true });
  await Deno.mkdir(`${context.repoDir}/_transcripts`, { recursive: true });

  for (const n of numbers) {
    const page = await readOptional(`${context.repoDir}/_episodes/${n}.md`);
    if (page === null) {
      warnings.push(`${n}: episode page not found`);
      continue;
    }
    let source: Source;
    try {
      source = await open(n, page);
    } catch (error) {
      warnings.push(`${n}: ${errorText(error)}`);
      continue;
    }
    try {
      const chapters = await source.chapters();
      if (!chapters?.length) warnings.push(`${n}: no chapters`);
      else {
        await save(`_data/chapters/${n}.yml`, renderChapters(chapters));
        chapterCount += chapters.length;
      }
    } catch (error) {
      warnings.push(`${n}: ${errorText(error)}`);
    }
    const vtt = await source.captions();
    const cues = vtt === null ? [] : parseVtt(vtt);
    if (cues.length === 0) warnings.push(`${n}: no captions`);
    else await save(`_transcripts/${n}.txt`, renderTranscript(cues));
  }

  context.logger.info(
    "Processed {episodes} episodes: {written} files written, {unchanged} unchanged, {warnings} warnings",
    numbers.length,
    written.length,
    unchanged,
    warnings.length,
  );
  const handle = await context.writeResource("result", "import-current", {
    episodes: numbers.length,
    chapters: chapterCount,
    written,
    unchanged,
    warnings,
    importedAt: new Date().toISOString(),
  });
  return { dataHandles: [handle] };
}

async function importEpisodes(
  args: z.infer<typeof ImportArgsSchema>,
  context: Context,
) {
  const { archiveDir } = context.globalArgs;
  for (const dir of ["Highlights", "Episodes"]) {
    await Deno.stat(`${archiveDir}/${dir}`);
  }
  return await writeEpisodes(args.episodes, context, (n, page) => {
    const duration = Number(page.match(/^duration: (\d+)$/m)?.[1]);
    if (!duration) throw new Error("episode duration not found");
    return Promise.resolve({
      chapters: async () => {
        const timeline = await readOptional(
          `${archiveDir}/Highlights/BGE ${n} - Timeline.txt`,
        );
        return timeline === null ? null : parseTimeline(timeline, duration);
      },
      captions: () => readOptional(`${archiveDir}/Episodes/${n}.vtt`),
    });
  });
}

/** Episodes without a transcript, plus recent ones without chapters. */
function selectPending(
  episodes: number[],
  transcripts: number[],
  chapters: number[],
): number[] {
  const sorted = [...episodes].sort((a, b) => a - b);
  const recent = sorted.slice(-RECENT_EPISODES);
  return sorted.filter((n) =>
    !transcripts.includes(n) || (recent.includes(n) && !chapters.includes(n))
  );
}

async function fetchEpisodes(
  args: z.infer<typeof FetchArgsSchema>,
  context: Context,
) {
  const { repoDir } = context;
  for (const dir of ["_data/chapters", "_transcripts"]) {
    await Deno.mkdir(`${repoDir}/${dir}`, { recursive: true });
  }
  const numbers = args.episodes.length > 0 ? args.episodes : selectPending(
    await listNumbers(`${repoDir}/_episodes`, /^(\d+)\.md$/),
    await listNumbers(`${repoDir}/_transcripts`, /^(\d+)\.txt$/),
    await listNumbers(`${repoDir}/_data/chapters`, /^(\d+)\.yml$/),
  );
  const workDir = await Deno.makeTempDir({ prefix: "bge-youtube-" });
  try {
    return await writeEpisodes(numbers, context, async (n, page) => {
      const id = page.match(/^youtube:\s*['"]?([\w-]{11})['"]?\s*$/m)?.[1];
      if (!id) throw new Error("YouTube ID not found");
      const { success, stderr } = await new Deno.Command("yt-dlp", {
        args: [
          "--ignore-config",
          "--no-playlist",
          "--skip-download",
          "--write-info-json",
          "--write-subs",
          "--write-auto-subs",
          "--sub-langs",
          "it",
          "--sub-format",
          "vtt",
          "--socket-timeout",
          "20",
          "--output",
          `${workDir}/${n}.%(ext)s`,
          `https://www.youtube.com/watch?v=${id}`,
        ],
        stdin: "null",
        stdout: "null",
        stderr: "piped",
      }).output();
      if (!success) {
        const lines = new TextDecoder().decode(stderr).trim().split("\n");
        throw new Error(`yt-dlp failed: ${lines[lines.length - 1]}`);
      }
      return {
        chapters: async () =>
          parseVideoInfo(await Deno.readTextFile(`${workDir}/${n}.info.json`)),
        captions: () => readOptional(`${workDir}/${n}.it.vtt`),
      };
    });
  } finally {
    await Deno.remove(workDir, { recursive: true });
  }
}

/** BGE episode text import model. */
export const model = {
  type: "@alvagante/episode-text-importer",
  version: "2026.12.22.3",
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
      description: "Files written and warnings from the last import",
      schema: ResultSchema,
      lifetime: "infinite",
      garbageCollection: 10,
    },
  },
  methods: {
    fetch: {
      description:
        "Fetch chapters and timestamped transcripts of new episodes from YouTube",
      arguments: FetchArgsSchema,
      execute: fetchEpisodes,
    },
    import: {
      description:
        "Import chapters and timestamped transcripts of the given episodes from the archive",
      arguments: ImportArgsSchema,
      execute: importEpisodes,
    },
  },
};

/** Pure helpers exposed for local unit tests. */
export const testing = {
  clock,
  parseTimeline,
  parseVideoInfo,
  parseVtt,
  renderChapters,
  renderTranscript,
  selectPending,
};
