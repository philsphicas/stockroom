-- Keep the original five-column devices table usable during the rollout.
CREATE TABLE device_sessions (
  device TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  valid_until INTEGER NOT NULL
);
INSERT INTO device_sessions
  SELECT id, (unixepoch() + 31449600) * 1000 FROM devices WHERE expires IS NULL;

CREATE TRIGGER start_session AFTER INSERT ON devices WHEN NEW.expires IS NULL BEGIN
  INSERT INTO device_sessions VALUES (NEW.id, (unixepoch() + 31536000) * 1000);
END;
CREATE VIEW active_devices AS
  SELECT d.*, s.valid_until FROM devices d JOIN device_sessions s ON d.id = s.device
  WHERE d.expires IS NULL AND s.valid_until > unixepoch() * 1000;

CREATE TABLE invitation_issuers (
  invitation TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  issuer TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE
);
CREATE INDEX invitations_by_issuer ON invitation_issuers(issuer);
CREATE TABLE join_claims (
  invitation TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  claim TEXT UNIQUE NOT NULL
);
CREATE TRIGGER accept_invitation AFTER UPDATE OF expires ON devices
WHEN OLD.expires IS NOT NULL AND NEW.expires IS NULL BEGIN
  DELETE FROM invitation_issuers WHERE invitation = NEW.id;
  DELETE FROM join_claims WHERE invitation = NEW.id;
  INSERT INTO device_sessions VALUES (NEW.id, (unixepoch() + 31536000) * 1000);
END;
CREATE TRIGGER revoke_invitations BEFORE DELETE ON devices BEGIN
  DELETE FROM devices WHERE expires IS NOT NULL AND id IN (
    SELECT invitation FROM invitation_issuers WHERE issuer = OLD.id
  );
END;
