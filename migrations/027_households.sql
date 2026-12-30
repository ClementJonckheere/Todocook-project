-- Un compte appartient à un seul foyer. Les données individuelles restent inchangées.
CREATE TABLE households (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'Mon foyer' CHECK (length(trim(name)) BETWEEN 1 AND 60)
);
CREATE TABLE household_members (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','adult')),
  can_invite BOOLEAN NOT NULL DEFAULT false,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX household_owner ON household_members(household_id) WHERE role='owner';
CREATE INDEX household_members_home ON household_members(household_id);
CREATE TABLE household_invitations (
  id SERIAL PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '48 hours'
);
CREATE INDEX household_invites_home ON household_invitations(household_id);
CREATE TABLE household_profiles (
  id SERIAL PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 40)
);
CREATE INDEX household_profiles_home ON household_profiles(household_id);

CREATE FUNCTION create_personal_household(account_id INTEGER) RETURNS void LANGUAGE plpgsql AS $$
DECLARE home_id INTEGER;
BEGIN
  INSERT INTO households DEFAULT VALUES RETURNING id INTO home_id;
  INSERT INTO household_members(user_id, household_id, role) VALUES(account_id, home_id, 'owner');
END;
$$;

CREATE FUNCTION on_household_signup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM create_personal_household(NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER household_signup AFTER INSERT ON users
FOR EACH ROW EXECUTE FUNCTION on_household_signup();
SELECT create_personal_household(id) FROM users;
