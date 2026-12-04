(() => {
    const requestId = new URLSearchParams(location.search).get("requestId");
    const token = sessionStorage.getItem(`registrationCheckout:${requestId}`) || sessionStorage.getItem("memberToken");
    const renewalOnly = token?.startsWith("renew_");
    const workspace = sessionStorage.getItem("workspace") || sessionStorage.getItem("memberWorkspace");
    const get = id => document.getElementById(id);
    const subtitle = get("receiptSubtitle");
    const status = get("receiptMessage");
    const headers = { Authorization: `Bearer ${token}`, "X-Workspace": workspace };
    const money = cents => (cents / 100).toFixed(2);
    const parse = value => {
        try { return JSON.parse(value || "null"); } catch { return null; }
    };

    function renderReceipt(payment) {
        const gymSale = parse(payment.gymReceipt);
        const snapshot = parse(payment.receiptSnapshot);
        const settings = gymSale?.settings || snapshot?.settings || parse(payment.receiptSettings) || {};
        const taxBps = snapshot?.settings?.membershipTaxable ? Number(settings.taxBps) || 0 : 0;
        const items = gymSale?.items ?? (snapshot?.items || [{ name: payment.planName || "Gym membership", cents: payment.amountCents }])
            .map(item => ({ name: item.name, quantity: 1, unitCents: item.cents, taxBps }));
        const paidAt = new Date(payment.gymReceiptPaidAt || payment.verifiedAt || payment.updatedAt || payment.createdAt);
        if (Number.isFinite(paidAt.getTime())) {
            const timeZone = "Asia/Kuala_Lumpur";
            get("receiptDate").textContent = new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "short" }).format(paidAt);
            get("receiptDateTime").textContent = new Intl.DateTimeFormat("en-GB", {
                timeZone, day: "2-digit", month: "2-digit", year: "numeric",
                hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true
            }).format(paidAt);
        }
        get("receiptCompany").textContent = settings.company || payment.gymName || "SMART GYM";
        get("receiptRegistration").textContent = settings.registration ? `(${settings.registration})` : "";
        get("receiptAddress").textContent = settings.address || "";
        get("receiptSst").textContent = settings.sst ? `SST No. ${settings.sst}` : "";
        get("receiptCustomer").textContent = gymSale?.customer || snapshot?.customerName || payment.customerName || "";
        get("receiptInvoice").textContent = gymSale?.invoiceNumber || payment.invoiceNo;
        get("receiptReference").hidden = !gymSale?.reference;
        if (gymSale?.reference) get("receiptReference").textContent = `Ref. ${gymSale.reference}`;
        get("receiptCount").textContent = `Total Item: ${items.reduce((count, item) => count + item.quantity, 0)}`;
        const showTaxLegend = gymSale ? Number(settings.taxBps) > 0 : taxBps > 0;
        get("receiptTaxLegend").textContent = showTaxLegend ? "Z: Exempt   S: Taxable" : "";
        let subtotal = 0;
        let total = 0;
        const rates = new Set();
        const rows = items.map(item => {
            const gross = item.quantity * item.unitCents;
            const net = Math.round(gross * 10000 / (10000 + item.taxBps));
            subtotal += net;
            total += gross;
            if (item.taxBps > 0) rates.add(item.taxBps);
            const row = document.createElement("tr");
            for (const text of [item.name, String(item.quantity), money(item.unitCents), money(net) + (showTaxLegend ? item.taxBps > 0 ? " S" : " Z" : "")]) {
                const cell = row.insertCell();
                cell.textContent = text;
            }
            return row;
        });
        get("receiptItems").replaceChildren(...rows);
        const paid = gymSale?.tenderCents ?? total;
        get("receiptTotal").textContent = money(total);
        get("receiptAmount").textContent = money(paid);
        get("receiptChange").textContent = money(paid - total);
        const breakdown = gymSale || snapshot?.settings ? [["Sub Total RM", money(subtotal)]] : [];
        if (rates.size) breakdown.push([rates.size === 1 ? `Sales Tax (${[...rates][0] / 100}%)` : "Sales Tax", money(total - subtotal)]);
        get("receiptBreakdown").replaceChildren(...breakdown.map(([label, amount]) => {
            const row = document.createElement("div");
            row.className = "receipt-pair";
            const caption = document.createElement("span");
            caption.textContent = label;
            const value = document.createElement("span");
            value.textContent = amount;
            row.append(caption, value);
            return row;
        }));
        if (payment.gymReceiptRefundedAt) {
            get("receiptNote").textContent = `Refunded ${new Intl.DateTimeFormat("en-GB", {
                timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium", timeStyle: "short"
            }).format(new Date(payment.gymReceiptRefundedAt))}`;
        } else if (!gymSale && !snapshot?.settings) {
            get("receiptNote").textContent = "Historical payment. A tax breakdown was not recorded.";
        }
    }

    async function showSandboxRenewalPreview(payments) {
        const paidAt = payment => Date.parse(payment.verifiedAt || payment.updatedAt || payment.createdAt);
        const renewals = payments.filter(payment => payment.kind === "RENEW"
            && payment.paymentStatus === "PAID" && payment.paymentEnvironment === "sandbox"
            && payment.membershipApprovalStatus === "PENDING")
            .sort((a, b) => paidAt(a) - paidAt(b));
        const response = await fetch(`${API_BASE_URL}/api/member-app?view=me`, { headers, cache: "no-store" });
        if (!response.ok) return;
        const { membership } = await response.json();
        const currentExpiry = membership?.validEnd;
        let projectedExpiry = currentExpiry;
        const counted = new Set();
        for (const renewal of renewals) {
            if (counted.has(renewal.requestId)) continue;
            const date = paidAt(renewal);
            if (!Number.isFinite(date)) continue;
            const period = projectRenewalPeriod(projectedExpiry, renewal, date);
            if (!period) continue;
            projectedExpiry = period.end;
            counted.add(renewal.requestId);
        }
        if (!counted.size) return;
        get("sandboxCurrentExpiry").textContent = Number.isFinite(Date.parse(currentExpiry))
            ? renewalDateFormat.format(new Date(currentExpiry)) : "No recorded expiry";
        get("sandboxProjectedExpiry").textContent = renewalDateFormat.format(projectedExpiry);
        get("sandboxRenewalCount").textContent = `${counted.size} paid test renewal${counted.size === 1 ? "" : "s"} included in this preview.`;
        get("sandboxRenewalPreview").hidden = false;
    }

    async function showVerifiedReceipt() {
        if (!requestId || !token || !workspace) {
            subtitle.textContent = "Open your payment from the Member Portal to view its receipt.";
            return;
        }
        const query = new URLSearchParams({ view: renewalOnly ? "renewal-receipt" : "payments", requestId });
        if (renewalOnly) {
            get("receiptBack").href = "index.html";
            get("receiptBack").textContent = "Back to member portal";
        }
        const response = await fetch(`${API_BASE_URL}/api/member-app?${query}`, { headers, cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to load payment details.");
        const payment = data.payments?.find(item => String(item.requestId) === requestId && item.paymentStatus === "PAID"
            && ["HITPAY", "NEXGO_N86"].includes(item.paymentMethod));
        if (!payment) {
            subtitle.textContent = "Payment is awaiting confirmation. A receipt will be available once confirmed.";
            return;
        }
        if (payment.paymentMethod === "NEXGO_N86" && !parse(payment.gymReceipt)) {
            subtitle.textContent = "Payment approved. Your receipt will be available when the gym records the sale.";
            return;
        }
        renderReceipt(payment);
        const sandboxPayment = payment.paymentEnvironment === "sandbox";
        get("receiptHeading").textContent = sandboxPayment ? "SANDBOX INVOICE" : "INVOICE";
        get("receiptMethod").textContent = payment.paymentMethod === "NEXGO_N86" ? "Paid Card"
            : sandboxPayment ? "Paid (HitPay Sandbox)" : "Paid HitPay";
        subtitle.textContent = sandboxPayment
            ? "Sandbox payment confirmed. No money was collected."
            : "Payment confirmed. Print this receipt or save it as PDF.";
        get("printableReceipt").hidden = false;
        get("printReceipt").hidden = false;
        const approval = payment.membershipApprovalStatus;
        status.textContent = sandboxPayment && approval === "APPROVED" ? "Membership updated in the U Fitness preview."
            : sandboxPayment ? "Test checkout completed."
            : approval === "APPROVED" ? "Membership updated."
            : approval === "REJECTED" ? "Membership request declined. Contact your gym."
            : window.MEMBER_PORTAL_SETTINGS?.autoActivation
                ? "Payment confirmed. Your membership is being updated automatically."
                : "Awaiting gym approval.";
        if (payment.kind === "RENEW") {
            get("renewAgain").hidden = false;
            if (!renewalOnly && sandboxPayment && approval === "PENDING") {
                try {
                    await showSandboxRenewalPreview(data.payments);
                } catch (error) {
                    console.warn("Unable to calculate the test renewal preview:", error);
                }
            }
        }
    }

    get("printReceipt").addEventListener("click", () => window.print());
    showVerifiedReceipt().catch(error => { subtitle.textContent = error.message || "Could not verify the receipt."; });
})();
