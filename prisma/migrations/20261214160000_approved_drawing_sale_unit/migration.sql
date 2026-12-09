-- Per-piece sale items in the Approved Drawing Library (Puja 09-12-2026): stay set, earthing coil, GI pipe earthing are
-- sold per SET / NOS – indent and offer in nos / sets, never bars / kg. NULL = normal (kg / structure) item. Additive.
ALTER TABLE approved_drawings ADD COLUMN IF NOT EXISTS sale_unit TEXT;
