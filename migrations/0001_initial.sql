CREATE TABLE household (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL
);
INSERT INTO household VALUES (1, 0, '{"items":[],"requests":[],"purchases":[],"extras":[],"undo":[]}');

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('member','display')),
  secret TEXT UNIQUE NOT NULL,
  expires INTEGER
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  created INTEGER NOT NULL,
  action TEXT NOT NULL,
  revision INTEGER UNIQUE NOT NULL,
  result TEXT NOT NULL
);

-- An event and its resulting household revision are one SQLite statement.
CREATE TRIGGER apply_event AFTER INSERT ON events BEGIN
  UPDATE household SET revision = NEW.revision, data = NEW.result WHERE id = 1;
  UPDATE events SET result = '' WHERE id = NEW.id;
END;
