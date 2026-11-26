'use strict';

// Server-only payment verification for the paid ZIP download.
// Never import this file from browser code: it reads server env (STRIPE_SECRET_KEY).

const PRICE_AMOUNT_MINOR = 4900; // 49.00 EUR in cents
const PRICE_CURRENCY = 'eur';
const CHECKOUT_SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{8,250}$/;

class PaymentNotConfiguredError extends Error {
  constructor(message) { super(message); this.name = 'PaymentNotConfiguredError'; }
}

function isCheckoutSessionId(value) {
  return typeof value === 'string' && CHECKOUT_SESSION_ID.test(value);
}

// The Stripe SDK is loaded lazily so tests and the static app never need it,
// and a deployment without the dependency or the key fails closed.
function createStripeClient(env) {
  const secretKey = env.STRIPE_SECRET_KEY;
  if (!secretKey) throw new PaymentNotConfiguredError('STRIPE_SECRET_KEY is not set');
  let Stripe;
  try { Stripe = require('stripe'); } catch { throw new PaymentNotConfiguredError('stripe package is not installed'); }
  return new Stripe(secretKey);
}

function isPaidFor49Eur(session) {
  return Boolean(session)
    && session.mode === 'payment'
    && session.status === 'complete'
    && session.payment_status === 'paid'
    && session.amount_total === PRICE_AMOUNT_MINOR
    && typeof session.currency === 'string'
    && session.currency.toLowerCase() === PRICE_CURRENCY;
}

/**
 * Resolves true only for a completed, paid 49 EUR Checkout Session.
 * Rejects with PaymentNotConfiguredError when the server cannot verify (fail closed).
 * Unknown or foreign session ids resolve false; other Stripe errors propagate.
 * @param {string} sessionId
 * @param {{ stripeClient?: object, env?: Record<string, string|undefined> }} [deps]
 */
async function verifyPaidSession(sessionId, deps = {}) {
  if (!isCheckoutSessionId(sessionId)) return false;
  const stripe = deps.stripeClient || createStripeClient(deps.env || process.env);
  let session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (error) {
    if (error && (error.code === 'resource_missing' || error.statusCode === 404)) return false;
    throw error;
  }
  return isPaidFor49Eur(session);
}

module.exports = {
  PRICE_AMOUNT_MINOR,
  PRICE_CURRENCY,
  PaymentNotConfiguredError,
  isCheckoutSessionId,
  isPaidFor49Eur,
  verifyPaidSession,
};
