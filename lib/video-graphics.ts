import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { videoHeight, videoWidth } from "./video";
import { paintTimeline, type OverlayContext } from "./video-overlay";
import type { VideoTimeline } from "./video-timeline";

const fps = 30;
const font = "Tomada Poppins";
let registered = false;

export async function writeGraphicsTrack(folder: string, timeline: VideoTimeline, signal: AbortSignal) {
  if (!registered) registered = Boolean(GlobalFonts.registerFromPath(resolve("assets", "video", "Poppins-SemiBold.ttf"), font));
  const canvas = createCanvas(videoWidth, videoHeight);
  const ctx = canvas.getContext("2d") as unknown as OverlayContext;
  const total = Math.max(1, Math.ceil(timeline.duration * fps));
  const frames = new Set([0, total]);
  const add = (time: number) => frames.add(Math.max(0, Math.min(total, Math.ceil(time * fps))));
  for (const cue of [...timeline.cards, ...timeline.captions]) { add(cue.start); add(cue.end); }
  if (timeline.style === "dynamic") for (const caption of timeline.captions) for (const word of caption.words) { add(word.start); add(word.end); }
  for (const card of timeline.cards) {
    for (let step = 1; step <= 5; step++) {
      add(Math.min(card.end, card.start + step * .065));
      if (card.kind !== "cta") add(Math.max(card.start, card.end - step * .045));
    }
  }
  const points = [...frames].sort((a, b) => a - b);
  const manifest = ["ffconcat version 1.0"];
  for (let index = 0; index < points.length - 1; index++) {
    signal.throwIfAborted();
    paintTimeline(ctx, timeline, points[index] / fps, font);
    const file = `graphic-${index}.png`;
    await writeFile(join(folder, file), await canvas.encode("png"), { flag: "wx" });
    manifest.push(`file ${file}`, "option framerate 30", `duration ${((points[index + 1] - points[index]) / fps).toFixed(6)}`);
  }
  manifest.push(`file graphic-${points.length - 2}.png`, "option framerate 30");
  const path = join(folder, "graphics.ffconcat");
  await writeFile(path, manifest.join("\n") + "\n", { flag: "wx" });
  return path;
}
