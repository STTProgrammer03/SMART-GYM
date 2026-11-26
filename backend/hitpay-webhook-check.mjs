
import {
  loadEnvironment,
  hitPayConfig,
} from './config.js';

import { createHitPayClient } from './hitpay.js';

async function main() {
  try {
    const env = loadEnvironment();
    const config = hitPayConfig(env);

    if (config.environment !== 'sandbox') {
      throw new Error('This test must use the sandbox environment.');
    }

    const hitpay = createHitPayClient(config);

    console.log('Checking HitPay Sandbox...');
    console.log('Environment:', config.environment);

    const result = await hitpay.getWebhookEvents();

    console.log('\nWebhook registration response:');
    console.dir(result, { depth: null });

    console.log('\nHitPay Sandbox connection successful.');

  } catch (error) {
    console.error('\nHitPay test failed:');
    console.error(error.message);
    process.exitCode = 1;
  }
}

main();
