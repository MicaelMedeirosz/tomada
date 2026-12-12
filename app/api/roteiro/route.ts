import { briefSchema, demoCreative, type Generation } from "../../../lib/creative";
import { defaultModel, generateWithNvidia, nvidiaErrorResponse } from "../../../lib/nvidia";

import { requestUser } from "../../../lib/auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!requestUser(request)) return Response.json({ error: "Entre na sua conta." }, { status: 401 });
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
  } catch (error) {
    return nvidiaErrorResponse(error, "Não foi possível gerar o roteiro. Tente novamente.");
  }
}
