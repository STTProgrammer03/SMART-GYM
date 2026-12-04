const API_BASE_URL = window.MEMBER_API_BASE_URL ?? "";
const fixedGym = window.MEMBER_PORTAL_SETTINGS?.workspaceId;
let workspace = fixedGym || sessionStorage.getItem("workspace") || "";
let workspaceHeaders = workspace ? { "X-Workspace": workspace } : {};
let registrationFeeCents = 0;
const registerForm = document.getElementById("registerForm");
const photoInput = document.getElementById("photo");
const preview = document.getElementById("registrationPhotoPreview");
const message = document.getElementById("message");
let previewUrl;
let submitting = false;
const phoneInput = document.getElementById('phone');
const emailInput = document.getElementById('email');
const otpInput = document.getElementById('otp');
const planInput = document.getElementById('planId');
const sendOtpButton = document.getElementById('sendOtpButton');
const verifyOtpButton = document.getElementById('verifyOtpButton');
const otpMessage = document.getElementById('otpMessage');
const retryPlansButton = document.getElementById('retryPlansButton');
const payNowButton = document.getElementById('payNowButton');
const paymentStatus = document.getElementById('paymentStatus');
const paymentMethodInput = document.getElementById("registrationPaymentMethod");
document.getElementById("registrationPaymentMethodField").hidden = !window.MEMBER_PORTAL_SETTINGS?.counterPayments;
const registrationParams = new URLSearchParams(window.location.search);
const existingRequestId = registrationParams.get('requestId');
if (registrationParams.get('paymentComplete') === '1') {
    paymentStatus.textContent = 'Payment completed. Upload your profile photo, then submit your registration.';
}
const gymSelect = document.getElementById("gymSelect");
const confirmGymButton = document.getElementById("confirmGymButton");
let selectedWorkspace = "";


async function loadWorkspaces() {
    try {
        const response = await fetch(`${API_BASE_URL}/api/member-app?view=workspaces`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load gyms.");
        const options = (data.workspaces || [])
            .filter(gym => gym.name && (gym.code || gym.id))
            .map(gym => new Option(gym.name, gym.code || gym.id));
        gymSelect.replaceChildren(new Option(options.length ? "Select your gym" : "No gyms available", ""), ...options);
        gymSelect.disabled = !options.length;
    } catch (error) {
        gymSelect.replaceChildren(new Option("Unable to load gyms", ""));
        message.textContent = error.message || "Unable to load gyms.";
    }
}

if (fixedGym) {
    document.querySelector(".gym-selection").hidden = true;
    sessionStorage.setItem("workspace", fixedGym);
    sessionStorage.setItem("workspaceId", fixedGym);
}
const workspaceReady = fixedGym ? Promise.resolve() : loadWorkspaces();
gymSelect.addEventListener("change", () => {
    selectedWorkspace = gymSelect.value;
    confirmGymButton.disabled = !selectedWorkspace;
    message.textContent = "";
    workspace = "";
    workspaceHeaders = {};
    sessionStorage.removeItem("workspace");
    sessionStorage.removeItem("workspaceId");
    planInput.disabled = true;
});

confirmGymButton.addEventListener("click", () => {
    if (!selectedWorkspace) {
        message.textContent = "Please select your gym first.";
        return;
    }
    workspace = selectedWorkspace;
    workspaceHeaders = workspace ? { "X-Workspace": workspace } : {};
    sessionStorage.setItem("workspace", workspace);
    sessionStorage.setItem("workspaceId", workspace);
    planInput.disabled = true;
    loadPlans();
});
let registrationToken = '';
let verifiedUntil = 0;
let resendAt = 0;
let otpBusy = false;
let otpOperation = '';
function updateControls() {
    if (registrationToken && Date.now() >= verifiedUntil) {
        registrationToken = '';
        otpMessage.textContent = 'Verification expired. Please request a new OTP.';
    }

    const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));

    sendOtpButton.disabled =
        submitting || otpBusy || remaining > 0 || Boolean(registrationToken);

    sendOtpButton.textContent =
        otpOperation === 'send'
            ? 'Sending Email OTP...'
            : registrationToken
                ? 'Email Verified'
                : remaining
                    ? `Resend OTP (${remaining}s)`
                    : 'Get Email OTP';

    verifyOtpButton.disabled =
        submitting || otpBusy || Boolean(registrationToken);

    verifyOtpButton.textContent =
        otpOperation === 'verify'
            ? 'Verifying...'
            : registrationToken
                ? 'Verified'
                : 'Verify Email';

    payNowButton.disabled =
        submitting || !registrationToken || !planInput.value;
}

payNowButton.addEventListener('click', () => {
    if (!registrationToken || !planInput.value) {
        paymentStatus.textContent =
            'Please verify your email address and choose a membership plan first.';
        return;
    }

    registerForm.requestSubmit();
});

async function post(fields) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    let response;
    try {
        response = await fetch(API_BASE_URL + '/api/member-app', {
            method: 'POST', headers: workspaceHeaders, body: form, signal: AbortSignal.timeout(30000)
        });
    } catch (error) {
        if (error.name === 'TimeoutError' || error.name === 'AbortError') {
            throw new Error('The OTP request timed out. Please wait a minute and try again.');
        }
        throw new Error('Cannot reach the backend. Open this website at http://localhost:8080 and make sure the backend on port 3000 is running.');
    }
    const data = await response.json();
    if (!response.ok) {
        if (response.status === 429) resendAt = Date.now() + 60000;
        throw new Error(data.error || 'Unable to complete the request.');
    }
    return data;
}
function invalidateEmailVerification() {
    if (registrationToken) {
        registrationToken = '';
        verifiedUntil = 0;
        otpInput.value = '';
        otpMessage.textContent = 'Email changed. Verify the new email address before registering.';
    }
    updateControls();
}

phoneInput.addEventListener('input', updateControls);
emailInput.addEventListener('input', invalidateEmailVerification);
emailInput.addEventListener('change', invalidateEmailVerification);
planInput.addEventListener('change', () => {
    updateControls();

    const selectedPlan = planInput.value;
    const totalElement = document.getElementById('registrationTotal');

    if (!selectedPlan) {
        totalElement.textContent = '';
        return;
    }

    const selectedOption = planInput.options[planInput.selectedIndex];
    const planPriceCents = Number(selectedOption.dataset.priceCents);

    if (!Number.isSafeInteger(planPriceCents)) {
        totalElement.textContent = '';
        return;
    }

    const total = (planPriceCents + registrationFeeCents) / 100;

    totalElement.innerHTML = `
        <strong>Registration Fee:</strong> RM${(registrationFeeCents / 100).toFixed(2)}<br>
        <strong>Total Amount:</strong> RM${total.toFixed(2)}
    `;
});
sendOtpButton.addEventListener('click', async () => {
    if (otpBusy || submitting) return;
    if (!emailInput.value.trim()) {
        otpMessage.textContent = 'Enter your email address first.';
        emailInput.focus();
        return;
    }
    if (!emailInput.reportValidity()) return;
    otpBusy = true;
    otpOperation = 'send';
    registrationToken = '';
    const requestedEmail = emailInput.value.trim().toLowerCase();
    updateControls();
    otpMessage.textContent = 'Requesting an email code...';
    try {
        await post({ action: 'request-otp', email: requestedEmail });
        resendAt = Date.now() + 60000;
        otpMessage.textContent = emailInput.value.trim().toLowerCase() === requestedEmail
            ? 'Check your email for the 6-digit code. It expires in 5 minutes.'
            : 'Your email changed. Request a new code for this email.';
    } catch (error) { otpMessage.textContent = error.message; }
    finally { otpBusy = false; otpOperation = ''; updateControls(); }
});
verifyOtpButton.addEventListener('click', async () => {
    if (otpBusy || submitting) return;
    const otp = otpInput.value.trim();
    if (!/^\d{6}$/.test(otp)) { otpMessage.textContent = 'Enter the 6-digit OTP from your email.'; return; }
    const requestedEmail = emailInput.value.trim().toLowerCase();
    otpBusy = true;
    otpOperation = 'verify';
    updateControls();
    try {
        const data = await post({ action: 'verify-otp', email: requestedEmail, otp });
        if (emailInput.value.trim().toLowerCase() !== requestedEmail) throw new Error('Your email changed. Verify the new email.');
        if (!data.registrationToken) throw new Error('Verification failed. Please request another code.');
        registrationToken = data.registrationToken;
        verifiedUntil = Date.now() + 15 * 60000;
        otpMessage.textContent = 'Email verified. Complete your registration within 15 minutes.';
    } catch (error) { otpMessage.textContent = error.message; }
    finally { otpBusy = false; otpOperation = ''; updateControls(); }
});
async function loadPlans() {
    await workspaceReady;
    if (!workspace) {
        planInput.innerHTML = '<option value="">Choose your gym first</option>';
        planInput.disabled = true;
        updateControls();
        return;
    }
    retryPlansButton.hidden = true;

    try {
        const response = await fetch(
            API_BASE_URL + '/api/member-app?view=registration-options',
            { headers: workspaceHeaders }
        );

        const data = await response.json();

        console.log("REGISTRATION PLANS:", data.plans);
        registrationFeeCents = data.registrationFeeCents || 0;

        if (!response.ok) {
            throw new Error(data.error || 'Unable to load plans.');
        }

        planInput.replaceChildren(
            new Option('Choose a membership plan', '')
        );

        for (const plan of data.plans) {
            const price = new Intl.NumberFormat('en-MY', {
                style: 'currency',
                currency: 'MYR'
            }).format(plan.priceCents / 100);

            const option = new Option(`${plan.name} — ${price}`, plan.id);
            option.dataset.priceCents = String(plan.priceCents);
            planInput.add(option);
        }

        planInput.disabled = !data.plans.length;

        document.getElementById('paymentInstructions').textContent =
            data.paymentInstructions ||
            'Select Pay Now to continue to HitPay.';

        if (!data.plans.length) {
            throw new Error(
                'No membership plans are available. Please contact the gym.'
            );
        }

    } catch (error) {
        message.textContent = error.message;
        retryPlansButton.hidden = false;
    }

    updateControls();
}
retryPlansButton.addEventListener('click', loadPlans);
loadPlans();
setInterval(updateControls, 1000);
function validPhoto(file) {
    return file && ["image/jpeg", "image/png", "image/webp"].includes(file.type)
        && file.size > 0 && file.size <= 5 * 1024 * 1024;
}
photoInput.addEventListener("change", () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    preview.hidden = true;
    const file = photoInput.files[0];
    if (!file) return;
    if (!validPhoto(file)) {
        message.textContent = "Choose a JPEG, PNG or WebP photo smaller than 5 MB.";
        photoInput.value = "";
        return;
    }
    message.textContent = "";
    previewUrl = URL.createObjectURL(file);
    preview.src = previewUrl;
    preview.hidden = false;
});

async function startRegistrationPayment(requestId, token, existingMethod) {
    const method = existingMethod || paymentMethodInput.value;
    const form = new FormData();
    form.set("action", method === "NEXGO_N86" ? "queue-counter-payment" : "pay-membership");
    form.set("paymentMethod", method);
    form.set("requestId", requestId);
    const response = await fetch(API_BASE_URL + "/api/member-app", {
        method: "POST", headers: { ...workspaceHeaders, Authorization: `Bearer ${token}` }, body: form,
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || result.message || "Unable to open payment.");
    if (result.paymentStatus === "PAID") {
        window.location.assign(`receipt.html?requestId=${encodeURIComponent(requestId)}`);
        return;
    }
    if (method === "HITPAY") {
        const checkout = new URL(result.checkoutUrl);
        if (checkout.protocol !== "https:" || !(checkout.hostname === "hit-pay.com" || checkout.hostname.endsWith(".hit-pay.com"))) {
            throw new Error("The payment provider returned an invalid checkout link.");
        }
        window.location.assign(checkout);
        return;
    }
    const url = new URL("payment.html", window.location.href);
    url.searchParams.set("requestId", requestId);
    url.searchParams.set("type", "registration");
    window.location.assign(url);
}

async function resumeRegistrationCheckout(email) {
    const requestId = sessionStorage.getItem("pendingRegistrationRequestId");
    if (!requestId) return false;
    const token = sessionStorage.getItem("memberToken");
    const sameRegistration = token &&
        sessionStorage.getItem("pendingRegistrationEmail") === email &&
        sessionStorage.getItem("pendingRegistrationWorkspace") === workspace &&
        sessionStorage.getItem("pendingRegistrationPlan") === planInput.value;
    if (sameRegistration) {
        const form = new FormData();
        form.set("action", "payment-summary");
        form.set("requestId", requestId);
        const response = await fetch(API_BASE_URL + "/api/member-app", {
            method: "POST", headers: { ...workspaceHeaders, Authorization: `Bearer ${token}` }, body: form
        });
        if (response.ok) {
            const payment = await response.json();
            if (payment.kind === "REGISTER" && payment.requestStatus === "PENDING") {
                await startRegistrationPayment(requestId, token, payment.paymentMethod);
                return true;
            }
        } else if (![401, 403, 404].includes(response.status)) {
            throw new Error("Unable to check your previous registration. Please try again.");
        }
    }
    for (const key of ["pendingRegistrationRequestId", "pendingRegistrationEmail",
        "pendingRegistrationWorkspace", "pendingRegistrationPlan"]) {
        sessionStorage.removeItem(key);
    }
    return false;
}

registerForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (submitting) return;
    if (!workspace) {
        message.textContent = "Please select and confirm your gym first.";
        return;
    }
    const fullName = document.getElementById("fullName").value.trim();
    const phone = document.getElementById("phone").value.trim();
    const email = emailInput.value.trim().toLowerCase();
    const photo = photoInput.files[0];
    updateControls();
    if (!registrationToken) { message.textContent = 'Verify your email address first.'; return; }
    if (!planInput.value) {
        message.textContent = "Choose a membership plan.";
        return;
    }

    if (!fullName || !phone || !email || (existingRequestId && !validPhoto(photo))) {
        message.textContent = existingRequestId
            ? "Choose a valid profile photo before submitting."
            : "Enter your name, phone number, and email address.";
        return;
    }
    submitting = true;
    payNowButton.disabled = true;
    message.textContent = "Submitting registration and preparing HitPay checkout...";

    const form = new FormData();
    form.set("action", existingRequestId ? "complete-registration" : "register");
    if (existingRequestId) form.set("requestId", existingRequestId);
    form.set("fullName", fullName);
    form.set("phone", phone);
    form.set("email", email);
    form.set("photo", photo);
    form.set('planId', planInput.value);
    form.set('registrationToken', registrationToken);
    try {
        if (!existingRequestId && await resumeRegistrationCheckout(email)) return;
        const response = await fetch(API_BASE_URL + "/api/member-app", {
            method: "POST",
            headers: workspaceHeaders,
            body: form
        });
        const data = await response.json();
        if (!response.ok) {
            if (response.status === 401) registrationToken = '';
            throw new Error(data.error || "Registration failed.");
        }
        if (existingRequestId) {
            message.textContent = data.message || "Registration submitted for gym approval.";
            window.setTimeout(() => window.location.replace("dashboard.html"), 1000);
            return;
        }

        if (!data.id || !data.token) {
            throw new Error(
                "Registration response is incomplete. Please contact the gym."
            );
        }

        // Keep the request and session so a failed checkout can be retried
        // without creating a second registration request.
        sessionStorage.setItem("memberToken", data.token);
        sessionStorage.setItem(`registrationCheckout:${data.id}`, data.token);
        sessionStorage.setItem("pendingRegistrationRequestId", data.id);
        sessionStorage.setItem("pendingRegistrationEmail", email);
        sessionStorage.setItem("pendingRegistrationWorkspace", workspace);
        sessionStorage.setItem("pendingRegistrationPlan", planInput.value);

        await startRegistrationPayment(data.id, data.token);
    } catch (error) { message.textContent = error.message; }
    finally { submitting = false; updateControls(); }
});
window.addEventListener("pagehide", () => { if (previewUrl) URL.revokeObjectURL(previewUrl); });
