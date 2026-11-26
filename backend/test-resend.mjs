import { loadEnvironment } from './config.js';

const env = loadEnvironment();

const apiKey = env.RESEND_API_KEY?.trim();
const from = env.RESEND_FROM_EMAIL?.trim();

// Use the same verified recipient you used in your previous test
const recipient = 'programmer@smartouch.com.sg';

if (!apiKey || !from) {
  throw new Error('Missing Resend API key or sender email.');
}

console.log('Sender:', from);
console.log('API key configured:', Boolean(apiKey));

const response = await fetch('https://api.resend.com/emails', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    from: `Smart Gym <${from}>`,
    to: [recipient],
    subject: 'Smart Gym Resend Diagnostic Test',
    text: 'This is a test email from Smart Gym.',
  }),
});

const result = await response.json();

console.log('HTTP Status:', response.status);
console.log('Resend Response:', JSON.stringify(result, null, 2));
