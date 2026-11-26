const API_BASE_URL =
    ["localhost", "127.0.0.1", "[::1]", "::1"].includes(window.location.hostname)
        ? "http://localhost:3000"
        : "https://membership-api.smartgogo.net";
let workspace = sessionStorage.getItem("workspace") || "";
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
const registrationParams = new URLSearchParams(window.location.search);
const existingRequestId = registrationParams.get('requestId');
if (registrationParams.get('paymentComplete') === '1') {
    paymentStatus.textContent = 'Payment completed. Upload your profile photo, then submit your registration.';
}
const gymSearch = document.getElementById("gymSearch");
const gymSuggestions = document.getElementById("gymSuggestions");
const confirmGymButton = document.getElementById("confirmGymButton");
let workspaces = [];
let selectedWorkspace = "";
let selectedWorkspaceRecord = null;

function renderWorkspaces() {
    const query = gymSearch.value.trim().toLowerCase();
    selectedWorkspace = "";
    selectedWorkspaceRecord = null;
    confirmGymButton.disabled = true;
    const matches = workspaces.filter(item => {
        const name = String(item.name || "").toLowerCase();
        const code = String(item.code || item.id || "").toLowerCase();
        return name.includes(query) || code.includes(query);
    });
    gymSuggestions.replaceChildren();
    if (!matches.length) {
        const empty = document.createElement("div");
        empty.className = "gym-suggestion-empty";
        empty.textContent = "No gym found";
        gymSuggestions.append(empty);
    } else {
        matches.forEach(item => {
            const option = document.createElement("button");
            option.type = "button";
            option.className = "gym-suggestion";
            option.setAttribute("role", "option");
            option.textContent = item.name;
            option.addEventListener("click", () => selectWorkspace(item));
            gymSuggestions.append(option);
        });
    }
    gymSuggestions.hidden = false;
}

function selectWorkspace(item) {
    selectedWorkspaceRecord = item;
    selectedWorkspace = String(item.code || item.id || "");
    gymSearch.value = item.name;
    gymSuggestions.hidden = true;
    confirmGymButton.disabled = !selectedWorkspace;
    message.textContent = "";
}

const workspaceReady = (async () => {
    try {
        const response = await fetch(`${API_BASE_URL}/api/member-app?view=workspaces`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load gyms.");
        workspaces = data.workspaces || [];
        renderWorkspaces();
    } catch (error) {
        gymSuggestions.replaceChildren();
        const failed = document.createElement("div");
        failed.className = "gym-suggestion-empty";
        failed.textContent = "Unable to load gyms";
        gymSuggestions.append(failed);
        gymSuggestions.hidden = false;
        message.textContent = error.message || "Unable to load gyms.";
    }
})();

gymSearch.addEventListener("input", () => {
    workspace = "";
    workspaceHeaders = {};
    sessionStorage.removeItem("workspace");
    sessionStorage.removeItem("workspaceId");
    planInput.disabled = true;
    renderWorkspaces();
});
document.addEventListener("click", event => {
    if (!event.target.closest(".gym-autocomplete")) gymSuggestions.hidden = true;
});

confirmGymButton.addEventListener("click", () => {
    if (!selectedWorkspace || !selectedWorkspaceRecord) {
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
    const planPriceText = selectedOption.textContent.match(/RM\s?([\d,.]+)/);

    if (!planPriceText) {
        totalElement.textContent = '';
        return;
    }

    const planPrice = parseFloat(
        planPriceText[1].replace(/,/g, '')
    );

    const total = planPrice + (registrationFeeCents / 100);

    totalElement.innerHTML = `
        <strong>Registration Fee:</strong> RM60.00<br>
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

            planInput.add(
                new Option(
                    `${plan.name} — ${price}`,
                    plan.id
                )
            );
        }

        planInput.disabled = !data.plans.length;

        document.getElementById('paymentInstructions').textContent =
            data.paymentInstructions ||
            'Contact the gym for payment details before continuing.';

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

async function startHitPayCheckout(requestId, token) {
    const paymentForm = new FormData();
    paymentForm.set("action", "pay-membership");
    paymentForm.set("requestId", requestId);
    paymentForm.set("paymentMethod", "HITPAY");
    const paymentResponse = await fetch(API_BASE_URL + "/api/member-app", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            ...workspaceHeaders
        },
        body: paymentForm
    });
    const paymentData = await paymentResponse.json();
    if (!paymentResponse.ok || paymentData.success !== true) {
        throw new Error(paymentData.error || paymentData.message || "Unable to start HitPay payment.");
    }
    if (paymentData.paymentStatus !== "PENDING" || !paymentData.checkoutUrl) {
        throw new Error("HitPay did not return a valid checkout URL. Please check the payment status before retrying.");
    }
    window.location.assign(paymentData.checkoutUrl);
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
            : "Enter your name, WhatsApp number, and email address.";
        return;
    }
    submitting = true;
    payNowButton.disabled = true;
    message.textContent = "Submitting registration and preparing HitPay checkout...";

    const pendingRequestId = sessionStorage.getItem("pendingRegistrationRequestId");
    const pendingToken = sessionStorage.getItem("memberToken");
    if (pendingRequestId && pendingToken && !existingRequestId) {
        try {
            await startHitPayCheckout(pendingRequestId, pendingToken);
        } catch (error) {
            message.textContent = error.message;
        } finally {
            submitting = false;
            updateControls();
        }
        return;
    }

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
        sessionStorage.setItem("pendingRegistrationRequestId", data.id);

        await startHitPayCheckout(data.id, data.token);
    } catch (error) { message.textContent = error.message; }
    finally { submitting = false; updateControls(); }
});
window.addEventListener("pagehide", () => { if (previewUrl) URL.revokeObjectURL(previewUrl); });
