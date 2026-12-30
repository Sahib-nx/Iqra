-- Iqra Phase 2 AI Explainer & BYOK Metadata Schema & Row Level Security
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§7, 9.2, 9.3, 12, 14)
-- SECURITY INVARIANT: API keys are NEVER stored in Supabase (plaintext or otherwise).
--   Keys live ONLY on the user's device inside expo-secure-store.
-- NOTE: Prepared locally in Phase 2; NOT executed against a remote Supabase project yet.

-- 1. user_provider_settings (non-secret preferences only — NO api_key columns)
CREATE TABLE IF NOT EXISTS public.user_provider_settings (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  gemini_enabled boolean NOT NULL DEFAULT true,
  nvidia_enabled boolean NOT NULL DEFAULT false,
  allow_fallback_on_invalid_key boolean NOT NULL DEFAULT false,
  gemini_model text NOT NULL DEFAULT 'gemini-3.8-flash',
  nvidia_model text NOT NULL DEFAULT 'z-ai/glm-5.3-flash',
  default_language text NOT NULL DEFAULT 'en'
    CHECK (default_language IN ('en', 'ur')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. ai_conversations
CREATE TABLE IF NOT EXISTS public.ai_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_id uuid REFERENCES public.books(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  context_summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. ai_messages
CREATE TABLE IF NOT EXISTS public.ai_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.ai_conversations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL CHECK (char_length(trim(content)) > 0),
  provider text CHECK (provider IS NULL OR provider IN ('gemini', 'nvidia')),
  model text,
  task_type text NOT NULL DEFAULT 'explain_selection'
    CHECK (task_type IN ('explain_selection', 'reading_followup')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 4. saved_explanations (always private in Phase 2)
CREATE TABLE IF NOT EXISTS public.saved_explanations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  book_title text NOT NULL,
  book_edition text,
  chapter_label text,
  locator_type text NOT NULL
    CHECK (locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
  locator_value text NOT NULL,
  selected_text text NOT NULL CHECK (char_length(trim(selected_text)) > 0),
  explanation jsonb NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'ur')),
  provider text NOT NULL CHECK (provider IN ('gemini', 'nvidia')),
  model text NOT NULL,
  visibility text NOT NULL DEFAULT 'private'
    CHECK (visibility = 'private'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Updated-at triggers
DROP TRIGGER IF EXISTS user_provider_settings_updated_at ON public.user_provider_settings;
CREATE TRIGGER user_provider_settings_updated_at BEFORE UPDATE ON public.user_provider_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS ai_conversations_updated_at ON public.ai_conversations;
CREATE TRIGGER ai_conversations_updated_at BEFORE UPDATE ON public.ai_conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Indexes
CREATE INDEX IF NOT EXISTS ai_conversations_owner_book_idx
  ON public.ai_conversations(owner_id, book_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS ai_messages_conversation_created_idx
  ON public.ai_messages(conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS saved_explanations_owner_book_idx
  ON public.saved_explanations(owner_id, book_id, created_at DESC);

-- Enable Row Level Security on EVERY Phase 2 table
ALTER TABLE public.user_provider_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_explanations ENABLE ROW LEVEL SECURITY;

-- Strict owner-only RLS policies
CREATE POLICY user_provider_settings_all_own ON public.user_provider_settings
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY ai_conversations_all_own ON public.ai_conversations
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY ai_messages_all_own ON public.ai_messages
  FOR ALL USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

CREATE POLICY saved_explanations_all_own ON public.saved_explanations
  FOR ALL USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id AND visibility = 'private');
