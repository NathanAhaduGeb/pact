// Stripe webhook. Subscribe to: setup_intent.succeeded, payment_intent.canceled,
// payment_intent.payment_failed.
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
    case 'payment_intent.canceled': {
      // Holds expire after 4 to 7 days, depending on the card. If one lapses while still "held", record it.
      const pi = event.data.object as Stripe.PaymentIntent;
      const { data: released, error } = await admin.rpc('finish_hold_release', { p_intent: pi.id });
      if (error) throw error;
      if (!released) {
        const { error: expireError } = await admin.from('stakes').update({ status: 'expired' })
          .eq('payment_intent_id', pi.id).eq('status', 'held');
        if (expireError) throw expireError;
      }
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
