import assert from "node:assert/strict";
import { test } from "node:test";
import { findKeptRanges } from "../lib/video-edit";
import { createMotionSubtitles, motionPlan, parseTranscript, retimeCaptions } from "../lib/video-motion";
import { resolveVideoRange } from "../lib/video-range";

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

test("o estilo dinâmico anima cortes e realça números falados", () => {
  const ranges = [{ start: 0, end: 2.8 }, { start: 4, end: 8 }];
  const plan = motionPlan(ranges, "dynamic");
  assert.deepEqual(plan.accents, [2.8]);
  assert.deepEqual(motionPlan(ranges, "natural").accents, []);
  const script = createMotionSubtitles(
    { business: "Café da Vila", cta: "Faça seu pedido" },
    [{ start: 2, end: 3, text: "Até 24 vezes" }], plan, "dynamic",
  );
  assert.match(script, /Café da Vila/);
  assert.match(script, /Faça seu pedido/);
  assert.ok(script.includes("{\\1c&H008CCBFF&}24 vezes"));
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
