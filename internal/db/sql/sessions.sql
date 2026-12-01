-- name: CreateSession :one
INSERT INTO sessions (
    id,
    parent_session_id,
    title,
    message_count,
    prompt_tokens,
    completion_tokens,
    cost,
    summary_message_id,
    updated_at,
    created_at
) VALUES (
    ?,
    ?,
    ?,
    ?,
    ?,
    ?,
    ?,
    null,
    strftime('%s', 'now'),
    strftime('%s', 'now')
) RETURNING *;

-- name: GetSessionByID :one
SELECT *
FROM sessions
WHERE id = ? LIMIT 1;

-- name: GetLastSession :one
-- Only a root, unarchived session is a candidate for continuation: a
-- child session belongs to a subagent, and an archived one was retired
-- by the user.
SELECT *
FROM sessions
WHERE parent_session_id IS NULL AND archived = 0
ORDER BY updated_at DESC
LIMIT 1;

-- name: ListSessions :many
SELECT *
FROM sessions
WHERE parent_session_id is NULL AND archived = 0
ORDER BY updated_at DESC;

-- name: UpdateSession :one
-- channel is deliberately not written here: SetSessionChannel owns the
-- binding, so a load-modify-Save cycle with a stale session cannot
-- clobber the channel the coordinator just set.
UPDATE sessions
SET
    title = ?,
    prompt_tokens = ?,
    completion_tokens = ?,
    total_cache_read_tokens = ?,
    total_context_tokens = ?,
    summary_message_id = ?,
    summary_cut_message_id = ?,
    cost = ?,
    todos = ?,
    updated_at = strftime('%s', 'now')
WHERE id = ?
RETURNING *;

-- name: SetSessionChannel :one
UPDATE sessions
SET channel = ?
WHERE id = ?
RETURNING *;

-- name: SetSessionArchived :one
UPDATE sessions
SET archived = ?
WHERE id = ?
RETURNING *;

-- name: AddSessionUsage :exec
UPDATE sessions
SET
    total_cache_read_tokens = total_cache_read_tokens + ?,
    total_context_tokens = total_context_tokens + ?,
    cost = cost + ?,
    updated_at = strftime('%s', 'now')
WHERE id = ?;

-- name: AddStepUsage :one
UPDATE sessions
SET
    prompt_tokens = ?,
    completion_tokens = ?,
    total_cache_read_tokens = total_cache_read_tokens + ?,
    total_context_tokens = total_context_tokens + ?,
    cost = cost + ?,
    updated_at = strftime('%s', 'now')
WHERE id = ?
RETURNING *;

-- name: ApplyCompaction :one
-- A compaction owns the summary pointers and the context snapshot it resets.
-- The usage totals are written by the incrementing queries, so this write
-- cannot erase a step or a sub-agent rollup that landed while the summary
-- was being written.
UPDATE sessions
SET
    summary_message_id = ?,
    summary_cut_message_id = ?,
    prompt_tokens = 0,
    completion_tokens = ?,
    updated_at = strftime('%s', 'now')
WHERE id = ?
RETURNING *;

-- name: UpdateSessionTodos :exec
UPDATE sessions
SET
    todos = ?,
    updated_at = strftime('%s', 'now')
WHERE id = ?;

-- name: UpdateSessionTitleIfCurrent :exec
UPDATE sessions
SET
    title = ?,
    updated_at = strftime('%s', 'now')
WHERE id = ? AND title = ?;


-- name: RenameSession :exec
UPDATE sessions
SET
    title = ?
WHERE id = ?;

-- name: DeleteSession :exec
DELETE FROM sessions
WHERE id = ?;

-- name: ListChildSessions :many
SELECT *
FROM sessions
WHERE parent_session_id = ?
ORDER BY created_at ASC;

-- name: ListSessionTree :many
-- A session and every session started from it, at any depth. parent_session_id
-- carries no foreign key, so children outlive a parent unless they are
-- collected explicitly. UNION skips a session already listed, so a parent
-- cycle cannot loop.
WITH RECURSIVE tree(id) AS (
    SELECT CAST(sqlc.arg(id) AS TEXT) AS id
    UNION
    SELECT sessions.id FROM sessions JOIN tree ON sessions.parent_session_id = tree.id
)
SELECT id FROM tree;
