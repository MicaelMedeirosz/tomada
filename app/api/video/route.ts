import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { after } from "next/server";
import { z } from "zod";
import { editVideo, inspectVideo, VideoError } from "../../../lib/video-edit";
import { maxVideoBytes, videoStyles, type ImportedVideo, type VideoJob } from "../../../lib/video";
import { resolveVideoRange } from "../../../lib/video-range";

export const runtime = "nodejs";

const workspace = join(tmpdir(), "tomada-video");
const expiry = 60 * 60 * 1000;
const renderTimeout = 10 * 60 * 1000;
const idSchema = z.uuid();
const editSchema = z.object({
  id: idSchema,
  style: z.enum(videoStyles.map(style => style.id)),
  aiDirection: z.boolean().optional(),
  branding: z.object({
    business: z.string().trim().min(1).max(100).optional(),
    headline: z.string().trim().min(1).max(160).optional(),
    highlights: z.array(z.string().trim().min(1).max(160)).max(3).optional(),
    cta: z.string().trim().min(1).max(160).optional(),
  }).optional(),
});

function remove(path: string) {
  return rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

async function clearExpired() {
  const entries = await readdir(workspace, { withFileTypes: true });
  await Promise.allSettled(entries.filter(entry => entry.isDirectory() && idSchema.safeParse(entry.name).success)
    .map(async entry => {
      const path = join(workspace, entry.name);
      if (Date.now() - (await stat(path)).mtimeMs > expiry) await remove(path);
    }));
}

async function importRecording(request: Request) {
  if (!request.body) throw new VideoError("Selecione um arquivo de vídeo.", 400);
  const tooLarge = () => new VideoError("O arquivo deve ter até 200 MB.", 413);
  if (Number(request.headers.get("content-length")) > maxVideoBytes) throw tooLarge();

  await mkdir(workspace, { recursive: true });
  await clearExpired();
  const id = randomUUID();
  const folder = join(workspace, id);
  await mkdir(folder);
  try {
    const source = join(folder, "source");
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > maxVideoBytes) callback(tooLarge());
        else callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(request.body as NodeReadableStream<Uint8Array>),
      limit, createWriteStream(source, { flags: "wx" }), { signal: request.signal });
    const details = await inspectVideo(source, request.signal);
    await writeFile(join(folder, "info.json"), JSON.stringify(details));
    return Response.json({ id, ...details } satisfies ImportedVideo, { status: 201 });
  } catch (error) {
    await remove(folder).catch(() => undefined);
    throw error;
  }
}

async function prepareEditing(request: Request) {
  const input = editSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) throw new VideoError("Escolha um estilo de edição válido.", 400);
  const { id } = input.data;
  const folder = join(workspace, id);
  const metadata = join(folder, "info.json");
  const pending = await stat(folder).catch(() => null);
  if (!pending || Date.now() - pending.mtimeMs > expiry) {
    throw new VideoError("A importação expirou. Importe a gravação novamente.", 404);
  }
  await utimes(folder, new Date(), new Date());
  const info = await readFile(metadata, "utf8").catch(() => null);
  if (!info) throw new VideoError("A importação expirou. Importe a gravação novamente.", 404);
  return { folder, info: JSON.parse(info) as Awaited<ReturnType<typeof inspectVideo>>, ...input.data };
}

async function processRecording(request: Request) {
  const { folder, info, style, branding, aiDirection } = await prepareEditing(request);
  const output = join(folder, `edit-${randomUUID()}.mp4`);
  try {
    const feedback = await editVideo(join(folder, "source"), output, info, style, request.signal, branding, aiDirection);
    const { size } = await stat(output);
    const file = createReadStream(output);
    file.once("close", () => { void remove(output).catch(() => undefined); });
    return new Response(Readable.toWeb(file) as ReadableStream<Uint8Array>, {
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(size),
        "Cache-Control": "no-store",
        "X-Tomada-Cut-Pauses": String(feedback.cutPauses),
        "X-Tomada-Adjusted-Audio": String(feedback.adjustedAudio),
        "X-Tomada-Captions": String(feedback.captions),
        "X-Tomada-Motion": String(feedback.motion),
        "X-Tomada-Cards": String(feedback.cards ?? 0),
        "X-Tomada-Sound-Effects": String(Boolean(feedback.soundEffects)),
        "X-Tomada-Director": feedback.director ?? "local",
      },
    });
  } catch (error) {
    await remove(output).catch(() => undefined);
    throw error;
  }
}

async function writeJob(folder: string, state: VideoJob) {
  const temporary = join(folder, "job.tmp");
  await writeFile(temporary, JSON.stringify(state));
  await rename(temporary, join(folder, "job.json"));
}

async function startEditing(request: Request) {
  const { folder, info, style, branding, aiDirection } = await prepareEditing(request);
  const job = randomUUID();
  const jobFolder = join(folder, job);
  const output = join(jobFolder, "preview.mp4");
  await mkdir(jobFolder);
  await writeJob(jobFolder, { status: "processing", startedAt: Date.now() });

  after(async () => {
    const signal = AbortSignal.timeout(renderTimeout);
    try {
      const result = await editVideo(join(folder, "source"), output, info, style, signal, branding, aiDirection);
      await writeJob(jobFolder, { status: "ready", result });
    } catch (error) {
      await remove(output).catch(() => undefined);
      const message = error instanceof VideoError ? error.message : signal.aborted
        ? "A edição demorou demais. Tente editar um vídeo mais curto."
        : "O FFmpeg não conseguiu terminar a edição. Tente novamente ou importe outra gravação.";
      await writeJob(jobFolder, { status: "failed", error: message }).catch(() => undefined);
    }
  });
  return Response.json({ job }, { status: 202, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = idSchema.safeParse(params.get("id"));
  const job = idSchema.safeParse(params.get("job"));
  if (!id.success || !job.success) return Response.json({ error: "Edição inválida." }, { status: 400 });
  const jobFolder = join(workspace, id.data, job.data);
  const state = await readFile(join(jobFolder, "job.json"), "utf8").catch(() => null);
  if (!state) return Response.json({ error: "A edição expirou. Importe o vídeo novamente." }, { status: 404 });
  const parsed = JSON.parse(state) as VideoJob;
  if (params.get("acao") === "status") {
    const result: VideoJob = parsed.status === "processing" && Date.now() - parsed.startedAt > renderTimeout
      ? { status: "failed", error: "A edição foi interrompida. Você pode tentar de novo sem importar o arquivo." }
      : parsed;
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  }
  if (params.get("acao") !== "arquivo" || parsed.status !== "ready") {
    return Response.json({ error: "O vídeo editado ainda não está disponível." }, { status: 409 });
  }

  const output = join(jobFolder, "preview.mp4");
  const video = await stat(output).catch(() => null);
  if (!video) return Response.json({ error: "O vídeo editado expirou." }, { status: 404 });
  const headers = new Headers({
    "Content-Type": "video/mp4",
    "Cache-Control": "private, no-store, no-transform",
    "Accept-Ranges": "bytes",
    "Content-Length": String(video.size),
  });
  const requestRange = request.headers.get("range");
  const range = requestRange ? resolveVideoRange(requestRange, video.size) : undefined;
  if (range === null) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${video.size}` } });
  }
  if (range) {
    headers.set("Content-Range", `bytes ${range.start}-${range.end}/${video.size}`);
    headers.set("Content-Length", String(range.end - range.start + 1));
  }
  const file = createReadStream(output, range);
  return new Response(Readable.toWeb(file) as ReadableStream<Uint8Array>, { status: range ? 206 : 200, headers });
}

export async function POST(request: Request) {
  const action = new URL(request.url).searchParams.get("acao");
  try {
    if (action === "importar") return await importRecording(request);
    if (action === "iniciar") return await startEditing(request);
    if (action === "editar") return await processRecording(request);
    throw new VideoError("Ação de vídeo inválida.", 400);
  } catch (error) {
    if (error instanceof VideoError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: action === "importar"
      ? "Não foi possível carregar o vídeo. Tente novamente."
      : "Não foi possível editar este vídeo. Tente novamente ou importe outra gravação.",
    }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const id = idSchema.safeParse(new URL(request.url).searchParams.get("id"));
  if (!id.success) return Response.json({ error: "Arquivo inválido." }, { status: 400 });
  try {
    await remove(join(workspace, id.data));
    return new Response(null, { status: 204 });
  } catch {
    return Response.json({ error: "Não foi possível limpar o arquivo temporário." }, { status: 500 });
  }
}
