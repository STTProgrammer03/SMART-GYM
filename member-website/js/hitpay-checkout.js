(() => {
    const params = new URLSearchParams(location.search);
    const requestId = params.get("requestId");
    const token = sessionStorage.getItem(`registrationCheckout:${requestId}`) || sessionStorage.getItem("memberToken");
    const workspace = window.MEMBER_PORTAL_SETTINGS?.workspaceId || sessionStorage.getItem("workspace") || sessionStorage.getItem("memberWorkspace");
    const get = id => document.getElementById(id);
    const status = get("checkoutStatus");
    const continueButton = get("continueHitPay");
    const checkButton = get("checkHitPay");
    const counterButton = get("queueCounterPayment");
    const signIn = get("checkoutSignIn");
    const money = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
    let kind;
    let savedStatus;
    let busy = false;

    function offerSignIn() {
        const url = new URL("index.html", location.href);
        url.searchParams.set("paymentRequest", requestId);
        if (params.get("type") === "registration") url.searchParams.set("type", "registration");
        signIn.href = url.href;
        signIn.hidden = false;
        continueButton.hidden = counterButton.hidden = checkButton.hidden = true;
        const fixedGym = window.MEMBER_PORTAL_SETTINGS?.workspaceId;
        if (fixedGym && params.get("type") !== "renewal" && !token?.startsWith("renew_")) {
            get("checkoutRestartRegistration").hidden = false;
        }
        const registration = params.get("type") === "registration";
        signIn.textContent = registration ? "Recover registration checkout" : "Sign in to continue";
        status.textContent = registration ? "This registration checkout lost its session. Recover it using the email you registered with."
            : "Your checkout session has ended. Sign in to recover this payment.";
    }

    async function request(action) {
        const body = new FormData();
        body.set("action", action);
        body.set("requestId", requestId);
        if (action === "pay-membership") body.set("paymentMethod", "HITPAY");
        const response = await fetch(`${window.MEMBER_API_BASE_URL}/api/member-app`, {
            method: "POST", body, signal: AbortSignal.timeout(30000),
            headers: { Authorization: `Bearer ${token}`, "X-Workspace": workspace }
        });
        const result = await response.json();
        if (response.status === 401) offerSignIn();
        if (!response.ok) throw new Error(result.error || result.message || "Unable to load payment.");
        return result;
    }

    function showReceipt() {
        const url = new URL("receipt.html", location.href);
        url.searchParams.set("requestId", requestId);
        location.replace(url);
    }

    async function run(action) {
        if (busy) return;
        busy = continueButton.disabled = checkButton.disabled = counterButton.disabled = true;
        try {
            if (action === "payment-summary") {
                const result = await request(action);
                kind = result.kind;
                savedStatus = result.paymentStatus;
                get("checkoutTitle").textContent = kind === "RENEW" ? "Renew membership" : "New membership payment";
                get("checkoutPlan").textContent = result.planName;
                get("checkoutFee").textContent = money.format(result.priceCents / 100);
                get("checkoutTotal").textContent = money.format(result.amountCents / 100);
                get("checkoutRegistration").textContent = money.format(result.registrationFeeCents / 100);
                get("registrationLabel").hidden = get("checkoutRegistration").hidden = kind !== "REGISTER";
                get("checkoutSummary").hidden = false;
                if (result.paymentMethod === "NEXGO_N86") {
                    if (result.paymentStatus === "PAID") return showReceipt();
                    continueButton.hidden = counterButton.hidden = true;
                    checkButton.hidden = false;
                    checkButton.textContent = "Refresh payment status";
                    status.textContent = result.paymentStatus === "PENDING"
                        ? `Show this reference to staff at the counter: ${result.counterReference}`
                        : "Ask staff to check the terminal before retrying payment.";
                    return;
                }
                counterButton.hidden = !result.counterAvailable || Boolean(result.paymentMethod);
                continueButton.hidden = false;
                get("onlinePaymentLabel").textContent = savedStatus === "PENDING" ? "Resume online payment" : "Pay online";
                if (savedStatus === "PAID" || (params.get("paymentReturn") === "hitpay" && savedStatus)) {
                    checkButton.hidden = false;
                    status.textContent = "Checking with HitPay…";
                        return await check();
                }
                checkButton.hidden = !savedStatus;
                status.textContent = savedStatus === "PENDING"
                    ? "Waiting for payment. Resume checkout or check status."
                    : savedStatus === "UNKNOWN" ? "Payment status is unclear. Check status before retrying."
                    : "";
                return;
            }
            if (action === "check-payment-status") return await check();
            if (action === "queue-counter-payment") {
                const result = await request(action);
                if (!result.success) throw new Error(result.message || "Could not request counter payment.");
                return await loadCounterStatus();
            }
            status.textContent = "Opening HitPay…";
            const result = await request("pay-membership");
            if (result.success && result.paymentStatus === "PAID") return showReceipt();
            if (result.success && result.paymentStatus === "PENDING" && result.checkoutUrl) {
                const checkout = new URL(result.checkoutUrl);
                if (checkout.protocol !== "https:" || !(checkout.hostname === "hit-pay.com" || checkout.hostname.endsWith(".hit-pay.com"))) {
                    throw new Error("The payment provider returned an invalid checkout link.");
                }
                location.assign(checkout);
                return;
            }
            checkButton.hidden = false;
            status.textContent = result.message || "Checkout is unavailable. Check the payment status before retrying.";
        } catch (error) {
            if (signIn.hidden) status.textContent = error.message || "Unable to check payment.";
        } finally {
            busy = continueButton.disabled = checkButton.disabled = counterButton.disabled = false;
        }
    }

    async function check() {
        status.textContent = "Checking with HitPay…";
        const result = await request("check-payment-status");
        if (result.success === true && result.paymentStatus === "PAID") return showReceipt();
        status.textContent = result.paymentStatus === "PENDING" ? "Waiting for payment confirmation." : result.message || "Payment is awaiting confirmation.";
    }

    continueButton.addEventListener("click", () => void run("pay-membership"));
    function loadCounterStatus() {
        busy = false;
        return run("payment-summary");
    }
    counterButton.addEventListener("click", () => void run("queue-counter-payment"));
    checkButton.addEventListener("click", () => void run(checkButton.textContent === "Refresh payment status"
        ? "payment-summary" : "check-payment-status"));
    if (!requestId) status.textContent = "Open your membership checkout from the Member Portal.";
    else if (!token || !workspace) offerSignIn();
    else void run("payment-summary");
})();
