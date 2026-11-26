'use strict';

// Decides whether a request may receive the full ZIP. The /api/download route
// (owned by PWA Frontend) calls authorizeDownload and only builds the ZIP on 200.
// Contract: 200 ok / 400 invalid_request / 402 payment_required / 410 expired / 503 not_configured.

const payment = require('./payment.js');

function deny(status, error) { return { ok: false, status, body: { error } }; }

/**
 * @param {{ session_id?: string, token?: string }} query
 * @param {{ verifyPaidSession?: Function, stripeClient?: object, env?: object }} [deps]
 */
async function authorizeDownload(query, deps = {}) {
  const sessionId = query && typeof query.session_id === 'string' ? query.session_id : '';
  if (!sessionId) return deny(400, 'invalid_request');
  if (!payment.isCheckoutSessionId(sessionId)) return deny(400, 'invalid_request');

  const verify = deps.verifyPaidSession || ((id) => payment.verifyPaidSession(id, deps));
  let paid;
  try {
    paid = await verify(sessionId);
  } catch (error) {
    // Fail closed: if payment cannot be verified, nobody gets the ZIP.
    return deny(503, error instanceof payment.PaymentNotConfiguredError ? 'not_configured' : 'verification_unavailable');
  }
  if (paid !== true) return deny(402, 'payment_required');
  return { ok: true, status: 200, grant: { via: 'checkout_session', sessionId } };
}

module.exports = { authorizeDownload };
