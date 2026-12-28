import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { readFileSync } from "node:fs";

import { join } from "node:path";
import { privateDir, stateDir, atomicWrite } from "../auth/store.ts";

export type Receipt = {
  id: string;
  title?: string;
  privacyStatus?: string;
  uploadStatus?: string;
  url: string;
};
export type State =
  { metadata: string; location: string } | { metadata: string; done: Receipt };
export type Checkpoint<S = State> = {
  load: () => S | undefined;
  save: (s: S) => void;
};
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");

export async function locked<T, S = State>(
  id: string,
  key: Buffer,
  use: (store: Checkpoint<S>) => Promise<T>,
  dir = stateDir,
  busyMessage = "Upload busy or lock unavailable. Retry later.",
) {
  privateDir(dir);
  const path = join(dir, digest(id));
  // The OS releases SQLite's lock even if the server exits unexpectedly.
  const { DatabaseSync } = await import("node:sqlite");
  const lock = new DatabaseSync(path + ".lock");
  try {
    try {
      lock.exec("BEGIN EXCLUSIVE");
    } catch {
      throw new Error(busyMessage);
    }
    return await use({
      load() {
        let data;
        try {
          data = Buffer.from(readFileSync(path, "utf8"), "base64");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
          throw e;
        }
        const decipher = createDecipheriv(
          "aes-256-gcm",
          key,
          data.subarray(0, 12),
        );
        decipher.setAAD(Buffer.from(id));
        decipher.setAuthTag(data.subarray(12, 28));
        return JSON.parse(
          Buffer.concat([
            decipher.update(data.subarray(28)),
            decipher.final(),
          ]).toString(),
        ) as S;
      },
      save(state) {
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", key, iv);
        cipher.setAAD(Buffer.from(id));
        const body = Buffer.concat([
          cipher.update(JSON.stringify(state)),
          cipher.final(),
        ]);
        atomicWrite(
          path,
          Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64"),
        );
      },
    });
  } finally {
    lock.close();
  }
}
