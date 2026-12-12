import { videoHeight, videoWidth, type VideoStyle } from "./video";

export type VideoBranding = {
  business?: string;
  headline?: string;
  highlights?: string[];
  cta?: string;
};
export type Range = { start: number; end: number };
export type Cue = Range & { text: string };
export type CaptionCue = Cue & { words: Cue[] };
export type GraphicCard = Cue & { kind: "opening" | "highlight" | "cta"; label?: string };

export function parseTranscript(lines: string): Cue[] {
  return lines.split(/\r?\n/).filter(line => line.startsWith("{")).flatMap(line => {
    let cue: { start?: number; end?: number; text?: string };
    try { cue = JSON.parse(line); } catch { return []; }
    const text = typeof cue.text === "string" ? cue.text.trim() : "";
    if (!text || !/[a-zà-ÿ\d]/i.test(text) || /^\[.*\]$|^\(.*\)$/.test(text)
        || typeof cue.start !== "number" || typeof cue.end !== "number"
        || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start) return [];
    return [{ start: cue.start / 1000, end: cue.end / 1000, text }];
  });
}

export function retimeCaptions(cues: Cue[], ranges: Range[], minimum = .15): Cue[] {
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
    return start !== undefined && end >= start + minimum ? [{ start, end, text: cue.text }] : [];
  });
}

export function motionPlan(ranges: Range[], style: VideoStyle, speech: Cue[] = []) {
  let duration = 0;
  const cuts: number[] = [];
  for (const { start, end } of ranges) {
    if (duration > 0) cuts.push(duration);
    duration += end - start;
  }
  const accents: number[] = [];
  if (style === "dynamic" && duration >= 4) {
    const insert = (time: number) => {
      if (time > 1 && time < duration - .85 && accents.length < 24
          && accents.every(accent => Math.abs(accent - time) >= 2.25)) accents.push(time);
    };
    cuts.forEach(insert);
    for (let time = 2.6; time < duration - 1; time += 3.4) {
      const boundary = speech.find(cue => Math.abs(cue.start - time) < .45);
      insert(boundary?.start ?? time);
    }
    accents.sort((a, b) => a - b);
  }
  return { duration, cuts, accents };
}

export function motionFilters(accents: number[]) {
  if (!accents.length) return "";
  // One output frame per 30fps input frame. Alternate the intensity of the punch-ins.
  const pulses = accents.map((start, index) => {
    const end = start + 1.65;
    const intensity = index % 2 ? .105 : .155;
    return `${intensity}*if(between(on/30,${start},${end}),max(0,min(1,min((on/30-${start})/0.11,(${end}-on/30)/0.34))),0)`;
  });
  return ",fps=30,zoompan=z='1+" + pulses.join("+") +
    "':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=" + videoWidth + "x" + videoHeight + ":fps=30";
}

export function groupCaptions(words: Cue[]): CaptionCue[] {
  const groups: CaptionCue[] = [];
  let current: Cue[] = [];
  const flush = () => {
    if (!current.length) return;
    groups.push({ start: current[0].start, end: current.at(-1)!.end,
      text: current.map(word => word.text).join(" "), words: current });
    current = [];
  };
  for (const word of words) {
    const previous = current.at(-1);
    const text = [...current, word].map(part => part.text).join(" ");
    if (previous && (current.length >= 5 || text.length > 36 || word.start - previous.end > .35
        || word.end - current[0].start > 2.1 || /[.!?]$/.test(previous.text))) flush();
    current.push(word);
  }
  flush();
  // Keep very short words legible without overlapping the next caption.
  return groups.map((cue, index) => ({ ...cue, end: Math.min(groups[index + 1]?.start ?? cue.end + .3,
    Math.max(cue.end, cue.start + .48)) }));
}

function editorialPhrases(captions: CaptionCue[]): Cue[] {
  const words = captions.flatMap(cue => cue.words);
  const phrases: Cue[] = [];
  let current: Cue[] = [];
  const flush = () => {
    if (current.length >= 2) phrases.push({ start: current[0].start, end: current.at(-1)!.end,
      text: current.map(word => word.text).join(" ").replace(/^[,.;\s]+|[,.;\s]+$/g, "") });
    current = [];
  };
  for (const word of words) {
    const previous = current.at(-1);
    const text = [...current, word].map(part => part.text).join(" ");
    if (previous && (current.length >= 10 || text.length > 76 || word.start - previous.end > .55
        || /[.!?]$/.test(previous.text) || /[,;]$/.test(previous.text) && current.length >= 3)) flush();
    current.push(word);
  }
  flush();
  return phrases;
}

function polish(text: string) {
  const trimmed = text.trim().replace(/[,.;]$/, "");
  return trimmed.charAt(0).toLocaleUpperCase("pt-BR") + trimmed.slice(1);
}

function openingText(captions: CaptionCue[], fallback: Cue | undefined) {
  const words = captions.flatMap(cue => cue.words);
  const anchor = words.findIndex(word => word.start < 4.5
    && /^(combo|oferta|promoção|desconto|solução|oportunidade|novidade|resultado)[,.;!?]?$/i.test(word.text));
  if (anchor >= 0) {
    const selected: string[] = [];
    for (const word of words.slice(anchor, anchor + 8)) {
      selected.push(word.text);
      if (/[.!?]$/.test(word.text)) break;
    }
    if (selected.length >= 3) return polish(selected.join(" "));
  }
  return fallback ? polish(fallback.text) : "";
}

function highlightScore(text: string) {
  return (/\d|R\$|%/.test(text) ? 5 : 0) +
    (/\b(oferta|combo|desconto|até|disponível|grátis|ideal|especial|fresquinho|benefício|promoção)\b/i.test(text) ? 3 : 0) +
    Math.min(2, text.split(/\s+/).length / 4);
}

function cleanText(text: string | undefined) {
  return text?.replace(/\s+/g, " ").trim() || "";
}

export function graphicPlan(duration: number, style: VideoStyle, branding?: VideoBranding, captions: CaptionCue[] = []): GraphicCard[] {
  if (style === "uncut" || duration < 2) return [];
  const cards: GraphicCard[] = [];
  const business = cleanText(branding?.business);
  const phrases = editorialPhrases(captions);
  const first = phrases.find(phrase => phrase.text.split(/\s+/).length >= 3 && phrase.start < Math.min(5, duration / 2));
  const action = [...phrases].reverse().find(phrase => phrase.start >= duration * .5
    && /\b(mand[ae]|mensagem|fale|cham[ae]|clique|compre|peça|acesse|venha|garanta|siga|contato|whatsapp|saiba mais|aproveite)\b/i.test(phrase.text));
  const title = cleanText(branding?.headline) || business || openingText(captions, first);
  const cta = cleanText(branding?.cta) || (action ? polish(action.text) : "");
  const openingEnd = Math.min(3.2, duration * .4);
  if (title) {
    cards.push({ kind: "opening", start: .08, end: openingEnd, text: title, label: business !== title ? business : undefined });
  }
  const closeStart = cta ? Math.max(duration - Math.min(4.2, duration * .38), openingEnd + .1) : duration;
  const middleStart = title ? openingEnd + .35 : .4;
  const middleEnd = closeStart - .35;
  const window = middleEnd - middleStart;
  if (style === "dynamic" && window >= 1.6) {
    const highlights = [...new Set((branding?.highlights ?? []).map(cleanText).filter(Boolean))]
      .filter(text => text !== title && text !== cta);
    const limit = Math.min(3, Math.floor(window / 1.6));
    if (highlights.length) {
      const chosen = highlights.slice(0, limit);
      const spacing = window / chosen.length;
      chosen.forEach((text, index) => {
        const length = Math.min(3.2, spacing - .16);
        const start = middleStart + spacing * index + (spacing - length) / 2;
        cards.push({ kind: "highlight", start, end: start + length, text });
      });
    } else {
      const candidates = phrases.filter(cue => cue !== first && cue !== action && cue.start >= middleStart - .4
        && cue.start + 1.15 < middleEnd && cue.text.split(/\s+/).length >= 3)
        .sort((a, b) => highlightScore(b.text) - highlightScore(a.text));
      const selected: GraphicCard[] = [];
      for (const cue of candidates) {
        const start = Math.max(middleStart, cue.start - .1);
        const end = Math.min(middleEnd, Math.max(cue.end, start + 1.65), start + 3.4);
        if (end - start < 1.15 || selected.some(card => card.start < end + .2 && card.end > start - .2)) continue;
        selected.push({ kind: "highlight", start, end, text: polish(cue.text) });
        if (selected.length >= limit) break;
      }
      cards.push(...selected.sort((a, b) => a.start - b.start));
    }
  }
  if (cta && closeStart < duration - .5) {
    cards.push({ kind: "cta", start: closeStart, end: duration, text: cta, label: business || undefined });
  }
  return cards;
}
