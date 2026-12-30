-- Iqra Phase 3 Voice Transcripts Metadata Schema & Row Level Security
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§3.3, 8, 9.3, 14)
-- PRIVACY INVARIANT: Raw audio recordings and API keys are NEVER stored in Supabase.
--   Temporary device recordings are deleted after transcription or cancellation.
-- NOTE: Prepared locally in Phase 3; NOT executed against a remote Supabase project yet.

CREATE TABLE IF NOT EXISTS public.voice_transcripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_id uuid REFERENCES public.books(id) ON DELETE CASCADE,
  locator_type text CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text,
  spoken_language text NOT NULL CHECK (spoken_language IN ('ur', 'en', 'auto')),
  output_script text NOT NULL CHECK (output_script IN ('urdu_script', 'roman_urdu')),
  raw_transcript text NOT NULL CHECK (char_length(trim(raw_transcript)) > 0),
  edited_transcript text,
  punctuated_transcript text,
  translated_text text,
  translation_direction text CHECK (translation_direction IS NULL OR translation_direction IN ('ur_to_en', 'en_to_ur')),
  asr_provider text NOT NULL CHECK (asr_provider IN ('gemini')),
  asr_model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS voice_transcripts_updated_at ON public.voice_transcripts;
CREATE TRIGGER voice_transcripts_updated_at BEFORE UPDATE ON public.voice_transcripts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS voice_transcripts_owner_created_idx
  ON public.voice_transcripts(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS voice_transcripts_book_idx
  ON public.voice_transcripts(owner_id, book_id, created_at DESC);

ALTER TABLE public.voice_transcripts ENABLE ROW LEVEL SECURITY;

CREATE POLICY voice_transcripts_all_own ON public.voice_transcripts
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);
