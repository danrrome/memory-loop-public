import { ProductDatabaseError } from "../database.mjs";
export const compatibility = Object.freeze({
  schema_version: 31,
  api_major: 1,
  min_client_api: 1,
  max_client_api: 1,
});
export async function assertSchemaCompatible(pool) {
  const {
    rows: [row],
  } = await pool.query(
    "SELECT schema_version,api_major,min_client_api,max_client_api FROM product.release_compatibility WHERE singleton",
  );
  if (
    !row ||
    Object.keys(compatibility).some((k) => row[k] !== compatibility[k])
  )
    throw new ProductDatabaseError("SCHEMA_RELEASE_MISMATCH");
  return compatibility;
}
