import { z } from "zod";
import { videoStyles, type VideoStyle } from "./video";
import type { CaptionCue, GraphicCard, Range } from "./video-motion";

const time = z.number().min(0).max(300.1);
const rangeSchema = z.object({ start: time, end: time }).refine(range => range.end > range.start);
const cueSchema = z.object({ start: time, end: time, text: z.string().max(400) });
const designSchema = z.object({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1), scale: z.number().min(.55).max(1.35),
  background: z.string().regex(/^#[0-9a-f]{6}$/i), foreground: z.string().regex(/^#[0-9a-f]{6}$/i),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i),
});
const itemSchema = z.object({ id: z.string().regex(/^(card|caption)-\d+$/), start: time, end: time,
  text: z.string().max(240), design: designSchema });
const cardSchema = itemSchema.extend({ kind: z.enum(["opening", "highlight", "cta"]), label: z.string().max(100).optional() });
const captionSchema = itemSchema.extend({ words: z.array(cueSchema).max(80) });
export const timelineEditsSchema = z.object({ cards: z.array(cardSchema).max(20), captions: z.array(captionSchema).max(1600) });
export const videoTimelineSchema = timelineEditsSchema.extend({
  version: z.literal(1), duration: z.number().positive().max(300.1), style: z.enum(videoStyles.map(style => style.id)),
  hasAudio: z.boolean(), ranges: z.array(rangeSchema).min(1).max(60), accents: z.array(time).max(24),
  director: z.enum(["local", "nvidia", "fallback"]),
});
export type OverlayDesign = z.infer<typeof designSchema>;
export type TimelineCard = z.infer<typeof cardSchema>;
export type TimelineCaption = z.infer<typeof captionSchema>;
export type TimelineItem = TimelineCard | TimelineCaption;
export type TimelineEdits = z.infer<typeof timelineEditsSchema>;
export type VideoTimeline = z.infer<typeof videoTimelineSchema>;
export type TimelineResponse = { timeline: VideoTimeline; revision: number; baseUrl: string };

export function isCard(item: TimelineItem): item is TimelineCard { return "kind" in item; }

export function createTimeline(input: {
  duration: number; style: VideoStyle; hasAudio: boolean; ranges: Range[]; accents: number[];
  cards: GraphicCard[]; captions: CaptionCue[]; director: VideoTimeline["director"];
}): VideoTimeline {
  const { cards, captions, ...rest } = input;
  return {
    ...rest, version: 1,
    cards: cards.map((card, index) => ({ ...card, id: `card-${index}`, design: {
      x: .48, y: .13, scale: 1, background: card.kind === "highlight" ? "#D5FF73" : "#142722",
      foreground: card.kind === "highlight" ? "#142722" : "#FFFEF6", accent: card.kind === "highlight" ? "#142722" : "#D5FF73",
    } })),
    captions: captions.filter(caption => Math.min(caption.end, input.duration) - caption.start >= .045).map((caption, index) => ({ ...caption,
      end: Math.min(caption.end, input.duration), words: caption.words.map(word => ({ ...word, start: Math.max(caption.start, word.start), end: Math.min(caption.end, input.duration, word.end) })).filter(word => word.end >= word.start), id: `caption-${index}`, design: {
      x: .5, y: .72, scale: 1, background: "#111F1D", foreground: "#FFFEF6", accent: "#D5FF73",
    } })),
  };
}

export function editsOf(timeline: VideoTimeline): TimelineEdits { return { cards: timeline.cards, captions: timeline.captions }; }

/** Retain measured word timings when possible, and redistribute corrected text across its existing cue. */
export function changeCaption(caption: TimelineCaption, start: number, end: number, text: string): TimelineCaption {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const originalDuration = Math.max(.001, caption.end - caption.start);
  const length = end - start;
  let elapsed = start;
  const totalWeight = tokens.reduce((sum, token) => sum + Math.max(1, token.length), 0);
  const words = tokens.map((token, index) => {
    const old = caption.words[index];
    if (caption.words.length === tokens.length && old) {
      return { text: token, start: start + Math.max(0, old.start - caption.start) / originalDuration * length,
        end: Math.min(end, start + Math.max(0, old.end - caption.start) / originalDuration * length) };
    }
    const next = index === tokens.length - 1 ? end : elapsed + length * Math.max(1, token.length) / totalWeight;
    const word = { text: token, start: elapsed, end: next };
    elapsed = next;
    return word;
  });
  return { ...caption, text, start, end, words };
}

export function applyTimelineEdits(base: VideoTimeline, edits: TimelineEdits): VideoTimeline | null {
  const items = [...edits.cards, ...edits.captions];
  if (new Set(items.map(item => item.id)).size !== items.length || items.some(item =>
    item.start < 0 || item.end > base.duration + .001 || item.end - item.start < .045)) return null;
  if (edits.cards.length !== base.cards.length || edits.captions.length !== base.captions.length) return null;
  if (edits.cards.some(card => !base.cards.some(previous => previous.id === card.id && previous.kind === card.kind))) return null;
  if (edits.captions.some(caption => !base.captions.some(previous => previous.id === caption.id) || caption.words.some(word =>
    word.start < caption.start - .001 || word.end > caption.end + .001 || word.end < word.start))) return null;
  return { ...base, cards: edits.cards, captions: edits.captions };
}
