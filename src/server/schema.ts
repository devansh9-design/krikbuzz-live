// Migrations, applied in order. Never edit one that has been deployed; add another. The old
// server is still running when a new one is applied, so it must work with the result.

// The tables built so far, from SPEC section 4. Columns are ordered widest first, because
// PostgreSQL would otherwise add padding to every ball. IF NOT EXISTS is for databases
// created before migrations were numbered.
const TABLES = `
CREATE TABLE IF NOT EXISTS matches (
  id          text    PRIMARY KEY CHECK (id IN ('demo', 'sandbox')),
  mode        text    NOT NULL DEFAULT 'simulation' CHECK (mode = 'simulation'),
  status      text    NOT NULL CHECK (status IN ('live', 'idle', 'completed')),
  last_seq    bigint  NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  cycle_no    integer NOT NULL DEFAULT 0 CHECK (cycle_no >= 0),
  innings     integer NOT NULL DEFAULT 1 CHECK (innings IN (1, 2)),
  over_no     integer NOT NULL DEFAULT 0 CHECK (over_no BETWEEN 0 AND 20),
  score       integer NOT NULL DEFAULT 0 CHECK (score >= 0),
  wickets     integer NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls integer NOT NULL DEFAULT 0 CHECK (legal_balls BETWEEN 0 AND 120),
  target      integer CHECK (target > 0),
  CHECK ((innings = 2) = (target IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS match_cycles (
  match_id      text        NOT NULL REFERENCES matches (id),
  cycle_no      integer     NOT NULL CHECK (cycle_no > 0),
  seed          bigint      NOT NULL,
  scenario      text        NOT NULL CHECK (scenario IN ('standard', 'extras', 'all_out', 'tie')),
  team1         text        NOT NULL,
  team2         text        NOT NULL CHECK (team2 <> team1),
  venue         text        NOT NULL,
  toss_winner   text        NOT NULL CHECK (toss_winner IN (team1, team2)),
  toss_decision text        NOT NULL CHECK (toss_decision IN ('bat', 'bowl')),
  first_seq     bigint      NOT NULL CHECK (first_seq > 0),
  result        text,
  started_at    timestamptz NOT NULL,
  ended_at      timestamptz,
  PRIMARY KEY (match_id, cycle_no),
  UNIQUE (match_id, first_seq),
  CHECK ((result IS NULL) = (ended_at IS NULL))
);

CREATE TABLE IF NOT EXISTS balls (
  seq                 bigint      NOT NULL CHECK (seq > 0),
  emitted_at          timestamptz NOT NULL,
  commentary_retry_at timestamptz,
  cycle_no            integer     NOT NULL,
  innings             smallint    NOT NULL CHECK (innings IN (1, 2)),
  over_no             smallint    NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  ball_no             smallint    NOT NULL CHECK (ball_no BETWEEN 1 AND 6),
  batter_runs         smallint    NOT NULL CHECK (batter_runs >= 0),
  extras              smallint    NOT NULL CHECK (extras >= 0),
  runs                smallint    NOT NULL,
  commentary_attempts smallint    NOT NULL DEFAULT 0 CHECK (commentary_attempts >= 0),
  legal_ball          boolean     NOT NULL,
  free_hit            boolean     NOT NULL,
  match_id            text        NOT NULL,
  striker             text        NOT NULL,
  non_striker         text        NOT NULL,
  bowler              text        NOT NULL,
  extras_type         text        CHECK (extras_type IN ('wide', 'no_ball', 'bye', 'leg_bye')),
  wicket_kind         text        CHECK (wicket_kind IN ('bowled', 'caught', 'lbw', 'run_out', 'stumped')),
  player_out          text,
  fielder             text,
  commentary          text,
  commentary_source   text        CHECK (commentary_source IN ('ai', 'fallback')),
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, cycle_no) REFERENCES match_cycles (match_id, cycle_no),
  CHECK (runs = batter_runs + extras),
  CHECK ((extras_type IS NULL) = (extras = 0)),
  CHECK (legal_ball = (extras_type IS NULL OR extras_type IN ('bye', 'leg_bye'))),
  CHECK ((wicket_kind IS NULL) = (player_out IS NULL)),
  CHECK ((commentary IS NULL) = (commentary_source IS NULL))
);

CREATE INDEX IF NOT EXISTS balls_commentary_queue ON balls (match_id, seq)
  WHERE commentary_source IS DISTINCT FROM 'ai' AND commentary_attempts < 5;
`;

// Supabase can serve tables over its own web API. With row level security on and no policy,
// that API sees no rows, so it can't reveal a seed. This server owns the tables, so it is exempt.
const BLOCK_SUPABASE_API = `
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE balls ENABLE ROW LEVEL SECURITY;
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
`;

const USERS = `
CREATE TABLE users (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text        NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text        NOT NULL,
  name          text        NOT NULL,
  role          text        NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
`;

// Scoring changes only `status` and `points`. Neither is in an index, so scoring an over inside
// the ball transaction has no index entries to write.
const PREDICTIONS = `
CREATE TABLE predictions (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid        NOT NULL REFERENCES users (id),
  match_id   text        NOT NULL,
  cycle_no   integer     NOT NULL,
  innings    smallint    NOT NULL CHECK (innings IN (1, 2)),
  over_no    smallint    NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  bucket     text        NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status     text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scored', 'void')),
  points     smallint    CHECK (points IN (0, 3, 10)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, cycle_no, innings, over_no),
  FOREIGN KEY (match_id, cycle_no) REFERENCES match_cycles (match_id, cycle_no),
  CHECK ((status = 'pending') = (points IS NULL)),
  CHECK (status <> 'void' OR points = 0)
);
CREATE INDEX predictions_over ON predictions (match_id, cycle_no, innings, over_no);
ALTER TABLE predictions ENABLE ROW LEVEL SECURITY;
`;

// Blocked messages are kept, but no endpoint returns them.
const CHAT = `
CREATE TABLE chat_messages (
  id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id     text        NOT NULL REFERENCES matches (id),
  user_id      uuid        NOT NULL REFERENCES users (id),
  text         text        NOT NULL CHECK (char_length(text) BETWEEN 1 AND 300),
  status       text        NOT NULL CHECK (status IN ('pending', 'visible', 'blocked')),
  moderated_by text        CHECK (moderated_by IN ('ai', 'local')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (moderated_by IS NULL))
);
CREATE INDEX chat_messages_history ON chat_messages (match_id, id);
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
`;

// Requests to Gemini that can't be counted from another table. "day" is the date in Pacific time,
// when Google's daily quota starts again.
const AI_USAGE = `
CREATE TABLE ai_usage (
  day      date    NOT NULL,
  feature  text    NOT NULL CHECK (feature = 'commentary'),
  part     text    NOT NULL CHECK (part IN ('retry', 'scheduled', 'watched')),
  requests integer NOT NULL CHECK (requests > 0),
  PRIMARY KEY (day, feature, part)
);
ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
`;

// "Ask the match" is counted here too. What the old server writes still fits.
const ASK_USAGE = `
ALTER TABLE ai_usage
  DROP CONSTRAINT ai_usage_feature_check,
  DROP CONSTRAINT ai_usage_part_check,
  ADD CONSTRAINT ai_usage_feature_part_check CHECK (
    (feature = 'commentary' AND part IN ('retry', 'scheduled', 'watched')) OR (feature = 'ask' AND part = 'question')
  );
`;

export const MIGRATIONS = [TABLES, BLOCK_SUPABASE_API, USERS, PREDICTIONS, CHAT, AI_USAGE, ASK_USAGE];
