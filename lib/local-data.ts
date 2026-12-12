import { join, resolve } from "node:path";

export function localDataDirectory() {
  const custom = process.env.TOMADA_DATA_DIR?.trim();
  return custom ? resolve(/*turbopackIgnore: true*/ custom) : join(process.cwd(), ".data");
}
