-- Владение схемой остаётся у роли миграций; общий PUBLIC не получает её права.
REVOKE ALL ON SCHEMA product FROM PUBLIC;
COMMENT ON SCHEMA product IS 'Memory Loop product collections; not the legacy SQLite runtime';
