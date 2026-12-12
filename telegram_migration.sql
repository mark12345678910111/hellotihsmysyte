-- SOPRANO CONTROL: Telegram support migration
-- Run once in Supabase SQL Editor before using Telegram moderation commands.
ALTER TABLE public.family_members ADD COLUMN IF NOT EXISTS telegram_id BIGINT;
ALTER TABLE public.moderators ADD COLUMN IF NOT EXISTS telegram_id BIGINT;
ALTER TABLE public.moderator_link_codes ADD COLUMN IF NOT EXISTS telegram_id BIGINT;
ALTER TABLE public.mutes ADD COLUMN IF NOT EXISTS telegram_id BIGINT;

CREATE UNIQUE INDEX IF NOT EXISTS family_members_telegram_id_unique
  ON public.family_members (telegram_id);
CREATE UNIQUE INDEX IF NOT EXISTS moderators_telegram_id_unique
  ON public.moderators (telegram_id);
CREATE UNIQUE INDEX IF NOT EXISTS moderator_link_codes_telegram_id_unique
  ON public.moderator_link_codes (telegram_id);
CREATE UNIQUE INDEX IF NOT EXISTS mutes_telegram_id_unique
  ON public.mutes (telegram_id);

-- Telegram usernames for displaying @username and opening public profiles.
ALTER TABLE public.family_members ADD COLUMN IF NOT EXISTS telegram_username TEXT;
ALTER TABLE public.moderators ADD COLUMN IF NOT EXISTS telegram_username TEXT;
ALTER TABLE public.moderator_link_codes ADD COLUMN IF NOT EXISTS telegram_username TEXT;
