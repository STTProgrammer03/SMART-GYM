const API_BASE_URL =
    ["localhost", "127.0.0.1", "[::1]", "::1"].includes(window.location.hostname)
        ? "http://localhost:3000"
        : "https://membership-api.smartgogo.net";
const gymSearch = document.getElementById("gymSearch");
const gymSuggestions = document.getElementById("gymSuggestions");
const confirmGymButton = document.getElementById("confirmGymButton");
const loginForm = document.getElementById("loginForm");
const emailInput = document.getElementById("email");
const otpInput = document.getElementById("otp");
const sendOtpButton = document.getElementById("sendOtpButton");
const otpMessage = document.getElementById("otpMessage");
const loginButton = loginForm.querySelector('button[type="submit"]');
const message = document.getElementById("message");
let selectedWorkspace = "";
let workspaces = [];
let selectedWorkspaceRecord = null;
let registrationToken = "";
let otpBusy = false;
let otpOperation = "";
let resendAt = 0;
let verifiedUntil = 0;

function renderWorkspaces() {
    const query = gymSearch.value.trim().toLowerCase();
    selectedWorkspace = "";
    selectedWorkspaceRecord = null;
    confirmGymButton.disabled = true;
    const matches = workspaces.filter(workspace =>
        String(workspace.name || "").toLowerCase().includes(query)
    );
    gymSuggestions.replaceChildren();
    if (!matches.length) {
        const empty = document.createElement("div");
        empty.className = "gym-suggestion-empty";
        empty.textContent = "No gym found";
        gymSuggestions.append(empty);
    } else {
        matches.forEach(workspace => {
            const option = document.createElement("button");
            option.type = "button";
            option.className = "gym-suggestion";
            option.setAttribute("role", "option");
            option.textContent = workspace.name;
            option.addEventListener("click", () => selectWorkspace(workspace));
            gymSuggestions.append(option);
        });
    }
    gymSuggestions.hidden = false;
}

function selectWorkspace(workspace) {
    selectedWorkspaceRecord = workspace;
    selectedWorkspace = String(workspace.code || workspace.id || "");
    gymSearch.value = workspace.name;
    gymSuggestions.hidden = true;
    confirmGymButton.disabled = !selectedWorkspace;
    message.textContent = "";
}

async function loadWorkspaces() {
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
}

loadWorkspaces();
gymSearch.addEventListener("input", renderWorkspaces);
document.addEventListener("click", event => {
    if (!event.target.closest(".gym-autocomplete")) gymSuggestions.hidden = true;
});

confirmGymButton.addEventListener("click", () => {
    if (!selectedWorkspace || !selectedWorkspaceRecord) {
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
        window.location.replace("dashboard.html");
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
