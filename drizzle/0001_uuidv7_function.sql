-- UUIDv7 (RFC 9562): 48-bit ms timestamp + random. Time-ordered keys keep B-tree inserts append-only
-- on hot tables (records, activities, deliveries) instead of fragmenting like v4.
CREATE OR REPLACE FUNCTION uuid_generate_v7() RETURNS uuid AS $$
DECLARE
  ts bytea := substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3);
  b bytea := ts || substring(uuid_send(gen_random_uuid()) FROM 7 FOR 10);
BEGIN
  b := set_byte(b, 6, (get_byte(b, 6) & 15) | 112);  -- version 7
  b := set_byte(b, 8, (get_byte(b, 8) & 63) | 128);  -- RFC 4122 variant
  RETURN encode(b, 'hex')::uuid;
END
$$ LANGUAGE plpgsql VOLATILE;
