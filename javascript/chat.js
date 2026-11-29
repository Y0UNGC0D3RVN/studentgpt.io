// StudentGPT Chat Client
// Connects automatically to the live AI backend URL stored in Firestore (config/ai),
// authenticates every request with the signed-in user's Firebase ID token, and
// streams responses from the secure Colab T4 gateway.
// @ts-ignore - URL module declarations are not included with TypeScript.
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
// @ts-ignore - URL module declarations are not included with TypeScript.
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
// @ts-ignore - URL module declarations are not included with TypeScript.
import {
    getFirestore,
    collection,
    doc,
    getDocs,
    setDoc,
    deleteDoc,
    onSnapshot,
    query,
    orderBy
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const STORAGE_KEY = "studentgpt.conversations";
const ACTIVE_KEY = "studentgpt.activeConversation";
const MAX_HISTORY_MESSAGES = 16;

// ---- DOM ----
const messagesEl = document.querySelector("#messages");
const mainPanel = document.querySelector("#mainPanel");
const emptyStateEl = document.querySelector("#emptyState");
const promptInput = document.querySelector("#promptInput");
const sendButton = document.querySelector("#sendButton");
const newChatButton = document.querySelector("#newChatButton");
const pinnedList = document.querySelector("#pinnedList");
const historyList = document.querySelector("#historyList");
const statusPill = document.querySelector("#statusPill");
const statusDot = document.querySelector("#statusDot");
const statusText = document.querySelector("#statusText");
const modelBadge = document.querySelector("#modelBadge");
const syncStatusEl = document.querySelector("#syncStatus");
const appShell = document.querySelector("#appShell");
const sidebarEl = document.querySelector("#sidebar");
const sidebarToggle = document.querySelector("#sidebarToggle");
const collapseSidebarBtn = document.querySelector("#collapseSidebarBtn");
const sidebarBackdrop = document.querySelector("#sidebarBackdrop");

// ---- App state ----
let db = null;
let currentUser = null;
let currentUid = null;
let backendEndpoint = null; // Loaded live from Firestore config/ai
let backendModel = "qwen3:8b";
let backendOnline = false;
let isGenerating = false;
let activeAbortController = null;
let unsubscribeConfig = null;
let healthRetryTimer = null;

// ---- Conversation state ----
let conversations = []; // [{ id, title, messages: [{role, content}], updatedAt }]
let activeId = null;
let confirmingDeleteId = null;

// ============ HELPERS ============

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

function setStatus(state, text) {
    if (statusText) statusText.textContent = text;
    if (statusPill) statusPill.className = "status-pill" + (state ? " " + state : "");
    if (statusDot) statusDot.className = "status-dot" + (state ? " " + state : "");
}

function setSync(state, text) {
    if (!syncStatusEl) return;
    syncStatusEl.textContent = text || "";
    syncStatusEl.className = "sync-status" + (state ? " " + state : "");
}

function updateSendButton() {
    if (!sendButton) return;
    if (isGenerating) {
        sendButton.textContent = "Stop";
        sendButton.classList.add("stop");
        sendButton.disabled = false;
        return;
    }
    sendButton.textContent = "Send";
    sendButton.classList.remove("stop");
    sendButton.disabled = !backendOnline;
}

function setInputEnabled(enabled) {
    if (promptInput) promptInput.disabled = !enabled;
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

// ============ BACKEND DISCOVERY (FIRESTORE config/ai) ============

async function checkBackendHealth(endpoint) {
    try {
        const res = await fetch(`${endpoint}/health`, {
            method: "GET",
            cache: "no-store"
        });
        if (!res.ok) {
            console.warn(`Health check failed (${res.status}) for ${endpoint}`);
            return null;
        }
        return await res.json();
    } catch (error) {
        console.warn(
            `Health check blocked or unreachable for ${endpoint} from origin ${window.location.origin}. ` +
            "Check that Colab Cell 3 is running and ALLOWED_ORIGINS includes this origin.",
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
    setStatus("loading", "Checking server…");
    const health = await checkBackendHealth(endpoint);
    if (endpoint !== backendEndpoint) return;

    if (health && health.status === "ok") {
        backendOnline = true;
        if (health.model) {
            backendModel = health.model;
            if (modelBadge) modelBadge.textContent = backendModel;
        }
        setStatus("ready", "Online");
        setInputEnabled(true);
        promptInput?.focus();
    } else {
        backendOnline = false;
        setStatus("error", "Colab server offline · retrying…");
        setInputEnabled(false);
        healthRetryTimer = setTimeout(() => {
            if (backendEndpoint && !backendOnline) verifyAndConnect(backendEndpoint);
        }, 5000);
    }
}

function subscribeBackendConfig() {
    if (!db || unsubscribeConfig) return;
    setStatus("loading", "Connecting…");

    unsubscribeConfig = onSnapshot(
        doc(db, "config", "ai"),
        async (snap) => {
            clearHealthRetry();
            if (!snap.exists()) {
                backendEndpoint = null;
                backendOnline = false;
                if (modelBadge) modelBadge.textContent = "Not configured";
                setStatus("error", "AI offline · set config/ai in Firebase");
                setInputEnabled(false);
                return;
            }

            const data = snap.data() || {};
            const rawEndpoint = typeof data.endpoint === "string" ? data.endpoint : "";
            if (!isSafeHttpsUrl(rawEndpoint)) {
                backendEndpoint = null;
                backendOnline = false;
                setStatus("error", "Invalid AI endpoint in Firebase");
                setInputEnabled(false);
                return;
            }

            const endpoint = normalizeEndpoint(rawEndpoint);
            backendEndpoint = endpoint;
            backendModel = typeof data.model === "string" && data.model.trim() ? data.model.trim() : "qwen3:8b";
            if (modelBadge) modelBadge.textContent = backendModel;

            await verifyAndConnect(endpoint);
        },
        (error) => {
            clearHealthRetry();
            console.warn("Could not read config/ai from Firestore.", error);
            backendOnline = false;
            setStatus("error", "Config unavailable");
            setInputEnabled(false);
        }
    );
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
    try {
        activeId = localStorage.getItem(ACTIVE_KEY);
    } catch {
        activeId = null;
    }
}

function saveConversations() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
        if (activeId) localStorage.setItem(ACTIVE_KEY, activeId);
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
    try {
        const snapshot = await getDocs(
            query(collection(db, "users", currentUid, "conversations"), orderBy("updatedAt", "desc"))
        );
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
            conversations = cloud;
            if (!activeConversation()) activeId = conversations[0].id;
            saveConversations();
            renderHistory();
            renderMessages();
            setSync("synced", "Synced");
        } else {
            const localChats = conversations.filter((c) => c.messages.length);
            localChats.forEach(syncToCloud);
            if (!localChats.length) setSync("synced", "Synced");
        }
    } catch (error) {
        console.warn("Firestore load failed; using local cache.", error);
        setSync("failed", "Offline");
    }
}

function activeConversation() {
    return conversations.find((c) => c.id === activeId) || null;
}

function newId() {
    return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function titleFrom(text) {
    const t = text.trim().replace(/\s+/g, " ");
    return t.length > 36 ? t.slice(0, 36) + "…" : t;
}

// ============ CONVERSATION MANAGEMENT ============

function createConversation() {
    confirmingDeleteId = null;
    const convo = { id: newId(), title: "New chat", messages: [], pinned: false, updatedAt: Date.now() };
    conversations.unshift(convo);
    activeId = convo.id;
    saveConversations();
    renderHistory();
    renderMessages();
    closeMobileSidebar();
    promptInput?.focus();
}

function togglePinConversation(id) {
    const convo = conversations.find((c) => c.id === id);
    if (!convo) return;
    convo.pinned = !convo.pinned;
    saveConversations();
    syncToCloud(convo);
    renderHistory();
}

function selectConversation(id) {
    if (id === activeId) {
        closeMobileSidebar();
        return;
    }
    activeId = id;
    saveConversations();
    renderHistory();
    renderMessages();
    closeMobileSidebar();
}

function deleteConversation(id) {
    conversations = conversations.filter((c) => c.id !== id);
    deleteFromCloud(id);
    if (activeId === id) activeId = conversations[0]?.id || null;
    if (!conversations.length) {
        createConversation();
        return;
    }
    saveConversations();
    renderHistory();
    renderMessages();
}

// ============ RENDERING ============

function buildHistoryItem(convo) {
    const li = document.createElement("li");
    if (convo.id === activeId) li.classList.add("active");
    if (convo.pinned) li.classList.add("pinned");

    const title = document.createElement("span");
    title.className = "history-title";
    title.textContent = convo.title || "New chat";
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
    pin.setAttribute("aria-label", convo.pinned ? "Unpin conversation" : "Pin conversation");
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

    const pinned = conversations.filter((c) => c.pinned);
    const recent = conversations.filter((c) => !c.pinned);

    if (pinnedList) {
        if (!pinned.length) {
            const emptyPin = document.createElement("li");
            emptyPin.className = "history-empty";
            emptyPin.textContent = "No pinned chats";
            pinnedList.appendChild(emptyPin);
        } else {
            pinned.forEach((convo) => pinnedList.appendChild(buildHistoryItem(convo)));
        }
    }

    if (!recent.length) {
        const empty = document.createElement("li");
        empty.className = "history-empty";
        empty.textContent = pinned.length ? "No other chats" : "No conversations yet";
        historyList.appendChild(empty);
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
    const hasMarked = typeof window !== "undefined" && typeof window.marked?.parse === "function";
    const hasPurify = typeof window !== "undefined" && typeof window.DOMPurify?.sanitize === "function";
    const hasKatex = typeof window !== "undefined" && typeof window.katex?.renderToString === "function";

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

    // 2. Extract LaTeX math ($$...$$, \[...\], \(...\), and inline $...$) before Markdown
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

    // 3. Restore code blocks before Markdown parsing
    working = working.replace(/@@CODE_SLOT_(\d+)@@/g, (_, idx) => codeSlots[Number(idx)] || "");

    // 4. Parse Markdown and sanitize HTML
    const rawHtml = window.marked.parse(working, { breaks: true, gfm: true });
    let safeHtml = window.DOMPurify.sanitize(rawHtml);

    // 5. Render stashed LaTeX expressions with KaTeX
    safeHtml = safeHtml.replace(/@@MATH_SLOT_(\d+)@@/g, (_, idx) => {
        const slot = mathSlots[Number(idx)];
        if (!slot) return "";
        if (!hasKatex) return slot.expr;
        try {
            return window.katex.renderToString(slot.expr, {
                displayMode: slot.displayMode,
                throwOnError: false,
                strict: false
            });
        } catch {
            return slot.expr;
        }
    });

    bubble.innerHTML = safeHtml;
}

function appendBubble(role, text) {
    const row = document.createElement("div");
    row.className = "message-row " + role;
    const bubble = document.createElement("div");
    bubble.className = "bubble " + role;
    if (role === "assistant") {
        renderAssistantContent(bubble, text);
    } else {
        bubble.textContent = text;
    }
    row.appendChild(bubble);
    messagesEl?.appendChild(row);
    scrollToBottom();
    return bubble;
}

function renderMessages() {
    if (!messagesEl) return;
    messagesEl.innerHTML = "";
    const convo = activeConversation();
    const hasMessages = Boolean(convo && convo.messages.length);

    mainPanel?.classList.toggle("has-messages", hasMessages);
    if (emptyStateEl) {
        emptyStateEl.hidden = hasMessages;
    }
    if (!hasMessages) return;

    convo.messages.forEach((m) => appendBubble(m.role, m.content));
    scrollToBottom();
}

// ============ SENDING & STREAMING ============

async function sendMessage() {
    if (isGenerating) {
        activeAbortController?.abort();
        return;
    }
    if (!promptInput || !backendOnline || !backendEndpoint || !currentUser) return;

    const text = promptInput.value.trim();
    if (!text) return;

    let convo = activeConversation();
    if (!convo) {
        createConversation();
        convo = activeConversation();
    }

    if (emptyStateEl) emptyStateEl.hidden = true;
    mainPanel?.classList.add("has-messages");

    appendBubble("user", text);
    convo.messages.push({ role: "user", content: text });
    if (convo.messages.filter((m) => m.role === "user").length === 1) {
        convo.title = titleFrom(text);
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
    setStatus("loading", "Answering…");

    const bubble = appendBubble("assistant", "…");
    let answer = "";

    try {
        const idToken = await currentUser.getIdToken();
        const payloadMessages = convo.messages
            .slice(-MAX_HISTORY_MESSAGES)
            .filter((m) => m.role === "user" || m.role === "assistant")
            .map((m) => ({ role: m.role, content: m.content }));

        let temperature = 0.3;
        try {
            const uiSettings = JSON.parse(localStorage.getItem("studentgpt.uiSettings") || "{}");
            const parsedTemp = Number(uiSettings.aiTemp);
            if (!Number.isNaN(parsedTemp) && parsedTemp >= 0 && parsedTemp <= 0.9) {
                temperature = parsedTemp;
            }
        } catch {
            // use default
        }

        const response = await fetch(`${backendEndpoint}/api/chat`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify({
                messages: payloadMessages,
                temperature
            }),
            signal: activeAbortController.signal
        });

        if (!response.ok) {
            let detail = `Server error (${response.status})`;
            try {
                const errBody = await response.json();
                if (errBody && errBody.detail) detail = errBody.detail;
            } catch {
                // Keep status message
            }
            throw new Error(detail);
        }

        if (!response.body) {
            throw new Error("Streaming is not supported by this browser.");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith("data:")) continue;
                const dataStr = trimmed.slice(5).trim();
                if (dataStr === "[DONE]") break;

                try {
                    const parsed = JSON.parse(dataStr);
                    if (parsed.error) throw new Error(parsed.error);
                    if (parsed.token) {
                        answer += parsed.token;
                        renderAssistantContent(bubble, answer);
                        scrollToBottom();
                    }
                } catch (parseErr) {
                    if (parseErr instanceof SyntaxError) continue;
                    throw parseErr;
                }
            }
        }

        const finalReply = answer.trim();
        if (finalReply) {
            renderAssistantContent(bubble, finalReply);
            convo.messages.push({ role: "assistant", content: finalReply });
            convo.updatedAt = Date.now();
            saveConversations();
            syncToCloud(convo);
        } else {
            bubble.textContent = "No response received. Please try again.";
        }
        setStatus("ready", "Online");
    } catch (error) {
        if (error && error.name === "AbortError") {
            const partial = answer.trim();
            if (partial) {
                convo.messages.push({ role: "assistant", content: partial });
                convo.updatedAt = Date.now();
                saveConversations();
                syncToCloud(convo);
            } else {
                bubble.textContent = "Stopped.";
            }
            setStatus("ready", "Online");
        } else {
            console.error("Chat request failed", error);
            bubble.textContent = "Error: " + (error && error.message ? error.message : String(error));
            setStatus("error", "Request failed");
        }
    } finally {
        isGenerating = false;
        activeAbortController = null;
        setInputEnabled(backendOnline);
        promptInput?.focus();
    }
}

// ============ INIT ============

function initConversations() {
    loadConversations();
    if (!conversations.length) {
        createConversation();
    } else {
        if (!activeConversation()) activeId = conversations[0].id;
        renderHistory();
        renderMessages();
    }
}

function init() {
    initConversations();
    setInputEnabled(false);

    newChatButton?.addEventListener("click", createConversation);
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
            if (!promptInput || !backendOnline) return;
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
    collapseSidebarBtn?.addEventListener("click", () => {
        appShell?.classList.toggle("sidebar-collapsed");
    });
    sidebarBackdrop?.addEventListener("click", closeMobileSidebar);

    try {
        const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
        db = getFirestore(app);
        onAuthStateChanged(getAuth(app), (user) => {
            if (user && user.emailVerified) {
                currentUser = user;
                currentUid = user.uid;
                loadFromCloud();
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
        setStatus("error", "Firebase unavailable");
    }
}

init();
