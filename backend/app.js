import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { ApiError } from './member-service.js';
import { verifyHitPayWebhookSignature } from './hitpay.js';

export function createApp({
  origins,
  staticFiles,
  fixedWorkspace,
  publicPortal,
  webhookSalt,
  findHitPayWorkspace,
  checkDatabase,
  members,
  testTerminalConnection,
  sendSaleToTerminal,
  sendVoidToTerminal,
  nexgoUatEnabled,
  nexgoMaxTestAmountCents,
  counterSecret,
  controlledHitPayTest = { enabled: false }
}) {
  let counterInProgress = false;
  return createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Vary', 'Origin');
    const send = (status, data) => {
      response.writeHead(status);
      response.end(JSON.stringify(data));
    };
    const origin = request.headers.origin;
    if (origin && !origins.includes(origin)) {
      return send(403, { error: 'Website origin is not allowed.' });
    }
    if (origin) response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Workspace');
    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      return response.end();
    }
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/api/counter/dispatch' && request.method === 'POST') {
      const provided = Buffer.from(request.headers.authorization ?? '');
      const expected = Buffer.from(`Bearer ${counterSecret ?? ''}`);
      if (!fixedWorkspace || !counterSecret || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)
        || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        return send(403, { error: 'Counter access denied.' });
      }
      const invoice = new URL(request.url, 'http://localhost').searchParams.get('invoice');
      if (!/^N[a-f0-9]{32}$/.test(invoice ?? '') || request.headers['x-workspace'] !== fixedWorkspace) {
        return send(400, { error: 'Invalid counter payment reference.' });
      }
      if (counterInProgress) return send(409, { error: 'The terminal is busy.' });
      const repo = members(fixedWorkspace).repo;
      counterInProgress = true;
      try {
        const payment = await repo.claimCounterPayment(invoice);
        if (!payment) return send(409, { error: 'Payment has already been sent or is no longer payable.' });
        let status = 'UNKNOWN';
        let details = { provider: 'NEXGO', counterDispatch: 'UNCONFIRMED' };
        try {
          const terminal = await sendSaleToTerminal(payment.amountCents, payment.terminalInvoiceNo);
          if (terminal.paymentConfirmed === true) {
            status = 'PAID';
            details = { provider: 'NEXGO', counterDispatch: 'APPROVED', verifiedAt: new Date().toISOString() };
          }
        } catch {
          // A timeout can occur after the terminal accepts the payment.
        }
        const saved = await repo.updatePaymentTransaction({ invoiceNo: invoice, paymentStatus: status, terminalResponse: details });
        if (!saved) return send(503, { error: 'Could not save the result. Reconcile on the terminal before retrying.' });
        return send(200, { status });
      } catch {
        return send(503, { error: 'Counter payment could not be confirmed. Check the terminal before retrying.' });
      } finally {
        counterInProgress = false;
      }
    }
    if (staticFiles && !path.startsWith('/api/') && await staticFiles(path, request, response)) return;
    if ((publicPortal || controlledHitPayTest.enabled) && [
      '/api/nexgo/sale-test', '/api/nexgo/void-test', '/api/nexgo/echo'
    ].includes(path)) {
      return send(403, { success: false, message: 'NEXGO test endpoints are disabled for this portal.' });
    }
        if (path === '/api/nexgo/sale-test' && request.method === 'POST') {
                const isLocalRequest =
        request.socket.remoteAddress === '127.0.0.1' ||
        request.socket.remoteAddress === '::1' ||
        request.socket.remoteAddress === '::ffff:127.0.0.1';

      if (!isLocalRequest) {
        return send(403, {
          success: false,
          message: 'UAT Sale testing is allowed only from this PC.'
        });
      }
      const uatEnabled = nexgoUatEnabled === true;
const maxAmountCents = nexgoMaxTestAmountCents;

      if (!uatEnabled || !Number.isInteger(maxAmountCents) || maxAmountCents < 10) {
        return send(403, {
          success: false,
          message: 'NEXGO UAT test endpoint is disabled or misconfigured.'
        });
      }

      try {
        const chunks = [];
        let size = 0;

        for await (const chunk of request) {
          size += chunk.length;

          if (size > 2048) {
            return send(413, {
              success: false,
              message: 'Request is too large.'
            });
          }

          chunks.push(chunk);
        }

        let body;

        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return send(400, {
            success: false,
            message: 'Invalid JSON request.'
          });
        }

        if (body.amountCents !== 10) {
          return send(400, {
            success: false,
            message: 'UAT test amount must be exactly RM0.10.'
          });
        }

        const invoice = `U${Date.now().toString().slice(-11)}`;

        const result = await sendSaleToTerminal(10, invoice);

        return send(200, {
          success: result.paymentConfirmed === true,
          message: result.paymentConfirmed === true
            ? 'Terminal reported an approved Sale response. Verify transaction details before further use.'
            : 'Payment is not confirmed. Check the terminal response.',
          invoice,
          terminal: result.parsed
        });
      } catch (error) {
        console.error('NEXGO UAT Sale failed:', error.code ?? error.message);

        return send(502, {
          success: false,
          message: 'Unable to complete the NEXGO UAT Sale request.'
        });
      }
    }
    if (path === '/api/nexgo/void-test' && request.method === 'POST') {
      const isLocalRequest =
        request.socket.remoteAddress === '127.0.0.1' ||
        request.socket.remoteAddress === '::1' ||
        request.socket.remoteAddress === '::ffff:127.0.0.1';

      if (!isLocalRequest) {
        return send(403, {
          success: false,
          message: 'UAT Void testing is allowed only from this PC.'
        });
      }

      const uatEnabled = nexgoUatEnabled === true;
      const maxAmountCents = nexgoMaxTestAmountCents;

      if (
        !uatEnabled ||
        !Number.isInteger(maxAmountCents) ||
        maxAmountCents !== 7000
      ) {
        return send(403, {
          success: false,
          message: 'NEXGO UAT test endpoint is disabled or misconfigured.'
        });
      }

      try {
        const chunks = [];
        let size = 0;

        for await (const chunk of request) {
          size += chunk.length;

          if (size > 2048) {
            return send(413, {
              success: false,
              message: 'Request is too large.'
            });
          }

          chunks.push(chunk);
        }

        let body;

        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return send(400, {
            success: false,
            message: 'Invalid JSON request.'
          });
        }

        if (body.amountCents !== 7000) {
          return send(400, {
            success: false,
            message: 'UAT test amount must be exactly RM70.00.'
          });
        }

        const invoice = String(body.invoice ?? '').trim();

        if (!/^[A-Za-z0-9]{1,12}$/.test(invoice)) {
          return send(400, {
            success: false,
            message: 'Original ECR invoice must contain 1–12 letters or digits.'
          });
        }

        const expectedTerminalInvoiceHex = String(
          body.expectedTerminalInvoiceHex ?? ''
        ).trim().toUpperCase();

        if (!/^[0-9A-F]{6}$/.test(expectedTerminalInvoiceHex)) {
          return send(400, {
            success: false,
            message: 'Expected Terminal Invoice must be exactly 3 response bytes in hexadecimal.'
          });
        }

        const result = await sendVoidToTerminal(
          7000,
          invoice,
          expectedTerminalInvoiceHex
        );

        return send(200, {
          success: result.voidConfirmed === true,
          message: result.voidConfirmed === true
            ? 'Terminal reported an approved Void response. Verify transaction details before further use.'
            : 'Void is not confirmed. Check the terminal response.',
          invoice,
          terminal: result.parsed,
          request: result.request,
          rawResponse: result.response
        });
      } catch (error) {
        console.error('NEXGO UAT Void failed:', error.code ?? error.message);

        return send(502, {
          success: false,
          message: 'Unable to complete the NEXGO UAT Void request.'
        });
      }
    }
    if (path === '/api/nexgo/echo' && request.method === 'POST') {
  try {
    const result = await testTerminalConnection();
    return send(result.success ? 200 : 502, result);
  } catch (error) {
    console.error(
      'NEXGO Echo test failed:',
      error.code ?? error.message
    );

    return send(502, {
      success: false,
      message: 'Unable to communicate with NEXGO terminal.',
      details: error.code ?? 'request_failed'
    });
  }
}
if (path === '/api/health' && request.method === 'GET') {
  try {
    await checkDatabase();
    return send(200, { database: 'connected', memberApi: members ? 'ready' : 'pending-schema-mapping' });
  } catch (_) {
        return send(503, { error: 'Database is unavailable. Check backend configuration.' });
      }
    }
    if (path === '/api/hitpay/webhook' && request.method === 'POST') {
      try {
        const chunks = [];
        let size = 0;

        for await (const chunk of request) {
          size += chunk.length;

          if (size > 256 * 1024) {
            return send(413, { error: 'Webhook payload is too large.' });
          }

          chunks.push(chunk);
        }

        const rawBody = Buffer.concat(chunks);
        const signature = request.headers['hitpay-signature'];

        if (!verifyHitPayWebhookSignature(rawBody, signature, webhookSalt)) {
          return send(401, { error: 'Invalid HitPay webhook signature.' });
        }

        let payload;
        try {
          payload = JSON.parse(rawBody.toString('utf8'));
        } catch (_) {
          return send(400, { error: 'Invalid HitPay webhook JSON.' });
        }

        const paymentRequestId = payload?.id;
        if (!paymentRequestId) {
          return send(400, { error: 'HitPay payment request ID is missing.' });
        }

        const workspace = await findHitPayWorkspace(paymentRequestId);
        if (!workspace || (fixedWorkspace && workspace !== fixedWorkspace)) {
          return send(404, { error: 'HitPay payment workspace was not found.' });
        }

        const scopedMembers = typeof members === 'function'
          ? members(workspace)
          : members;

        if (!scopedMembers) {
          return send(503, { error: 'Member API setup is not complete.' });
        }

        const result = await scopedMembers.processHitPayWebhook(paymentRequestId);
        return send(200, result);
      } catch (error) {
        console.error('HitPay webhook processing failed:', error);
        return send(500, { error: 'Unable to process the HitPay webhook.' });
      }
    }
    if (path === '/api/member-app') {
      if (!members) return send(503, { error: 'Member API setup is not complete. Database tables must be mapped first.' });
      try {
        const workspace = request.headers['x-workspace'];
        if (fixedWorkspace && workspace && workspace !== fixedWorkspace) {
          return send(403, { error: 'This portal serves a different gym.' });
        }
        const scopedMembers = typeof members === 'function' ? members(workspace || undefined) : members;
        const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
        let result;
        if (request.method === 'GET') {
          const requestUrl = new URL(request.url, 'http://localhost');
          const view = requestUrl.searchParams.get('view');
          const viewToken = view === 'workspace-for-phone' ? requestUrl.searchParams.toString() : token;
          result = await scopedMembers.get(view, viewToken, requestUrl.searchParams.get('requestId'));
        } else if (request.method === 'POST') {
          const contentType = request.headers['content-type'] ?? '';
          if (!contentType.startsWith('multipart/form-data;')) throw new ApiError(415, 'Multipart form data is required.');
          const chunks = [];
          let size = 0;
          for await (const chunk of request) {
            size += chunk.length;
            if (size > 11 * 1024 * 1024) throw new ApiError(413, 'Uploads are too large. Maximum 5 MB per image.');
            chunks.push(chunk);
          }
          let form;
          try {
            form = await new Request('http://localhost', { method: 'POST',
              headers: { 'content-type': contentType }, body: Buffer.concat(chunks) }).formData();
          } catch (_) { throw new ApiError(400, 'Invalid form data.'); }
          const keys = [...form.keys()];
          if (keys.length > 15 || new Set(keys).size !== keys.length) throw new ApiError(400, 'Invalid form fields.');
          result = await scopedMembers.post(form, token, request.socket.remoteAddress);
        } else {
          return send(405, { error: 'Method not allowed.' });
        }
        if (result?.bytes) {
          response.setHeader('Content-Type', result.contentType);
          response.writeHead(200);
          return response.end(result.bytes);
        }
        return send(200, result);
      } catch (error) {
        if (!(error instanceof ApiError)) console.error('Member API operation failed:', error);
        return send(error instanceof ApiError ? error.status : 500,
          { error: error instanceof ApiError ? error.message : 'Unable to complete the request. Please try again.' });
      }
    }
    send(404, { error: 'Not found.' });
  });
}
