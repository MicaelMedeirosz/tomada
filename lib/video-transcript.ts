import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import type { Cue } from "./video-motion";

const run = promisify(execFile);
let model: Promise<AutomaticSpeechRecognitionPipeline> | undefined;

function getModel() {
  if (!model) {
    model = import("@huggingface/transformers").then(({ env, pipeline }) => {
      env.cacheDir = resolve(".cache", "whisper");
      return pipeline("automatic-speech-recognition", "Xenova/whisper-small", { dtype: "q8", device: "cpu" });
    }).catch(error => { model = undefined; throw error; });
  }
  return model;
}

export async function transcribeLocally(input: string[], duration: number, signal: AbortSignal): Promise<Cue[]> {
  const { stdout } = await run("ffmpeg", ["-hide_banner", "-nostdin", "-v", "error", ...input,
    "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"],
  { signal, timeout: 60_000, encoding: "buffer", maxBuffer: 24 * 1024 * 1024, windowsHide: true });
  const samples = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength));
  if (!samples.length) return [];
  let energy = 0;
  for (const value of samples) energy += value * value;
  if (Math.sqrt(energy / samples.length) < .0005) return [];
  const transcriber = await getModel();
  signal.throwIfAborted();
  const output = await transcriber(samples, {
    language: "portuguese", task: "transcribe", return_timestamps: "word", chunk_length_s: 25, stride_length_s: 4,
  });
  signal.throwIfAborted();
  return (output.chunks ?? []).flatMap((chunk, index, chunks) => {
    const text = chunk.text.trim()
      .replace(/\b(?:caputino|capuccino|capucino|capuchino)\b/gi, word => word[0] === word[0].toUpperCase() ? "Cappuccino" : "cappuccino")
      .replace(/\bwhatsapp\b/gi, "WhatsApp").replace(/\binstagram\b/gi, "Instagram");
    const [start, reportedEnd] = chunk.timestamp;
    if (!text || !/[\p{L}\d]/u.test(text) || /^\[.*\]$|^\(.*\)$/.test(text) || !Number.isFinite(start) || start >= duration) return [];
    const next = chunks[index + 1]?.timestamp[0] ?? duration;
    const end = Math.min(duration, Math.max(reportedEnd ?? next, start + .08));
    return end > start ? [{ start: Math.max(0, start), end, text }] : [];
  });
}
