// Payment methods for holds: a card, Apple Pay (a card in Wallet) or Link.
//   action "setup-sheet":    returns what PaymentSheet needs to save one (a SetupIntent).
//   action "setup-confirm":  after the sheet succeeds, makes the new one the default (body.setup_intent_id).
//   action "card":           a label for the saved one: "VISA ending 4242", "Apple Pay · VISA ending 4242", "Link".
import { adminClient, ensureCustomer, getProfile, HttpError, json, requireUser, serve, stripe } from '../_shared/core.ts';
import { placeUpcomingHolds } from '../_shared/money.ts';

serve(async (req, body) => {
  const admin = adminClient();
  const user = await requireUser(req, admin);
  const action = String(body.action ?? '');

  if (action === 'setup-sheet') {
    const customer = await ensureCustomer(admin, user);
    const setupIntent = await stripe.setupIntents.create({
      customer,
      usage: 'off_session',
      // card covers Apple Pay too; both can be held and charged later without the person present.
      allowed_payment_method_types: ['card', 'link'],
      metadata: { user_id: user.id },
    });
    return json({ setupIntent: setupIntent.client_secret });
  }

  if (action === 'setup-confirm') {
    const customer = await ensureCustomer(admin, user);
    // The method the sheet just saved. (Listing only cards missed Link; the newest of any type is the fallback.)
    let pmId: string | null = null;
    const siId = typeof body.setup_intent_id === 'string' ? body.setup_intent_id : '';
    if (siId) {
      const si = await stripe.setupIntents.retrieve(siId);
      if (si.customer !== customer || si.status !== 'succeeded') throw new HttpError(400, 'That didn’t save. Try adding it again.');
      pmId = typeof si.payment_method === 'string' ? si.payment_method : si.payment_method?.id ?? null;
    } else {
      const methods = await stripe.customers.listPaymentMethods(customer, { limit: 10 });
      pmId = methods.data.sort((a, b) => b.created - a.created)[0]?.id ?? null;
    }
    if (!pmId) throw new HttpError(400, 'Nothing was saved. Try adding it again.');
    await stripe.customers.update(customer, { invoice_settings: { default_payment_method: pmId } });
    await admin.from('profiles').update({ has_payment_method: true }).eq('id', user.id);
    // Retry any holds that failed for lack of a card.
    await admin.from('stakes').delete().eq('payer', user.id).eq('status', 'failed');
    await placeUpcomingHolds(admin, user.id);
    return json({ ok: true });
  }

  if (action === 'card') {
    const profile = await getProfile(admin, user.id);
    if (!profile.stripe_customer_id || !profile.has_payment_method) return json({ card: null });
    const customer = await stripe.customers.retrieve(profile.stripe_customer_id, { expand: ['invoice_settings.default_payment_method'] });
    if ('deleted' in customer && customer.deleted) return json({ card: null });
    const pm = customer.invoice_settings?.default_payment_method;
    if (!pm || typeof pm === 'string') return json({ card: null });
    const card = pm.card ? `${(pm.card.brand ?? 'card').toUpperCase()} ending ${pm.card.last4}` : null;
    const label = pm.type === 'link' ? `Link${pm.link?.email ? ` (${pm.link.email})` : ''}`
      : pm.card?.wallet?.type === 'apple_pay' ? `Apple Pay · ${card}`
      : card ?? 'Saved';
    return json({ card: { label } });
  }

  throw new HttpError(400, 'Unknown action.');
});
