import { randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import type { AuthenticatedClient } from "../api/authenticated-client";
import { assertExportOwner } from "./export-owner";
export async function saveExport(
  api: AuthenticatedClient,
  owner: string,
  id: string,
  size: number,
  signal?: AbortSignal,
) {
  if (!(await isAvailableAsync())) throw Error("File sharing is unavailable");
  const dir = new Directory(Paths.cache, "memory-loop-exports");
  dir.create({ idempotent: true, intermediates: true });
  const file = new File(dir, id + "-" + randomUUID() + ".zip");
  file.create({ overwrite: true });
  const writer = file.writableStream().getWriter();
  try {
    await api.receiveExport(
      owner,
      id,
      size,
      (bytes) => writer.write(bytes),
      signal,
    );
    await writer.close();
    assertExportOwner(api, owner, signal);
    await shareAsync(file.uri, {
      mimeType: "application/zip",
      UTI: "public.zip-archive",
      dialogTitle: "Memory Loop export",
    });
  } finally {
    await writer.abort().catch(() => {});
    if (file.exists) file.delete();
  }
}
