import assert from "node:assert/strict";
import { test } from "node:test";
import { findKeptRanges, speechRanges } from "../lib/video-edit";
import { graphicPlan, groupCaptions, motionFilters, motionPlan, parseTranscript, retimeCaptions } from "../lib/video-motion";
import { resolveVideoRange } from "../lib/video-range";
import { directVideoWithNvidia, type VideoDirectionInput } from "../lib/nvidia";

test("mantém trechos sincronizados e um pouco de pausa em cada borda", () => {
  const log = ["silence_start: 0", "silence_end: 1.5", "silence_start: 3", "silence_end: 5", "silence_start: 7"].join("\n");
  assert.deepEqual(findKeptRanges(log, 8, 0.25), [
    { start: 1.25, end: 3.25 },
    { start: 4.75, end: 7.25 },
  ]);
});

test("preserva a gravação se o detector não encontrar fala ou silêncio suficiente", () => {
  const full = [{ start: 0, end: 4 }];
  assert.deepEqual(findKeptRanges("silence_start: 0\nsilence_end: 4", 4, .25), full);
  assert.deepEqual(findKeptRanges("", 4, .25), full);
});

test("legendas são deslocadas para o tempo do vídeo após os cortes", () => {
  const cues = parseTranscript([
    '{"start":1000,"end":2000,"text":"Primeira fala."}',
    '{"start":2500,"end":3000,"text":"[Música]"}',
    '{"start":4000,"end":5000,"text":"Até 24 vezes."}',
  ].join("\n"));
  const ranges = [{ start: 0, end: 2 }, { start: 3.5, end: 7 }];
  assert.deepEqual(retimeCaptions(cues, ranges), [
    { start: 1, end: 2, text: "Primeira fala." },
    { start: 2.5, end: 3.5, text: "Até 24 vezes." },
  ]);
});

test("a fala produz legendas curtas e cards sem briefing", () => {
  const words = [
    { start: 1, end: 1.3, text: "Combo" }, { start: 1.3, end: 1.6, text: "ideal" },
    { start: 1.6, end: 1.9, text: "para" }, { start: 1.9, end: 2.2, text: "você." },
    { start: 5, end: 5.35, text: "Disponível" }, { start: 5.35, end: 5.6, text: "até" }, { start: 5.6, end: 6, text: "11h." },
    { start: 11, end: 11.45, text: "Manda" }, { start: 11.45, end: 12, text: "mensagem" }, { start: 12, end: 12.3, text: "agora." },
  ];
  const captions = groupCaptions(words);
  assert.equal(captions[0].words.length, 4);
  assert.ok(captions.every(cue => cue.end > cue.start));
  const cards = graphicPlan(14, "dynamic", undefined, captions);
  assert.equal(cards[0].text, "Combo ideal para você");
  assert.ok(cards.some(card => card.kind === "cta"));
  const ranges = speechRanges(words, 14, "dynamic");
  assert.ok(ranges[0].start < 1 && ranges[0].start > 0);
  assert.ok(words.every(word => ranges.some(range => range.start <= word.start && range.end >= word.end)));
});

test("o estilo dinâmico planeja zooms, cards e chamadas para ação no tempo editado", () => {
  const ranges = [{ start: 0, end: 2.8 }, { start: 4, end: 8 }];
  const plan = motionPlan(ranges, "dynamic");
  assert.deepEqual(plan.accents, [2.8]);
  assert.deepEqual(motionPlan(ranges, "natural").accents, []);
  assert.match(motionFilters(plan.accents), /zoompan/);
  const cards = graphicPlan(24, "dynamic", {
    business: "Café da Vila", headline: "Seu café da manhã", highlights: ["Combo especial", "Até as 11h"], cta: "Faça seu pedido",
  });
  assert.deepEqual(cards.map(card => card.kind), ["opening", "highlight", "highlight", "cta"]);
  assert.deepEqual(cards.map(card => card.text), ["Seu café da manhã", "Combo especial", "Até as 11h", "Faça seu pedido"]);
  assert.ok(cards.every((card, index) => card.end <= 24 && (index === 0 || cards[index - 1].end < card.start)));
  assert.deepEqual(graphicPlan(24, "uncut", { cta: "Faça seu pedido" }), []);
});

test("direção NVIDIA aceita tempos e textos coerentes e rejeita invenções", async () => {
  const cards = graphicPlan(15, "dynamic", { business: "Café", headline: "Combo da manhã", cta: "Peça agora" });
  const input: VideoDirectionInput = { duration: 15, cuts: [5], accents: [5], cards,
    captions: [{ start: 6, end: 8, text: "Aberto até as 11h" }] };
  const proposed = { cards: [cards[0], { kind: "highlight", start: 6, end: 8, text: "até as 11h" }, cards.at(-1)], accents: [5, 9] };
  const respond = (result: unknown): typeof fetch => async () => Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
  const valid = await directVideoWithNvidia(input, "fake-key", "modelo-teste", respond(proposed));
  assert.equal(valid.cards[1].text, "até as 11h");
  const invented = { ...proposed, cards: proposed.cards.map((card, index) => index === 1 ? { ...card, text: "50% de desconto" } : card) };
  await assert.rejects(directVideoWithNvidia(input, "fake-key", "modelo-teste", respond(invented)), /incompatíveis/);
  const overlapping = { ...proposed, cards: proposed.cards.map((card, index) => index === 1 ? { ...card, start: 1, end: 4 } : card) };
  await assert.rejects(directVideoWithNvidia(input, "fake-key", "modelo-teste", respond(overlapping)), /incompatíveis/);
});

test("a prévia suporta leitura parcial e rejeita intervalos inválidos", () => {
  assert.deepEqual(resolveVideoRange("bytes=0-63", 100), { start: 0, end: 63 });
  assert.deepEqual(resolveVideoRange("bytes=80-", 100), { start: 80, end: 99 });
  assert.deepEqual(resolveVideoRange("bytes=-16", 100), { start: 84, end: 99 });
  assert.deepEqual(resolveVideoRange("bytes=80-120", 100), { start: 80, end: 99 });
  assert.equal(resolveVideoRange("bytes=100-", 100), null);
  assert.equal(resolveVideoRange("bytes=50-49", 100), null);
  assert.equal(resolveVideoRange("bytes=-0", 100), null);
});
