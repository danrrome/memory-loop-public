CREATE FUNCTION product.request_user_id() RETURNS UUID LANGUAGE SQL STABLE
  AS $$ SELECT nullif(current_setting('memory_loop.user_id',true),'')::uuid $$;
CREATE FUNCTION product.request_issuer() RETURNS TEXT LANGUAGE SQL STABLE
  AS $$ SELECT nullif(current_setting('memory_loop.auth_issuer',true),'') $$;
CREATE FUNCTION product.request_subject() RETURNS TEXT LANGUAGE SQL STABLE
  AS $$ SELECT nullif(current_setting('memory_loop.auth_subject',true),'') $$;
CREATE FUNCTION product.request_session_id() RETURNS UUID LANGUAGE SQL STABLE
  AS $$ SELECT nullif(current_setting('memory_loop.session_id',true),'')::uuid $$;
REVOKE ALL ON FUNCTION product.request_user_id(),product.request_issuer(),product.request_subject(),product.request_session_id() FROM PUBLIC;

ALTER TABLE product.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_identity ON product.users
  USING (id=product.request_user_id() OR (auth_issuer=product.request_issuer() AND auth_subject=product.request_subject()))
  WITH CHECK (auth_issuer=product.request_issuer() AND auth_subject=product.request_subject());

ALTER TABLE product.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE product.sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY current_session ON product.sessions
  USING (auth_issuer=product.request_issuer() AND provider_session_id=product.request_session_id())
  WITH CHECK (user_id=product.request_user_id() AND auth_issuer=product.request_issuer() AND provider_session_id=product.request_session_id());

DO $$ DECLARE table_name TEXT; BEGIN
  FOREACH table_name IN ARRAY ARRAY['profiles','user_settings','decks','notes','templates','cards','review_log','statistics_events','media_assets','note_media','jobs','legacy_imports'] LOOP
    EXECUTE format('ALTER TABLE product.%I ENABLE ROW LEVEL SECURITY',table_name);
    EXECUTE format('ALTER TABLE product.%I FORCE ROW LEVEL SECURITY',table_name);
    EXECUTE format('CREATE POLICY owner_rows ON product.%I USING (user_id=product.request_user_id()) WITH CHECK (user_id=product.request_user_id())',table_name);
  END LOOP;
END $$;
