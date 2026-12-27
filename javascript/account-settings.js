// Account Profile, Security (Email / Password / 2FA), and Appearance Settings
// Works with Firebase Auth + Cloud Firestore (users/{uid}) + localStorage.
// @ts-ignore - URL module declarations are not included with TypeScript.
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
// @ts-ignore - URL module declarations are not included with TypeScript.
import {
    getAuth,
    onAuthStateChanged,
    updateProfile,
    updatePassword,
    verifyBeforeUpdateEmail,
    sendPasswordResetEmail,
    EmailAuthProvider,
    reauthenticateWithCredential,
    multiFactor,
    TotpMultiFactorGenerator
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
// @ts-ignore - URL module declarations are not included with TypeScript.
import {
    getFirestore,
    doc,
    onSnapshot,
    setDoc
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { t } from "./i18n.js";

const SETTINGS_KEY = "studentgpt.uiSettings";
const DEFAULT_SETTINGS = {
    theme: "light",
    accent: "#2563eb",
    accentHover: "#1d4ed8",
    density: "balanced",
    fontSize: "0.95rem",
    aiTemp: "0.4"
};

// ---- DOM: Sidebar Footer ----
const userProfileBtn = document.querySelector("#userProfileBtn");
const settingsBtn = document.querySelector("#settingsBtn");
const sidebarAvatar = document.querySelector("#sidebarAvatar");
const sidebarUserName = document.querySelector("#sidebarUserName");
const sidebarAccountType = document.querySelector("#sidebarAccountType");

// ---- DOM: Billing ----
const upgradeBtn = document.querySelector("#upgradeBtn");
const upgradeLabel = document.querySelector("#upgradeLabel");
const billingModal = document.querySelector("#billingModal");
const getProBtn = document.querySelector("#getProBtn");
const billingNotice = document.querySelector("#billingNotice");

// ---- DOM: Account Modal ----
const accountModal = document.querySelector("#accountModal");
const modalAvatarPreview = document.querySelector("#modalAvatarPreview");
const pfpFileInput = document.querySelector("#pfpFileInput");
const removePfpBtn = document.querySelector("#removePfpBtn");
const modalAccountType = document.querySelector("#modalAccountType");
const acctDisplayName = document.querySelector("#acctDisplayName");
const acctUsername = document.querySelector("#acctUsername");
const acctPhone = document.querySelector("#acctPhone");
const saveProfileBtn = document.querySelector("#saveProfileBtn");
const profileFeedback = document.querySelector("#profileFeedback");

// Security & 2FA
const currentEmailLabel = document.querySelector("#currentEmailLabel");
const acctNewEmail = document.querySelector("#acctNewEmail");
const acctEmailPassword = document.querySelector("#acctEmailPassword");
const changeEmailBtn = document.querySelector("#changeEmailBtn");
const emailFeedback = document.querySelector("#emailFeedback");

const acctCurrentPassword = document.querySelector("#acctCurrentPassword");
const acctNewPassword = document.querySelector("#acctNewPassword");
const acctConfirmPassword = document.querySelector("#acctConfirmPassword");
const changePasswordBtn = document.querySelector("#changePasswordBtn");
const sendResetEmailBtn = document.querySelector("#sendResetEmailBtn");
const passwordFeedback = document.querySelector("#passwordFeedback");

const mfaStatusLabel = document.querySelector("#mfaStatusLabel");
const mfaEnrolledList = document.querySelector("#mfaEnrolledList");
const startTotpBtn = document.querySelector("#startTotpBtn");
const totpSetupBox = document.querySelector("#totpSetupBox");
const totpSecretKeyEl = document.querySelector("#totpSecretKey");
const copyTotpSecretBtn = document.querySelector("#copyTotpSecretBtn");
const totpCodeInput = document.querySelector("#totpCodeInput");
const confirmTotpBtn = document.querySelector("#confirmTotpBtn");
const mfaFeedback = document.querySelector("#mfaFeedback");

// ---- DOM: Settings Modal ----
const settingsModal = document.querySelector("#settingsModal");
const settingsModelName = document.querySelector("#settingsModelName");
const modelBadge = document.querySelector("#modelBadge");
const themeSwatches = document.querySelectorAll("[data-theme-choice]");
const accentDots = document.querySelectorAll("[data-accent]");
const densitySelect = document.querySelector("#densitySelect");
const fontSizeSelect = document.querySelector("#fontSizeSelect");
const aiToneSelect = document.querySelector("#aiToneSelect");
const resetSettingsBtn = document.querySelector("#resetSettingsBtn");

// ---- State ----
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let pendingPhotoDataUrl = null; // undefined = unchanged, "" = removed, string = new photo
let activeTotpSecret = null;
let unsubscribeProfile = null;

// ============ HELPERS ============

function setFeedback(el, type, text) {
    if (!el) return;
    el.textContent = text || "";
    el.className = "feedback-msg" + (type ? " " + type : "");
}

function getInitials(name, email) {
    const src = (name || email || "S").trim();
    const parts = src.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return src.slice(0, 1).toUpperCase();
}

function renderAvatar(container, photoUrl, name, email) {
    if (!container) return;
    container.innerHTML = "";
    if (photoUrl) {
        const img = document.createElement("img");
        img.src = photoUrl;
        img.alt = "Profile picture";
        img.onerror = () => {
            container.textContent = getInitials(name, email);
        };
        container.appendChild(img);
    } else {
        container.textContent = getInitials(name, email);
    }
}

function applyAccountTypeBadge(el, rawType) {
    if (!el) return;
    const label = (typeof rawType === "string" && rawType.trim()) ? rawType.trim() : "Free";
    el.textContent = label;
    el.className = "account-badge " + label.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Marks the user's plan in the billing dialog. Student matches neither card.
function applyPlan(rawType) {
    const type = String(rawType || "free").trim().toLowerCase();
    const plan = { basic: "free", paid: "pro" }[type] || type;
    document.querySelectorAll("[data-plan]").forEach((card) => {
        card.classList.toggle("current", card.getAttribute("data-plan") === plan);
    });
    const canUpgrade = !["pro", "tester", "admin"].includes(plan);
    if (getProBtn) getProBtn.hidden = !canUpgrade;
    if (upgradeLabel) {
        const key = canUpgrade ? "upgrade" : "billing";
        upgradeLabel.setAttribute("data-i18n", key);
        upgradeLabel.textContent = t(key);
    }
}

function openModal(modalEl) {
    if (!modalEl) return;
    if (modalEl === settingsModal && settingsModelName && modelBadge) {
        settingsModelName.textContent = modelBadge.textContent || "qwen3-vl:8b";
    }
    modalEl.classList.add("open");
}

function closeModal(modalEl) {
    modalEl?.classList.remove("open");
}

function resizeImageToDataUrl(file, size = 128) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Could not read image file."));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error("Invalid image file."));
            img.onload = () => {
                const canvas = document.createElement("canvas");
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext("2d");
                const minSide = Math.min(img.width, img.height);
                const sx = (img.width - minSide) / 2;
                const sy = (img.height - minSide) / 2;
                ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
                resolve(canvas.toDataURL("image/jpeg", 0.82));
            };
            img.src = String(reader.result);
        };
        reader.readAsDataURL(file);
    });
}

// ============ APPEARANCE / SETTINGS ============

function loadSettings() {
    try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}

function applySettings(settings) {
    const root = document.documentElement;
    root.setAttribute("data-theme", settings.theme || DEFAULT_SETTINGS.theme);

    if (settings.density && settings.density !== "balanced") {
        root.setAttribute("data-density", settings.density);
    } else {
        root.removeAttribute("data-density");
    }

    root.style.setProperty("--accent", settings.accent || DEFAULT_SETTINGS.accent);
    root.style.setProperty("--accent-hover", settings.accentHover || DEFAULT_SETTINGS.accentHover);
    root.style.setProperty("--chat-font-size", settings.fontSize || DEFAULT_SETTINGS.fontSize);

    // Sync controls UI
    themeSwatches.forEach((btn) => {
        btn.classList.toggle("active", btn.getAttribute("data-theme-choice") === settings.theme);
    });
    accentDots.forEach((dot) => {
        dot.classList.toggle("active", dot.getAttribute("data-accent") === settings.accent);
    });
    if (densitySelect) densitySelect.value = settings.density;
    if (fontSizeSelect) fontSizeSelect.value = settings.fontSize;
    if (aiToneSelect) aiToneSelect.value = settings.aiTemp;
}

function saveSettings(partial) {
    const next = { ...loadSettings(), ...partial };
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
        // ignore
    }
    applySettings(next);
}

// Apply saved theme immediately on script load
applySettings(loadSettings());

themeSwatches.forEach((btn) => {
    btn.addEventListener("click", () => {
        saveSettings({ theme: btn.getAttribute("data-theme-choice") || "slate" });
    });
});

accentDots.forEach((dot) => {
    dot.addEventListener("click", () => {
        saveSettings({
            accent: dot.getAttribute("data-accent") || DEFAULT_SETTINGS.accent,
            accentHover: dot.getAttribute("data-accent-hover") || DEFAULT_SETTINGS.accentHover
        });
    });
});

densitySelect?.addEventListener("change", () => saveSettings({ density: densitySelect.value }));
fontSizeSelect?.addEventListener("change", () => saveSettings({ fontSize: fontSizeSelect.value }));
aiToneSelect?.addEventListener("change", () => saveSettings({ aiTemp: aiToneSelect.value }));

resetSettingsBtn?.addEventListener("click", () => {
    saveSettings({ ...DEFAULT_SETTINGS });
});

// ============ MODALS & TABS & SHOW PASSWORD ============

userProfileBtn?.addEventListener("click", () => openModal(accountModal));
settingsBtn?.addEventListener("click", () => openModal(settingsModal));
upgradeBtn?.addEventListener("click", () => {
    if (billingNotice) billingNotice.hidden = true;
    openModal(billingModal);
});
// No payment provider is connected yet, so say so instead of pretending to charge.
getProBtn?.addEventListener("click", () => {
    if (billingNotice) billingNotice.hidden = false;
});

document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-close-modal");
        closeModal(document.getElementById(id));
    });
});

[accountModal, settingsModal, billingModal].forEach((overlay) => {
    overlay?.addEventListener("click", (event) => {
        if (event.target === overlay) closeModal(overlay);
    });
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        closeModal(accountModal);
        closeModal(settingsModal);
        closeModal(billingModal);
    }
});

document.querySelectorAll(".modal-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
        const targetId = tab.getAttribute("data-tab");
        document.querySelectorAll(".modal-tab").forEach((t) => t.classList.remove("active"));
        document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
        tab.classList.add("active");
        document.getElementById(targetId)?.classList.add("active");
    });
});

// Show / Hide password toggles
document.querySelectorAll("[data-toggle-pw]").forEach((btn) => {
    btn.addEventListener("click", () => {
        const input = document.getElementById(btn.getAttribute("data-toggle-pw"));
        if (!input) return;
        const hidden = input.type === "password";
        input.type = hidden ? "text" : "password";
        btn.textContent = hidden ? "Hide" : "Show";
    });
});

// ============ PROFILE SYNC (FIRESTORE users/{uid}) ============

function syncProfileUI(user, profileData = {}) {
    const displayName = profileData.displayName || user.displayName || user.email?.split("@")[0] || "Student";
    const username = profileData.username || "";
    const photoUrl = typeof profileData.photoURL === "string" ? profileData.photoURL : (user.photoURL || "");
    const phone = profileData.phoneNumber || user.phoneNumber || "";
    const accountType = profileData.accountType || "Free";

    if (sidebarUserName) sidebarUserName.textContent = username ? `@${username.replace(/^@/, "")}` : displayName;
    renderAvatar(sidebarAvatar, photoUrl, displayName, user.email);
    renderAvatar(modalAvatarPreview, photoUrl, displayName, user.email);
    applyAccountTypeBadge(sidebarAccountType, accountType);
    applyAccountTypeBadge(modalAccountType, accountType);
    applyPlan(accountType);

    if (acctDisplayName) acctDisplayName.value = displayName;
    if (acctUsername) acctUsername.value = username ? `@${username.replace(/^@/, "")}` : "";
    if (acctPhone) acctPhone.value = phone;
    if (currentEmailLabel) currentEmailLabel.textContent = user.email || "—";
}

function renderMfaStatus(user) {
    if (!mfaStatusLabel || !mfaEnrolledList) return;
    try {
        const factors = multiFactor(user).enrolledFactors || [];
        mfaEnrolledList.innerHTML = "";

        if (!factors.length) {
            mfaStatusLabel.textContent = "Not enabled";
            return;
        }

        mfaStatusLabel.textContent = `Enabled (${factors.length} factor${factors.length > 1 ? "s" : ""})`;
        factors.forEach((factor) => {
            const row = document.createElement("div");
            row.className = "btn-row";
            row.style.justifyContent = "space-between";
            row.style.marginBottom = "6px";

            const label = document.createElement("span");
            label.className = "hint-text";
            label.style.margin = "0";
            label.textContent = `${factor.displayName || "Authenticator App"} (${factor.factorId})`;

            const removeBtn = document.createElement("button");
            removeBtn.type = "button";
            removeBtn.className = "btn-sm danger";
            removeBtn.textContent = "Disable";
            removeBtn.addEventListener("click", async () => {
                setFeedback(mfaFeedback, "", "Disabling 2FA…");
                try {
                    await multiFactor(user).unenroll(factor);
                    renderMfaStatus(user);
                    setFeedback(mfaFeedback, "ok", "2FA disabled.");
                } catch (err) {
                    setFeedback(mfaFeedback, "err", err?.message || "Could not disable 2FA.");
                }
            });

            row.append(label, removeBtn);
            mfaEnrolledList.appendChild(row);
        });
    } catch {
        mfaStatusLabel.textContent = "Unavailable";
    }
}

// ============ PROFILE ACTIONS ============

pfpFileInput?.addEventListener("change", async () => {
    const file = pfpFileInput.files?.[0];
    if (!file) return;
    try {
        const dataUrl = await resizeImageToDataUrl(file, 128);
        pendingPhotoDataUrl = dataUrl;
        renderAvatar(modalAvatarPreview, dataUrl, acctDisplayName?.value, currentUser?.email);
        setFeedback(profileFeedback, "ok", "Picture ready — click Save profile to apply.");
    } catch (err) {
        setFeedback(profileFeedback, "err", err?.message || "Failed to load image.");
    }
});

removePfpBtn?.addEventListener("click", () => {
    pendingPhotoDataUrl = "";
    renderAvatar(modalAvatarPreview, "", acctDisplayName?.value, currentUser?.email);
    setFeedback(profileFeedback, "ok", "Picture cleared — click Save profile to apply.");
});

saveProfileBtn?.addEventListener("click", async () => {
    if (!currentUser) return;
    const displayName = (acctDisplayName?.value || "").trim();
    const rawUsername = (acctUsername?.value || "").trim().replace(/^@/, "");
    const phoneNumber = (acctPhone?.value || "").trim();

    if (rawUsername && !/^[a-zA-Z0-9_.-]{3,30}$/.test(rawUsername)) {
        setFeedback(profileFeedback, "err", "Username must be 3–30 characters (letters, numbers, _, ., -).");
        return;
    }

    setFeedback(profileFeedback, "", "Saving…");
    try {
        if (displayName && displayName !== currentUser.displayName) {
            await updateProfile(currentUser, { displayName });
        }

        const updatePayload = {
            displayName,
            username: rawUsername,
            phoneNumber,
            updatedAt: Date.now()
        };
        if (pendingPhotoDataUrl !== null) {
            updatePayload.photoURL = pendingPhotoDataUrl;
        }

        await setDoc(doc(db, "users", currentUser.uid), updatePayload, { merge: true });
        pendingPhotoDataUrl = null;
        setFeedback(profileFeedback, "ok", "Profile saved!");
    } catch (err) {
        console.error("Save profile failed", err);
        setFeedback(profileFeedback, "err", err?.message || "Could not save profile.");
    }
});

// ============ SECURITY ACTIONS (EMAIL, PASSWORD, 2FA) ============

async function reauthIfPasswordProvided(password) {
    if (!currentUser || !currentUser.email || !password) return;
    const cred = EmailAuthProvider.credential(currentUser.email, password);
    await reauthenticateWithCredential(currentUser, cred);
}

changeEmailBtn?.addEventListener("click", async () => {
    if (!currentUser) return;
    const newEmail = (acctNewEmail?.value || "").trim();
    const pw = acctEmailPassword?.value || "";
    if (!newEmail || !newEmail.includes("@")) {
        setFeedback(emailFeedback, "err", "Enter a valid new email address.");
        return;
    }

    setFeedback(emailFeedback, "", "Sending verification email…");
    try {
        if (pw) await reauthIfPasswordProvided(pw);
        await verifyBeforeUpdateEmail(currentUser, newEmail);
        if (acctNewEmail) acctNewEmail.value = "";
        if (acctEmailPassword) acctEmailPassword.value = "";
        setFeedback(emailFeedback, "ok", `Verification link sent to ${newEmail}. Click it to complete the change.`);
    } catch (err) {
        const msg = err?.code === "auth/requires-recent-login"
            ? "Please enter your current password above to verify your identity."
            : (err?.message || "Could not update email.");
        setFeedback(emailFeedback, "err", msg);
    }
});

changePasswordBtn?.addEventListener("click", async () => {
    if (!currentUser) return;
    const curPw = acctCurrentPassword?.value || "";
    const newPw = acctNewPassword?.value || "";
    const confPw = acctConfirmPassword?.value || "";

    if (newPw.length < 6) {
        setFeedback(passwordFeedback, "err", "New password must be at least 6 characters.");
        return;
    }
    if (newPw !== confPw) {
        setFeedback(passwordFeedback, "err", "New passwords do not match.");
        return;
    }

    setFeedback(passwordFeedback, "", "Updating password…");
    try {
        if (curPw) await reauthIfPasswordProvided(curPw);
        await updatePassword(currentUser, newPw);
        if (acctCurrentPassword) acctCurrentPassword.value = "";
        if (acctNewPassword) acctNewPassword.value = "";
        if (acctConfirmPassword) acctConfirmPassword.value = "";
        setFeedback(passwordFeedback, "ok", "Password updated successfully.");
    } catch (err) {
        const msg = err?.code === "auth/requires-recent-login"
            ? "Enter your current password first (or sign out and back in)."
            : (err?.message || "Could not update password.");
        setFeedback(passwordFeedback, "err", msg);
    }
});

sendResetEmailBtn?.addEventListener("click", async () => {
    if (!currentUser?.email) return;
    setFeedback(passwordFeedback, "", "Sending reset email…");
    try {
        await sendPasswordResetEmail(auth, currentUser.email);
        setFeedback(passwordFeedback, "ok", `Password reset email sent to ${currentUser.email}.`);
    } catch (err) {
        setFeedback(passwordFeedback, "err", err?.message || "Could not send reset email.");
    }
});

startTotpBtn?.addEventListener("click", async () => {
    if (!currentUser) return;
    setFeedback(mfaFeedback, "", "Generating authenticator secret…");
    try {
        const session = await multiFactor(currentUser).getSession();
        activeTotpSecret = await TotpMultiFactorGenerator.generateSecret(session);
        if (totpSecretKeyEl) totpSecretKeyEl.textContent = activeTotpSecret.secretKey;
        if (totpSetupBox) totpSetupBox.hidden = false;
        setFeedback(mfaFeedback, "ok", "Add the key to your authenticator app, then enter the 6-digit code.");
    } catch (err) {
        const msg = err?.code === "auth/operation-not-allowed"
            ? "TOTP 2FA requires Identity Platform (Blaze) enabled in Firebase Console → Authentication → Settings."
            : err?.code === "auth/requires-recent-login"
            ? "Please log out and sign back in recently before enabling 2FA."
            : (err?.message || "Could not start 2FA setup.");
        setFeedback(mfaFeedback, "err", msg);
    }
});

copyTotpSecretBtn?.addEventListener("click", async () => {
    if (!activeTotpSecret?.secretKey) return;
    try {
        await navigator.clipboard.writeText(activeTotpSecret.secretKey);
        setFeedback(mfaFeedback, "ok", "Secret key copied to clipboard.");
    } catch {
        setFeedback(mfaFeedback, "err", "Copy failed — select and copy the key manually.");
    }
});

confirmTotpBtn?.addEventListener("click", async () => {
    if (!currentUser || !activeTotpSecret) return;
    const code = (totpCodeInput?.value || "").trim();
    if (!/^\d{6}$/.test(code)) {
        setFeedback(mfaFeedback, "err", "Enter the 6-digit code from your authenticator app.");
        return;
    }

    setFeedback(mfaFeedback, "", "Verifying code…");
    try {
        const assertion = TotpMultiFactorGenerator.assertionForEnrollment(activeTotpSecret, code);
        await multiFactor(currentUser).enroll(assertion, "Authenticator App");
        activeTotpSecret = null;
        if (totpCodeInput) totpCodeInput.value = "";
        if (totpSetupBox) totpSetupBox.hidden = true;
        renderMfaStatus(currentUser);
        setFeedback(mfaFeedback, "ok", "2FA enabled on your account!");
    } catch (err) {
        setFeedback(mfaFeedback, "err", err?.message || "Invalid code. Please try again.");
    }
});

// ============ AUTH LISTENER ============

onAuthStateChanged(auth, (user) => {
    if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
    }

    if (!user || !user.emailVerified) {
        currentUser = null;
        return;
    }

    currentUser = user;
    syncProfileUI(user, {});
    renderMfaStatus(user);

    unsubscribeProfile = onSnapshot(
        doc(db, "users", user.uid),
        (snap) => {
            const data = snap.exists() ? (snap.data() || {}) : {};
            syncProfileUI(user, data);
        },
        (error) => {
            console.warn("Could not read user profile from Firestore.", error);
        }
    );
});
