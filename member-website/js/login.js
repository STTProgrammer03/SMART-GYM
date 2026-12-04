const API_BASE_URL = window.MEMBER_API_BASE_URL ?? "";
const gymSelect = document.getElementById("gymSelect");
const confirmGymButton = document.getElementById("confirmGymButton");
const loginForm = document.getElementById("loginForm");
const emailInput = document.getElementById("email");
const otpInput = document.getElementById("otp");
const sendOtpButton = document.getElementById("sendOtpButton");
const otpMessage = document.getElementById("otpMessage");
const loginButton = loginForm.querySelector('button[type="submit"]');
const message = document.getElementById("message");
let selectedWorkspace = "";
let registrationToken = "";
let otpBusy = false;
let otpOperation = "";
let resendAt = 0;
let verifiedUntil = 0;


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

const portalSettings = window.MEMBER_PORTAL_SETTINGS;
if (portalSettings?.renewalLookup) {
    selectedWorkspace = portalSettings.workspaceId;
    document.querySelector(".gym-selection").hidden = true;
    document.getElementById("portalGymName").textContent = portalSettings.gymName;
    document.getElementById("loginSubtitle").textContent =
        "Sign in to renew your membership, view your profile and access your receipts.";
    const query = new URLSearchParams(location.search);
    const memberSignInForm = document.getElementById("memberSignInForm");
    const memberIdInput = document.getElementById("signInMemberId");
    if (portalSettings.phoneOnly) {
        document.getElementById("signInMemberIdField").hidden = true;
        memberIdInput.disabled = true;
        document.getElementById("loginSubtitle").textContent = "Sign in with the phone number registered at your gym.";
    }
    const registrationRecovery = query.get("type") === "registration" && query.has("paymentRequest");
    if (registrationRecovery) {
        document.getElementById("portalActionTitle").textContent = "Recover registration checkout";
        document.getElementById("loginSubtitle").textContent = "Enter the email used for this registration.";
        loginForm.style.display = "block";
    }
    memberSignInForm.hidden = registrationRecovery;
    memberSignInForm.addEventListener("submit", async event => {
        event.preventDefault();
        const button = memberSignInForm.querySelector('button[type="submit"]');
        button.disabled = true;
        message.textContent = "Signing in...";
        try {
            const body = new FormData();
            body.set("action", "renewal-lookup");
            if (!portalSettings.phoneOnly) body.set("memberId", memberIdInput.value.trim());
            body.set("phone", document.getElementById("signInPhone").value.trim());
            const response = await fetch(`${API_BASE_URL}/api/member-app`, {
                method: "POST", body, headers: { "X-Workspace": selectedWorkspace }
            });
            const data = await response.json();
            if (!response.ok || !data.token?.startsWith("web_")) {
                throw new Error(data.error || "Unable to sign in.");
            }
            sessionStorage.setItem("memberToken", data.token);
            sessionStorage.setItem("workspace", selectedWorkspace);
            sessionStorage.setItem("workspaceId", selectedWorkspace);
            sessionStorage.removeItem("renewalMode");
            const requestId = new URLSearchParams(location.search).get("paymentRequest");
            if (requestId && /^[a-z0-9-]{1,128}$/i.test(requestId)) {
                const checkout = new URL("payment.html", location.href);
                checkout.searchParams.set("requestId", requestId);
                checkout.searchParams.set("paymentReturn", "hitpay");
                location.replace(checkout);
            } else {
                location.replace("dashboard.html");
            }
        } catch (error) {
            message.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });
} else if (!portalSettings?.pinLogin) {
    loadWorkspaces();
}
gymSelect.addEventListener("change", () => {
    selectedWorkspace = gymSelect.value;
    confirmGymButton.disabled = !selectedWorkspace;
    message.textContent = "";
    loginForm.style.display = "none";
    clearEmailVerification();
});

confirmGymButton.addEventListener("click", () => {
    if (!selectedWorkspace) {
        message.textContent = "Please select your gym first.";
        return;
    }
    sessionStorage.setItem("workspace", selectedWorkspace);
    sessionStorage.setItem("workspaceId", selectedWorkspace);
    loginForm.style.display = "block";
    message.textContent = "Enter your registered email address to sign in.";
    emailInput.focus();
});

function updateControls() {
    if (registrationToken && Date.now() >= verifiedUntil) {
        registrationToken = "";
        otpMessage.textContent = "Verification expired. Please request a new OTP.";
    }
    const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
    sendOtpButton.disabled = otpBusy || remaining > 0 || Boolean(registrationToken);
    sendOtpButton.textContent = otpOperation === "send"
        ? "Sending Email OTP..."
        : registrationToken
            ? "Email Verified"
            : remaining
                ? `Resend OTP (${remaining}s)`
                : "Send Email OTP";
    loginButton.disabled = otpBusy || !/^\d{6}$/.test(otpInput.value.trim());
    loginButton.textContent = otpOperation === "verify" ? "Verifying..." : "Verify OTP / Login";
}

function clearEmailVerification() {
    if (!registrationToken) return;
    registrationToken = "";
    verifiedUntil = 0;
    otpInput.value = "";
    otpMessage.textContent = "Email changed. Request a new OTP.";
    updateControls();
}

emailInput.addEventListener("input", clearEmailVerification);
otpInput.addEventListener("input", updateControls);

sendOtpButton.addEventListener("click", async () => {
    if (otpBusy) return;
    if (!emailInput.value.trim() || !emailInput.reportValidity()) return;
    otpBusy = true;
    otpOperation = "send";
    registrationToken = "";
    const requestedEmail = emailInput.value.trim().toLowerCase();
    updateControls();
    otpMessage.textContent = "Requesting an email code...";
    const form = new FormData();
    form.set("action", "request-otp");
    form.set("purpose", "login");
    form.set("email", requestedEmail);
    try {
        const response = await fetch(`${API_BASE_URL}/api/member-app`, {
            method: "POST",
        headers: { "X-Workspace": selectedWorkspace },
        body: form
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to send the email OTP.");
        resendAt = Date.now() + 60000;
        otpMessage.textContent = emailInput.value.trim().toLowerCase() === requestedEmail
            ? "Check your email for the 6-digit code. It expires in 5 minutes."
            : "Your email changed. Request a new code.";
    } catch (error) {
        otpMessage.textContent = error.message || "Unable to send the email OTP.";
    } finally {
        otpBusy = false;
        otpOperation = "";
        updateControls();
    }
});

loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (otpBusy) return;
    const email = emailInput.value.trim().toLowerCase();
    const otp = otpInput.value.trim();
    if (!selectedWorkspace || !email) {
        message.textContent = "Select your gym and enter your registered email address.";
        return;
    }
    if (!/^\d{6}$/.test(otp)) {
        otpMessage.textContent = "Enter the 6-digit OTP from your email.";
        return;
    }
    otpBusy = true;
    otpOperation = "verify";
    updateControls();
    loginButton.disabled = true;
    message.textContent = "Signing in...";
    const form = new FormData();
    form.set("action", "verify-otp");
    form.set("purpose", "login");
    form.set("email", email);
    form.set("otp", otp);
    try {
        const response = await fetch(`${API_BASE_URL}/api/member-app`, {
            method: "POST",
        headers: { "X-Workspace": selectedWorkspace },
        body: form
        });
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || "Unable to sign in.");
        }
        if (!data.token) throw new Error("Login response is incomplete. Please try again.");
        sessionStorage.setItem("memberToken", data.token);
        sessionStorage.setItem("workspace", selectedWorkspace);
        sessionStorage.setItem("workspaceId", selectedWorkspace);
        const returnRequest = new URLSearchParams(window.location.search).get("paymentRequest");
        if (returnRequest && /^[a-z0-9-]{1,128}$/i.test(returnRequest)) {
            const next = new URL("payment.html", window.location.href);
            next.searchParams.set("requestId", returnRequest);
            next.searchParams.set("paymentReturn", "hitpay");
            if (new URLSearchParams(window.location.search).get("type") === "registration") {
                sessionStorage.setItem(`registrationCheckout:${returnRequest}`, data.token);
                next.searchParams.set("type", "registration");
            }
            window.location.replace(next);
        } else {
            window.location.replace("dashboard.html");
        }
    } catch (error) {
        message.textContent = error.message || "Unable to sign in.";
    } finally {
        otpBusy = false;
        otpOperation = "";
        loginButton.disabled = false;
        updateControls();
    }
});

setInterval(updateControls, 1000);
updateControls();
