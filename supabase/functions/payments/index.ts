// Cards and payouts.
//   action "setup-sheet":    returns what PaymentSheet needs to save a card (SetupIntent).
//   action "setup-confirm":  after the sheet succeeds, makes the new card the default.
//   action "connect-link":   returns a Stripe onboarding link so winnings can be paid out.
//   action "connect-refresh": re-reads payout status from Stripe.
import { adminClient, ensureCustomer, getProfile, HttpError, json, requireUser, serve, stripe } from '../_shared/core.ts';
import { placeUpcomingHolds } from '../_shared/money.ts';

serve(async (req, body) => {
  // Stripe sends people back here after onboarding (it needs an https link); we hand them to the app.
  const bounce = new URL(req.url).searchParams.get('bounce');
  if (req.method === 'GET' && bounce) {
    if (!bounce.startsWith('ldgr://') && !bounce.startsWith('exp://')) return new Response('Bad link', { status: 400 });
    return new Response(null, { status: 302, headers: { Location: bounce } });
  }

  const admin = adminClient();
  const user = await requireUser(req, admin);
  const action = String(body.action ?? '');

  if (action === 'setup-sheet') {
    const customer = await ensureCustomer(admin, user);
    const setupIntent = await stripe.setupIntents.create({
      customer,
      usage: 'off_session',
      allowed_payment_method_types: ['card'],
      metadata: { user_id: user.id },
    });
    return json({ setupIntent: setupIntent.client_secret });
  }

  if (action === 'setup-confirm') {
    const customer = await ensureCustomer(admin, user);
    const methods = await stripe.paymentMethods.list({ customer, type: 'card', limit: 10 });
    const newest = methods.data.sort((a, b) => b.created - a.created)[0];
    if (!newest) throw new HttpError(400, 'No card found. Try adding it again.');
    await stripe.customers.update(customer, { invoice_settings: { default_payment_method: newest.id } });
    await admin.from('profiles').update({ has_payment_method: true }).eq('id', user.id);
    // Retry any holds that failed for lack of a card.
    await admin.from('stakes').delete().eq('payer', user.id).eq('status', 'failed');
    await placeUpcomingHolds(admin, user.id);
    return json({ ok: true, brand: newest.card?.brand ?? null, last4: newest.card?.last4 ?? null });
  }

  if (action === 'card') {
    const profile = await getProfile(admin, user.id);
    if (!profile.stripe_customer_id || !profile.has_payment_method) return json({ card: null });
    const customer = await stripe.customers.retrieve(profile.stripe_customer_id, { expand: ['invoice_settings.default_payment_method'] });
    if ('deleted' in customer && customer.deleted) return json({ card: null });
    const pm = customer.invoice_settings?.default_payment_method;
    if (!pm || typeof pm === 'string') return json({ card: null });
    return json({ card: { brand: pm.card?.brand ?? 'card', last4: pm.card?.last4 ?? '' } });
  }

  if (action === 'connect-link') {
    const profile = await getProfile(admin, user.id);
    let accountId = profile.stripe_account_id;
    if (!accountId) {
      const account = await stripe.accounts.create(
        {
          type: 'express',
          email: user.email ?? undefined,
          capabilities: { transfers: { requested: true } },
          business_type: 'individual',
          metadata: { user_id: user.id },
        },
        { idempotencyKey: `connect-${user.id}` },
      );
      accountId = account.id;
      await admin.from('profiles').update({ stripe_account_id: accountId }).eq('id', user.id);
    }
    const returnUrl = String(body.return_url ?? '');
    if (!returnUrl.startsWith('ldgr://') && !returnUrl.startsWith('exp://')) {
      throw new HttpError(400, 'Bad return address.');
    }
    // Stripe only accepts https return links, so we bounce through this function's GET handler above.
    const bounceUrl = `${Deno.env.get('SUPABASE_URL')}/functions/v1/payments?bounce=${encodeURIComponent(returnUrl)}`;
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: 'account_onboarding',
      refresh_url: bounceUrl,
      return_url: bounceUrl,
    });
    return json({ url: link.url });
  }

  if (action === 'connect-refresh') {
    const profile = await getProfile(admin, user.id);
    if (!profile.stripe_account_id) return json({ payouts_enabled: false });
    const account = await stripe.accounts.retrieve(profile.stripe_account_id);
    const enabled = Boolean(account.payouts_enabled) && account.capabilities?.transfers === 'active';
    await admin.from('profiles').update({ payouts_enabled: enabled }).eq('id', user.id);
    if (enabled) {
      await admin.from('stakes').update({ transfer_status: 'pending' }).eq('recipient_user', user.id).eq('transfer_status', 'blocked');
    }
    return json({ payouts_enabled: enabled });
  }

  throw new HttpError(400, 'Unknown action.');
});
