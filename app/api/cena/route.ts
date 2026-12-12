import { demoScene, sceneRequestSchema, type Scene } from "../../../lib/creative";
import { defaultModel, nvidiaErrorResponse, regenerateWithNvidia } from "../../../lib/nvidia";

import { requestUser } from "../../../lib/auth";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!requestUser(request)) return Response.json({ error: "Entre na sua conta." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const input = sceneRequestSchema.safeParse(body);
  if (!input.success) {
    return Response.json({ error: "Não foi possível identificar a cena no roteiro." }, { status: 400 });
  }

  const key = process.env.NVIDIA_API_KEY?.trim();
  const { creative, sceneIndex } = input.data;
  try {
    const model = process.env.NVIDIA_MODEL?.trim() || defaultModel;
    const text = key ? await regenerateWithNvidia(input.data, key, model) : demoScene(input.data);
    const scene: Scene = { ...text, seconds: creative.scenes[sceneIndex].seconds };
    return Response.json({ scene });
  } catch (error) {
    return nvidiaErrorResponse(error, "Não foi possível criar uma nova versão desta cena. Tente novamente ou edite o texto.");
  }
}
