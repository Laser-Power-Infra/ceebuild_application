-- RM indent plan "Common lengths (6–7 m)" (rule 272, Puja 19-12-2026): strategy COMMON allowed.
ALTER TABLE "rm_indents" DROP CONSTRAINT IF EXISTS "rm_indents_strategy_chk";
ALTER TABLE "rm_indents" ADD CONSTRAINT "rm_indents_strategy_chk" CHECK ("strategy" IN ('MIXED', 'STANDARD', 'COMMON'));
