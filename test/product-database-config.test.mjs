import test from "node:test";
import assert from "node:assert/strict";
import { productDatabaseConfig, ProductDatabaseError } from "../src/product/database.mjs";

test("product database is explicit and independent from legacy SQLite", () => {
  assert.throws(() => productDatabaseConfig({}), ProductDatabaseError);
  const c = productDatabaseConfig({ PRODUCT_DATABASE_URL: "postgresql://study@127.0.0.1:55433/memory_loop_product_test" });
  assert.equal(c.host, "127.0.0.1"); assert.equal(c.database, "memory_loop_product_test"); assert.equal(c.ssl, false);
});
test("remote connections validate certificates and overrides cannot smuggle a different host", () => {
  const c = productDatabaseConfig({ PRODUCT_DATABASE_URL: "postgresql://study@db.example.org/product" });
  assert.equal(c.ssl.rejectUnauthorized, true);
  for (const uri of ["postgresql://study@127.0.0.1/test?host=other", "https://db.example.org/test", "postgresql://study@localhost/test/other", "postgresql://study@localhost/%zz"]) {
    assert.throws(() => productDatabaseConfig({ PRODUCT_DATABASE_URL: uri }), ProductDatabaseError);
  }
});
