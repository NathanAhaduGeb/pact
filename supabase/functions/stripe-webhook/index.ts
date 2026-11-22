// Stripe webhook. Subscribe to: setup_intent.succeeded, account.updated,
// payment_intent.canceled, payment_intent.payment_failed.
import Stripe from 'npm:stripe@23';
import { adminClient, json, stripe } from '../_shared/core.ts';

const cryptoProvider = Stripe.createSubtleCryptoProvider();

Deno.serve(async (req) => {
  const signature = req.headers.get('Stripe-Signature');
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  if (!signature || !secret) return json({ error: 'Missing signature' }, 400);

  const payload = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(payload, signature, secret, undefined, cryptoProvider);
  } catch (e) {
    console.error('bad signature', e);
    return json({ error: 'Bad signature' }, 400);
  }

  const admin = adminClient();
  switch (event.type) {
    case 'setup_intent.succeeded': {
      const si = event.data.object as Stripe.SetupIntent;
      const customer = typeof si.customer === 'string' ? si.customer : si.customer?.id;
      const pm = typeof si.payment_method === 'string' ? si.payment_method : si.payment_method?.id;
      if (customer && pm) {
        await stripe.customers.update(customer, { invoice_settings: { default_payment_method: pm } });
        await admin.from('profiles').update({ has_payment_method: true }).eq('stripe_customer_id', customer);
      }
      break;
    }
    case 'account.updated': {
      const account = event.data.object as Stripe.Account;
      const enabled = Boolean(account.payouts_enabled) && account.capabilities?.transfers === 'active';
      const { data } = await admin.from('profiles').update({ payouts_enabled: enabled }).eq('stripe_account_id', account.id).select('id');
      if (enabled && data?.[0]) {
        await admin.from('stakes').update({ transfer_status: 'pending' }).eq('recipient_user', data[0].id).eq('transfer_status', 'blocked');
      }
      break;
    }
    case 'payment_intent.canceled': {
      // Holds expire after about 7 days. If one lapses while still "held", record it.
      const pi = event.data.object as Stripe.PaymentIntent;
      await admin.from('stakes').update({ status: 'expired' }).eq('payment_intent_id', pi.id).eq('status', 'held');
      break;
    }
    case 'payment_intent.payment_failed': {
      const pi = event.data.object as Stripe.PaymentIntent;
      await admin
        .from('stakes')
        .update({ status: 'failed', error: pi.last_payment_error?.message ?? 'Payment failed' })
        .eq('payment_intent_id', pi.id)
        .in('status', ['pending', 'held']);
      break;
    }
  }
  return json({ received: true });
});
