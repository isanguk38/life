-- Phase 5 실시간 동기화: 변경이 커밋되면 API가 LISTEN 'lifeos_live'로 받아 화면(SSE)에 "다시 불러오기" 신호를 보낸다.
-- 모든 도메인 변경은 같은 트랜잭션에서 감사 로그를 남기므로 audit_logs INSERT 하나로 API·워커 변경을 모두 잡는다.
-- NOTIFY는 트랜잭션이 커밋될 때만 전달되고(롤백되면 없음), 한 트랜잭션 안의 같은 내용은 한 번으로 합쳐진다.
-- payload에는 데이터 내용을 넣지 않는다 (공간 id, action 코드, 받는 사용자 id만).

CREATE FUNCTION "lifeos_live_audit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."workspace_id" IS NOT NULL THEN
    PERFORM pg_notify('lifeos_live', json_build_object('w', NEW."workspace_id", 'a', NEW."action")::text);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER "audit_logs_live" AFTER INSERT ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "lifeos_live_audit"();

CREATE FUNCTION "lifeos_live_notification"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('lifeos_live', json_build_object('w', NEW."workspace_id", 'a', 'notification', 'to', NEW."user_id")::text);
  RETURN NULL;
END $$;

CREATE TRIGGER "notifications_live" AFTER INSERT ON "notifications"
  FOR EACH ROW EXECUTE FUNCTION "lifeos_live_notification"();
