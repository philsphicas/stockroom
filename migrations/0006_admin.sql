CREATE TABLE admin_identity (
  origin TEXT PRIMARY KEY REFERENCES email_login(origin) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK(length(trim(email)) > 0)
);
CREATE TABLE admin_devices (
  device TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE
);
CREATE VIEW active_admins AS
  SELECT d.id FROM active_devices d JOIN admin_devices a ON a.device=d.id;
