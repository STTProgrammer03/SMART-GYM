(() => {
    const settings = window.MEMBER_PORTAL_SETTINGS;
    if (!settings?.pinLogin) return;

    const get = id => document.getElementById(id);
    const message = get("message");
    const identifier = get("memberIdentifier");
    const pinForm = get("pinLoginForm");
    document.querySelector(".gym-selection").hidden = true;
    get("pinLoginPanel").hidden = false;
    get("loginSubtitle").textContent = `Sign in to ${settings.gymName} with your phone number and PIN.`;

    async function submit(fields, button, onSuccess) {
        button.disabled = true;
        message.textContent = "";
        try {
            const form = new FormData();
            for (const [key, value] of Object.entries(fields)) form.set(key, value);
            const response = await fetch("/api/member-app", {
                method: "POST", body: form, headers: { "X-Workspace": settings.workspaceId }
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Unable to complete your request.");
            onSuccess(result);
        } catch (error) {
            message.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    }

    pinForm.addEventListener("submit", event => {
        event.preventDefault();
        submit({
            action: "pin-login", identifierType: "phone", identifier: identifier.value, pin: get("memberPin").value
        }, event.submitter || pinForm.querySelector("button"), result => {
            if (!result.token) throw new Error("Unable to sign in.");
            sessionStorage.setItem("memberToken", result.token);
            sessionStorage.setItem("workspace", settings.workspaceId);
            sessionStorage.setItem("workspaceId", settings.workspaceId);
            const request = new URLSearchParams(location.search).get("paymentRequest");
            if (request && /^[a-z0-9-]{1,128}$/i.test(request)) {
                const url = new URL("payment.html", location.href);
                url.searchParams.set("requestId", request);
                url.searchParams.set("paymentReturn", "hitpay");
                location.replace(url);
            } else {
                location.replace("dashboard.html");
            }
        });
    });

    const email = get("pinEmail");
    const sendCode = get("sendPinCode");
    sendCode.addEventListener("click", () => {
        if (!email.reportValidity()) return;
        submit({ action: "request-otp", purpose: "pin-setup", email: email.value }, sendCode, () => {
            message.textContent = "If your email is registered, you'll receive a code.";
            get("pinOtp").focus();
        });
    });
    const setupForm = get("pinSetupForm");
    setupForm.addEventListener("submit", event => {
        event.preventDefault();
        submit({
            action: "verify-otp", purpose: "pin-setup", email: email.value,
            otp: get("pinOtp").value, pin: get("newPin").value
        }, event.submitter || setupForm.querySelector('button[type="submit"]'), () => {
            setupForm.reset();
            setupForm.closest("details").open = false;
            message.textContent = "PIN saved. Sign in with your phone number and PIN.";
            identifier.focus();
        });
    });
})();
