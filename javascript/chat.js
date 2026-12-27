// StudentGPT Chat Client
// Connects to the live AI backend URL stored in Firestore (config/ai), authenticates every request
// with the signed-in user's Firebase ID token, streams answers from the Colab gateway (Qwen3-VL),
// handles file attachments, thinking levels, token quotas and the personal token limit.
// @ts-ignore - URL module declarations are not included with TypeScript.
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
// @ts-ignore - URL module declarations are not included with TypeScript.
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
// @ts-ignore - URL module declarations are not included with TypeScript.
import {
    getFirestore,
    collection,
    doc,
    getDoc,
    getDocs,
    setDoc,
    deleteDoc,
    onSnapshot,
    query,
    orderBy
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { t, getLanguage } from "./i18n.js";
import {
    UPLOAD_TYPES,
    MAX_FILES_PER_MESSAGE,
    MAX_FILE_MB,
    newFileId,
    processFile,
    saveFileToCloud,
    loadFileFromCloud,
    deleteFileFromCloud
} from "./uploads.js";

const STORAGE_KEY = "studentgpt.conversations";
const RETURN_CHAT_KEY = "studentgpt.returnChat"; // set by main-menu.js when a chat link needs sign-in first
const THINKING_KEY = "studentgpt.thinking";
const SELF_LIMIT_KEY = "studentgpt.selfTokenLimit";
const SELF_LIMIT_ACK_KEY = "studentgpt.selfLimitAck";
const MAX_HISTORY_MESSAGES = 16;
const MAX_IMAGE_MESSAGES_SENT = 2; // only the latest messages with images are re-sent to the model
const MAX_DOC_CHARS_SENT = 60000;
const MAX_CONTENT_CHARS = 16000;

// ---- DOM ----
const $ = (sel) => document.querySelector(sel);
const messagesEl = $("#messages");
const mainPanel = $("#mainPanel");
const emptyStateEl = $("#emptyState");
const promptInput = $("#promptInput");
const sendButton = $("#sendButton");
const newChatButton = $("#newChatButton");
const pinnedList = $("#pinnedList");
const historyList = $("#historyList");
const statusPill = $("#statusPill");
const statusDot = $("#statusDot");
const statusText = $("#statusText");
const modelBadge = $("#modelBadge");
const syncStatusEl = $("#syncStatus");
const appShell = $("#appShell");
const sidebarEl = $("#sidebar");
const sidebarToggle = $("#sidebarToggle");
const collapseSidebarBtn = $("#collapseSidebarBtn");
const sidebarBackdrop = $("#sidebarBackdrop");
const composerBox = $("#composerBox");
const attachButton = $("#attachButton");
const attachMenu = $("#attachMenu");
const fileInput = $("#fileInput");
const attachmentTray = $("#attachmentTray");
const composerNotice = $("#composerNotice");
const limitBadge = $("#limitBadge");
const usageMeter = $("#usageMeter");
const usageFill = $("#usageFill");
const usageText = $("#usageText");
const usageReset = $("#usageReset");
const thinkingButtons = document.querySelectorAll("[data-thinking]");
const selfLimitModal = $("#selfLimitModal");
const selfLimitText = $("#selfLimitText");
const selfLimitContinue = $("#selfLimitContinue");
const selfLimitCancel = $("#selfLimitCancel");
const selfLimitInput = $("#selfLimitInput");
const saveSelfLimitBtn = $("#saveSelfLimitBtn");
const clearSelfLimitBtn = $("#clearSelfLimitBtn");
const selfLimitFeedback = $("#selfLimitFeedback");

// ---- App state ----
let db = null;
let currentUser = null;
let currentUid = null;
let backendEndpoint = null;
let backendModel = "qwen3-vl:8b-instruct";
let backendOnline = false;
let isGenerating = false;
let activeAbortController = null;
let unsubscribeConfig = null;
let healthRetryTimer = null;
let lastStatus = { state: "loading", key: "statusConnecting" };

let thinkingLevel = readLocal(THINKING_KEY) || "low";
let usageState = null; // { tier, tierLabel, used, limit, windowHours, windowStart, resetAt }
let selfLimit = Number(readLocal(SELF_LIMIT_KEY)) || null;

let pendingFiles = []; // { id, name, kind, status: processing|uploading|ready|error, data?, thumb?, text?, ... }
const fileCache = new Map(); // id -> { kind, name, data?, text? }

// ---- Conversation state ----
let conversations = []; // [{ id, title, messages: [{role, content, attachments?, thinking?}], pinned, updatedAt }]
let activeId = null;
let freshId = null; // chat created on this page; the first download must not replace it
let confirmingDeleteId = null;
let cloudLoading = false; // first Firestore download in progress

// ============ HELPERS ============

function readLocal(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeLocal(key, value) {
    try {
        if (value === null || value === undefined) localStorage.removeItem(key);
        else localStorage.setItem(key, String(value));
    } catch {
        // ignore quota / private mode
    }
}

function isSafeHttpsUrl(value) {
    if (typeof value !== "string") return false;
    try {
        const parsed = new URL(value.trim());
        const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
        return parsed.protocol === "https:" || (isLocal && parsed.protocol === "http:");
    } catch {
        return false;
    }
}

function normalizeEndpoint(value) {
    return value.trim().replace(/\/+$/, "");
}

function formatTokens(n) {
    const value = Number(n) || 0;
    if (value >= 1000000) return (value / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
    if (value >= 1000) return (value / 1000).toFixed(1).replace(/\.0$/, "") + "k";
    return String(value);
}

function formatDuration(ms) {
    const totalMinutes = Math.max(0, Math.ceil(ms / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours && minutes) return `${hours}h ${minutes}m`;
    if (hours) return `${hours}h`;
    return `${minutes}m`;
}

function setStatus(state, key) {
    lastStatus = { state, key };
    if (statusText) statusText.textContent = t(key);
    if (statusPill) statusPill.className = "status-pill" + (state ? " " + state : "");
    if (statusDot) statusDot.className = "status-dot" + (state ? " " + state : "");
}

function setSync(state, text) {
    if (!syncStatusEl) return;
    syncStatusEl.textContent = text || "";
    syncStatusEl.className = "sync-status" + (state ? " " + state : "");
}

function isLocked() {
    if (!usageState) return false;
    if (usageState.resetAt && Date.now() >= usageState.resetAt) return false;
    return usageState.used >= usageState.limit;
}

function filesBusy() {
    return pendingFiles.some((f) => f.status === "processing" || f.status === "uploading");
}

function updateSendButton() {
    if (!sendButton) return;
    if (isGenerating) {
        sendButton.textContent = t("stop");
        sendButton.classList.add("stop");
        sendButton.disabled = false;
        return;
    }
    sendButton.textContent = t("send");
    sendButton.classList.remove("stop");
    sendButton.disabled = !backendOnline || isLocked() || filesBusy();
}

function setInputEnabled(enabled) {
    const allowed = enabled && !isLocked();
    if (promptInput) promptInput.disabled = !allowed;
    if (attachButton) attachButton.disabled = !allowed;
    updateSendButton();
}

function autoResizeInput() {
    if (!promptInput) return;
    promptInput.style.height = "auto";
    promptInput.style.height = Math.min(promptInput.scrollHeight, 180) + "px";
}

function closeMobileSidebar() {
    sidebarEl?.classList.remove("open");
    sidebarBackdrop?.classList.remove("show");
}

function showNotice(text) {
    if (!composerNotice) return;
    composerNotice.textContent = text || "";
    composerNotice.hidden = !text;
    if (text) {
        clearTimeout(showNotice.timer);
        showNotice.timer = setTimeout(() => showNotice(""), 6000);
    }
}

// ============ BACKEND DISCOVERY (FIRESTORE config/ai) ============

async function checkBackendHealth(endpoint) {
    try {
        const res = await fetch(`${endpoint}/health`, { method: "GET", cache: "no-store" });
        if (!res.ok) {
            console.warn(`Health check failed (${res.status}) for ${endpoint}`);
            return null;
        }
        return await res.json();
    } catch (error) {
        console.warn(
            `Health check blocked or unreachable for ${endpoint} from origin ${window.location.origin}. ` +
                "Check that the Colab gateway is running and ALLOWED_ORIGINS includes this origin.",
            error
        );
        return null;
    }
}

function clearHealthRetry() {
    if (healthRetryTimer) {
        clearTimeout(healthRetryTimer);
        healthRetryTimer = null;
    }
}

async function verifyAndConnect(endpoint) {
    clearHealthRetry();
    setStatus("loading", "statusChecking");
    const health = await checkBackendHealth(endpoint);
    if (endpoint !== backendEndpoint) return;

    if (health && health.status === "ok") {
        backendOnline = true;
        if (health.model) {
            backendModel = health.model;
            if (modelBadge) modelBadge.textContent = backendModel;
        }
        setStatus("ready", "statusOnline");
        setInputEnabled(true);
        refreshUsage();
        promptInput?.focus();
    } else {
        backendOnline = false;
        setStatus("error", "statusOffline");
        setInputEnabled(false);
        healthRetryTimer = setTimeout(() => {
            if (backendEndpoint && !backendOnline) verifyAndConnect(backendEndpoint);
        }, 5000);
    }
}

function subscribeBackendConfig() {
    if (!db || unsubscribeConfig) return;
    setStatus("loading", "statusConnecting");

    unsubscribeConfig = onSnapshot(
        doc(db, "config", "ai"),
        async (snap) => {
            clearHealthRetry();
            if (!snap.exists()) {
                backendEndpoint = null;
                backendOnline = false;
                if (modelBadge) modelBadge.textContent = "Not configured";
                setStatus("error", "statusNoConfig");
                setInputEnabled(false);
                return;
            }

            const data = snap.data() || {};
            const rawEndpoint = typeof data.endpoint === "string" ? data.endpoint : "";
            if (!isSafeHttpsUrl(rawEndpoint)) {
                backendEndpoint = null;
                backendOnline = false;
                setStatus("error", "statusNoConfig");
                setInputEnabled(false);
                return;
            }

            const endpoint = normalizeEndpoint(rawEndpoint);
            backendEndpoint = endpoint;
            if (typeof data.model === "string" && data.model.trim()) backendModel = data.model.trim();
            if (modelBadge) modelBadge.textContent = backendModel;

            await verifyAndConnect(endpoint);
        },
        (error) => {
            clearHealthRetry();
            console.warn("Could not read config/ai from Firestore.", error);
            backendOnline = false;
            setStatus("error", "statusFailed");
            setInputEnabled(false);
        }
    );
}

// ============ TOKEN USAGE (HP BAR) ============

async function refreshUsage() {
    if (!backendEndpoint || !currentUser) return;
    try {
        const idToken = await currentUser.getIdToken();
        const res = await fetch(`${backendEndpoint}/api/usage`, {
            headers: { Authorization: `Bearer ${idToken}` },
            cache: "no-store"
        });
        if (!res.ok) return;
        usageState = await res.json();
        updateUsageUI();
    } catch (error) {
        console.warn("Could not load token usage.", error);
    }
}

function updateUsageUI() {
    if (usageState && usageState.resetAt && Date.now() >= usageState.resetAt) {
        // Window expired: show a fresh bar right away, then confirm with the server.
        usageState = { ...usageState, used: 0, windowStart: 0, resetAt: null };
        refreshUsage();
    }

    const locked = isLocked();
    if (usageMeter) usageMeter.hidden = !usageState;

    if (usageState) {
        const pct = usageState.limit ? Math.min(1, usageState.used / usageState.limit) : 0;
        if (usageFill) {
            usageFill.style.width = (pct * 100).toFixed(1) + "%";
            usageFill.className = "usage-fill" + (pct >= 0.85 ? " danger" : pct >= 0.5 ? " warn" : "");
        }
        if (usageText) {
            usageText.textContent = t("tokens", { used: formatTokens(usageState.used), limit: formatTokens(usageState.limit) });
        }
        if (usageMeter) {
            usageMeter.title = t("tierInfo", { tier: usageState.tierLabel || "Free", hours: usageState.windowHours });
        }
        const resetLabel = usageState.resetAt ? t("resetsIn", { time: formatDuration(usageState.resetAt - Date.now()) }) : "";
        if (usageReset) {
            usageReset.textContent = resetLabel;
            usageReset.hidden = !resetLabel;
            usageReset.classList.toggle("locked", locked);
        }
        if (limitBadge) {
            limitBadge.textContent = locked ? resetLabel : "";
            limitBadge.hidden = !locked;
        }
    }

    composerBox?.classList.toggle("locked", locked);
    if (promptInput) {
        promptInput.placeholder = locked ? t("limitReached") : t("askPlaceholder");
        if (locked) promptInput.value = "";
    }
    if (locked) closeAttachMenu();
    setInputEnabled(backendOnline && !isGenerating);
}

// ============ PERSONAL (SELF) TOKEN LIMIT ============

function setSelfLimit(value, { persist = true } = {}) {
    selfLimit = value && value > 0 ? Math.round(value) : null;
    writeLocal(SELF_LIMIT_KEY, selfLimit);
    if (selfLimitInput) selfLimitInput.value = selfLimit ? String(selfLimit) : "";
    if (persist && db && currentUid) {
        setDoc(doc(db, "users", currentUid), { selfTokenLimit: selfLimit, updatedAt: Date.now() }, { merge: true }).catch(
            (error) => console.warn("Could not save personal limit to Firestore.", error)
        );
    }
}

function needsSelfLimitConfirm() {
    if (!selfLimit || !usageState || usageState.used < selfLimit) return false;
    return readLocal(SELF_LIMIT_ACK_KEY) !== `${usageState.windowStart}:${selfLimit}`;
}

function askSelfLimit() {
    return new Promise((resolve) => {
        if (!selfLimitModal) return resolve(true);
        if (selfLimitText) {
            selfLimitText.textContent = t("selfLimitBody", {
                used: (usageState?.used || 0).toLocaleString(),
                limit: selfLimit.toLocaleString()
            });
        }
        selfLimitModal.classList.add("open");
        selfLimitContinue?.focus();

        const finish = (ok) => {
            selfLimitModal.classList.remove("open");
            selfLimitContinue?.removeEventListener("click", onContinue);
            selfLimitCancel?.removeEventListener("click", onCancel);
            document.removeEventListener("keydown", onKey);
            resolve(ok);
        };
        const onContinue = () => finish(true);
        const onCancel = () => finish(false);
        const onKey = (event) => {
            if (event.key === "Escape") finish(false);
        };
        selfLimitContinue?.addEventListener("click", onContinue);
        selfLimitCancel?.addEventListener("click", onCancel);
        document.addEventListener("keydown", onKey);
    });
}

function setSelfLimitFeedback(type, key) {
    if (!selfLimitFeedback) return;
    selfLimitFeedback.textContent = key ? t(key) : "";
    selfLimitFeedback.className = "feedback-msg" + (type ? " " + type : "");
}

// ============ ATTACHMENTS ============

function openAttachMenu() {
    if (!attachMenu || attachButton?.disabled) return;
    attachMenu.hidden = false;
    attachButton?.setAttribute("aria-expanded", "true");
}

function closeAttachMenu() {
    if (!attachMenu) return;
    attachMenu.hidden = true;
    attachButton?.setAttribute("aria-expanded", "false");
}

function fileIconSvg(kind) {
    return kind === "image"
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
}

function buildFileChip(file, { removable }) {
    const chip = document.createElement("div");
    chip.className = "file-chip" + (file.status === "error" ? " error" : "");

    if (file.kind === "image" && file.thumb) {
        const img = document.createElement("img");
        img.src = file.thumb;
        img.alt = t("imageAlt");
        chip.appendChild(img);
    } else {
        const icon = document.createElement("span");
        icon.className = "file-chip-icon";
        icon.innerHTML = fileIconSvg(file.kind);
        chip.appendChild(icon);
    }

    const meta = document.createElement("span");
    meta.className = "file-chip-meta";
    const name = document.createElement("span");
    name.className = "file-chip-name";
    name.textContent = file.name;
    meta.appendChild(name);
    if (file.status && file.status !== "ready") {
        const status = document.createElement("span");
        status.className = "file-chip-status";
        status.textContent =
            file.status === "processing" ? t("processing") : file.status === "uploading" ? t("uploading") : t("uploadFailed");
        meta.appendChild(status);
    }
    chip.appendChild(meta);

    if (removable) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "file-chip-remove";
        remove.textContent = "×";
        remove.title = t("removeFile");
        remove.setAttribute("aria-label", t("removeFile"));
        remove.addEventListener("click", () => removePendingFile(file.id));
        chip.appendChild(remove);
    }
    return chip;
}

function renderTray() {
    if (!attachmentTray) return;
    attachmentTray.innerHTML = "";
    attachmentTray.hidden = !pendingFiles.length;
    pendingFiles.forEach((file) => attachmentTray.appendChild(buildFileChip(file, { removable: true })));
    updateSendButton();
}

function removePendingFile(id) {
    const file = pendingFiles.find((f) => f.id === id);
    pendingFiles = pendingFiles.filter((f) => f.id !== id);
    if (file && file.cloud && db && currentUid) deleteFileFromCloud(db, currentUid, id);
    renderTray();
}

async function addFiles(fileList) {
    if (isLocked()) return;
    const files = Array.from(fileList || []);
    for (const file of files) {
        if (pendingFiles.length >= MAX_FILES_PER_MESSAGE) {
            showNotice(t("tooManyFiles", { max: MAX_FILES_PER_MESSAGE }));
            break;
        }
        if (file.size > MAX_FILE_MB * 1024 * 1024) {
            showNotice(t("fileTooLarge", { name: file.name, max: MAX_FILE_MB }));
            continue;
        }

        const placeholder = { id: newFileId(), name: file.name, kind: file.type.startsWith("image/") ? "image" : "document", status: "processing" };
        pendingFiles.push(placeholder);
        renderTray();

        try {
            const results = await processFile(file);
            const index = pendingFiles.indexOf(placeholder);
            if (index === -1) continue; // removed while processing
            const ready = results.slice(0, MAX_FILES_PER_MESSAGE - pendingFiles.length + 1).map((att, i) => ({
                ...att,
                id: i === 0 ? placeholder.id : newFileId(),
                status: "uploading"
            }));
            pendingFiles.splice(index, 1, ...ready);
            renderTray();

            for (const att of ready) {
                fileCache.set(att.id, { kind: att.kind, name: att.name, data: att.data, text: att.text });
                try {
                    if (db && currentUid) {
                        await saveFileToCloud(db, currentUid, att);
                        att.cloud = true;
                    }
                } catch (error) {
                    console.warn("Could not save file to Firestore (kept for this session).", error);
                }
                att.status = "ready";
                renderTray();
            }
        } catch (error) {
            pendingFiles = pendingFiles.filter((f) => f !== placeholder);
            renderTray();
            showNotice(error?.code === "unsupported" ? t("unsupportedFile", { name: file.name }) : `${file.name}: ${error?.message || error}`);
        }
    }
}

async function resolveFile(id) {
    if (fileCache.has(id)) return fileCache.get(id);
    if (!db || !currentUid) return null;
    try {
        const data = await loadFileFromCloud(db, currentUid, id);
        if (data) fileCache.set(id, data);
        return data;
    } catch (error) {
        console.warn("Could not load attachment", id, error);
        return null;
    }
}

// ============ STORAGE & FIRESTORE SYNC ============

function loadConversations() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        conversations = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(conversations)) conversations = [];
    } catch {
        conversations = [];
    }
}

function saveConversations() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
    } catch {
        // Ignore storage quota / private mode errors
    }
}

function conversationDoc(id) {
    return doc(db, "users", currentUid, "conversations", id);
}

function syncToCloud(convo) {
    if (!db || !currentUid || !convo || !convo.messages.length) return;
    setSync("syncing", "Syncing…");
    setDoc(conversationDoc(convo.id), {
        title: convo.title || "New chat",
        messages: convo.messages,
        pinned: Boolean(convo.pinned),
        updatedAt: convo.updatedAt || Date.now()
    })
        .then(() => setSync("synced", "Synced"))
        .catch((error) => {
            console.warn("Firestore save failed (kept locally).", error);
            setSync("failed", "Sync failed");
        });
}

function deleteFromCloud(id) {
    if (!db || !currentUid) return;
    setSync("syncing", "Syncing…");
    deleteDoc(conversationDoc(id))
        .then(() => setSync("synced", "Synced"))
        .catch((error) => {
            console.warn("Firestore delete failed.", error);
            setSync("failed", "Sync failed");
        });
}

async function loadFromCloud() {
    if (!db || !currentUid) return;
    cloudLoading = true;
    const hadSkeleton = messagesLoading();
    if (historyLoading()) renderHistory();
    if (hadSkeleton) renderMessages();
    try {
        const snapshot = await getDocs(query(collection(db, "users", currentUid, "conversations"), orderBy("updatedAt", "desc")));
        const cloud = [];
        snapshot.forEach((entry) => {
            const data = entry.data() || {};
            cloud.push({
                id: entry.id,
                title: data.title || "New chat",
                messages: Array.isArray(data.messages) ? data.messages : [],
                pinned: Boolean(data.pinned),
                updatedAt: data.updatedAt || 0
            });
        });

        if (cloud.length) {
            cloudLoading = false;
            const shown = JSON.stringify(activeConversation()?.messages);
            const fresh = conversations.find((c) => c.id === freshId);
            conversations = fresh ? [fresh, ...cloud.filter((c) => c.id !== freshId)] : cloud;
            if (!activeConversation()) {
                // The linked chat was deleted or belongs to another account.
                createConversation({ urlMode: "replace", focus: false });
                setSync("synced", "Synced");
                return;
            }
            saveConversations();
            renderHistory();
            // An unchanged cached chat stays put, so its entrance isn't cut short.
            if (!hadSkeleton && JSON.stringify(activeConversation()?.messages) === shown) scrollToBottom();
            else renderMessages({ animate: hadSkeleton });
            setSync("synced", "Synced");
        } else {
            const localChats = conversations.filter((c) => c.messages.length);
            localChats.forEach(syncToCloud);
            if (!localChats.length) setSync("synced", "Synced");
        }
    } catch (error) {
        console.warn("Firestore load failed; using local cache.", error);
        setSync("failed", "Offline");
    } finally {
        // Still set when there was nothing to download or the download failed.
        if (cloudLoading) {
            cloudLoading = false;
            if (activeConversation()) renderHistory();
            else createConversation({ urlMode: "replace", focus: false });
        }
    }
}

// Placeholders are only useful when there is nothing cached to show meanwhile.
function historyLoading() {
    return cloudLoading && !conversations.some((c) => c.messages.length);
}

// True while a linked chat that is not cached on this device downloads.
function messagesLoading() {
    return cloudLoading && !activeConversation();
}

async function loadUserPreferences() {
    if (!db || !currentUid) return;
    try {
        const snap = await getDoc(doc(db, "users", currentUid));
        const data = snap.exists() ? snap.data() || {} : {};
        if (typeof data.selfTokenLimit === "number" && data.selfTokenLimit > 0) {
            setSelfLimit(data.selfTokenLimit, { persist: false });
        } else if (data.selfTokenLimit === null) {
            setSelfLimit(null, { persist: false });
        }
    } catch (error) {
        console.warn("Could not load user preferences.", error);
    }
}

function activeConversation() {
    return conversations.find((c) => c.id === activeId) || null;
}

function newId() {
    // randomUUID needs https or localhost
    return window.crypto?.randomUUID?.() || "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

// ============ CHAT LINKS (MainMenu.html?c=<id>) ============

function chatIdFromUrl() {
    return new URLSearchParams(window.location.search).get("c");
}

function chatUrl(id) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("c", id);
    else url.searchParams.delete("c");
    return url.href;
}

/** Shows the open chat's link in the address bar. An empty chat has no link until its first message. */
function updateUrl(mode = "push") {
    const convo = activeConversation();
    const url = chatUrl(convo?.messages.length ? convo.id : null);
    if (url === window.location.href) return;
    if (mode === "replace") window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
}

/** Back / forward buttons */
function openChatFromUrl() {
    const id = chatIdFromUrl();
    const target = id ? conversations.find((c) => c.id === id) : conversations.find((c) => !c.messages.length);
    if (target) selectConversation(target.id, { urlMode: null });
    else createConversation({ urlMode: "replace", focus: false });
}

function titleFrom(text) {
    const tt = text.trim().replace(/\s+/g, " ");
    return tt.length > 36 ? tt.slice(0, 36) + "…" : tt;
}

// ============ CONVERSATION MANAGEMENT ============

function createConversation({ urlMode = "push", focus = true } = {}) {
    confirmingDeleteId = null;
    cloudLoading = false;
    const convo = { id: newId(), title: "New chat", messages: [], pinned: false, updatedAt: Date.now() };
    // Unused empty chats would pile up otherwise.
    conversations = [convo, ...conversations.filter((c) => c.messages.length)];
    activeId = convo.id;
    freshId = convo.id;
    if (urlMode) updateUrl(urlMode);
    saveConversations();
    renderHistory();
    historyList?.querySelector("li.active")?.classList.add("just-added");
    renderMessages();
    closeMobileSidebar();
    if (focus) promptInput?.focus();
}

function togglePinConversation(id) {
    const convo = conversations.find((c) => c.id === id);
    if (!convo) return;
    convo.pinned = !convo.pinned;
    saveConversations();
    syncToCloud(convo);
    renderHistory();
}

function selectConversation(id, { urlMode = "push" } = {}) {
    if (id === activeId) {
        closeMobileSidebar();
        return;
    }
    activeId = id;
    if (urlMode) updateUrl(urlMode);
    saveConversations();
    renderHistory();
    renderMessages();
    closeMobileSidebar();
}

function deleteConversation(id) {
    const convo = conversations.find((c) => c.id === id);
    if (convo && db && currentUid) {
        convo.messages.forEach((m) => (m.attachments || []).forEach((a) => deleteFileFromCloud(db, currentUid, a.id)));
    }
    conversations = conversations.filter((c) => c.id !== id);
    deleteFromCloud(id);
    if (activeId === id) activeId = conversations[0]?.id || null;
    if (!conversations.length) {
        createConversation({ urlMode: "replace" });
        return;
    }
    updateUrl("replace");
    saveConversations();
    renderHistory();
    renderMessages();
}

// ============ RENDERING ============

function buildHistoryItem(convo) {
    const li = document.createElement("li");
    if (convo.id === activeId) li.classList.add("active");
    if (convo.pinned) li.classList.add("pinned");

    // A real link, so a chat can be opened in a new tab or its address copied.
    const title = document.createElement("a");
    title.className = "history-title";
    title.textContent = convo.title || t("newChat");
    title.href = chatUrl(convo.messages.length ? convo.id : null);
    title.draggable = false;
    title.addEventListener("click", (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) event.stopPropagation(); // new tab / window
        else event.preventDefault(); // the row's click handler opens it here
    });
    li.appendChild(title);

    const actions = document.createElement("span");
    actions.className = "history-actions";

    const pin = document.createElement("button");
    pin.className = "history-pin" + (convo.pinned ? " active" : "");
    pin.type = "button";
    pin.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="' +
        (convo.pinned ? "currentColor" : "none") +
        '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
    pin.title = convo.pinned ? "Unpin conversation" : "Pin conversation";
    pin.setAttribute("aria-label", pin.title);
    pin.addEventListener("click", (event) => {
        event.stopPropagation();
        togglePinConversation(convo.id);
    });
    actions.appendChild(pin);

    const awaitingConfirm = confirmingDeleteId === convo.id;
    const del = document.createElement("button");
    del.className = "history-delete" + (awaitingConfirm ? " confirm" : "");
    del.type = "button";
    del.textContent = awaitingConfirm ? "Delete?" : "×";
    del.title = awaitingConfirm ? "Click again to confirm" : "Delete conversation";
    del.setAttribute("aria-label", awaitingConfirm ? "Confirm delete" : "Delete conversation");
    del.addEventListener("click", (event) => {
        event.stopPropagation();
        if (confirmingDeleteId === convo.id) {
            confirmingDeleteId = null;
            deleteConversation(convo.id);
        } else {
            confirmingDeleteId = convo.id;
            renderHistory();
        }
    });
    actions.appendChild(del);
    li.appendChild(actions);

    li.addEventListener("click", () => {
        if (confirmingDeleteId) {
            confirmingDeleteId = null;
            renderHistory();
        }
        selectConversation(convo.id);
    });

    return li;
}

function renderHistory() {
    if (!historyList) return;
    historyList.innerHTML = "";
    if (pinnedList) pinnedList.innerHTML = "";

    if (historyLoading()) {
        historyList.innerHTML = [78, 60, 88, 52, 70]
            .map((w) => `<li class="history-skeleton" aria-hidden="true"><span class="skeleton" style="width:${w}%"></span></li>`)
            .join("");
        return;
    }

    const pinned = conversations.filter((c) => c.pinned);
    const recent = conversations.filter((c) => !c.pinned);

    const emptyItem = (key) => {
        const li = document.createElement("li");
        li.className = "history-empty";
        li.textContent = t(key);
        return li;
    };

    if (pinnedList) {
        if (!pinned.length) pinnedList.appendChild(emptyItem("noPinned"));
        else pinned.forEach((convo) => pinnedList.appendChild(buildHistoryItem(convo)));
    }

    if (!recent.length) {
        historyList.appendChild(emptyItem(pinned.length ? "noOther" : "noConvos"));
        return;
    }
    recent.forEach((convo) => historyList.appendChild(buildHistoryItem(convo)));
}

function scrollToBottom() {
    const scrollContainer = messagesEl?.closest(".chat-scroll") || messagesEl;
    if (scrollContainer) scrollContainer.scrollTop = scrollContainer.scrollHeight;
}

function renderAssistantContent(bubble, rawText) {
    const text = typeof rawText === "string" ? rawText : "";
    const hasMarked = typeof window.marked?.parse === "function";
    const hasPurify = typeof window.DOMPurify?.sanitize === "function";
    const hasKatex = typeof window.katex?.renderToString === "function";

    if (!hasMarked || !hasPurify) {
        bubble.textContent = text;
        return;
    }

    // 1. Protect code blocks/spans so $ inside code is never treated as math
    const codeSlots = [];
    let working = text.replace(/```[\s\S]*?```|`[^`\n]+`/g, (match) => {
        const idx = codeSlots.length;
        codeSlots.push(match);
        return `@@CODE_SLOT_${idx}@@`;
    });

    // 2. Extract LaTeX math before Markdown
    const mathSlots = [];
    const stashMath = (expr, displayMode) => {
        const idx = mathSlots.length;
        mathSlots.push({ expr: expr.trim(), displayMode });
        return `@@MATH_SLOT_${idx}@@`;
    };
    working = working.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => stashMath(expr, true));
    working = working.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr) => stashMath(expr, true));
    working = working.replace(/\\\(([\s\S]+?)\\\)/g, (_, expr) => stashMath(expr, false));
    working = working.replace(/(?<!\\)\$(?!\s*\$)([^$\n]+?)\$/g, (_, expr) => stashMath(expr, false));

    // 3. Restore code blocks, 4. Markdown + sanitize, 5. KaTeX
    working = working.replace(/@@CODE_SLOT_(\d+)@@/g, (_, idx) => codeSlots[Number(idx)] || "");
    let safeHtml = window.DOMPurify.sanitize(window.marked.parse(working, { breaks: true, gfm: true }));
    safeHtml = safeHtml.replace(/@@MATH_SLOT_(\d+)@@/g, (_, idx) => {
        const slot = mathSlots[Number(idx)];
        if (!slot) return "";
        if (!hasKatex) return slot.expr;
        try {
            return window.katex.renderToString(slot.expr, { displayMode: slot.displayMode, throwOnError: false, strict: false });
        } catch {
            return slot.expr;
        }
    });
    bubble.innerHTML = safeHtml;
}

function appendUserMessage(text, attachments) {
    const row = document.createElement("div");
    row.className = "message-row user";
    const stack = document.createElement("div");
    stack.className = "user-stack";

    if (attachments && attachments.length) {
        const files = document.createElement("div");
        files.className = "message-files";
        attachments.forEach((att) => files.appendChild(buildFileChip({ ...att, status: "ready" }, { removable: false })));
        stack.appendChild(files);
    }
    if (text) {
        const bubble = document.createElement("div");
        bubble.className = "bubble user";
        bubble.textContent = text;
        stack.appendChild(bubble);
    }
    row.appendChild(stack);
    messagesEl?.appendChild(row);
    scrollToBottom();
}

function buildThinkingBlock(text, open) {
    const details = document.createElement("details");
    details.className = "thinking-block";
    if (open) details.open = true;
    const summary = document.createElement("summary");
    summary.textContent = t("thoughtProcess");
    const body = document.createElement("div");
    body.className = "thinking-body";
    body.textContent = text || "";
    details.append(summary, body);
    return details;
}

function appendAssistantMessage(text, thinking) {
    const row = document.createElement("div");
    row.className = "message-row assistant";
    const stack = document.createElement("div");
    stack.className = "assistant-stack";
    if (thinking) stack.appendChild(buildThinkingBlock(thinking, false));
    const bubble = document.createElement("div");
    bubble.className = "bubble assistant";
    renderAssistantContent(bubble, text);
    stack.appendChild(bubble);
    row.appendChild(stack);
    messagesEl?.appendChild(row);
    scrollToBottom();
    return { stack, bubble };
}

let introShownFor = null; // id of the empty conversation whose entrance has already played

/** Plays the empty-chat entrance. `previousTop` is where the message box was, so it glides from there. */
function playNewChatIntro(previousTop) {
    if (!mainPanel) return;
    const heading = emptyStateEl?.querySelector("h1");
    if (heading) {
        const text = t("ready");
        // Languages written without spaces animate character by character.
        const parts = text.includes(" ") ? text.split(/(?<= )/) : Array.from(text);
        heading.setAttribute("aria-label", text);
        heading.style.setProperty("--step", `${Math.min(90, 450 / parts.length)}ms`);
        heading.replaceChildren(...parts.map((part, i) => {
            const word = document.createElement("span");
            word.className = "ready-word";
            word.textContent = part;
            word.style.setProperty("--i", String(i));
            return word;
        }));
    }
    mainPanel.classList.remove("intro");
    const restingTop = composerBox?.getBoundingClientRect().top ?? 0; // also restarts the animations
    const distance = previousTop === null ? 0 : previousTop - restingTop;
    composerBox?.style.setProperty("--box-from", `${distance > 46 ? distance : 46}px`);
    mainPanel.classList.add("intro");
}

function renderMessages({ animate = true } = {}) {
    if (!messagesEl) return;
    const previousTop = mainPanel?.classList.contains("has-messages") && composerBox
        ? composerBox.getBoundingClientRect().top
        : null;
    messagesEl.innerHTML = "";
    const loading = messagesLoading();
    messagesEl.setAttribute("aria-busy", String(loading));
    if (loading) {
        mainPanel?.classList.add("has-messages");
        if (emptyStateEl) emptyStateEl.hidden = true;
        const lines = (widths) => widths.map((w) => `<span class="skeleton" style="width:${w}%"></span>`).join("");
        const pair = (user, reply) => `<span class="skeleton user" style="width:${user}%"></span>${lines(reply)}`;
        messagesEl.innerHTML = `<div class="message-skeleton" aria-hidden="true">${pair(42, [92, 84, 58])}${pair(30, [88, 95, 46])}</div>`;
        return;
    }
    const convo = activeConversation();
    const hasMessages = Boolean(convo && convo.messages.length);

    mainPanel?.classList.toggle("has-messages", hasMessages);
    if (emptyStateEl) emptyStateEl.hidden = hasMessages;
    if (!hasMessages) {
        if (introShownFor !== activeId) {
            introShownFor = activeId;
            playNewChatIntro(previousTop);
        }
        return;
    }
    introShownFor = null;

    convo.messages.forEach((m) => {
        if (m.role === "user") appendUserMessage(m.content, m.attachments);
        else appendAssistantMessage(m.content, m.thinking);
    });
    // Cascade the newest messages (the ones on screen); older ones appear instantly.
    const rows = Array.from(messagesEl.children);
    const firstAnimated = animate ? Math.max(0, rows.length - 8) : rows.length;
    rows.forEach((row, i) => {
        if (i < firstAnimated) row.style.animation = "none";
        else row.style.animationDelay = `${(i - firstAnimated) * 60}ms`;
    });
    scrollToBottom();
}

// ============ SENDING & STREAMING ============

async function buildPayloadMessages(history) {
    // Only re-send images for the newest messages that have them (images are expensive in tokens/VRAM).
    let imageMessagesLeft = MAX_IMAGE_MESSAGES_SENT;
    const out = [];
    for (let i = history.length - 1; i >= 0; i -= 1) {
        const m = history[i];
        const entry = { role: m.role, content: (m.content || "").slice(0, MAX_CONTENT_CHARS) };
        if (m.role === "user" && m.attachments && m.attachments.length) {
            const hasImages = m.attachments.some((a) => a.kind === "image");
            const sendImages = hasImages && imageMessagesLeft > 0;
            if (sendImages) imageMessagesLeft -= 1;
            entry.images = [];
            entry.attachments = [];
            for (const att of m.attachments) {
                const file = await resolveFile(att.id);
                if (att.kind === "image") {
                    if (sendImages && file && typeof file.data === "string") entry.images.push(file.data.split(",")[1] || file.data);
                    else if (!entry.content) entry.content = `[image: ${att.name}]`;
                } else {
                    entry.attachments.push({ name: att.name, text: ((file && file.text) || "").slice(0, MAX_DOC_CHARS_SENT) });
                }
            }
        }
        if (!entry.content && !(entry.images && entry.images.length) && !(entry.attachments && entry.attachments.length)) continue;
        out.unshift(entry);
    }
    return out;
}

function readTemperature() {
    try {
        const uiSettings = JSON.parse(readLocal("studentgpt.uiSettings") || "{}");
        const parsedTemp = Number(uiSettings.aiTemp);
        if (!Number.isNaN(parsedTemp) && parsedTemp >= 0 && parsedTemp <= 0.9) return parsedTemp;
    } catch {
        // use default
    }
    return 0.3;
}

async function sendMessage() {
    if (isGenerating) {
        activeAbortController?.abort();
        return;
    }
    if (!promptInput || !backendOnline || !backendEndpoint || !currentUser || isLocked() || filesBusy()) return;

    const text = promptInput.value.trim();
    const readyFiles = pendingFiles.filter((f) => f.status === "ready");
    if (!text && !readyFiles.length) return;

    if (needsSelfLimitConfirm()) {
        const proceed = await askSelfLimit();
        if (!proceed) return; // Cancel operation: keep the draft, send nothing.
        writeLocal(SELF_LIMIT_ACK_KEY, `${usageState.windowStart}:${selfLimit}`);
    }

    let convo = activeConversation();
    if (!convo) {
        createConversation({ urlMode: "replace" });
        convo = activeConversation();
    }
    if (cloudLoading) {
        cloudLoading = false;
        renderMessages(); // clear the loading placeholder
    }

    if (emptyStateEl) emptyStateEl.hidden = true;
    mainPanel?.classList.add("has-messages");

    const attachments = readyFiles.map((f) => ({ id: f.id, name: f.name, kind: f.kind, size: f.size || 0, ...(f.thumb ? { thumb: f.thumb } : {}) }));
    pendingFiles = [];
    renderTray();

    appendUserMessage(text, attachments);
    const userMessage = { role: "user", content: text };
    if (attachments.length) userMessage.attachments = attachments;
    convo.messages.push(userMessage);
    updateUrl("replace");
    if (convo.messages.filter((m) => m.role === "user").length === 1) {
        convo.title = titleFrom(text || attachments[0]?.name || "New chat");
    }
    convo.updatedAt = Date.now();
    conversations = [convo, ...conversations.filter((c) => c.id !== convo.id)];
    saveConversations();
    renderHistory();

    promptInput.value = "";
    autoResizeInput();
    isGenerating = true;
    activeAbortController = new AbortController();
    setInputEnabled(false);
    setStatus("loading", thinkingLevel === "low" ? "statusAnswering" : "statusThinking");

    const { stack, bubble } = appendAssistantMessage("…", "");
    let answer = "";
    let thinking = "";
    let thinkingBody = null;

    const addThinking = (chunk) => {
        thinking += chunk;
        if (!thinkingBody) {
            const block = buildThinkingBlock("", true);
            stack.insertBefore(block, bubble);
            thinkingBody = block.querySelector(".thinking-body");
        }
        thinkingBody.textContent = thinking;
        scrollToBottom();
    };

    try {
        const idToken = await currentUser.getIdToken();
        const history = convo.messages.slice(-MAX_HISTORY_MESSAGES).filter((m) => m.role === "user" || m.role === "assistant");
        const payloadMessages = await buildPayloadMessages(history);

        const response = await fetch(`${backendEndpoint}/api/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({
                messages: payloadMessages,
                temperature: readTemperature(),
                thinking: thinkingLevel,
                language: getLanguage()
            }),
            signal: activeAbortController.signal
        });

        if (!response.ok) {
            let detail = `Server error (${response.status})`;
            try {
                const errBody = await response.json();
                if (errBody && errBody.detail) detail = errBody.detail;
                if (errBody && errBody.usage) {
                    usageState = errBody.usage;
                    updateUsageUI();
                }
            } catch {
                // keep status message
            }
            throw new Error(detail);
        }
        if (!response.body) throw new Error("Streaming is not supported by this browser.");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finished = false;

        while (!finished) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith("data:")) continue;
                const dataStr = trimmed.slice(5).trim();
                if (dataStr === "[DONE]") {
                    finished = true;
                    break;
                }
                let parsed;
                try {
                    parsed = JSON.parse(dataStr);
                } catch {
                    continue;
                }
                if (parsed.error) throw new Error(parsed.error);
                if (parsed.think) addThinking(parsed.think);
                if (parsed.token) {
                    if (!answer) setStatus("loading", "statusAnswering");
                    answer += parsed.token;
                    renderAssistantContent(bubble, answer);
                    scrollToBottom();
                }
                if (parsed.usage) {
                    usageState = parsed.usage;
                    updateUsageUI();
                }
            }
        }

        const finalReply = answer.trim();
        if (finalReply) {
            renderAssistantContent(bubble, finalReply);
            const reply = { role: "assistant", content: finalReply };
            if (thinking.trim()) reply.thinking = thinking.trim().slice(0, 8000);
            convo.messages.push(reply);
            convo.updatedAt = Date.now();
            saveConversations();
            syncToCloud(convo);
        } else {
            bubble.textContent = t("noResponse");
        }
        setStatus("ready", "statusOnline");
    } catch (error) {
        if (error && error.name === "AbortError") {
            const partial = answer.trim();
            if (partial) {
                convo.messages.push({ role: "assistant", content: partial });
                convo.updatedAt = Date.now();
                saveConversations();
                syncToCloud(convo);
            } else {
                bubble.textContent = t("stopped");
            }
            setStatus("ready", "statusOnline");
            setTimeout(refreshUsage, 1500); // server charges stopped answers too
        } else {
            console.error("Chat request failed", error);
            bubble.textContent = t("errorPrefix") + (error && error.message ? error.message : String(error));
            setStatus("error", "statusFailed");
        }
        // Keep the conversation in sync even when the answer failed.
        syncToCloud(convo);
    } finally {
        isGenerating = false;
        activeAbortController = null;
        setInputEnabled(backendOnline);
        updateUsageUI();
        promptInput?.focus();
    }
}

// ============ INIT ============

function initConversations() {
    loadConversations();
    let linkedId = chatIdFromUrl();
    try {
        linkedId = linkedId || sessionStorage.getItem(RETURN_CHAT_KEY);
        sessionStorage.removeItem(RETURN_CHAT_KEY);
    } catch {
        // storage blocked: only the address bar counts
    }
    window.addEventListener("popstate", openChatFromUrl);

    if (!linkedId) {
        createConversation({ urlMode: null, focus: false });
        return;
    }
    // Open the linked chat; if it is not cached here, loadFromCloud() finds it.
    activeId = linkedId;
    window.history.replaceState(null, "", chatUrl(linkedId));
    conversations = conversations.filter((c) => c.messages.length);
    renderHistory();
    renderMessages();
}

function setThinkingLevel(level) {
    if (!["low", "medium", "high"].includes(level)) level = "low";
    thinkingLevel = level;
    writeLocal(THINKING_KEY, level);
    thinkingButtons.forEach((btn) => {
        const active = btn.getAttribute("data-thinking") === level;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", String(active));
    });
}

function initComposerExtras() {
    setThinkingLevel(thinkingLevel);
    thinkingButtons.forEach((btn) => btn.addEventListener("click", () => setThinkingLevel(btn.getAttribute("data-thinking"))));

    attachButton?.addEventListener("click", (event) => {
        event.stopPropagation();
        if (attachMenu?.hidden) openAttachMenu();
        else closeAttachMenu();
    });
    attachMenu?.querySelectorAll("[data-upload]").forEach((item) => {
        item.addEventListener("click", () => {
            if (!fileInput) return;
            fileInput.accept = UPLOAD_TYPES[item.getAttribute("data-upload")] || "";
            closeAttachMenu();
            fileInput.click();
        });
    });
    fileInput?.addEventListener("change", () => {
        addFiles(fileInput.files);
        fileInput.value = "";
    });
    document.addEventListener("click", (event) => {
        if (attachMenu && !attachMenu.hidden && !attachMenu.contains(event.target)) closeAttachMenu();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeAttachMenu();
    });

    // Paste or drop files straight into the composer.
    promptInput?.addEventListener("paste", (event) => {
        const files = Array.from(event.clipboardData?.files || []);
        if (files.length && !promptInput.disabled) {
            event.preventDefault();
            addFiles(files);
        }
    });
    composerBox?.addEventListener("dragover", (event) => {
        if (promptInput?.disabled) return;
        event.preventDefault();
        composerBox.classList.add("dragging");
    });
    composerBox?.addEventListener("dragleave", () => composerBox.classList.remove("dragging"));
    composerBox?.addEventListener("drop", (event) => {
        composerBox.classList.remove("dragging");
        if (promptInput?.disabled) return;
        event.preventDefault();
        addFiles(event.dataTransfer?.files);
    });

    // Personal token limit (Settings)
    if (selfLimitInput) selfLimitInput.value = selfLimit ? String(selfLimit) : "";
    saveSelfLimitBtn?.addEventListener("click", () => {
        const value = Number(String(selfLimitInput?.value || "").replace(/[^\d]/g, ""));
        if (!value || value < 1000) {
            setSelfLimitFeedback("err", "invalidNumber");
            return;
        }
        setSelfLimit(value);
        setSelfLimitFeedback("ok", "saved");
    });
    clearSelfLimitBtn?.addEventListener("click", () => {
        setSelfLimit(null);
        setSelfLimitFeedback("ok", "cleared");
    });

    // Countdown refresh for the reset timer.
    setInterval(() => {
        if (usageState) updateUsageUI();
    }, 30000);

    window.addEventListener("studentgpt:language", () => {
        setStatus(lastStatus.state, lastStatus.key);
        renderHistory();
        introShownFor = null; // replay the entrance in the new language
        renderMessages();
        renderTray();
        updateUsageUI();
    });
}

function init() {
    initConversations();
    initComposerExtras();
    setInputEnabled(false);

    newChatButton?.addEventListener("click", () => createConversation());
    sendButton?.addEventListener("click", sendMessage);

    promptInput?.addEventListener("input", autoResizeInput);
    promptInput?.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            sendMessage();
        }
    });

    document.querySelectorAll(".prompt-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
            if (!promptInput || !backendOnline || isLocked()) return;
            promptInput.value = chip.getAttribute("data-prompt") || chip.textContent || "";
            autoResizeInput();
            promptInput.focus();
        });
    });

    sidebarToggle?.addEventListener("click", () => {
        if (window.innerWidth <= 860) {
            sidebarEl?.classList.toggle("open");
            sidebarBackdrop?.classList.toggle("show");
        } else {
            appShell?.classList.toggle("sidebar-collapsed");
        }
    });
    collapseSidebarBtn?.addEventListener("click", () => appShell?.classList.toggle("sidebar-collapsed"));
    sidebarBackdrop?.addEventListener("click", closeMobileSidebar);

    try {
        const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
        db = getFirestore(app);
        onAuthStateChanged(getAuth(app), (user) => {
            if (user && user.emailVerified) {
                currentUser = user;
                currentUid = user.uid;
                loadFromCloud();
                loadUserPreferences();
                subscribeBackendConfig();
            } else {
                currentUser = null;
                currentUid = null;
                if (unsubscribeConfig) {
                    unsubscribeConfig();
                    unsubscribeConfig = null;
                }
            }
        });
    } catch (error) {
        console.warn("Firebase unavailable.", error);
        setStatus("error", "statusFailed");
    }
}

init();
