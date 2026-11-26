const { Resend } = require('resend');

const resend = new Resend(process.env.RESEND_API_KEY);

async function sendTestEmail(to) {
    try {
        const result = await resend.emails.send({
            from: 'Smart Gym <onboarding@resend.dev>',
            to: [to],
            subject: 'Smart Gym Email Test',
            html: `
                <h2>Welcome to Smart Gym!</h2>
                <p>This is a test email from Resend.</p>
            `
        });

        console.log('Email result:', result);
        return result;

    } catch (error) {
        console.error('Email error:', error);
        throw error;
    }
}

module.exports = { sendTestEmail };