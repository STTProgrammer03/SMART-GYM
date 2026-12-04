(() => {
    const settings = window.MEMBER_PORTAL_SETTINGS;
    if (!settings?.renewalLookup) return;
    const get = id => document.getElementById(id);
    const form = get("renewalLookupForm");
    const panel = get("renewalLookupPanel");
    const message = get("message");
    const title = get("portalActionTitle");
    const params = new URLSearchParams(location.search);
    panel.hidden = false;
    get("portalGymName").textContent = settings.gymName;
    function showRenewal() {
        panel.hidden = false;
        title.textContent = "Renew membership";
        get("loginSubtitle").textContent = "Enter the phone number and Member ID registered with your gym.";
        get("loginForm").style.display = "none";
        message.textContent = "";
    }
    showRenewal();

    get("showAccountLogin").addEventListener("click", () => {
        panel.hidden = true;
        title.textContent = "Sign in to your account";
        get("loginSubtitle").textContent = "Verify your email to view your profile and payment history.";
        get("confirmGymButton").disabled = false;
        get("confirmGymButton").click();
        get("backToRenewal").hidden = false;
    });
    get("backToRenewal").addEventListener("click", showRenewal);
    if (params.has("paymentRequest")) get("showAccountLogin").click();

    form.addEventListener("submit", async event => {
        event.preventDefault();
        const button = event.submitter || form.querySelector("button");
        button.disabled = true;
        message.textContent = "";
        const body = new FormData();
        body.set("action", "renewal-lookup");
        body.set("phone", get("renewalPhone").value);
        body.set("memberId", get("renewalMemberId").value);
        try {
            const headers = { "X-Workspace": settings.workspaceId };
            const currentToken = sessionStorage.getItem("memberToken");
            if (currentToken?.startsWith("web_")) headers.Authorization = `Bearer ${currentToken}`;
            const response = await fetch("/api/member-app", {
                method: "POST", body, headers
            });
            const result = await response.json();
            if (!response.ok || !result.token) throw new Error(result.error || "Unable to find your membership.");
            sessionStorage.setItem("memberToken", result.token);
            sessionStorage.setItem("workspace", settings.workspaceId);
            sessionStorage.setItem("workspaceId", settings.workspaceId);
            sessionStorage.setItem("renewalMode", "true");
            const renewal = params.get("renewalRequest");
            if (renewal && /^[a-z0-9-]{1,128}$/i.test(renewal)) {
                const checkout = new URL("payment.html", location.href);
                checkout.searchParams.set("requestId", renewal);
                checkout.searchParams.set("paymentReturn", "hitpay");
                location.replace(checkout);
            } else {
                location.replace("membership.html");
            }
        } catch (error) {
            message.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });
})();
