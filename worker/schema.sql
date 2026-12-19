-- One row per (user, game). Vote counts are computed from `votes`, so they can't drift.
CREATE TABLE IF NOT EXISTS favorites (
    user_id    TEXT    NOT NULL,
    game       TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, game)
);

CREATE TABLE IF NOT EXISTS votes (
    user_id    TEXT    NOT NULL,
    game       TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, game)
);

CREATE INDEX IF NOT EXISTS votes_by_game ON votes (game);

-- "To play" list: games a user wants to try later (private, never counted)
CREATE TABLE IF NOT EXISTS toplay (
    user_id    TEXT    NOT NULL,
    game       TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, game)
);

-- Games a user has finished (private)
CREATE TABLE IF NOT EXISTS played (
    user_id    TEXT    NOT NULL,
    game       TEXT    NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, game)
);

-- Community tags: +1 = this tag fits the game, -1 = it doesn't. One vote per user, game and tag.
CREATE TABLE IF NOT EXISTS tag_votes (
    user_id    TEXT    NOT NULL,
    game       TEXT    NOT NULL,
    tag        TEXT    NOT NULL,
    value      INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, game, tag)
);
CREATE INDEX IF NOT EXISTS tag_votes_by_game ON tag_votes (game, tag);

-- Griefers: their votes stop counting and they can't vote again. Nothing else is deleted.
CREATE TABLE IF NOT EXISTS banned (
    user_id    TEXT    PRIMARY KEY,
    reason     TEXT,
    created_at INTEGER NOT NULL
);

-- Discord names, saved at login, so the admin page can show who voted
CREATE TABLE IF NOT EXISTS users (
    user_id      TEXT    PRIMARY KEY,
    username     TEXT,
    display_name TEXT,
    updated_at   INTEGER NOT NULL
);

-- The public counts (/api/votes) already added up, so a page load reads 1 row instead of every vote.
-- changed_at = last vote/ban; built_at = when `body` was added up. Rebuilt when changed_at >= built_at.
CREATE TABLE IF NOT EXISTS snapshot (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    body       TEXT    NOT NULL,
    changed_at INTEGER NOT NULL,
    built_at   INTEGER NOT NULL
);
