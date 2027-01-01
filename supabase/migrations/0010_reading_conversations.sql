-- Iqra Migration 0010: Persistent Reading Conversations (Owner-Only RLS)
-- Source: Iqra_Product_and_Engineering_Specification_v1.docx (§§3.2, 4, 12, 13)
-- SECURITY INVARIANTS:
--   1. Only persistent OCR reading conversations sync here — temporary selection
--      explanations are never automatically persisted.
--   2. Full-page OCR text is NOT duplicated in every message (only short `source_excerpt`).
--   3. Strictly owner-only RLS: no room member or other user can read or mutate chats.

CREATE TABLE IF NOT EXISTS public.reading_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  book_id text,
  mode text NOT NULL DEFAULT 'ocr_persistent'
    CHECK (mode IN ('ocr_persistent')),
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  context_summary text NOT NULL DEFAULT '',
  last_page_label text,
  last_locator_value text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.reading_conversation_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.reading_conversations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  provider text CHECK (provider IS NULL OR provider IN ('gemini', 'nvidia')),
  model text,
  task_type text NOT NULL DEFAULT 'reading_followup',
  page_label text,
  locator_value text,
  source_excerpt text CHECK (source_excerpt IS NULL OR char_length(source_excerpt) <= 300),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reading_conversations_owner_book_idx
  ON public.reading_conversations(owner_id, book_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS reading_conversation_messages_conv_idx
  ON public.reading_conversation_messages(conversation_id, created_at ASC);

DROP TRIGGER IF EXISTS reading_conversations_updated_at ON public.reading_conversations;
CREATE TRIGGER reading_conversations_updated_at BEFORE UPDATE ON public.reading_conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.reading_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reading_conversation_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS reading_conversations_owner_all ON public.reading_conversations;
CREATE POLICY reading_conversations_owner_all ON public.reading_conversations
  FOR ALL USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS reading_conversation_messages_owner_all ON public.reading_conversation_messages;
CREATE POLICY reading_conversation_messages_owner_all ON public.reading_conversation_messages
  FOR ALL USING (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.reading_conversations c
      WHERE c.id = conversation_id AND c.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.reading_conversations c
      WHERE c.id = conversation_id AND c.owner_id = auth.uid()
    )
  );
