import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { projectSchema, type Project } from "../../../lib/projects";
import { requestUser, type AuthUser } from "../../../lib/auth";
import { localDataDirectory } from "../../../lib/local-data";
import { z } from "zod";

export const runtime = "nodejs";
const root = () => join(localDataDirectory(), "projects");
const pending = new Map<string, Promise<void>>();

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
      && z.uuid().safeParse(entry.name.slice(0, -5)).success).map(async entry => {
      const target = join(folder, entry.name);
      if (!await stat(target).catch(() => null)) await rename(join(root(), entry.name), target).catch(() => undefined);
    }));
  }
  return folder;
}

export async function GET(request: Request) {
  const user = requestUser(request);
  if (!user) return Response.json({ error: "Entre na sua conta." }, { status: 401 });
  const folder = await projectFolder(user);
  const entries = await readdir(folder);
  const projects = await Promise.all(entries.filter(name => name.endsWith(".json")).map(name => readProject(join(folder, name))));
  return Response.json(projects.filter(Boolean).sort((a, b) => b!.updatedAt - a!.updatedAt), {
    headers: { "Cache-Control": "no-store" },
  });
}

async function save(user: AuthUser, project: Project) {
  const folder = await projectFolder(user);
  const path = join(folder, `${project.id}.json`);
  const current = await readProject(path);
  if (current && current.updatedAt >= project.updatedAt) return;
  const temporary = join(folder, `${project.id}-${randomUUID()}.tmp`);
  await writeFile(temporary, JSON.stringify(project), { flag: "wx", mode: 0o600 });
  await rename(temporary, path);
}

export async function PUT(request: Request) {
  const user = requestUser(request);
  if (!user) return Response.json({ error: "Entre na sua conta." }, { status: 401 });
  const parsed = projectSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Dados inválidos do criativo." }, { status: 400 });
  const project = parsed.data;
  const key = `${user.id}/${project.id}`;
  const operation = (pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => save(user, project));
  pending.set(key, operation);
  try {
    await operation;
    return Response.json({ saved: true });
  } catch { return Response.json({ error: "Não foi possível salvar o criativo no computador." }, { status: 500 }); }
  finally { if (pending.get(key) === operation) pending.delete(key); }
}
