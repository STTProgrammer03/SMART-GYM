import {
  databaseConfig,
  serverConfig,
  otpConfig,
  hitPayConfig,
  controlledHitPayTestConfig,
  nexgoConfig,
  localLiveDevelopmentConfig,
  loadEnvironment
} from './config.js';
import { createDatabase, connectionError } from './database.js';
import { createApp } from './app.js';
import { MemberRepository } from './member-repository.js';
import { MemberService } from './member-service.js';
import { fileURLToPath } from 'node:url';
import { createEmailService } from './email.js';
import { createHitPayClient } from './hitpay.js';
import { resolve } from 'node:path';
import {
  testTerminalConnection,
  sendSaleToTerminal,
  sendVoidToTerminal
} from './nexgo-ecr.js';

let pool;
try {
  const env = loadEnvironment();
  const localLiveDevelopment = localLiveDevelopmentConfig(env);
  let dbConfig;
  let config;
  let otp;
  let hitpay;
  let hitPayClient;
  let nexgo;
  let controlledHitPayTest;
  try {
    dbConfig = databaseConfig(env);
    config = serverConfig(env);
    otp = otpConfig(env);
    hitpay = hitPayConfig(env);
    if (localLiveDevelopment.enabled && hitpay.environment !== 'sandbox') {
      throw new Error('Approved local live-database development requires HITPAY_ENV=sandbox.');
    }
    controlledHitPayTest = controlledHitPayTestConfig(env, hitpay);
    if (controlledHitPayTest.enabled) {
      console.log('[CONTROLLED TEST MODE] enabled: development HitPay Sandbox allowlist active');
    }
    console.log("[HITPAY CONFIG CHECK]", {
      environment: hitpay.environment,
      baseUrl: hitpay.baseUrl,
      apiKeyLoaded: Boolean(hitpay.apiKey),
      webhookSaltLoaded: Boolean(hitpay.webhookSalt)
    });
    hitPayClient = hitpay.apiKey
      ? createHitPayClient(hitpay)
      : null;
    nexgo = nexgoConfig(env);
    if (localLiveDevelopment.enabled) {
      console.warn('[LOCAL LIVE DATABASE] Development process connected to live GymACM. Real membership records may be affected.');
      console.warn('[LOCAL LIVE DATABASE] NEXGO UAT endpoints are disabled. HitPay Sandbox is required.');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  if (dbConfig && config) {
    pool = createDatabase(dbConfig);
    await pool.connect();
    const serviceByWorkspace = new Map();
    const emailService = createEmailService(env);
    const server = createApp({
      origins: config.origins,
      webhookSalt: hitpay.webhookSalt,
      findHitPayWorkspace: async (paymentRequestId) => {
        const result = await pool.request()
          .input('paymentRequestId', paymentRequestId)
          .query(`
            SELECT TOP (1) workspace_id AS workspaceId
            FROM dbo.member_payment_transactions
            WHERE payment_method = 'HITPAY'
              AND JSON_VALUE(terminal_response, '$.paymentRequestId') = @paymentRequestId
          `);

        return result.recordset[0]?.workspaceId ?? null;
      },
      checkDatabase: () => pool.request().query('SELECT 1 AS connected'),

      testTerminalConnection: () =>
        testTerminalConnection(nexgo.terminalUrl),

      sendSaleToTerminal: (amountCents, invoice) =>
        sendSaleToTerminal(amountCents, invoice, nexgo.terminalUrl),
      sendVoidToTerminal: (amountCents, invoice, expectedTerminalInvoiceHex) =>
        sendVoidToTerminal(
          amountCents,
          invoice,
          expectedTerminalInvoiceHex,
          nexgo.terminalUrl
        ),
      nexgoUatEnabled: localLiveDevelopment.enabled
        ? false
        : env.NEXGO_UAT_ENABLED === 'true',
      nexgoMaxTestAmountCents: Number(env.NEXGO_MAX_TEST_AMOUNT_CENTS),
      controlledHitPayTest,

      members: (workspace = config.workspace) => {
        if (!serviceByWorkspace.has(workspace)) {
          serviceByWorkspace.set(workspace, new MemberService(
            new MemberRepository(pool, workspace),
            env.MEMBER_UPLOAD_DIRECTORY
              ? resolve(env.MEMBER_UPLOAD_DIRECTORY)
              : fileURLToPath(new URL('uploads/', import.meta.url)),
            {
              sendOtp: emailService.sendRegistrationOtp,
              sendPaymentSuccessful: emailService.sendPaymentSuccessful,
              sendSaleToTerminal: (amountCents, invoice) =>
                sendSaleToTerminal(amountCents, invoice, nexgo.terminalUrl),
              hitPayClient,
              controlledHitPayTest,
              globalMemberByEmail: (email, workspace) => workspace
                ? new MemberRepository(pool, workspace).staffByEmail(email).then((staff) => staff ? [{ ...staff, workspaceId: workspace }] : [])
                : new MemberRepository(pool, config.workspace).staffByEmailGlobal(email),
              createSessionInWorkspace: (workspace, hash, staffId, requestId) =>
                new MemberRepository(pool, workspace).createSession(hash, staffId, requestId),
              otpEnabled: otp.enabled
            },
          ));
        }
        return serviceByWorkspace.get(workspace);
      },
    });
    server.on('error', async () => {
      console.error('Cannot start the local backend. Check whether PORT is already in use.');
      await pool.close();
      process.exitCode = 1;
    });
    server.listen(config.port, '127.0.0.1', () => {
      console.log(`Database connection check: http://localhost:${config.port}/api/health`);
      console.log(`Member API ready for workspace: ${config.workspace}`);
    });
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => {
        server.close(async () => { await pool.close(); });
      });
    }
  }
} catch (error) {
  console.error(connectionError(error));
  await pool?.close();
  process.exitCode = 1;
}
