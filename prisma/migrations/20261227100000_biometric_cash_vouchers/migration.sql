-- Puja 20-12-2026: biometric punches (validated against the manual attendance register) and factory cash vouchers.
CREATE TABLE IF NOT EXISTS biometric_punches (
  id             SERIAL PRIMARY KEY,
  device_user_id TEXT        NOT NULL,
  punched_at     TIMESTAMP   NOT NULL,
  device         TEXT,
  source         TEXT        NOT NULL DEFAULT 'UPLOAD',
  created_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS biometric_punches_uq ON biometric_punches (device_user_id, punched_at);
CREATE INDEX IF NOT EXISTS biometric_punches_day_idx ON biometric_punches (punched_at);

CREATE TABLE IF NOT EXISTS factory_cash_vouchers (
  id              SERIAL PRIMARY KEY,
  voucher_date    DATE          NOT NULL,
  paid_to         TEXT          NOT NULL,
  head            TEXT          NOT NULL,
  amount          NUMERIC(14,2) NOT NULL,
  order_id        INT,
  remark          TEXT,
  created_by_id   INT,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  voided_at       TIMESTAMPTZ,
  voided_by       TEXT,
  void_reason     TEXT
);
CREATE INDEX IF NOT EXISTS factory_cash_vouchers_date_idx ON factory_cash_vouchers (voucher_date);
