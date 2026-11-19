const form = document.getElementById("receiptForm");
const input = document.getElementById("receipt");
const preview = document.getElementById("receiptPreview");
const button = document.getElementById("submitReceipt");
const message = document.getElementById("receiptMessage");
const requestId = new URLSearchParams(window.location.search).get("requestId");
const requestType = new URLSearchParams(window.location.search).get("type") || "registration";
const token = sessionStorage.getItem("memberToken");
const workspace = sessionStorage.getItem("workspace") || sessionStorage.getItem("memberWorkspace");
let previewUrl;

if (requestType === "renewal") {
    document.getElementById("receiptSubtitle").textContent = "Your HitPay payment was successful. Upload your receipt and submit your membership renewal.";
}

if (!requestId || !token) {
    message.textContent = "Your registration session has expired. Please sign in again.";
    button.disabled = true;
}

input.addEventListener("change", () => {
    const file = input.files[0];
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    preview.hidden = true;
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
        input.value = "";
        message.textContent = "Choose a JPEG, PNG or WebP receipt smaller than 5 MB.";
        return;
    }
    previewUrl = URL.createObjectURL(file);
    preview.src = previewUrl;
    preview.hidden = false;
    message.textContent = "Receipt selected. Click Submit to Admin when ready.";
});

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const receipt = input.files[0];
    if (!receipt || !requestId || !token) return;
    button.disabled = true;
    message.textContent = "Submitting your receipt to the admin...";
    const body = new FormData();
    body.set("action", requestType === "renewal" ? "confirm-renewal" : "complete-registration");
    body.set("requestId", requestId);
    body.set("receipt", receipt);
    try {
        const response = await fetch(`${API_BASE_URL}/api/member-app`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, ...(workspace ? { "X-Workspace": workspace } : {}) },
            body
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Unable to submit your receipt.");
        message.textContent = result.message || "Submitted to admin successfully.";
        message.style.color = "#027a48";
        form.reset();
        preview.hidden = true;
        window.setTimeout(() => window.location.replace("dashboard.html"), 800);
    } catch (error) {
        message.textContent = error.message;
        message.style.color = "#b42318";
        button.disabled = false;
    }
});
