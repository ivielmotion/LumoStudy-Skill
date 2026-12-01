ALTER TABLE sma_exam_interactions
  ADD COLUMN IF NOT EXISTS correct_choice_id VARCHAR(8);
