// Parse before touching the database: unknown or misplaced flags must fail.
// Full backups remain the default for callers that do not opt out of media.
export function parseBackupArguments(argv) {
  const [command, ...rest] = argv;
  if (command === "create") {
    if (rest.length === 0) return { command, mode: "full" };
    if (rest.length === 1 && rest[0] === "--without-media") return { command, mode: "database-only" };
  } else if (["verify", "restore-check"].includes(command)) {
    const allowed = command === "verify" ? [1] : [1, 2];
    if (allowed.includes(rest.length) && rest.every(v => typeof v === "string" && v.startsWith("/") && !v.startsWith("//")))
      return { command, directory: rest[0], mediaDestination: rest[1] };
  }
  throw Error("INVALID_BACKUP_ARGUMENTS");
}
