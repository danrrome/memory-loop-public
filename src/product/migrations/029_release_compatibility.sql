-- Public operational metadata only; no personal data or signing material.
CREATE TABLE product.release_compatibility (
 singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK(singleton),
 schema_version INTEGER NOT NULL,
 api_major INTEGER NOT NULL,
 min_client_api INTEGER NOT NULL,
 max_client_api INTEGER NOT NULL
);
INSERT INTO product.release_compatibility VALUES(true,29,1,1,1);
