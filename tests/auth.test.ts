import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POST as auth } from "../app/api/auth/route";
import { GET, PUT } from "../app/api/projetos/route";
import { GET as getVideo } from "../app/api/video/route";
import { newProject } from "../lib/projects";

const authRequest = (body: object, cookie?: string) => auth(new Request("http://localhost/api/auth", { method: "POST", body: JSON.stringify(body), headers: cookie ? { Cookie: cookie } : {} }));
const projectRequest = (cookie?: string, body?: object) => new Request("http://localhost/api/projetos", { method: body ? "PUT" : "GET", body: body ? JSON.stringify(body) : undefined, headers: cookie ? { Cookie: cookie } : {} });
function cookieOf(response: Response) {
  const header = response.headers.get("set-cookie");
  assert.ok(header);
  assert.ok(header.includes("HttpOnly"));
  assert.match(header, /SameSite=lax/i);
  return header!.split(";", 1)[0];
}

test("cadastro, login, sessão e isolamento dos criativos e vídeos", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tomada-auth-test-"));
  process.env.TOMADA_DATA_DIR = directory;
  const legacy = newProject("9bbc9de6-0617-44ae-8ce2-a576208362b4");
  await mkdir(join(directory, "projects"));
  await writeFile(join(directory, "projects", `${legacy.id}.json`), JSON.stringify(legacy));
  assert.equal((await GET(projectRequest())).status, 401);
  const first = await authRequest({ action: "register", name: "Conta A", email: "a@example.invalid", password: "senha-teste-123" });
  assert.equal(first.status, 201);
  const firstCookie = cookieOf(first);
  const firstUser = (await first.json()).user;
  assert.equal(firstUser.legacyOwner, true);
  assert.equal((await (await GET(projectRequest(firstCookie))).json())[0].id, legacy.id);
  const second = await authRequest({ action: "register", name: "Conta B", email: "b@example.invalid", password: "senha-teste-456" });
  assert.equal(second.status, 201);
  const secondCookie = cookieOf(second);
  assert.equal((await second.json()).user.legacyOwner, false);
  assert.deepEqual(await (await GET(projectRequest(secondCookie))).json(), []);
  const project = { ...newProject("51dfb947-7334-49ae-9ef4-4720d9fe93f4"), brief: { ...legacy.brief, business: "Conta A" } };
  assert.equal((await PUT(projectRequest(firstCookie, project))).status, 200);
  assert.equal((await (await GET(projectRequest(firstCookie))).json()).length, 2);
  assert.deepEqual(await (await GET(projectRequest(secondCookie))).json(), []);
  const recordingId = "1dc475e1-1cf5-41f4-8a3a-c171e8b24a2f";
  const jobId = "1be8d8ec-0276-4274-b19a-05d16a639e68";
  const videoJob = join(directory, "videos", firstUser.id, recordingId, jobId);
  await mkdir(videoJob, { recursive: true });
  await writeFile(join(videoJob, "job.json"), JSON.stringify({ status: "ready", result: { captions: true } }));
  const path = `http://localhost/api/video?acao=status&id=${recordingId}&job=${jobId}`;
  assert.equal((await getVideo(new Request(path, { headers: { Cookie: firstCookie } }))).status, 200);
  assert.equal((await getVideo(new Request(path, { headers: { Cookie: secondCookie } }))).status, 404);
  assert.equal((await authRequest({ action: "login", email: "a@example.invalid", password: "incorreta" })).status, 401);
  const login = await authRequest({ action: "login", email: "A@example.invalid", password: "senha-teste-123" });
  assert.equal(login.status, 200);
  const nextCookie = cookieOf(login);
  assert.equal((await authRequest({ action: "logout" }, nextCookie)).status, 200);
  assert.equal((await GET(projectRequest(nextCookie))).status, 401);
});
