import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTimelineEdits, changeCaption, createTimeline, editsOf, videoTimelineSchema } from "../lib/video-timeline";

const timeline = createTimeline({ duration: 10, style: "dynamic", hasAudio: true, ranges: [{ start: 2, end: 12 }], accents: [4], director: "local",
  cards: [{ kind: "opening", start: .1, end: 3, text: "Oferta da manhã" }],
  captions: [{ start: 1, end: 2.5, text: "Peça agora", words: [{ start: 1, end: 1.5, text: "Peça" }, { start: 1.6, end: 2.3, text: "agora" }] }],
});

test("os elementos editáveis preservam os cortes e efeitos da edição automática", () => {
  assert.ok(videoTimelineSchema.safeParse(timeline).success);
  const edits = editsOf(timeline);
  edits.cards = edits.cards.map(card => ({ ...card, text: "Nova oferta", start: 3, end: 5, design: { ...card.design, x: .7, background: "#942A55" } }));
  const adjusted = applyTimelineEdits(timeline, edits);
  assert.ok(adjusted);
  assert.deepEqual(adjusted.ranges, timeline.ranges);
  assert.deepEqual(adjusted.accents, timeline.accents);
  assert.equal(adjusted.cards[0].text, "Nova oferta");
  assert.equal(adjusted.cards[0].design.background, "#942A55");
  assert.equal(adjusted.cards[0].start, 3);
  assert.equal(applyTimelineEdits(timeline, { ...edits, cards: [{ ...edits.cards[0], end: 12 }] }), null);
  assert.equal(applyTimelineEdits(timeline, { ...edits, cards: [{ ...edits.cards[0], id: "card-9" }] }), null);
});

test("corrigir texto e alterar o tempo da legenda atualiza as marcações de palavras", () => {
  const first = timeline.captions[0];
  const moved = changeCaption(first, 4, 7, "Peça hoje");
  assert.equal(moved.words[0].start, 4);
  assert.equal(moved.words[0].end, 5);
  assert.equal(moved.words[1].text, "hoje");
  const rewritten = changeCaption(first, 3, 5, "Faça seu pedido agora");
  assert.equal(rewritten.words.length, 4);
  assert.equal(rewritten.words[0].start, 3);
  assert.equal(rewritten.words.at(-1)?.end, 5);
  assert.ok(applyTimelineEdits(timeline, { cards: timeline.cards, captions: [rewritten] }));
});
