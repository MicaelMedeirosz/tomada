import { videoHeight, videoWidth, type VideoStyle } from "./video";

export type VideoBranding = { business: string; cta: string };
export type Range = { start: number; end: number };
export type Cue = Range & { text: string };

export function parseTranscript(lines: string): Cue[] {
  return lines.split(/\r?\n/).filter(line => line.startsWith("{")).flatMap(line => {
    const cue = JSON.parse(line) as { start?: number; end?: number; text?: string };
    const text = cue.text?.trim();
    if (!text || !/[a-zà-ÿ\d]/i.test(text) || /^\[.*\]$|^\(.*\)$/.test(text)
        || typeof cue.start !== "number" || typeof cue.end !== "number"
        || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start) return [];
    return [{ start: cue.start / 1000, end: cue.end / 1000, text }];
  });
}

export function retimeCaptions(cues: Cue[], ranges: Range[]): Cue[] {
  return cues.flatMap(cue => {
    let offset = 0;
    let start: number | undefined;
    let end = 0;
    for (const range of ranges) {
      const overlapStart = Math.max(cue.start, range.start);
      const overlapEnd = Math.min(cue.end, range.end);
      if (overlapEnd > overlapStart) {
        start ??= offset + overlapStart - range.start;
        end = offset + overlapEnd - range.start;
      }
      offset += range.end - range.start;
    }
    return start !== undefined && end >= start + .15 ? [{ start, end, text: cue.text }] : [];
  });
}

function assTime(seconds: number) {
  const ticks = Math.round(Math.max(0, seconds) * 100);
  const pad = (number: number) => String(number).padStart(2, "0");
  return Math.floor(ticks / 360000) + ":" + pad(Math.floor(ticks / 6000) % 60) + ":" +
    pad(Math.floor(ticks / 100) % 60) + "." + pad(ticks % 100);
}

function assText(text: string) {
  return text.replace(/[{}\\\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

function event(layer: number, start: number, end: number, style: string, text: string) {
  return "Dialogue: " + [layer, assTime(start), assTime(end), style, "", 0, 0, 0, "", text].join(",");
}

function accent(layer: number, start: number, end: number, tags: string, path: string) {
  return event(layer, start, end, "Graphic", "{" + tags + "\\p1}" + path);
}

export function motionPlan(ranges: Range[], style: VideoStyle) {
  let duration = 0;
  const cuts: number[] = [];
  for (const { start, end } of ranges) {
    if (duration > 0) cuts.push(duration);
    duration += end - start;
  }
  const accents: number[] = [];
  if (style === "dynamic" && duration >= 4) {
    const beats = cuts.length ? cuts : Array.from({ length: Math.floor(duration / 6) + 1 }, (_, index) => 2 + index * 6);
    for (const time of beats) {
      if (time > 1 && time < duration - .85 && time - (accents.at(-1) ?? -3) >= 2.8 && accents.length < 14) {
        accents.push(time);
      }
    }
  }
  return { duration, cuts, accents };
}

export function motionFilters(accents: number[]) {
  if (!accents.length) return "";
  // zoompan inserts one output frame for each 30 fps input frame.
  const pulses = accents.map(start => {
    const end = start + 1.1;
    return "if(between(on/30," + start + "," + end + "),max(0,min(1,min((on/30-" +
      start + ")/0.16,(" + end + "-on/30)/0.24))),0)";
  });
  return ",fps=30,zoompan=z='1+0.065*(" + pulses.join("+") +
    ")':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=" + videoWidth + "x" + videoHeight + ":fps=30";
}

export function createMotionSubtitles(
  branding: VideoBranding | undefined,
  captions: Cue[],
  plan: ReturnType<typeof motionPlan>,
  style: VideoStyle,
) {
  const { duration, accents } = plan;
  const lines = [
    "[Script Info]", "ScriptType: v4.00+", "PlayResX: " + videoWidth, "PlayResY: " + videoHeight,
    "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Caption,Poppins SemiBold,72,&H00F8FDFF,&H00F8FDFF,&H00382820,&H80382820,0,0,0,0,100,100,0,0,1,6,2,2,100,100,344,1",
    "Style: Brand,Poppins SemiBold,75,&H00F8FDFF,&H00F8FDFF,&H00382820,&H60382820,0,0,0,0,100,100,0,0,1,2,3,8,108,108,152,1",
    "Style: CTA,Poppins SemiBold,51,&H00F8FDFF,&H00F8FDFF,&H00382820,&H60382820,0,0,0,0,100,100,0,0,1,0,0,5,144,144,0,1",
    "Style: Graphic,Poppins SemiBold,1,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1",
    "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  for (const { start, end, text } of captions) {
    const display = assText(text);
    if (!display) continue;
    const highlight = style === "dynamic"
      ? display.replace(/(?:R\$\s*)?\d+(?:[.,]\d+)*(?:\s*(?:%|vezes|x))?/gi,
        number => "{\\1c&H008CCBFF&}" + number + "{\\1c&H00F8FDFF&}")
      : display;
    lines.push(event(3, start, end, "Caption", "{\\fad(55,60)}" + highlight));
  }

  if (branding && duration >= 2) {
    const opening = Math.min(2.5, duration * .48);
    const business = assText(branding.business);
    if (business) {
      const size = business.length > 56 ? 63 : business.length > 29 ? 80 : 105;
      lines.push(event(2, .04, opening, "Brand",
        "{\\move(540,120,540,156,0,240)\\fad(160,190)\\fs" + size + "}" + business));
      lines.push(accent(1, .12, opening, "\\move(456,102,456,126,0,220)\\1c&H002E38A8&\\fad(140,180)", "m 0 0 l 168 0 168 8 0 8"));
    }
    const callToAction = assText(branding.cta);
    if (callToAction) {
      const close = Math.max(opening + .05, duration - Math.min(4.5, duration * .38));
      const size = callToAction.length > 105 ? 40 : callToAction.length > 67 ? 48 : callToAction.length > 40 ? 57 : 72;
      lines.push(accent(1, close, duration, "\\an7\\move(80,1776,80,1625,0,240)\\1c&H00382820&\\1a&H17&\\fad(170,0)",
        "m 0 0 l 920 0 920 190 0 190"));
      lines.push(accent(2, close, duration, "\\an7\\move(80,1776,80,1625,0,240)\\1c&H002E38A8&\\fad(170,0)",
        "m 0 0 l 920 0 920 7 0 7"));
      lines.push(event(3, close, duration, "CTA",
        "{\\move(540,1871,540,1720,0,240)\\fad(170,0)\\fs" + size + "}" + callToAction));
    }
  }

  for (const start of accents) {
    if (!plan.cuts.includes(start)) continue;
    lines.push(accent(1, start, Math.min(start + .22, duration),
      "\\an7\\move(74,130,112,130,0,200)\\1c&H002E38A8&\\fad(45,100)", "m 0 0 l 7 0 7 156 0 156"));
  }
  return lines.join("\n") + "\n";
}
