-- name: GetFile :one
SELECT *
FROM files
WHERE id = ? LIMIT 1;

-- name: GetFileByPathAndSession :one
SELECT *
FROM files
WHERE path = ? AND session_id = ?
ORDER BY version DESC, created_at DESC
LIMIT 1;

-- name: ListFilesBySession :many
SELECT *
FROM files
WHERE session_id = ?
ORDER BY version ASC, created_at ASC;

-- name: ListFilesByPath :many
SELECT *
FROM files
WHERE path = ?
ORDER BY version DESC, created_at DESC;

-- name: CreateFile :one
INSERT INTO files (
    id,
    session_id,
    path,
    content,
    version,
    created_at,
    updated_at,
    tool_call_id
) VALUES (
    ?, ?, ?, ?, ?, strftime('%s', 'now'), strftime('%s', 'now'), ?
)
RETURNING *;

-- name: DeleteFile :exec
DELETE FROM files
WHERE id = ?;

-- name: DeleteSessionFiles :exec
DELETE FROM files
WHERE session_id = ?;

-- name: ListLatestSessionFiles :many
-- The latest version of a path is picked within the session, so a version
-- another session writes later does not hide this session's file.
SELECT f.*
FROM files f
INNER JOIN (
    SELECT f2.path, MAX(f2.version) as max_version, MAX(f2.created_at) as max_created_at
    FROM files f2
    WHERE f2.session_id = sqlc.arg(session)
    GROUP BY f2.path
) latest ON f.path = latest.path AND f.version = latest.max_version AND f.created_at = latest.max_created_at
WHERE f.session_id = sqlc.arg(session)
ORDER BY f.path;

-- name: MaxFileVersion :one
-- The newest version number a path has, or -1 when it has none.
SELECT CAST(COALESCE(MAX(version), -1) AS INTEGER) AS version
FROM files
WHERE path = ?;

-- name: ListFileVersionsBySession :many
SELECT id, session_id, path, version, created_at, updated_at, tool_call_id,
       CAST(octet_length(content) AS INTEGER) AS size
FROM files
WHERE session_id = ?
ORDER BY version ASC, created_at ASC;
