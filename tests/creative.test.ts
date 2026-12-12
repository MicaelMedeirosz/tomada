import assert from "node:assert/strict";
import { before, test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSession, registerAccount, sessionCookie } from "../lib/auth";
import { POST } from "../app/api/roteiro/route";
import { POST as regenerate } from "../app/api/cena/route";
import { briefSchema, creativeSchema, demoCreative, exampleBrief, sceneSchema } from "../lib/creative";

let cookie = "";
before(async () => {
  process.env.TOMADA_DATA_DIR = mkdtempSync(join(tmpdir(), "tomada-creative-test-"));
  const user = await registerAccount("Teste", "teste@example.invalid", "senha-ficticia-de-teste");
  assert.ok(user);
  cookie = `${sessionCookie}=${createSession(user)}`;
});

function request(body: string) {
  return POST(new Request("http://localhost/api/roteiro", { method: "POST", body, headers: { Cookie: cookie } }));
}

test("valida campos obrigatórios, enumerações e limites", () => {
  assert.ok(briefSchema.safeParse(exampleBrief).success);
  assert.equal(briefSchema.safeParse({ ...exampleBrief, business: " " }).success, false);
  assert.equal(briefSchema.safeParse({ ...exampleBrief, duration: 60 }).success, false);
  assert.equal(briefSchema.safeParse({ ...exampleBrief, offer: "a".repeat(281) }).success, false);
});

test("o demo gera um criativo válido em todas as durações, inclusive nos limites do briefing", () => {
  for (const duration of [15, 30, 45] as const) {
    const brief = { ...exampleBrief, duration, business: "a".repeat(100), offer: "o".repeat(280), detail: "d".repeat(280), audience: "p".repeat(180) };
    const creative = creativeSchema.parse(demoCreative(brief));
    assert.equal(creative.scenes.reduce((sum, scene) => sum + scene.seconds, 0), duration);
    assert.ok(creative.caption.includes(brief.offer));
    assert.ok(creative.scenes[0].visual.includes(brief.audience));
  }
});

test("a rota rejeita JSON inválido ou briefing incompleto", async () => {
  assert.equal((await request("{")).status, 400);
  assert.equal((await request("{}")).status, 400);
});

test("sem chave, a rota identifica o modo demo e não chama a NVIDIA", async context => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("O demo deve funcionar offline"));
  const oldKey = process.env.NVIDIA_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  try {
    const response = await request(JSON.stringify(exampleBrief));
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.mode, "demo");
    assert.deepEqual(data.creative, demoCreative(exampleBrief));
  } finally {
    if (oldKey !== undefined) process.env.NVIDIA_API_KEY = oldKey;
  }
});

test("a rota usa o modelo configurado e valida o conteúdo retornado pela NVIDIA", async context => {
  const oldKey = process.env.NVIDIA_API_KEY;
  const oldModel = process.env.NVIDIA_MODEL;
  process.env.NVIDIA_API_KEY = "chave-ficticia-exclusiva-do-teste";
  process.env.NVIDIA_MODEL = "modelo-do-teste";
  const creative = demoCreative(exampleBrief);
  let returnedContent = "\x60\x60\x60json\n" + JSON.stringify(creative) + "\n\x60\x60\x60";
  const mockFetch = context.mock.method(globalThis, "fetch", async (url: URL | Request | string, options?: RequestInit) => {
    assert.equal(url, "https://integrate.api.nvidia.com/v1/chat/completions");
    assert.equal(new Headers(options?.headers).get("authorization"), "Bearer chave-ficticia-exclusiva-do-teste");
    assert.equal(JSON.parse(String(options?.body)).model, "modelo-do-teste");
    return Response.json({ choices: [{ message: { content: returnedContent } }] });
  });
  try {
    const response = await request(JSON.stringify(exampleBrief));
    assert.deepEqual(await response.json(), { mode: "nvidia", creative });

    returnedContent = JSON.stringify({ ...creative, scenes: creative.scenes.map(scene => ({ ...scene, seconds: 1 })) });
    const wrongDuration = await request(JSON.stringify(exampleBrief));
    assert.equal(wrongDuration.status, 502);
    assert.match((await wrongDuration.json()).error, /duração das cenas/);

    returnedContent = "{}";
    const invalid = await request(JSON.stringify(exampleBrief));
    assert.equal(invalid.status, 502);
    const invalidBody = await invalid.json();
    assert.equal(invalidBody.code, "nvidia_invalid_output");
    assert.match(invalidBody.error, /fora do formato/);
    assert.doesNotMatch(JSON.stringify(invalidBody), /chave-ficticia/);
    assert.equal(mockFetch.mock.callCount(), 3);
  } finally {
    if (oldKey === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = oldKey;
    if (oldModel === undefined) delete process.env.NVIDIA_MODEL;
    else process.env.NVIDIA_MODEL = oldModel;
  }
});

test("as rotas expõem o status da API sem repassar o corpo da NVIDIA", async context => {
  const oldKey = process.env.NVIDIA_API_KEY;
  process.env.NVIDIA_API_KEY = "chave-ficticia-exclusiva-do-teste";
  let providerStatus = 401;
  context.mock.method(globalThis, "fetch", async () => Response.json({
    error: { message: "mensagem upstream privada com chave-ficticia-exclusiva-do-teste" },
  }, { status: providerStatus }));
  try {
    const unauthorized = await request(JSON.stringify(exampleBrief));
    assert.equal(unauthorized.status, 502);
    const unauthorizedBody = await unauthorized.json();
    assert.equal(unauthorizedBody.code, "nvidia_http");
    assert.equal(unauthorizedBody.providerStatus, 401);
    assert.match(unauthorizedBody.error, /HTTP 401.*autenticação/i);
    assert.doesNotMatch(JSON.stringify(unauthorizedBody), /upstream|chave-ficticia/);

    providerStatus = 429;
    const limited = await sceneRequest(1);
    assert.equal(limited.status, 502);
    assert.match((await limited.json()).error, /HTTP 429.*limite de uso/i);
  } finally {
    if (oldKey === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = oldKey;
  }
});

const sampleCreative = demoCreative(exampleBrief);

function sceneRequest(sceneIndex: number, creative = sampleCreative) {
  return regenerate(new Request("http://localhost/api/cena", {
    method: "POST", headers: { Cookie: cookie },
    body: JSON.stringify({ brief: exampleBrief, creative, sceneIndex }),
  }));
}

test("regeneração demo retorna só a cena selecionada e preserva a duração", async context => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("O demo deve funcionar offline"));
  const oldKey = process.env.NVIDIA_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  try {
    assert.equal((await sceneRequest(3)).status, 400);
    const response = await sceneRequest(1);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.deepEqual(Object.keys(data), ["scene"]);
    const scene = sceneSchema.parse(data.scene);
    assert.equal(scene.seconds, sampleCreative.scenes[1].seconds);
    assert.notEqual(scene.visual, sampleCreative.scenes[1].visual);
    const updated = { ...sampleCreative, scenes: sampleCreative.scenes.with(1, scene) };
    const next = await (await sceneRequest(1, updated)).json();
    assert.notEqual(next.scene.visual, scene.visual);
  } finally {
    if (oldKey !== undefined) process.env.NVIDIA_API_KEY = oldKey;
  }
});

test("regeneração com NVIDIA envia todo o contexto e ignora mudanças de duração", async context => {
  const oldKey = process.env.NVIDIA_API_KEY;
  process.env.NVIDIA_API_KEY = "chave-ficticia-exclusiva-do-teste";
  const original = sampleCreative.scenes[1];
  const alternative = { ...original, seconds: 1, speech: "Um combo para sua pausa da manhã." };
  let returned = alternative;
  context.mock.method(globalThis, "fetch", async (_url: URL | Request | string, options?: RequestInit) => {
    const payload = JSON.parse(String(options?.body));
    assert.deepEqual(JSON.parse(payload.messages[1].content), {
      brief: exampleBrief, creative: sampleCreative, sceneIndex: 1,
    });
    return Response.json({ choices: [{ message: { content: JSON.stringify(returned) } }] });
  });
  try {
    const response = await sceneRequest(1);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { scene: { ...alternative, seconds: original.seconds } });
    returned = { ...original, speech: original.speech.toUpperCase() + "!" };
    assert.equal((await sceneRequest(1)).status, 502);
  } finally {
    if (oldKey === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = oldKey;
  }
});
