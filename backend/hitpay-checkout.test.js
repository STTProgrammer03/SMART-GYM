import assert from 'node:assert/strict';
import test from 'node:test';
import { MemberService } from './member-service.js';

const membershipRequest = { id: 'request-1', kind: 'REGISTER', planName: 'Plan', priceCents: 36000, amountCents: 42000 };
const payment = { paymentMethod: 'HITPAY', paymentStatus: 'PENDING', invoiceNo: 'invoice-1', amountCents: 42000, terminalResponse: { paymentRequestId: 'provider-1', checkoutUrl: 'https://sandbox.hit-pay.com/pay/1' } };

function fixture(providerStatus, identityId = membershipRequest.id) {
  const writes = [];
  const service = new MemberService({
    workspace: 'gym',
    paymentRequest: async () => membershipRequest,
    paymentTransactionByRequest: async () => payment,
    updatePaymentTransaction: async (entry) => { writes.push(entry); return true; }
  }, 'unused', {
    hitPayClient: { getPaymentRequest: async () => ({ status: providerStatus, amount: '420.00', currency: 'MYR', reference_number: payment.invoiceNo }) }
  });
  service.identity = async () => ({ requestId: identityId });
  return { service, writes };
}

function call(service, action) {
  const form = new FormData();
  form.set('action', action);
  form.set('requestId', membershipRequest.id);
  form.set('paymentMethod', 'HITPAY');
  return service.post(form, 'session-token', '127.0.0.1');
}

test('checkout uses the workspace quote and resumes its existing checkout URL', async () => {
  const { service, writes } = fixture('pending');
  const summary = await call(service, 'payment-summary');
  assert.equal(summary.amountCents, 42000);
  assert.equal(summary.registrationFeeCents, 6000);
  assert.equal((await call(service, 'pay-membership')).checkoutUrl, payment.terminalResponse.checkoutUrl);
  assert.equal(writes.length, 0);
});

test('pending HitPay never records payment success', async () => {
  const { service, writes } = fixture('pending');
  const result = await call(service, 'check-payment-status');
  assert.equal(result.success, false);
  assert.equal(result.paymentStatus, 'PENDING');
  assert.equal(writes.length, 0);
});

test('verified completion records payment once for this check', async () => {
  const { service, writes } = fixture('completed');
  const result = await call(service, 'check-payment-status');
  assert.equal(result.paymentStatus, 'PAID');
  assert.equal(writes[0].paymentStatus, 'PAID');
});

test('another member cannot open this checkout', async () => {
  const { service } = fixture('completed', 'another-request');
  await assert.rejects(call(service, 'payment-summary'), { status: 403 });
});

test('renewal-only session can read its paid checkout receipt without exposing account data', async () => {
  const service = new MemberService({
    workspace: 'gym',
    session: async () => ({ staffId: null, renewalStaffId: 'member-1', requestId: 'request-1' }),
    staff: async id => ({ id }),
    paymentTransactionsForMember: async (...args) => {
      assert.deepEqual(args, ['member-1', null, 'request-1']);
      return [{
        requestId: 'request-1',
        paymentStatus: 'PAID',
        customerName: 'Private member name',
        receiptSnapshot: JSON.stringify({ customerName: 'Private member name', items: [] }),
      }];
    },
  }, 'unused', { renewalLookup: true });
  const token = 'renew_' + 'a'.repeat(64);
  const result = await service.get('renewal-receipt', token, 'request-1');
  assert.equal(result.payments[0].paymentStatus, 'PAID');
  assert.equal(result.payments[0].customerName, undefined);
  assert.deepEqual(JSON.parse(result.payments[0].receiptSnapshot), { items: [] });
  await assert.rejects(service.get('renewal-receipt', token, 'old-request'), { status: 403 });
  await assert.rejects(service.get('payments', token), { status: 403 });
  await assert.rejects(service.get('me', token), { status: 403 });
});

test('counter checkout reserves a reference without starting a terminal charge', async () => {
  let reserved;
  const { service } = fixture('pending');
  service.counterPayments = true;
  service.repo.paymentTransactionByRequest = async () => null;
  service.repo.createPaymentTransaction = async entry => {
    reserved = entry;
    return { amountCents: 42000 };
  };
  service.sendSaleToTerminal = async () => { assert.fail('Customer checkout cannot dispatch a terminal charge.'); };
  const result = await call(service, 'queue-counter-payment');
  assert.equal(result.paymentStatus, 'PENDING');
  assert.equal(result.invoice, reserved.invoiceNo);
  assert.equal(reserved.paymentMethod, 'NEXGO_N86');
  const direct = new FormData();
  direct.set('action', 'pay-membership');
  direct.set('requestId', membershipRequest.id);
  direct.set('paymentMethod', 'NEXGO_N86');
  await assert.rejects(service.post(direct, 'session-token', '127.0.0.1'), { status: 503 });
});
