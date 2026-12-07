const API_BASE_URL = window.MEMBER_API_BASE_URL ?? "";

const token = sessionStorage.getItem("memberToken");
const workspace = sessionStorage.getItem("workspace") || "";
const photoInput = document.getElementById("photo");
const photoPreview = document.getElementById("editPhotoPreview");
let photoUrl;

function showPhoto(blob) {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = URL.createObjectURL(blob);
    photoPreview.src = photoUrl;
    photoPreview.hidden = false;
}

async function loadCurrentPhoto() {
    try {
        const response = await fetch(`${API_BASE_URL}/api/member-app?view=photo`, { headers: authHeaders() });
        if (!response.ok) return;
        const blob = await response.blob();
        if (!photoInput.files.length) showPhoto(blob);
    } catch {
        // The default avatar remains visible if the current photo is unavailable.
    }
}

photoInput.addEventListener("change", () => {
    const file = photoInput.files[0];
    if (file && file.size <= 5 * 1024 * 1024 && /^image\/(jpeg|png|webp)$/.test(file.type)) {
        showPhoto(file);
    }
});

function authHeaders() {
    return {
        Authorization: `Bearer ${token}`,
        ...(workspace ? { "X-Workspace": workspace } : {})
    };
}


// Check login

if (!token) {
    window.location.href = "index.html";
}


// ==========================================
// LOAD PROFILE
// ==========================================

async function loadProfile() {

    try {

        const response = await fetch(
            `${API_BASE_URL}/api/member-app?view=me`,
            {
                method: "GET",
                headers: authHeaders()
            }
        );

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.error || "Unable to load profile."
            );
        }


        document.getElementById("fullName").value =
            data.name || "";

        document.getElementById("phone").value =
            data.phone || "";

        document.getElementById("email").value =
            data.email || "";

        document.getElementById("birthDate").value =
            data.birthDate || "";

        document.getElementById("memberId").value =
            data.memberId || "";

        if (data.photoKey) void loadCurrentPhoto();

    } catch (error) {

        console.error(error);

        document.getElementById(
            "editProfileMessage"
        ).textContent = error.message;

    }

}


// ==========================================
// SAVE PROFILE
// ==========================================

const editProfileForm =
    document.getElementById("editProfileForm");


editProfileForm.addEventListener(
    "submit",
    async (event) => {

        event.preventDefault();


        const message =
            document.getElementById(
                "editProfileMessage"
            );


        const email =
            document.getElementById("email").value.trim();


        const birthDate =
            document.getElementById("birthDate").value;


        message.textContent =
            "Saving changes...";


        const formData =
            new FormData();


        formData.append(
            "action",
            "update-profile"
        );

        formData.append(
    "name",
    document.getElementById("fullName").value
);

formData.append(
    "phone",
    document.getElementById("phone").value
);


        formData.append(
            "email",
            email
        );


        formData.append(
            "birthDate",
            birthDate
        );

if (photoInput.files.length > 0) {
    formData.append("photo", photoInput.files[0]);
}


        try {

            const response = await fetch(
                `${API_BASE_URL}/api/member-app`,
                {
                    method: "POST",

                    headers: authHeaders(),

                    body: formData
                }
            );


            const data =
                await response.json();


            if (!response.ok) {

                if (response.status === 401) {
                    sessionStorage.removeItem("memberToken");
                    window.location.replace("index.html");
                    return;
                }

                throw new Error(
                    data.error ||
                    "Unable to save profile."
                );

            }


           message.textContent = "";

showProfileSuccessPopup();


        } catch (error) {

            console.error(error);

            message.textContent =
                error.message;

            message.style.color =
                "#dc3545";

        }

    }
);


// Start

loadProfile();

// Load current member information

async function loadProfile() {

    try {

        const response = await fetch(
            `${API_BASE_URL}/api/member-app?view=me`,
            {
                method: "GET",
                headers: authHeaders()
            }
        );


        const data = await response.json();


        if (!response.ok) {

            throw new Error(
                data.error || "Unable to load profile."
            );

        }


        // Fill the form

        document.getElementById("fullName").value =
            data.name || "";


        document.getElementById("phone").value =
            data.phone || "";


        document.getElementById("email").value =
            data.email || "";


        document.getElementById("birthDate").value =
            data.birthDate || "";


        document.getElementById("memberId").value =
            data.memberId || "";


        // ==========================================
        // LOAD REAL PROFILE PHOTO
        // ==========================================

const profilePhoto =
    document.getElementById("profilePhoto");

const profileIcon =
    document.getElementById("profileIcon");

if (data.photoKey) {

    profilePhoto.src =
        `${API_BASE_URL}/api/member-app?view=photo`;

    profilePhoto.style.display = "block";

    profileIcon.style.display = "none";


    profilePhoto.onerror = () => {

        profilePhoto.style.display = "none";

        profileIcon.style.display = "flex";

    };

}


    } catch (error) {

        console.error(error);

        document.getElementById(
            "editProfileMessage"
        ).textContent = error.message;

    }

}




loadProfile();

function showProfileSuccessPopup() {

    const popup = document.createElement("div");

    popup.className = "profile-success-overlay";

    popup.innerHTML = `
        <div class="profile-success-popup">

            <div class="profile-success-icon">
                ✓
            </div>

            <h2>
                Profile Saved!
            </h2>

            <p>
                Your profile has been updated successfully.
            </p>

            <button id="profileSuccessOk">
                OK
            </button>

        </div>
    `;

    document.body.appendChild(popup);


    document
        .getElementById("profileSuccessOk")
        .addEventListener("click", () => {

            window.location.href =
                "profile.html";

        });

}
