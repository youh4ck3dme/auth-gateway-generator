'use strict';
// Paid-download gate tests. Stripe is always a local mock: no network, no real keys.
const test = require('node:test');
const assert = require('node:assert/strict');
const payment = require('../api/_lib/payment.js');
const { authorizeDownload } = require('../api/_lib/download-gate.js');

const PAID_ID = 'cs_test_a1PaidSessionFAKE000001';
const UNPAID_ID = 'cs_test_a1UnpaidSessionFAKE0002';

function paidSession(overrides = {}) {
  return { id: PAID_ID, mode: 'payment', status: 'complete', payment_status: 'paid', amount_total: 4900, currency: 'eur', ...overrides };
}

function mockStripe(sessions) {
  const calls = [];
  return {
    calls,
    checkout: { sessions: { retrieve: async (id) => {
      calls.push(id);
      if (!(id in sessions)) { const e = new Error('No such checkout.session'); e.code = 'resource_missing'; e.statusCode = 404; throw e; }
      return sessions[id];
    } } },
  };
}

test('verifyPaidSession: paid 49 EUR session is accepted', async () => {
  assert.equal(await payment.verifyPaidSession(PAID_ID, { stripeClient: mockStripe({ [PAID_ID]: paidSession() }) }), true);
});

test('verifyPaidSession: unpaid, wrong amount, wrong currency, open or subscription sessions are rejected', async () => {
  const cases = [
    { payment_status: 'unpaid', status: 'open' },
    { payment_status: 'no_payment_required' },
    { amount_total: 100 },
    { amount_total: 0 },
    { currency: 'usd' },
    { status: 'expired' },
    { mode: 'subscription' },
  ];
  for (const overrides of cases) {
    const stripe = mockStripe({ [UNPAID_ID]: paidSession({ id: UNPAID_ID, ...overrides }) });
    assert.equal(await payment.verifyPaidSession(UNPAID_ID, { stripeClient: stripe }), false, JSON.stringify(overrides));
  }
});

test('verifyPaidSession: unknown session resolves false, malformed id never reaches Stripe', async () => {
  const stripe = mockStripe({});
  assert.equal(await payment.verifyPaidSession('cs_test_doesNotExistFAKE0000', { stripeClient: stripe }), false);
  for (const bad of ['', 'abc', 'pi_123', 'cs_test_../../etc', null, undefined, 42, { id: PAID_ID }]) {
    assert.equal(await payment.verifyPaidSession(bad, { stripeClient: stripe }), false);
  }
  assert.deepEqual(stripe.calls, ['cs_test_doesNotExistFAKE0000']);
});

test('verifyPaidSession: missing STRIPE_SECRET_KEY fails closed with PaymentNotConfiguredError', async () => {
  await assert.rejects(payment.verifyPaidSession(PAID_ID, { env: {} }), payment.PaymentNotConfiguredError);
});

test('verifyPaidSession: non-404 Stripe errors propagate (not silently paid)', async () => {
  const stripe = { checkout: { sessions: { retrieve: async () => { const e = new Error('rate limited'); e.statusCode = 429; throw e; } } } };
  await assert.rejects(payment.verifyPaidSession(PAID_ID, { stripeClient: stripe }), /rate limited/);
});

test('authorizeDownload: non-paying user gets 402 and no grant', async () => {
  const r = await authorizeDownload({ session_id: UNPAID_ID }, { stripeClient: mockStripe({ [UNPAID_ID]: paidSession({ id: UNPAID_ID, payment_status: 'unpaid', status: 'open' }) }) });
  assert.equal(r.ok, false); assert.equal(r.status, 402); assert.deepEqual(r.body, { error: 'payment_required' }); assert.equal(r.grant, undefined);
});

test('authorizeDownload: paying user gets 200 grant', async () => {
  const r = await authorizeDownload({ session_id: PAID_ID }, { stripeClient: mockStripe({ [PAID_ID]: paidSession() }) });
  assert.equal(r.ok, true); assert.equal(r.status, 200); assert.deepEqual(r.grant, { via: 'checkout_session', sessionId: PAID_ID });
});

test('authorizeDownload: missing or malformed session_id is 400', async () => {
  for (const q of [{}, null, { session_id: '' }, { session_id: 'nope' }, { session_id: ['cs_test_x'] }]) {
    const r = await authorizeDownload(q, { stripeClient: mockStripe({}) });
    assert.equal(r.status, 400); assert.deepEqual(r.body, { error: 'invalid_request' });
  }
});

test('authorizeDownload: no server config is 503 not_configured, Stripe outage is 503 verification_unavailable', async () => {
  const notConfigured = await authorizeDownload({ session_id: PAID_ID }, { env: {} });
  assert.equal(notConfigured.status, 503); assert.deepEqual(notConfigured.body, { error: 'not_configured' });
  const outage = await authorizeDownload({ session_id: PAID_ID }, { verifyPaidSession: async () => { throw new Error('ECONNRESET'); } });
  assert.equal(outage.status, 503); assert.deepEqual(outage.body, { error: 'verification_unavailable' });
});

test('authorizeDownload: only a strict boolean true unlocks', async () => {
  for (const truthy of ['true', 1, {}, 'paid']) {
    const r = await authorizeDownload({ session_id: PAID_ID }, { verifyPaidSession: async () => truthy });
    assert.equal(r.status, 402, String(truthy));
  }
});
