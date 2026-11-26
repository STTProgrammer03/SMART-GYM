function createResendClient(env, fetchImpl = fetch) {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.RESEND_FROM_EMAIL?.trim();
  if (!apiKey || !from) throw new Error('RESEND_API_KEY and RESEND_FROM_EMAIL are required for email delivery.');
  return async ({ to, subject, text, html, template, idempotencyKey }) => {
    let response;
    try {
      response = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
        body: JSON.stringify({ from: `${env.RESEND_FROM_NAME?.trim() || 'SMART GYM'} <${from}>`, to: [to], ...(template ? { template } : { subject, text, html }) }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (error) {
      error.emailDeliveryUncertain = true;
      throw error;
    }
    if (!response.ok) {
      const error = new Error('Resend rejected the email.');
      error.status = response.status;
      throw error;
    }
    const result = await response.json();
    if (!result?.id) throw new Error('Resend did not accept the email.');
    return result.id;
  };
}

export function createEmailService(env, fetchImpl = fetch) {
  const send = createResendClient(env, fetchImpl);
  const paymentTemplateId = env.RESEND_PAYMENT_TEMPLATE_ID?.trim();
  return {
    sendRegistrationOtp: (email, otp) => sendOtp(send, email, otp, 'Your SMART GYM registration verification code'),
    sendLoginOtp: (email, otp) => sendOtp(send, email, otp, 'Your SMART GYM login verification code'),
    async sendPaymentSuccessful({ email, customerName, memberId, planName, amountCents, amountPaid, paymentMethod, transactionId, paymentDate, membershipStatus, idempotencyKey }) {
      if (!email) return null;
      if (!paymentTemplateId) throw new Error('RESEND_PAYMENT_TEMPLATE_ID is required for payment emails.');
      return send({ to: email, idempotencyKey, template: { id: paymentTemplateId, variables: {
        CUSTOMER_NAME: String(customerName ?? ''), MEMBER_ID: String(memberId ?? ''), PLAN_NAME: String(planName ?? ''),
        AMOUNT_PAID: String(amountPaid ?? `RM ${(amountCents / 100).toFixed(2)}`), PAYMENT_METHOD: String(paymentMethod ?? ''),
        TRANSACTION_ID: String(transactionId ?? ''), PAYMENT_DATE: String(paymentDate ?? ''), MEMBERSHIP_STATUS: String(membershipStatus ?? '')
      } } });
    }
  };
}

function sendOtp(send, email, otp, subject) {
  return send({ to: email, subject, text: `Your verification code is ${otp}. It expires in 5 minutes. Do not share this code with anyone.`, html: `<p>Your verification code is <strong>${otp}</strong>.</p><p>It expires in 5 minutes. Do not share this code with anyone.</p>` });
}

export function createEmailOtpSender(env, fetchImpl = fetch) {
  const service = createEmailService(env, fetchImpl);
  return (email, otp) => service.sendRegistrationOtp(email, otp);
}
