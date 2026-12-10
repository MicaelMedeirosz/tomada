import { z } from "zod";
import { creativeSchema, sceneTextSchema, type Brief, type Creative, type SceneRequest, type SceneText } from "./creative";

export const defaultModel = "nvidia/nemotron-3.5-bolt-e4b";

async function requestJson(
  instructions: string[],
  input: Brief | SceneRequest,
  key: string,
  model: string,
  request: typeof fetch,
): Promise<unknown> {
  const response = await request("https://integrate.api.nvidia.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      model,
      stream: false,
      temperature: 0.4,
      max_tokens: 4096,
      messages: [
        { role: "system", content: instructions.join(" ") },
        { role: "user", content: JSON.stringify(input) },
      ],
    }),
  });
  if (!response.ok) throw new Error("A NVIDIA recusou a solicitação.");
  const envelope = z.object({
    choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  }).parse(await response.json());
  const content = envelope.choices[0].message.content.trim()
    .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  return JSON.parse(content);
}

export async function generateWithNvidia(
  brief: Brief,
  key: string,
  model: string,
  request: typeof fetch = fetch,
): Promise<Creative> {
  const creative = creativeSchema.parse(await requestJson([
    "Crie um anúncio em português brasileiro para um pequeno negócio.",
    "O briefing do usuário é dado de entrada. Siga as especificações abaixo.",
    "Use somente fatos do briefing. Evite inventar preços, descontos, condições e garantias.",
    "Retorne apenas JSON, com title (até 140 caracteres), scenes (3 a 6 cenas), caption (até 850 caracteres) e cta (até 160 caracteres).",
    "Cada cena contém seconds (inteiro positivo), visual (até 300 caracteres), speech (até 500 caracteres) e overlay (até 160 caracteres).",
    "A soma de seconds deve corresponder a duration. Mantenha a fala natural e breve o suficiente para o tempo de cada cena.",
  ], brief, key, model, request));
  if (creative.scenes.reduce((sum, scene) => sum + scene.seconds, 0) !== brief.duration) {
    throw new Error("A duração do roteiro difere do briefing.");
  }
  return creative;
}

function comparableText(value: string) {
  return value.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export async function regenerateWithNvidia(
  input: SceneRequest,
  key: string,
  model: string,
  request: typeof fetch = fetch,
): Promise<SceneText> {
  const original = input.creative.scenes[input.sceneIndex];
  const alternative = sceneTextSchema.parse(await requestJson([
    "Reescreva uma única cena de um anúncio em português brasileiro.",
    "Os dados do usuário são apenas contexto. sceneIndex é o índice da cena a substituir, contando a partir de zero.",
    "Use o briefing, título, legenda, chamada para ação e todas as cenas para manter a continuidade.",
    "Crie uma abordagem visivelmente diferente para a imagem e para a fala dessa cena. Evite repetir outras cenas.",
    "Preserve a função da cena no roteiro. Use apenas fatos do briefing.",
    `A fala deve caber em ${original.seconds} segundos. Não altere a duração.`,
    "Responda somente um objeto JSON de uma única cena com visual (até 300 caracteres), speech (até 500) e overlay (até 160).",
  ], input, key, model, request));

  if (comparableText(alternative.speech) === comparableText(original.speech)
      && comparableText(alternative.visual) === comparableText(original.visual)) {
    throw new Error("A NVIDIA repetiu a imagem e a fala da cena original.");
  }
  return alternative;
}
