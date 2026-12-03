export type StarterPack = {
  id: string;
  version: string;
  title: { ru: string; en: string };
  description: { ru: string; en: string };
  study_language: "en";
  note_count: number;
  card_count: number;
  sha256: string;
  rights: { status: "approved"; notice: string };
};
export type Catalog = {
  format_version: 1;
  items: StarterPack[];
  installed: {
    pack_id: string;
    pack_version: string;
    deck_id: string | null;
  }[];
};
export function isCatalog(value: unknown): value is Catalog {
  if (!value || typeof value !== "object") return false;
  const v = value as Catalog;
  return (
    v.format_version === 1 &&
    Array.isArray(v.installed) &&
    v.installed.every(
      (r) =>
        !!r &&
        typeof r === "object" &&
        typeof r.pack_id === "string" &&
        typeof r.pack_version === "string" &&
        (r.deck_id === null ||
          (typeof r.deck_id === "string" && /^\d+$/.test(r.deck_id))),
    ) &&
    Array.isArray(v.items) &&
    v.items.length <= 100 &&
    v.items.every(
      (p) =>
        !!p &&
        typeof p === "object" &&
        typeof p.id === "string" &&
        typeof p.version === "string" &&
        typeof p.sha256 === "string" &&
        /^[a-z][a-z0-9-]{2,63}$/.test(p.id) &&
        /^[1-9]\d*\.\d+\.\d+$/.test(p.version) &&
        p.study_language === "en" &&
        ["ru", "en"].every(
          (l) =>
            typeof p.title?.[l as "ru" | "en"] === "string" &&
            typeof p.description?.[l as "ru" | "en"] === "string",
        ) &&
        Number.isInteger(p.note_count) &&
        p.note_count > 0 &&
        p.note_count <= 100 &&
        p.card_count === p.note_count * 3 &&
        /^[a-f0-9]{64}$/.test(p.sha256) &&
        p.rights?.status === "approved" &&
        typeof p.rights.notice === "string",
    )
  );
}

export type InstallResult = {
  pack_id: string;
  version: string;
  deck_id: string | null;
  added: number;
  preserved: number;
  already_installed: boolean;
};
export function isInstallResult(v: unknown): v is InstallResult {
  if (!v || typeof v !== "object") return false;
  const r = v as InstallResult;
  return (
    typeof r.pack_id === "string" &&
    typeof r.version === "string" &&
    (r.deck_id === null ||
      (typeof r.deck_id === "string" && /^\d+$/.test(r.deck_id))) &&
    Number.isInteger(r.added) &&
    r.added >= 0 &&
    Number.isInteger(r.preserved) &&
    r.preserved >= 0 &&
    typeof r.already_installed === "boolean"
  );
}
