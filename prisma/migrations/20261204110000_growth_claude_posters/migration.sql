-- Growth posters by Claude (03-12-2026 r4): the company does not use an OpenAI key. Claude writes the
-- poster options as SVG (layout + text); the OpenAI image path stays as an option. Additive only.
ALTER TABLE growth_settings ADD COLUMN IF NOT EXISTS poster_provider TEXT NOT NULL DEFAULT 'CLAUDE';
-- NULL = the Ask Ceebuild model (assistant_settings.AI_MODEL), else claude-sonnet-5-5.
ALTER TABLE growth_settings ADD COLUMN IF NOT EXISTS poster_claude_model TEXT;
ALTER TABLE growth_settings ADD COLUMN IF NOT EXISTS poster_claude_max_tokens INTEGER NOT NULL DEFAULT 16000;
-- Price list (USD per million tokens), same as ai_price_table "claude-sonnet".
ALTER TABLE growth_settings ADD COLUMN IF NOT EXISTS poster_claude_usd_per_mtok_in NUMERIC(10, 4) NOT NULL DEFAULT 3;
ALTER TABLE growth_settings ADD COLUMN IF NOT EXISTS poster_claude_usd_per_mtok_out NUMERIC(10, 4) NOT NULL DEFAULT 15;
INSERT INTO growth_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
