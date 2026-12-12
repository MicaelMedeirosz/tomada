import { videoHeight, videoWidth, type VideoStyle } from "./video";
import { isCard, type TimelineCaption, type TimelineCard, type TimelineItem, type VideoTimeline } from "./video-timeline";

export type OverlayContext = Pick<CanvasRenderingContext2D,
  "font" | "measureText" | "fillStyle" | "strokeStyle" | "textBaseline" | "globalAlpha" | "shadowColor" |
  "shadowBlur" | "shadowOffsetY" | "lineWidth" | "lineCap" | "lineJoin" | "beginPath" | "roundRect" |
  "fill" | "fillText" | "stroke" | "moveTo" | "lineTo" | "save" | "restore" | "translate" | "clearRect" | "strokeRect">;
export type OverlayBounds = { x: number; y: number; width: number; height: number };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const fontSpec = (size: number, family: string) => `600 ${size}px "${family}"`;

function wrap(ctx: OverlayContext, text: string, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    if (line && ctx.measureText(`${line} ${word}`).width > width) { lines.push(line); line = ""; }
    if (ctx.measureText(word).width > width) {
      for (const character of word) {
        if (line && ctx.measureText(line + character).width > width) { lines.push(line); line = ""; }
        line += character;
      }
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function fitText(ctx: OverlayContext, text: string, width: number, maxLines: number, initial: number, minimum: number, family: string) {
  let size = Math.max(minimum, initial);
  let lines: string[] = [];
  for (; size >= minimum; size -= 2) {
    ctx.font = fontSpec(size, family);
    lines = wrap(ctx, text, width);
    if (lines.length <= maxLines) return { lines, size };
  }
  size = minimum;
  ctx.font = fontSpec(size, family);
  lines = wrap(ctx, text, width).slice(0, maxLines);
  let last = lines.at(-1) || "";
  while (last && ctx.measureText(last + "…").width > width) last = last.slice(0, -1);
  lines[lines.length - 1] = last.trimEnd() + "…";
  return { lines, size };
}

function rounded(ctx: OverlayContext, x: number, y: number, width: number, height: number, radius: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fill();
}

function textLines(ctx: OverlayContext, lines: string[], size: number, x: number, y: number, color: string, family: string) {
  ctx.font = fontSpec(size, family);
  ctx.textBaseline = "top";
  ctx.fillStyle = color;
  lines.forEach((line, index) => ctx.fillText(line, x, y + index * size * 1.24));
}

function position(item: TimelineItem, width: number, height: number): OverlayBounds {
  return { x: clamp(item.design.x * videoWidth - width / 2, 0, videoWidth - width),
    y: clamp(item.design.y * videoHeight - height / 2, 0, videoHeight - height), width, height };
}

function cardLayout(ctx: OverlayContext, card: TimelineCard, family: string) {
  const scale = card.design.scale;
  const width = Math.min(videoWidth - 28, (card.kind === "highlight" ? 836 : 884) * scale);
  const padding = 55 * scale;
  const title = fitText(ctx, card.text, width - padding * 2, card.kind === "cta" ? 4 : 3,
    (card.kind === "highlight" ? 58 : 67) * scale, 30 * scale, family);
  const labelHeight = card.label?.trim() ? 47 * scale : 0;
  const height = Math.ceil(88 * scale + labelHeight + title.lines.length * title.size * 1.24);
  return { ...position(card, width, height), title, labelHeight, scale, padding };
}

function captionLayout(ctx: OverlayContext, caption: TimelineCaption, style: VideoStyle, family: string) {
  const scale = caption.design.scale;
  const title = fitText(ctx, caption.text, Math.min(videoWidth - 110, 850 * scale), 3, (style === "dynamic" ? 66 : 58) * scale, 35 * scale, family);
  ctx.font = fontSpec(title.size, family);
  const width = Math.min(videoWidth, Math.ceil(Math.max(...title.lines.map(line => ctx.measureText(line).width)) + 72 * scale));
  const height = Math.ceil(title.lines.length * title.size * 1.24 + 42 * scale);
  return { ...position(caption, width, height), title, scale };
}

export function overlayBounds(ctx: OverlayContext, item: TimelineItem, style: VideoStyle, family: string): OverlayBounds {
  return isCard(item) ? cardLayout(ctx, item, family) : captionLayout(ctx, item, style, family);
}

export function activeOverlays(timeline: VideoTimeline, time: number): TimelineItem[] {
  return [...timeline.cards, ...timeline.captions].filter(item => item.start <= time + .001 && item.end > time + .001 && item.text.trim());
}

function ease(value: number) { return 1 - Math.pow(1 - clamp(value, 0, 1), 3); }

function paintCard(ctx: OverlayContext, card: TimelineCard, style: VideoStyle, time: number, family: string, selected: boolean) {
  const { x, y, width, height, title, labelHeight, scale, padding } = cardLayout(ctx, card, family);
  const { background, foreground, accent } = card.design;
  const dynamic = style === "dynamic";
  const entrance = selected ? 1 : ease((time - card.start) / (dynamic ? .24 : .34));
  const exit = selected || card.kind === "cta" ? 1 : ease((card.end - time) / .22);
  ctx.save();
  ctx.globalAlpha = Math.min(entrance, exit);
  ctx.translate((dynamic ? -55 * (1 - entrance) + (1 - exit) * 32 : 0) * scale, -24 * (1 - entrance) * scale);
  ctx.shadowColor = "#00000080"; ctx.shadowBlur = 28 * scale; ctx.shadowOffsetY = 12 * scale;
  rounded(ctx, x, y, width, height, 30 * scale, background);
  ctx.shadowColor = "transparent";
  rounded(ctx, x + 23 * scale, y + 25 * scale, 9 * scale, height - 50 * scale, 4 * scale, accent);
  if (card.label?.trim()) {
    const label = fitText(ctx, card.label, width - padding * 2, 1, 28 * scale, 20 * scale, family);
    textLines(ctx, label.lines, label.size, x + padding, y + 27 * scale, foreground, family);
  }
  textLines(ctx, title.lines, title.size, x + padding, y + 44 * scale + labelHeight, foreground, family);
  if (card.kind === "cta") {
    const right = x + width;
    rounded(ctx, right - 81 * scale, y - 19 * scale, 67 * scale, 67 * scale, 22 * scale, accent);
    ctx.strokeStyle = background; ctx.lineWidth = 6 * scale; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(right - 64 * scale, y + 15 * scale); ctx.lineTo(right - 32 * scale, y + 15 * scale);
    ctx.lineTo(right - 44 * scale, y + 3 * scale); ctx.moveTo(right - 32 * scale, y + 15 * scale);
    ctx.lineTo(right - 44 * scale, y + 27 * scale); ctx.stroke();
  }
  ctx.restore();
}

function paintCaption(ctx: OverlayContext, caption: TimelineCaption, style: VideoStyle, time: number, family: string) {
  const { x, y, width, height, title, scale } = captionLayout(ctx, caption, style, family);
  const { background, foreground, accent } = caption.design;
  rounded(ctx, x, y, width, height, 26 * scale, background + "F2");
  const active = caption.words.findIndex(word => word.start <= time + .03 && word.end > time);
  let wordIndex = 0;
  ctx.font = fontSpec(title.size, family);
  ctx.textBaseline = "top";
  for (const [index, line] of title.lines.entries()) {
    let left = x + (width - ctx.measureText(line).width) / 2;
    for (const part of line.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) { left += ctx.measureText(part).width; continue; }
      const emphasized = style === "dynamic" && (caption.words.length > 1 && wordIndex === active || /\d/.test(part));
      ctx.fillStyle = emphasized ? accent : foreground;
      ctx.fillText(part, left, y + 20 * scale + title.size * 1.24 * index);
      left += ctx.measureText(part).width;
      wordIndex++;
    }
  }
}

export function paintTimeline(ctx: OverlayContext, timeline: VideoTimeline, time: number, family: string, selectedId?: string) {
  ctx.clearRect(0, 0, videoWidth, videoHeight);
  for (const item of activeOverlays(timeline, time)) {
    if (isCard(item)) paintCard(ctx, item, timeline.style, time, family, selectedId === item.id);
    else paintCaption(ctx, item, timeline.style, time, family);
  }
}
