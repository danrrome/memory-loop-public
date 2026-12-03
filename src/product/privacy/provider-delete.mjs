import { uuidId } from "../http.mjs";
export function providerDeletion(env = process.env, fetcher = fetch) {
  const origin = new URL(env.SUPABASE_URL || "").origin,
    secret = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    !origin.startsWith("https://") ||
    typeof secret !== "string" ||
    secret.length < 32
  )
    throw Error("Deletion provider not configured");
  return async ({ auth_issuer, auth_subject }) => {
    if (auth_issuer !== origin + "/auth/v1")
      throw Object.assign(Error("Provider mismatch"), {
        code: "DELETE_PROVIDER_MISMATCH",
      });
    uuidId(auth_subject);
    let r;
    try {
      r = await fetcher(origin + "/auth/v1/admin/users/" + auth_subject, {
        method: "DELETE",
        redirect: "error",
        headers: {
          apikey: secret,
          ...(secret.startsWith("sb_secret_")
            ? {}
            : { Authorization: "Bearer " + secret }),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ should_soft_delete: false }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw Object.assign(Error("Provider unavailable"), {
        code: "DELETE_PROVIDER_UNAVAILABLE",
      });
    }
    if (![200, 204, 404].includes(r.status))
      throw Object.assign(Error("Provider refused deletion"), {
        code: "DELETE_PROVIDER_UNAVAILABLE",
      });
  };
}
