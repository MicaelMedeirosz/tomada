import { writeFile } from "node:fs/promises";
import type { GraphicCard } from "./video-motion";

// Level speech before the final mix, while retaining its natural dynamics.
export const normalizeAudio = "loudnorm=I=-16:TP=-1.5:LRA=9,aresample=48000,alimiter=limit=0.93:level=0";
export const cleanSpeech = "aresample=48000,highpass=f=78,lowpass=f=12000,afftdn=nr=10:nf=-42," +
  "equalizer=f=240:t=q:w=1.1:g=-2.5,equalizer=f=3200:t=q:w=1.2:g=2," +
  "acompressor=threshold=0.10:ratio=3:attack=12:release=160:makeup=1.25," + normalizeAudio;

export function soundEvents(accents: number[], cards: GraphicCard[], duration: number) {
  const times = [...cards.map(card => card.start), ...accents].sort((a, b) => a - b);
  const events: number[] = [];
  for (const time of times) {
    if (time < duration - .12 && time - (events.at(-1) ?? -2) >= 1.25 && events.length < 28) events.push(time);
  }
  return events;
}

/** A quiet, original transition sound, generated locally without music assets. */
export async function writeSoundTrack(path: string, duration: number, events: number[]) {
  const rate = 48_000;
  const samples = Math.max(1, Math.ceil(duration * rate));
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write("WAVEfmt ", 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36); buffer.writeUInt32LE(samples * 2, 40);
  let random = 1259;
  for (const start of events) {
    const length = Math.floor(.28 * rate);
    const offset = Math.floor(start * rate);
    let filtered = 0;
    for (let index = 0; index < length && offset + index < samples; index++) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const noise = random / 2147483648 - 1;
      filtered += (noise - filtered) * .13;
      const progress = index / length;
      const swoosh = (noise - filtered) * .06 + Math.sin(2 * Math.PI * (180 * index / rate + 430 * index / rate * progress)) * .038;
      const impact = Math.sin(2 * Math.PI * 95 * index / rate) * Math.exp(-progress * 12) * .07;
      const envelope = Math.sin(Math.PI * progress) ** 1.5;
      const value = (swoosh + impact) * envelope;
      buffer.writeInt16LE(Math.round(value * 32767), 44 + (offset + index) * 2);
    }
  }
  await writeFile(path, buffer, { flag: "wx" });
}
