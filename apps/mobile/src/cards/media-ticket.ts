export type MediaTicket = { url: string; expires_at: string };
export function validTicket(
  value: unknown,
  base: string,
  id: string,
): value is MediaTicket {
  const ticket = value as MediaTicket;
  if (
    !ticket ||
    typeof ticket.url !== "string" ||
    ticket.url.length > 4096 ||
    !Number.isFinite(Date.parse(ticket.expires_at))
  )
    return false;
  try {
    const url = new URL(ticket.url),
      api = new URL(base);
    return (
      url.origin === api.origin &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.pathname === api.pathname + "/media/" + id + "/content" &&
      url.searchParams.size === 1 &&
      url.searchParams.getAll("ticket").length === 1 &&
      /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(
        url.searchParams.get("ticket") || "",
      )
    );
  } catch {
    return false;
  }
}
