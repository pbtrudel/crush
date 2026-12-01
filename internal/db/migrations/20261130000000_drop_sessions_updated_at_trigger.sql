-- +goose Up
-- +goose StatementBegin
-- Every query that represents real session activity now writes
-- updated_at itself. The trigger bumped it on every UPDATE, so a
-- rename, an archive or a channel rebind also moved the session to the
-- top of the "last session" list that `crush run -C` continues.
DROP TRIGGER IF EXISTS update_sessions_updated_at;
-- +goose StatementEnd

-- +goose StatementBegin
-- A new message is activity too. It used to bump updated_at through the
-- dropped trigger, because counting the message updated the session.
DROP TRIGGER IF EXISTS update_session_message_count_on_insert;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER IF NOT EXISTS update_session_message_count_on_insert
AFTER INSERT ON messages
BEGIN
UPDATE sessions SET
    message_count = message_count + 1,
    updated_at = strftime('%s', 'now')
WHERE id = new.session_id;
END;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS update_session_message_count_on_insert;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER IF NOT EXISTS update_session_message_count_on_insert
AFTER INSERT ON messages
BEGIN
UPDATE sessions SET
    message_count = message_count + 1
WHERE id = new.session_id;
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER IF NOT EXISTS update_sessions_updated_at
AFTER UPDATE ON sessions
BEGIN
UPDATE sessions SET updated_at = strftime('%s', 'now')
WHERE id = new.id;
END;
-- +goose StatementEnd
