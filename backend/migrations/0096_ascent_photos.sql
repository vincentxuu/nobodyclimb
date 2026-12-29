-- 攀登照片僅存於私有 R2。先登記再上傳，移除參照後保留待刪列，供排程重試。
CREATE TABLE IF NOT EXISTS ascent_photos (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  ascent_id TEXT,
  state TEXT NOT NULL CHECK(state IN ('uploading','pending','attached','deleting')),
  expires_at INTEGER,
  CHECK ((state='attached' AND ascent_id IS NOT NULL AND expires_at IS NULL)
      OR (state<>'attached' AND expires_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_ascent_photos_expiry ON ascent_photos(expires_at);
CREATE INDEX IF NOT EXISTS idx_ascent_photos_owner ON ascent_photos(user_id,state);
CREATE INDEX IF NOT EXISTS idx_ascent_photos_record ON ascent_photos(ascent_id);

-- 不用 ON DELETE CASCADE，以免遺失刪除 R2 物件所需的識別碼。
CREATE TRIGGER IF NOT EXISTS queue_ascent_photos_on_user_delete
AFTER DELETE ON users BEGIN
  UPDATE ascent_photos SET state='deleting',expires_at=0 WHERE user_id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS queue_ascent_photos_on_ascent_delete
AFTER DELETE ON user_route_ascents BEGIN
  UPDATE ascent_photos SET state='deleting',expires_at=0 WHERE ascent_id=OLD.id;
END;

-- 綁定與紀錄同一交易，無效、跨帳號、過期或重複使用的參照使整筆寫入回滾。
CREATE TRIGGER IF NOT EXISTS bind_ascent_photos_on_insert
AFTER INSERT ON user_route_ascents BEGIN
  UPDATE ascent_photos SET state='attached',ascent_id=NEW.id,expires_at=NULL
   WHERE user_id=NEW.user_id AND state='pending' AND expires_at>unixepoch()
     AND id IN (SELECT substr(value,17) FROM json_each(NEW.photos) WHERE value GLOB '/ascents/photos/*');
  SELECT RAISE(ABORT,'ascent_photo_not_available')
   WHERE EXISTS (
     SELECT 1 FROM json_each(NEW.photos) j
     WHERE j.value GLOB '/ascents/photos/*' AND NOT EXISTS (
       SELECT 1 FROM ascent_photos p WHERE p.id=substr(j.value,17) AND p.user_id=NEW.user_id
       AND p.state='attached' AND p.ascent_id=NEW.id
     )
   );
END;

-- 綁定與紀錄同一交易，無效、跨帳號、過期或重複使用的參照使整筆寫入回滾。
CREATE TRIGGER IF NOT EXISTS bind_ascent_photos_on_update
AFTER UPDATE OF photos,user_id ON user_route_ascents BEGIN
  UPDATE ascent_photos SET state='deleting',expires_at=0
   WHERE ascent_id=OLD.id AND state='attached'
     AND (user_id<>NEW.user_id OR NOT EXISTS (
       SELECT 1 FROM json_each(NEW.photos) WHERE value='/ascents/photos/'||ascent_photos.id
     ));
  UPDATE ascent_photos SET state='attached',ascent_id=NEW.id,expires_at=NULL
   WHERE user_id=NEW.user_id AND state='pending' AND expires_at>unixepoch()
     AND id IN (SELECT substr(value,17) FROM json_each(NEW.photos) WHERE value GLOB '/ascents/photos/*');
  SELECT RAISE(ABORT,'ascent_photo_not_available')
   WHERE EXISTS (
     SELECT 1 FROM json_each(NEW.photos) j
     WHERE j.value GLOB '/ascents/photos/*' AND NOT EXISTS (
       SELECT 1 FROM ascent_photos p WHERE p.id=substr(j.value,17) AND p.user_id=NEW.user_id
       AND p.state='attached' AND p.ascent_id=NEW.id
     )
   );
END;
