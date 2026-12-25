# pact

The core loop of pact as a working app:

- sign in (Apple, Google or an email code)
- invite partners
- make commitments: one-off or repeating, shared with chosen partners, with optional money or a duel on them
- check in: kept, move (up to 4 a week) or missed
- for anything other than "Just my word", the other person confirms you really did it
- see your record: Kept screen, Ledger, People, Partner view and Activity
- circles: group partners (a "Study circle") and share with all of them at once
- push notifications: reminders before you start and at the end, plus partners' check-ins, cheers and confirmations
- badge moments: when your badge changes you see it once, and your partners are told

Real payments run through Stripe, in test mode until you switch it.

**Stack:** Expo SDK 58 (Expo Router), Supabase (Postgres, auth, edge functions, cron) and Stripe (card holds and charges).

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

A missed stake is pact's revenue: it's charged to the person's card and lands in your Stripe balance, like any other sale. The app is otherwise free, so people only pay when they break their word. Stripe does all the card handling.

1. **Hold.** When a money commitment is within 24 hours of starting, each payer's card gets a hold for the stake (a PaymentIntent with manual capture). Nothing is charged yet.
2. **Kept and confirmed.** The app requests cancellation and reports the release once Stripe confirms it. Cron retries pending cancellations every five minutes.
3. **Missed.** The hold is captured. The money is yours, minus Stripe's card fee. If Stripe doesn't answer, the stake stays held and cron asks again every five minutes. It only counts as charged once Stripe says so.
4. **Mistakes.** For 24 hours the confirmer can change the miss to kept, which refunds the charge in full. After that the charge is final. Nothing is ever paid out to anyone.

| On it | Who puts in | Kept | Missed |
|---|---|---|---|
| Just my word | nobody | — | — |
| My money | you | hold released | you're charged; pact keeps it |
| Shared pot | you and a partner (they must accept) | both released | you're both charged; pact keeps both |
| Duel | **no money** — see Duels below | — | — |

Stripe keeps a hold for about 4 days 18 hours on Visa and 7 days on other cards. So a run with money on it can only be moved to a time the hold still covers, and never more than 3 days ahead.

### Ending and leaving

- **End commitment** is at the bottom of its Edit screen.
- **Leave** a pot or duel from its page, or from Money in Settings. The owner carries on with nothing on it.
- Either way, a run that's on now or starts within 4 hours still counts, so it's no way out of a miss.
- Removing or blocking a friend, or either of you deleting your account, also takes you off each other's money and duels. The owner is told.

### Reporting and blocking

People can report, remove or block a friend from **More** on their page, or by holding a message in a chat. Reports land in the `reports` table with a copy of the message. Nothing alerts you, so look there regularly (Supabase table editor) and set `handled_at` when one is dealt with. The App Store expects you to act on them quickly.

Check-in closes one hour after the end time, even if cron is running late. Open overnight commitments stay on Today through that window.

Changing a shared pot's schedule or stake requires the partner to agree again. Approval of that exact edit counts as agreement. Otherwise the partner gets a fresh invitation, and the new terms carry no money until accepted.

A new repeating schedule starts at the next available start time. When a spring clock change skips the local start, the run shifts forward by the gap and keeps its scheduled duration.

### Duels

A duel is you against one partner, with no money. Pick how it's won:

- **Most wins** (a counter game, like eggs eaten or push-ups):
  - while it's on, you each tap a big + to count, and see each other's number live
  - when you're done you lock in your number, and the other person confirms it or fixes it
  - higher confirmed number wins, and equal numbers are a tie
  - if you counted but forgot to lock in, your number is locked in for you an hour after the end
- **Get it done:** you both do the task and confirm each other. If only one of you does it, they win. Both doing it is a draw.

Optionally put something on it: **Winner gets** (dinner, coffee, bragging rights or your own) or **Loser gets** (50 push-ups, a cold shower, the coffee bill or your own). pact records it and tells you both who won, but it can't enforce it.

### Circles

A circle is a named group made from your partners, like "Study circle" or "Gym crew".
- Whoever starts it adds people from their own partners. Anyone can leave.
- Share a commitment with a circle and everyone in it sees it and hears when you keep or miss it, including people who join later.
- People in a circle see each other's names and badges, even if they aren't partners. They can cheer each other on.
- Leaving a circle (or being taken out) stops your commitments being shared with it.

### Notifications

Every Activity item is also sent as a push notification, except "committed to …", which stays in the feed. On top of that:
- **Starts soon:** about 10 minutes before a commitment starts.
- **Time's up:** at the end time, if you haven't checked in. It tells you the check-in closes an hour later.

The app asks for permission right after your first commitment, and there's a switch in Account. Tapping a notification opens the right screen (a check-in, a confirmation, a circle).

### Badges

Your badge is stored, not worked out on the fly, so it only changes with a moment people are told about:
- It's re-checked every time one of your results is settled or corrected, and once an hour for results sliding out of the 30-day window.
- When it changes, you see a badge screen the next time you open the app (with confetti going up, quietly going down), and your partners get "moved up to Solid" or "dropped to Steady" in Activity.

---

## Setup

You need:
- Node 20 or later
- the [Supabase CLI](https://supabase.com/docs/guides/cli)
- a Supabase project
- a Stripe account in test mode
- Xcode, or an Expo account for cloud builds

### 1. Database

```bash
supabase link --project-ref YOUR-PROJECT
supabase db push            # applies supabase/migrations
```

### 2. Sign-in providers (Supabase dashboard → Authentication)

- **Email:** turn on email OTP. Edit the "Magic Link" template so it includes `{{ .Token }}`, because the app asks for the 6-digit code.
- **Apple:** add `com.nathangeb.pact` as a client ID. Change it if you change `ios.bundleIdentifier` in `app.json`.
- **Google:** add a web OAuth client.
- **Redirect URLs:** add `pact://**` (and `exp://**` while developing).

### 3. Edge functions

```bash
cp supabase/functions/.env.example supabase/functions/.env   # fill it in
supabase secrets set --env-file supabase/functions/.env
supabase functions deploy payments stakes check-in confirm cron push stripe-webhook delete-account edit-commitment
```

`supabase/config.toml` turns off the platform JWT check for `cron`, `push` and `stripe-webhook`, because Stripe and the database call them without a user session. Each one checks its own secret instead.

### 4. Stripe

1. **Webhook:** point it at `https://YOUR-PROJECT.supabase.co/functions/v1/stripe-webhook`. Subscribe to `setup_intent.succeeded`, `payment_intent.canceled` and `payment_intent.payment_failed`. Put the signing secret in `STRIPE_WEBHOOK_SECRET`.
2. **Statement name:** in Stripe's public details, set the statement descriptor to something people will recognise, like `PACT`. Charges add `STAKE` after it.

There's no Connect and no payouts to set up. Missed stakes stay in your Stripe balance and pay out to your bank on Stripe's normal schedule.

### 5. Scheduler

Open `supabase/cron.sql` and fill in your project ref and `CRON_SECRET`. Then run it once in the SQL editor. It stores both in Vault and calls the `cron` function every 5 minutes. That function:
- creates today's and tomorrow's occurrences
- places holds
- closes overdue commitments, and counts unanswered confirmations as kept
- sends reminders
- once an hour, re-checks everyone's badge

The same two Vault secrets let the database call the `push` function whenever an Activity row is added. Until you run `cron.sql`, nothing is pushed, but everything else works.

### 6. Push notifications

Push needs an installed build, not Expo Go.

```bash
npx eas-cli@latest init         # links an EAS project and writes extra.eas.projectId into app.json
```

- **iOS:** the first `eas build` offers to create the push key for you. Say yes.
- **Android:** add a Firebase project's FCM V1 service account key with `npx eas-cli@latest credentials`.
- **Optional:** if you turn on enhanced push security in your Expo account, set `EXPO_ACCESS_TOKEN` in the function secrets.

### 7. Invite links that work without the app

Until this is set up, invite links start with `pact://` and only work for people who already have the app.

1. Fill in `site/`:
   - the store links in `site/i/index.html`
   - your Apple Team ID in `site/.well-known/apple-app-site-association`
   - your signing key's SHA256 fingerprint in `site/.well-known/assetlinks.json` (`npx eas-cli@latest credentials -p android` shows it)
2. Put the folder on any static host with https. It must show that page at `/i?c=CODE`, and serve both `.well-known` files as `application/json` without a redirect.
3. Set `EXPO_PUBLIC_INVITE_URL` to its address, in `.env.local` and in your EAS environment. `app.config.js` uses it to link the site to the app, so this needs a new build, not just an update.

Someone without the app installs it from that page, then goes back and taps "Open in pact".

### 8. The app

```bash
cp .env.example .env.local      # Supabase URL + publishable key, Stripe publishable key
npm install
npx expo run:ios                # a development build (Stripe and Apple sign-in need one)
```

To build without a Mac, use `npx eas-cli@latest build --profile development --platform ios`.

**Test cards:**
- `4242 4242 4242 4242` works.
- `4000 0025 0000 3155` needs bank approval. Off-session holds on it fail, and the app tells you.
- Use any future expiry and any CVC.

---

## Schedule and settlement checks

Run the SQL checks on a migrated local Supabase database. They create temporary test accounts inside a transaction and roll back. The Stripe tests use mocks and require Node 22.18 or later.

```bash
psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/schedule_and_settlement.sql
psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/end_leave_block.sql
node --test supabase/tests/*.test.mjs
```

When updating an existing installation, apply the migrations before deploying the functions and updating the app. Older clients must update to respond to shared pot invites because each response needs the version of the terms shown.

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
  i.tsx                  Where a web invite link lands in the app
  circle/new.tsx         Start a circle
  circle/[id].tsx        A circle: today's shared commitments, people, add, rename, leave
  badge.tsx              The badge-change moment
  account.tsx            Name, card, notifications, sign out, delete account
src/components/          UI pieces matching the designs (dock, cards, marks, confetti, sheets)
src/lib/                 theme tokens, Supabase client, data calls, formatting, push
supabase/migrations/     schema, row-level security, scheduling, read models, circles, badges
site/                    The page behind web invite links
supabase/functions/      Stripe, confirmation, settlement, push and reminders
assets/                  app icon, splash, Android adaptive icon layers, notification icon
```

The design tokens live in `src/lib/theme.ts`:
- paper `#FAF8F4`, ink `#111111`
- the tier word scale
- the olive accent `#7D7246`, used only on live states

---

## What's not in this build

- The night puzzle.

---

## Decisions I made that you should check

1. **Unanswered confirmations:** if the confirmer doesn't answer within 24 hours, the check-in counts as kept. The other choice is to count it as missed. That's stricter on lying, but it punishes you when your partner is just slow. It's one line in `autoConfirm` in `supabase/functions/_shared/money.ts`.
2. **Both miss a duel:** nobody wins. If it's "Loser gets", you both get it.
3. **Duel conflict of interest:** in a duel, the person confirming you also wins if they say no (or lowball your count). For now that's left to trust between partners. A later fix could be a third person, or a photo or video as proof.
4. **Duel options:** the suggested units and prizes live in `DUEL_UNITS`, `WINNER_GETS` and `LOSER_GETS` in `src/lib/format.ts`.
5. **Card fees:** Stripe's fee comes out of what you keep. If a miss is corrected and refunded, Stripe doesn't give its fee back, so you lose that fee on every refund.
   - **Deleting an account** is blocked for 24 hours after a charge, so a refund can't be lost with the account.
6. **Auto-miss:** happens one hour after the end time.
7. **Moves:**
   - up to 4 per week, measured Monday to Sunday in your time zone
   - only before the end time, and only to a time within the next 3 days (sooner if the card hold runs out first)
   - duels can't be moved
8. **Declining a pot or duel:** the commitment keeps running with nothing on it.
9. **Tiers:**
   - based on the last 30 days
   - Flaky below 70%, Steady from 70%, Solid from 85%, Ironclad from 93%
   - everyone starts Steady and stays there until they have 5 results in the window, so one early keep doesn't make you Ironclad
   - a claim waiting for confirmation doesn't count yet
10. **Circles:**
    - only the person who started a circle adds people, and only from their own partners
    - people are added without having to accept. They're told, and they can leave in one tap. The stricter choice is an accept step, like partner invites
    - circle-mates who aren't partners see each other's names, badges and what's shared with the circle, and can cheer each other, but can't see each other's partner page
    - up to 30 people per circle and 20 circles per person
11. **Notifications:** "committed to …" isn't pushed, because a busy circle would make that noisy. The starts-soon reminder comes about 10 minutes early (the scheduler runs every 5 minutes).

## Before real money

This is test-mode code. Before switching to live keys:

- **Terms and a refund policy.** People must agree, before adding a card, that a missed stake is charged and kept by pact, and how the 24-hour correction works. Neither the terms nor the agreement step exists yet. The App Store also needs a privacy policy link.
- **Describe the business accurately to Stripe.** For example: "habit app; users choose a stake and are charged it if they miss a commitment they set". Card holds and captures on your own account are ordinary Stripe use, with no Connect.
- **Chargebacks are yours now.** If someone disputes a charge with their bank, you answer it, and Stripe charges a dispute fee. The confirmation trail (who confirmed what, and when) is your evidence, so don't delete it.
- **Taxes.** Missed stakes are your income.
- **App Review.** Nothing goes to a charity any more, so the donation rule doesn't apply. In the review notes, explain that the card is only charged as a penalty for missing a real-world commitment, and that paying doesn't unlock anything in the app.
- **Legal advice.** Get a short legal check on the money side. Keeping the stake (as Beeminder and Forfeit do) is a much simpler question than routing money to charities.
