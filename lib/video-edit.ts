import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { maxVideoSeconds, videoHeight, videoWidth, type EditedVideo, type VideoStyle } from "./video";
import {
  graphicPlan, groupCaptions, motionFilters, motionPlan, parseTranscript, retimeCaptions,
  type Cue, type Range, type VideoBranding,
} from "./video-motion";

import { cleanSpeech, normalizeAudio, soundEvents, writeSoundTrack } from "./video-audio";
import { writeGraphicsTrack } from "./video-graphics";
import { defaultModel, directVideoWithNvidia } from "./nvidia";
import { transcribeLocally } from "./video-transcript";
import { createTimeline, type VideoTimeline } from "./video-timeline";

const run = promisify(execFile);
const formats = "mov,matroska";
const frame = `scale=${videoWidth}:${videoHeight}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${videoWidth}:${videoHeight}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
const presets = {
  natural: { minimumSilence: 1.05, edge: .25 },
  dynamic: { minimumSilence: .48, edge: .15 },
};

type VideoInfo = { duration: number; hasAudio: boolean };

export class VideoError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function command(binary: "ffmpeg" | "ffprobe", args: string[], signal: AbortSignal, timeout: number, cwd?: string) {
  try {
    return await run(binary, args, { signal, timeout, cwd, windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new VideoError("O servidor local precisa do FFmpeg e do FFprobe para editar vídeos.", 503);
    }
    throw error;
  }
}

function filterValue(path: string) {
  // FFmpeg parses option values first, then the filtergraph containing them.
  return path.replace(/\\/g, "/").replace(/[:']/g, "\\$&").replace(/[\\'\[\],;]/g, "\\$&");
}

async function transcribe(input: string[], output: string, duration: number, signal: AbortSignal): Promise<Cue[]> {
  const model = process.env.WHISPER_MODEL_PATH?.trim();
  if (model) {
    const cwd = dirname(output);
    const transcript = basename(output) + ".speech.json";
    try {
      await command("ffmpeg", ["-hide_banner", "-nostdin", "-v", "error", ...input, "-map", "0:a:0", "-vn",
        "-af", `whisper=model=${filterValue(resolve(model))}:language=pt:queue=18:use_gpu=false:destination=${transcript}:format=json:max_len=38`,
        "-f", "null", "-"], signal, 240_000, cwd);
      const cues = parseTranscript(await readFile(resolve(cwd, transcript), "utf8"));
      if (cues.length) return cues;
    } catch { signal.throwIfAborted(); }
    finally { await rm(resolve(cwd, transcript), { force: true }).catch(() => undefined); }
  }
  try { return await transcribeLocally(input, duration, signal); }
  catch {
    signal.throwIfAborted();
    throw new VideoError("Não foi possível gerar as legendas. Confira a conexão para baixar o modelo de voz na primeira edição e tente novamente.", 503);
  }
}

export async function inspectVideo(path: string, signal: AbortSignal): Promise<VideoInfo> {
  try {
    const { stdout } = await command("ffprobe", [
      "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", formats,
      "-show_entries", "format=duration:stream=codec_type:stream_disposition=attached_pic",
      "-of", "json", path,
    ], signal, 20_000);
    const data = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: { codec_type: string; disposition?: { attached_pic: number } }[];
    };
    const duration = Number(data.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0 ||
        !data.streams?.some(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic)) {
      throw new VideoError("O arquivo não contém um vídeo com duração reconhecida.", 422);
    }
    if (duration > maxVideoSeconds) throw new VideoError("Importe um vídeo de até 5 minutos.", 422);
    return { duration, hasAudio: data.streams.some(stream => stream.codec_type === "audio") };
  } catch (error) {
    if (error instanceof VideoError) throw error;
    throw new VideoError("Não foi possível abrir este vídeo. Use um arquivo MP4, MOV ou WebM válido.", 422);
  }
}

export function findKeptRanges(log: string, duration: number, edge: number): Range[] {
  const ranges: Range[] = [];
  let silenceStart: number | undefined;
  let cursor = 0;
  for (const match of log.matchAll(/silence_(start|end):\s*(-?\d+(?:\.\d+)?)/g)) {
    const time = Math.max(0, Math.min(duration, Number(match[2])));
    if (match[1] === "start") {
      silenceStart = time;
    } else if (silenceStart !== undefined) {
      const cutStart = silenceStart + (silenceStart > 0 ? edge : 0);
      const cutEnd = time - (time < duration ? edge : 0);
      if (cutEnd > cutStart) {
        if (cutStart > cursor) ranges.push({ start: cursor, end: cutStart });
        cursor = cutEnd;
      }
      silenceStart = undefined;
    }
  }
  if (silenceStart !== undefined && silenceStart > 0) {
    const end = Math.min(duration, silenceStart + edge);
    if (end > cursor) ranges.push({ start: cursor, end });
  } else if (cursor < duration) {
    ranges.push({ start: cursor, end: duration });
  }
  const remaining = ranges.reduce((sum, range) => sum + range.end - range.start, 0);
  return remaining >= Math.min(0.25, duration) ? ranges : [{ start: 0, end: duration }];
}

// Merge very short fragments into neighbouring ranges. Small gaps can be left intact
// rather than creating a distracting burst of cuts or losing part of a word.
function reduceChoppyCuts(ranges: Range[]) {
  const result: Range[] = [];
  for (const range of ranges) {
    const previous = result.at(-1);
    if (previous && (range.end - range.start < .32 || previous.end - previous.start < .32
        || range.start - previous.end < .14 || result.length >= 60)) previous.end = range.end;
    else result.push({ ...range });
  }
  return result;
}

export function speechRanges(cues: Cue[], duration: number, style: "dynamic" | "natural"): Range[] {
  const words = cues.filter(cue => cue.end > cue.start).sort((a, b) => a.start - b.start);
  const first = words[0];
  const last = words.at(-1);
  if (!first || !last || words.length < 3) return [{ start: 0, end: duration }];
  const edge = presets[style].edge;
  const minimum = style === "dynamic" ? .68 : 1.15;
  const ranges: Range[] = [];
  let start = first.start > .42 && first.start < 3 ? Math.max(0, first.start - edge) : 0;
  let end = first.end;
  for (const cue of words.slice(1)) {
    if (cue.start - end >= minimum && cue.start - end < 5) {
      ranges.push({ start, end: Math.min(duration, end + edge) });
      start = Math.max(0, cue.start - edge);
    }
    end = Math.max(end, cue.end);
  }
  const trailing = duration - end;
  ranges.push({ start, end: trailing > .45 && trailing < 3 ? Math.min(duration, end + edge) : duration });
  return reduceChoppyCuts(ranges);
}

function cutFilters(ranges: Range[], filters: string[]) {
  for (const [index, { start, end }] of ranges.entries()) {
    const fade = Math.min(.018, (end - start) / 4);
    filters.push(`[0:V:0]trim=start=${start}:end=${end},setpts=PTS-STARTPTS[v${index}]`,
      `[0:a:0]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS,afade=t=in:d=${fade},` +
      `afade=t=out:st=${end - start - fade}:d=${fade}[a${index}]`);
  }
  const links = ranges.map((_, index) => `[v${index}][a${index}]`).join("");
  filters.push(`${links}concat=n=${ranges.length}:v=1:a=1[cutv][cuta]`);
}

export async function planVideo(
  source: string, output: string, info: VideoInfo, style: VideoStyle, signal: AbortSignal,
  branding?: VideoBranding, aiDirection = false,
): Promise<VideoTimeline> {
  const inputs = ["-protocol_whitelist", "file", "-format_whitelist", formats, "-i", source];
  let ranges: Range[] = [{ start: 0, end: info.duration }];
  const enhanced = style !== "uncut";
  const words = enhanced && info.hasAudio ? await transcribe(inputs, output, info.duration, signal) : [];
  if (info.hasAudio && enhanced) {
    if (words.length >= 3) ranges = speechRanges(words, info.duration, style);
    else {
      const { minimumSilence, edge } = presets[style];
      const { stderr } = await command("ffmpeg", [
        "-hide_banner", "-nostdin", "-nostats", ...inputs, "-map", "0:a:0", "-vn",
        "-af", `highpass=f=78,afftdn=nr=5:nf=-45,silencedetect=noise=-36dB:d=${minimumSilence}`, "-f", "null", "-",
      ], signal, 60_000);
      ranges = reduceChoppyCuts(findKeptRanges(stderr, info.duration, edge));
    }
  }
  const captions = groupCaptions(retimeCaptions(words, ranges, .025));
  const plan = motionPlan(ranges, style, captions);
  let cards = graphicPlan(plan.duration, style, branding, captions);
  let accents = plan.accents;
  let director: VideoTimeline["director"] = "local";
  if (aiDirection && style === "dynamic") {
    director = "fallback";
    const key = process.env.NVIDIA_API_KEY?.trim();
    if (key && plan.duration >= 4) {
      try {
        const proposed = await directVideoWithNvidia({ ...plan, cards, captions }, key,
          process.env.NVIDIA_MODEL?.trim() || defaultModel, fetch, signal);
        cards = proposed.cards;
        accents = proposed.accents;
        director = "nvidia";
      } catch { signal.throwIfAborted(); }
    }
  }
  return createTimeline({ duration: plan.duration, style, hasAudio: info.hasAudio, ranges, accents, cards, captions, director });
}

export async function renderVideoPlan(source: string, output: string, info: VideoInfo, plan: VideoTimeline,
  signal: AbortSignal, options: { graphics?: boolean; effects?: boolean } = {}): Promise<EditedVideo> {
  const inputs = ["-protocol_whitelist", "file", "-format_whitelist", formats, "-i", source];
  const { style, ranges, accents, director } = plan;
  const cards = plan.cards.filter(card => card.text.trim());
  const captions = plan.captions.filter(caption => caption.text.trim());
  const enhanced = style !== "uncut";
  const cutPauses = ranges.length > 1 || ranges[0].start > 0 || ranges[0].end < info.duration;
  const events = style === "dynamic" && options.effects !== false ? soundEvents(accents, cards, plan.duration) : [];
  const motion = enhanced && (accents.length > 0 || cards.length > 0);
  const cwd = dirname(output);
  const graphicsFolder = `${output}.graphics`;
  const soundPath = `${output}.wav`;
  const filterPath = `${output}.filters`;
  const hasGraphics = options.graphics !== false && (cards.length > 0 || captions.length > 0);
  const filters: string[] = [];
  try {
    let audioIndex = 1;
    if (hasGraphics) {
      await mkdir(graphicsFolder);
      const manifest = await writeGraphicsTrack(graphicsFolder, { ...plan, cards, captions }, signal);
      inputs.push("-protocol_whitelist", "file", "-f", "concat", "-safe", "0", "-i", manifest);
      audioIndex++;
    }
    if (events.length) {
      signal.throwIfAborted();
      await writeSoundTrack(soundPath, plan.duration, events);
      inputs.push("-protocol_whitelist", "file", "-f", "wav", "-i", soundPath);
    }
    if (cutPauses) cutFilters(ranges, filters);
    const videoInput = cutPauses ? "cutv" : "0:V:0";
    const audioInput = cutPauses ? "cuta" : "0:a:0";
    if (enhanced) {
      // Fit the original picture without cropping the subject; fill unused space with a blurred background.
      filters.push(`[${videoInput}]setpts=PTS-STARTPTS,split=2[front][back]`,
        `[back]scale=360:640:force_original_aspect_ratio=increase:force_divisible_by=2,crop=360:640,boxblur=16:2,` +
        `eq=brightness=-0.18:saturation=0.78,scale=${videoWidth}:${videoHeight}[background]`,
        `[front]scale=${videoWidth}:${videoHeight}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[foreground]`,
        "[background][foreground]overlay=(W-w)/2:(H-h)/2:shortest=1,setsar=1[framed]");
    } else filters.push(`[${videoInput}]setpts=PTS-STARTPTS,${frame}[framed]`);
    let visual = "null";
    if (style === "dynamic") visual += ",eq=contrast=1.035:saturation=1.07" + motionFilters(accents);
    if (style === "natural" && plan.duration >= 2) visual += ",fade=t=in:st=0:d=0.12";
    if (enhanced && !accents.length) visual += ",fps=30";
    filters.push(`[framed]${visual}[styled]`);
    if (hasGraphics) {
      filters.push("[1:v:0]format=rgba[graphics]", "[styled][graphics]overlay=0:0:format=auto:eof_action=repeat[vout]");
    }
    const maps = ["-map", hasGraphics ? "[vout]" : "[styled]"];
    if (info.hasAudio) filters.push(`[${audioInput}]${enhanced ? cleanSpeech : normalizeAudio}[voice]`);
    if (events.length && info.hasAudio) {
      filters.push(`[voice][${audioIndex}:a:0]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:level=0[aout]`);
      maps.push("-map", "[aout]");
    } else if (info.hasAudio) maps.push("-map", "[voice]");
    else if (events.length) maps.push("-map", `${audioIndex}:a:0`);
    await writeFile(filterPath, filters.join(";"), { flag: "wx" });
    await command("ffmpeg", [
      "-hide_banner", "-nostdin", "-v", "error", ...inputs,
      "-filter_threads", "2", "-filter_complex_threads", "2", "-/filter_complex", filterPath, ...maps,
      "-t", String(plan.duration), "-c:v", "libx264", "-preset", "veryfast", "-crf", options.graphics === false ? "18" : "20", "-pix_fmt", "yuv420p", "-threads", "4",
      "-c:a", "aac", "-ar", "48000", "-b:a", "160k", "-map_metadata", "-1",
      "-movflags", "+faststart", output,
    ], signal, 300_000, cwd);
  } finally {
    await Promise.allSettled([rm(filterPath, { force: true }), rm(soundPath, { force: true }),
      rm(graphicsFolder, { recursive: true, force: true })]);
  }
  return { adjustedAudio: info.hasAudio, cutPauses, captions: captions.length > 0, motion,
    cards: cards.length, soundEffects: events.length > 0, director, removedSeconds: Math.max(0, info.duration - plan.duration) };
}

export async function editVideo(source: string, output: string, info: VideoInfo, style: VideoStyle, signal: AbortSignal,
  branding?: VideoBranding, aiDirection = false): Promise<EditedVideo> {
  const plan = await planVideo(source, output, info, style, signal, branding, aiDirection);
  return renderVideoPlan(source, output, info, plan, signal);
}
