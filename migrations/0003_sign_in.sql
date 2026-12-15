CREATE TABLE email_login (
  origin TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  audience TEXT NOT NULL
);

CREATE TABLE pairing (
  approval TEXT PRIMARY KEY,
  claim TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  expires INTEGER NOT NULL,
  role TEXT CHECK (role IN ('member','display')),
  approver TEXT REFERENCES devices(id) ON DELETE CASCADE
);
CREATE INDEX pairing_expiry ON pairing(expires);
