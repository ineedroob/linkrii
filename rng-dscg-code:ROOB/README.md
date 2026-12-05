# ROOB RNG

The page uses the Supabase project at `cxkgfcwnqrojrarerxgd`.

## Supabase setup

- `roll` and `unlock-auto-spin` are deployed Edge Functions. Their source is in `supabase/functions`.
- The `roob_rng_auto_spin_unlocks` table and its read-own-row RLS policy are applied.
- The Nitro gift URL remains in Supabase secret `DISCORD_NITRO_BASIC_GIFT_URL`; never add gift URLs or service keys to GitHub Pages.
- Authentication uses Supabase email/password accounts. The roll function rejects requests without a verified email.
- Before public users can register, configure hosted Supabase Auth to send a six-digit OTP: set the Confirm signup email template to include `{{ .Token }}`, enable Confirm email, and configure custom SMTP for delivery to arbitrary recipients. Supabase's built-in mail sender is restricted. See [email templates](https://supabase.com/docs/guides/auth/auth-email-templates) and [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp).
- Set the Auth Site URL to `https://linkrii.site` and allow the callback URL `https://linkrii.site/rng-dscg-code%3AROOB/`.

## Work.ink checkpoint

Auto-spin sends locked users through Work.ink. The `unlock-auto-spin` function validates the returned token, accepts only Work.ink link ID `5085804`, consumes each token once, and stores the unlock for that verified account.

## Odds and inventory

Roll outcomes are selected server-side. The browser inventory is stored locally for the signed-in account on that device and can be filtered or deleted.
