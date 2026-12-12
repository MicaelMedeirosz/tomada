import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { projectSchema, type Project } from "../../../lib/projects";
import { requestUser, type AuthUser } from "../../../lib/auth";
import { localDataDirectory } from "../../../lib/local-data";
import { recordingFolder } from "../../../lib/video-storage";
import { z } from "zod";

export const runtime = "nodejs";
const root = () => join(localDataDirectory(), "projects");
const pending = new Map<string, Promise<unknown>>();
const idSchema = z.uuid();
const tombstone = (folder: string, id: string) => join(folder, `${id}.deleted`);
const deletedSchema = z.object({ recordingIds: z.array(idSchema) });

async function readProject(path: string) {
  try {
    const parsed = projectSchema.safeParse(JSON.parse(await readFile(path, "utf8")));
    return parsed.success ? parsed.data : undefined;
  } catch { return undefined; }
}

async function projectFolder(user: AuthUser) {
  const folder = join(root(), user.id);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (user.legacyOwner) {
    const entries = await readdir(root(), { withFileTypes: true });
    await Promise.all(entries.filter(entry => entry.isFile() && entry.name.endsWith(".json")
      && idSchema.safeParse(entry.name.slice(0, -5)).success).map(async entry => {
      const target = join(folder, entry.name);
      if (await stat(tombstone(folder, entry.name.slice(0, -5))).catch(() => null)) return;
      if (!await stat(target).catch(() => null)) await rename(join(root(), entry.name), target).catch(() => undefined);
    }));
  }
  return folder;
}

async function listProjects(folder: string) {
  const entries = await readdir(folder);
  const deletedIds = entries.filter(name => name.endsWith(".deleted") && idSchema.safeParse(name.slice(0, -8)).success)
    .map(name => name.slice(0, -8));
  const deleted = new Set(deletedIds);
  const projects = (await Promise.all(entries.filter(name => name.endsWith(".json") && !deleted.has(name.slice(0, -5)))
    .map(name => readProject(join(folder, name))))).filter((project): project is Project => Boolean(project))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return { projects, deletedIds };
}

async function serial<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const operation = (pending.get(userId) ?? Promise.resolve()).catch(() => undefined).then(work);
  pending.set(userId, operation);
  try { return await operation; }
  finally { if (pending.get(userId) === operation) pending.delete(userId); }
}

export async function GET(request: Request) {
  const user = requestUser(request);
  if (!user) return Response.json({ error: "Entre na sua conta." }, { status: 401 });
  const result = await serial(user.id, async () => listProjects(await projectFolder(user)));
  return Response.json(new URL(request.url).searchParams.has("includeDeleted") ? result : result.projects, {
    headers: { "Cache-Control": "no-store" },
  });
}

async function save(user: AuthUser, project: Project) {
  const folder = await projectFolder(user);
  if (await stat(tombstone(folder, project.id)).catch(() => null)) return false;
  const path = join(folder, `${project.id}.json`);
  const current = await readProject(path);
  if (current && current.updatedAt >= project.updatedAt) return true;
  const temporary = join(folder, `${project.id}-${randomUUID()}.tmp`);
  await writeFile(temporary, JSON.stringify(project), { flag: "wx", mode: 0o600 });
  await rename(temporary, path);
  return true;
}

export async function PUT(request: Request) {
  const user = requestUser(request);
  if (!user) return Response.json({ error: "Entre na sua conta." }, { status: 401 });
  const parsed = projectSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Dados inválidos do criativo." }, { status: 400 });
  try {
    const saved = await serial(user.id, () => save(user, parsed.data));
    return saved ? Response.json({ saved: true }) : Response.json({ error: "Este criativo foi excluído." }, { status: 410 });
  } catch { return Response.json({ error: "Não foi possível salvar o criativo no computador." }, { status: 500 }); }
}

export async function DELETE(request: Request) {
  const user = requestUser(request);
  if (!user) return Response.json({ error: "Entre na sua conta." }, { status: 401 });
  const parsed = z.object({ id: idSchema, recordingId: idSchema.optional() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Criativo inválido." }, { status: 400 });
  const { id, recordingId } = parsed.data;
  try {
    const removedRecordings = await serial(user.id, async () => {
      const folder = await projectFolder(user);
      const path = join(folder, `${id}.json`);
      const marker = tombstone(folder, id);
      const current = await readProject(path);
      const existing = await readFile(marker, "utf8").then(text => deletedSchema.parse(JSON.parse(text))).catch(() => undefined);
      const recordingIds = [...new Set([...(existing?.recordingIds ?? []), current?.video?.recording?.id, recordingId].filter((value): value is string => Boolean(value)))];
      if (!existing) await writeFile(marker, JSON.stringify({ recordingIds }), { flag: "wx", mode: 0o600 });
      const { projects } = await listProjects(folder);
      const used = new Set(projects.map(project => project.video?.recording?.id));
      const removed = recordingIds.filter(recording => !used.has(recording));
      for (const recording of removed) await rm(await recordingFolder(user, recording), { recursive: true, force: true });
      await rm(path, { force: true });
      if (user.legacyOwner) await rm(join(root(), `${id}.json`), { force: true });
      return removed;
    });
    return Response.json({ deleted: true, removedRecordings });
  } catch { return Response.json({ error: "Não foi possível concluir a exclusão. Tente novamente." }, { status: 500 }); }
}
