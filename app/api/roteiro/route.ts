import { briefSchema, demoCreative, type Generation } from "../../../lib/creative";
import { defaultModel, generateWithNvidia } from "../../../lib/nvidia";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const brief = briefSchema.safeParse(body);
  if (!brief.success) {
    return Response.json({ error: "Confira os campos do briefing e tente de novo." }, { status: 400 });
  }
  const key = process.env.NVIDIA_API_KEY?.trim();
  if (!key) {
    return Response.json({ mode: "demo", creative: demoCreative(brief.data) } satisfies Generation);
  }
  try {
    const model = process.env.NVIDIA_MODEL?.trim() || defaultModel;
    const creative = await generateWithNvidia(brief.data, key, model);
    return Response.json({ mode: "nvidia", creative } satisfies Generation);
  } catch {
    return Response.json({
      error: "A NVIDIA não conseguiu gerar um roteiro válido. Confira a configuração ou tente novamente.",
    }, { status: 502 });
  }
}
