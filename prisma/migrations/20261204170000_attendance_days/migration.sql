-- Factory attendance and overtime (user 04-12-2026, main function 6). Additive only.
CREATE TABLE IF NOT EXISTS attendance_days (
  id           serial PRIMARY KEY,
  person_id    integer NOT NULL,
  day          date NOT NULL,
  status       text NOT NULL DEFAULT 'PRESENT', -- PRESENT | ABSENT | HALF_DAY | LEAVE
  in_time      time NULL,
  out_time     time NULL,
  ot_hours     numeric(5,2) NOT NULL DEFAULT 0,
  remark       text NULL,
  entered_by   text NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_days_person_day ON attendance_days (person_id, day);
CREATE INDEX IF NOT EXISTS attendance_days_day ON attendance_days (day);
