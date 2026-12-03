import type { AuthenticatedClient } from "../api/authenticated-client";
import { assertExportOwner } from "./export-owner";
export async function saveExport(
  api: AuthenticatedClient,
  owner: string,
  id: string,
  size: number,
  signal?: AbortSignal,
) {
  if (size > 128 * 1024 * 1024) throw Error("EXPORT_WEB_LIMIT");
  const chunks: Array<Uint8Array<ArrayBuffer>> = [];
  await api.receiveExport(
    owner,
    id,
    size,
    async (b) => {
      chunks.push(new Uint8Array(b));
    },
    signal,
  );
  assertExportOwner(api, owner, signal);
  const url = URL.createObjectURL(
    new Blob(chunks, { type: "application/zip" }),
  );
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = "memory-loop-export.zip";
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
