# ledger (ldgr)

The core loop of ledger as a working app:

- sign in (Apple, Google or an email code)
- invite partners
- make commitments: one-off or repeating, shared with chosen partners, with optional money or a duel on them
- check in: kept, move (up to 4 a week) or missed
- for anything other than "Just my word", the other person confirms you really did it
- see your record: Kept screen, Ledger, People, Partner view and Activity

Real payments run through Stripe, in test mode until you switch it.

**Stack:** Expo SDK 58 (Expo Router), Supabase (Postgres, auth, edge functions, cron) and Stripe (card holds plus Connect for payouts).

---

## How it works

### Someone else confirms

For every option except "Just my word", saying "I kept it" isn't enough. It becomes a claim, and the other person confirms it:

| On it | Who confirms |
|---|---|
| My money | the partner you pick when you commit |
| Shared pot | the partner in the pot |
| Duel | each of you confirms the other |

- **Yes:** it counts as kept.
- **No:** it counts as missed.
- **No answer within 24 hours:** it counts as kept, and they're told.
- **Missing** needs no confirmation.
- **Corrections:** only the confirmer can change a missed result back to kept, within 24 hours. Any money charged for it is then refunded. The person who checked in can't refund themselves, so there's no way to lie your way out of a miss.

### How the money works

ledger never holds or keeps money. Stripe does all of it.

1. **Hold.** When a money commitment is within 24 hours of starting, each payer's card gets a hold for the stake (a PaymentIntent with manual capture). Nothing is charged yet.
2. **Kept and confirmed.** The hold is cancelled. Nothing was charged, so there's nothing to refund.
3. **Missed.** The hold is captured. The money waits 24 hours, which is the window for the confirmer to correct a mistake.
4. **Payout.** After that it's transferred to the cause's Stripe account (`CAUSE_STRIPE_ACCOUNT_ID`). Stripe's card fee comes out of the transferred amount, so ledger makes nothing.

| On it | Who puts in | Kept | Missed |
|---|---|---|---|
| Just my word | nobody | — | — |
| My money | you | hold released | yours goes to the cause |
| Shared pot | you and a partner (they must accept) | both released | both go to the cause |
| Duel | **no money** — you both do it, and you pick a punishment together | no punishment | whoever missed does the punishment; if both miss, both do it |

Anything still open an hour after it ends is marked missed automatically.

---

## Setup

You need:
- Node 20 or later
- the [Supabase CLI](https://supabase.com/docs/guides/cli)
- a Supabase project
- a Stripe account in test mode, with [Connect](https://dashboard.stripe.com/connect) turned on
- Xcode, or an Expo account for cloud builds

### 1. Database

```bash
supabase link --project-ref YOUR-PROJECT
supabase db push            # applies supabase/migrations
```

### 2. Sign-in providers (Supabase dashboard → Authentication)

- **Email:** turn on email OTP. Edit the "Magic Link" template so it includes `{{ .Token }}`, because the app asks for the 6-digit code.
- **Apple:** add `com.ldgr.app` as a client ID. Change it if you change `ios.bundleIdentifier` in `app.json`.
- **Google:** add a web OAuth client.
- **Redirect URLs:** add `ldgr://**` (and `exp://**` while developing).

### 3. Edge functions

```bash
cp supabase/functions/.env.example supabase/functions/.env   # fill it in
supabase secrets set --env-file supabase/functions/.env
supabase functions deploy payments stakes check-in cron stripe-webhook delete-account
```

`supabase/config.toml` turns off the platform JWT check for `payments`, `cron` and `stripe-webhook`. Each one checks its own token or secret instead. Stripe's onboarding sends people back through `payments` without a session.

### 4. Stripe

1. **Webhook:** point it at `https://YOUR-PROJECT.supabase.co/functions/v1/stripe-webhook`. Subscribe to `setup_intent.succeeded`, `account.updated`, `payment_intent.canceled` and `payment_intent.payment_failed`, and include events from connected accounts. Put the signing secret in `STRIPE_WEBHOOK_SECRET`.
2. **The cause:** create a connected account for the cause in the Connect dashboard, and put its ID in `CAUSE_STRIPE_ACCOUNT_ID`. Until you do, cause payouts wait with the status "blocked".

Duels carry no money, so nobody needs to set up payouts. The payouts code for winners is still in `payments` in case you ever want it back.

### 5. Scheduler

Open `supabase/cron.sql` and fill in your project ref and `CRON_SECRET`. Then run it once in the SQL editor. It calls the `cron` function every 15 minutes. That function:
- creates today's and tomorrow's occurrences
- places holds
- closes overdue commitments
- pays out after the mistake window

### 6. The app

```bash
cp .env.example .env.local      # Supabase URL + publishable key, Stripe publishable key, cause name
npm install
npx expo run:ios                # a development build (Stripe and Apple sign-in need one)
```

To build without a Mac, use `npx eas-cli@latest build --profile development --platform ios`.

**Test cards:**
- `4242 4242 4242 4242` works.
- `4000 0025 0000 3155` needs bank approval. Off-session holds on it fail, and the app tells you.
- Use any future expiry and any CVC.

---

## Where things are

```
src/app/                 screens (Expo Router)
  (tabs)/index.tsx       Home / Today
  (tabs)/people.tsx      People
  (tabs)/ledger.tsx      Ledger
  commitment/new.tsx     New commitment
  commitment/[id].tsx    Check in (kept, move, missed), and confirming someone else's check-in
  kept/[id].tsx          Kept
  partner/[id].tsx       Partner view
  activity.tsx           Activity
  stake/[id].tsx         Accept or decline a pot or duel
  confirm/[id].tsx       Confirm (or not) a partner's "I kept it"
  invite/                Invite link, accepting an invite
  account.tsx            Name, card, payouts, sign out, delete account
src/components/          UI pieces matching the designs (dock, cards, marks, confetti, sheets)
src/lib/                 theme tokens, Supabase client, data calls, formatting
supabase/migrations/     schema, row-level security, scheduling, read models
supabase/functions/      Stripe, confirmation and settlement logic
```

The design tokens live in `src/lib/theme.ts`:
- paper `#FAF8F4`, ink `#111111`
- the tier word scale
- the olive accent `#7D7246`, used only on live states

---

## What's not in this build

- Circles (group partners like "Study circle"). Only one-to-one partners for now.
- Push notifications. Everything shows up in Activity instead.
- The night puzzle.
- Badge-change moments and the 5th-move greyed-out state, beyond the "No moves left" button.
- A real app icon and splash. These are still Expo's defaults in `assets/`.

---

## Decisions I made that you should check

1. **Unanswered confirmations:** if the confirmer doesn't answer within 24 hours, the check-in counts as kept. The other choice is to count it as missed. That's stricter on lying, but it punishes you when your partner is just slow. It's one line in `autoConfirm` in `supabase/functions/_shared/money.ts`.
2. **Both miss a duel:** both do the punishment.
3. **Duel conflict of interest:** in a duel, the person confirming you also wins if they say no. For now that's left to trust between partners. A later fix could be a third person, or a photo as proof.
4. **Punishments:**
   - the options are Buys coffee, 50 push-ups (on video), Cold shower, or Write your own
   - ledger records who owes it but can't enforce it
   - they live in `PUNISHMENTS` in `src/lib/format.ts`
5. **Card fees:** they come out of the payout to the cause.
6. **Auto-miss:** happens one hour after the end time.
7. **Moves:**
   - up to 4 per week, measured Monday to Sunday in your time zone
   - only before the end time, and only to a time within the next 3 days
   - duels can't be moved
8. **Declining a pot or duel:** the commitment keeps running with nothing on it.
9. **Tiers:**
   - based on the last 30 days
   - Flaky below 70%, Steady from 70%, Solid from 85%, Ironclad from 93%
   - with no history yet, you start as Steady
   - a claim waiting for confirmation doesn't count yet

## Before real money

This is test-mode code. Before switching to live keys:

- **Your setup.** Confirm with Stripe that the setup (card holds captured and sent to a charity's connected account) is approved for your account.
- **Legal advice.** Get a short legal check on the money side.

With money no longer moving between users, it's much lower risk than the old duel.
