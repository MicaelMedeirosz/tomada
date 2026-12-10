import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { maxVideoSeconds, videoHeight, videoWidth, type VideoStyle } from "./video";
import {
  createMotionSubtitles, motionFilters, motionPlan, parseTranscript, retimeCaptions,
  type Range, type VideoBranding,
} from "./video-motion";

const run = promisify(execFile);
const formats = "mov,matroska";
const frame = `scale=${videoWidth}:${videoHeight}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${videoWidth}:${videoHeight}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
const normalizeAudio = "loudnorm=I=-16:TP=-1.5:LRA=11";
const cleanSpeech = "highpass=f=75,afftdn=nr=8:nf=-42," + normalizeAudio;
const presets = {
  natural: { minimumSilence: 1.2, edge: .25 },
  dynamic: { minimumSilence: .65, edge: .13 },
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

async function transcribe(input: string[], output: string, signal: AbortSignal) {
  const model = process.env.WHISPER_MODEL_PATH?.trim();
  if (!model) return [];
  const cwd = dirname(output);
  const transcript = basename(output) + ".speech.json";
  const modelPath = filterValue(resolve(model));
  try {
    await command("ffmpeg", [
      "-hide_banner", "-nostdin", "-v", "error", ...input, "-map", "0:a:0", "-vn",
      "-af", `whisper=model=${modelPath}:language=pt:queue=18:use_gpu=false:destination=${transcript}:format=json:max_len=38`,
      "-f", "null", "-",
    ], signal, 240_000, cwd);
    return parseTranscript(await readFile(resolve(cwd, transcript), "utf8"));
  } catch {
    signal.throwIfAborted();
    return [];
  } finally {
    await rm(resolve(cwd, transcript), { force: true }).catch(() => undefined);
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

export async function editVideo(
  source: string, output: string, info: VideoInfo, style: VideoStyle, signal: AbortSignal,
  branding?: VideoBranding,
): Promise<{ adjustedAudio: boolean; cutPauses: boolean; captions: boolean; motion: boolean }> {
  const input = ["-protocol_whitelist", "file", "-format_whitelist", formats, "-i", source];
  let ranges: Range[] = [{ start: 0, end: info.duration }];
  if (info.hasAudio && style !== "uncut") {
    const { minimumSilence, edge } = presets[style];
    const { stderr } = await command("ffmpeg", [
      "-hide_banner", "-nostdin", "-nostats", ...input, "-map", "0:a:0", "-vn",
      "-af", `silencedetect=noise=-36dB:d=${minimumSilence}`, "-f", "null", "-",
    ], signal, 60_000);
    ranges = findKeptRanges(stderr, info.duration, edge);
  }
  const cutPauses = ranges.length > 1 || ranges[0].start > 0 || ranges[0].end < info.duration;
  const enhanced = style !== "uncut";
  const plan = motionPlan(ranges, style);
  const captions = enhanced && info.hasAudio ? retimeCaptions(await transcribe(input, output, signal), ranges) : [];
  const motion = enhanced && (plan.accents.length > 0 || Boolean(branding && plan.duration >= 2));
  const audioFilter = enhanced ? cleanSpeech : normalizeAudio;
  const subtitlesPath = output + ".ass";
  const cwd = dirname(output);
  let visualFilter = frame;
  if (enhanced && plan.duration >= 2) visualFilter += ",fade=t=in:st=0:d=0.18";
  visualFilter += motionFilters(plan.accents);
  if (motion || captions.length) {
    const fonts = filterValue(resolve("assets", "video"));
    visualFilter += `,ass=filename=${basename(subtitlesPath)}:fontsdir=${fonts}`;
  }
  let filters = ["-map", "0:V:0", "-map", "0:a:0?", "-vf", visualFilter];
  const filterPath = `${output}.filters`;
  try {
    if (motion || captions.length) {
      await writeFile(subtitlesPath, createMotionSubtitles(branding, captions, plan, style), { flag: "wx" });
    }
    if (cutPauses) {
      const segments = ranges.flatMap(({ start, end }, index) => [
        `[0:V:0]trim=start=${start}:end=${end},setpts=PTS-STARTPTS[v${index}]`,
        `[0:a:0]atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS[a${index}]`,
      ]);
      const links = ranges.map((_, index) => `[v${index}][a${index}]`).join("");
      segments.push(`${links}concat=n=${ranges.length}:v=1:a=1[cutv][cuta]`);
      segments.push(`[cutv]${visualFilter}[editedv]`, `[cuta]${audioFilter}[editeda]`);
      await writeFile(filterPath, segments.join(";"), { flag: "wx" });
      filters = ["-/filter_complex", filterPath, "-map", "[editedv]", "-map", "[editeda]"];
    } else if (info.hasAudio) {
      filters.push("-af", audioFilter);
    }
    await command("ffmpeg", [
      "-hide_banner", "-nostdin", "-v", "error", ...input,
      "-filter_threads", "2", "-filter_complex_threads", "2", ...filters,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-threads", "4",
      "-c:a", "aac", "-ar", "48000", "-b:a", "128k", "-map_metadata", "-1",
      "-movflags", "+faststart", output,
    ], signal, 300_000, cwd);
  } finally {
    await Promise.allSettled([rm(filterPath, { force: true }), rm(subtitlesPath, { force: true })]);
  }
  return { adjustedAudio: info.hasAudio, cutPauses, captions: captions.length > 0, motion };
}
