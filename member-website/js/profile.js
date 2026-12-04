const API_BASE_URL = window.MEMBER_API_BASE_URL ?? "";
const token = sessionStorage.getItem("memberToken");
const workspace = sessionStorage.getItem("workspace");
const get = id => document.getElementById(id);

async function loadProfile() {
    if (!token) {
        location.replace("index.html");
        return;
    }
    const headers = { Authorization: `Bearer ${token}`, ...(workspace ? { "X-Workspace": workspace } : {}) };
    const response = await fetch(`${API_BASE_URL}/api/member-app?view=me`, { headers });
    if (response.status === 401) {
        location.replace("index.html");
        return;
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load profile.");

    get("profileName").textContent = data.name || "Member";
    const membershipId = get("profileMemberId");
    const hasMemberId = data.approved && data.memberId;
    membershipId.textContent = hasMemberId ? `Member ID: ${data.memberId}` : "Member ID not assigned yet";
    membershipId.dataset.assigned = String(Boolean(hasMemberId));
    membershipId.hidden = false;
    get("profilePhone").textContent = data.phone || "Not provided";
    get("profileEmail").textContent = data.email || "Not provided";
    get("profileBirthDate").textContent = data.birthDate || "Not provided";

    if (data.photoKey) {
        const photoResponse = await fetch(`${API_BASE_URL}/api/member-app?view=photo`, { headers });
        if (!photoResponse.ok) return;
        const photo = get("profilePhoto");
        const url = URL.createObjectURL(await photoResponse.blob());
        try {
            photo.src = url;
            await photo.decode();
            photo.style.display = "block";
            get("profileIcon").hidden = true;
        } finally {
            URL.revokeObjectURL(url);
        }
    }
}

loadProfile().catch(error => {
    get("profileMessage").textContent = error.message || "Unable to load profile.";
});
