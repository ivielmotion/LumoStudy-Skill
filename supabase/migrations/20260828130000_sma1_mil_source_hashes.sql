-- SMA 1 + MIL: huellas privadas para detectar copia literal sin reenviar los TXT a la IA.
ALTER TABLE sma_unit_knowledge_masters
    ADD COLUMN IF NOT EXISTS source_fragment_overlap_hashes JSONB NOT NULL DEFAULT '{}'::jsonb;
