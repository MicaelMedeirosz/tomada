import { mkdir, rename, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuthUser } from "./auth";
import { localDataDirectory } from "./local-data";

const root = () => join(localDataDirectory(), "videos");
export const videoWorkspace = (user: AuthUser) => join(root(), user.id);

export async function recordingFolder(user: AuthUser, id: string) {
  const path = join(videoWorkspace(user), id);
  if (await stat(path).catch(() => null)) return path;
  if (user.legacyOwner) {
    const oldPaths = [join(root(), id)];
    if (!process.env.TOMADA_DATA_DIR) oldPaths.push(join(tmpdir(), "tomada-video", id));
    for (const previous of oldPaths) {
      if (!await stat(join(previous, "source")).catch(() => null)) continue;
      await mkdir(videoWorkspace(user), { recursive: true, mode: 0o700 });
      await rename(previous, path).catch(() => undefined);
      if (await stat(path).catch(() => null)) return path;
    }
  }
  return path;
}
