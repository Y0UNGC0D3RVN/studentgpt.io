// File attachments for StudentGPT.
// Images are resized in the browser (so they fit a Firestore document and the model's context);
// PDFs, Word, text, code and CSV files are converted to plain text in the browser.
// Everything is stored per user in Firestore: users/{uid}/files/{fileId}.
// @ts-ignore - URL module declarations are not included with TypeScript.
import { doc, getDoc, setDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

export const MAX_FILES_PER_MESSAGE = 4;
export const MAX_FILE_MB = 20;
const MAX_IMAGE_SIDE = 1024;
const MAX_IMAGE_DATAURL_CHARS = 880000; // Firestore doc limit is 1 MiB
const MAX_STORED_TEXT_CHARS = 199000;
const PDFJS_VERSION = "4.10.38";

export const UPLOAD_TYPES = {
    images: "image/png,image/jpeg,image/webp,image/gif,image/bmp",
    docs: ".pdf,.docx,.txt,.md",
    code:
        ".txt,.md,.py,.js,.mjs,.ts,.jsx,.tsx,.java,.c,.h,.cpp,.hpp,.cs,.go,.rs,.rb,.php,.swift,.kt," +
        ".html,.css,.scss,.json,.xml,.yaml,.yml,.toml,.ini,.sql,.sh,.ps1,.bat,.r,.m,.tex,.ipynb,.log",
    sheets: ".csv,.tsv"
};

const TEXT_EXTENSIONS = new Set(
    (UPLOAD_TYPES.code + "," + UPLOAD_TYPES.sheets).split(",").map((ext) => ext.replace(".", "").trim())
);

export function newFileId() {
    return "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function extensionOf(name) {
    const match = /\.([a-z0-9]+)$/i.exec(name || "");
    return match ? match[1].toLowerCase() : "";
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Invalid image file."));
        img.src = src;
    });
}

function readAsDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read file."));
        reader.readAsDataURL(blob);
    });
}

function canvasFrom(source, maxSide) {
    const width = source.naturalWidth || source.width;
    const height = source.naturalHeight || source.height;
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff"; // flatten transparency for JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
}

function canvasToLimitedJpeg(canvas) {
    let quality = 0.85;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrl.length > MAX_IMAGE_DATAURL_CHARS && quality > 0.4) {
        quality -= 0.1;
        dataUrl = canvas.toDataURL("image/jpeg", quality);
    }
    return dataUrl;
}

async function imageAttachment(source, name, size) {
    const full = canvasFrom(source, MAX_IMAGE_SIDE);
    const thumb = canvasFrom(source, 160);
    return {
        kind: "image",
        name,
        size,
        mime: "image/jpeg",
        data: canvasToLimitedJpeg(full),
        thumb: thumb.toDataURL("image/jpeg", 0.7)
    };
}

let pdfjsPromise = null;
function loadPdfJs() {
    if (!pdfjsPromise) {
        pdfjsPromise = import(`https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.mjs`).then((lib) => {
            lib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.mjs`;
            return lib;
        });
    }
    return pdfjsPromise;
}

let mammothPromise = null;
function loadMammoth() {
    if (!mammothPromise) {
        mammothPromise = new Promise((resolve, reject) => {
            if (window.mammoth) return resolve(window.mammoth);
            const script = document.createElement("script");
            script.src = "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js";
            script.crossOrigin = "anonymous";
            script.onload = () => resolve(window.mammoth);
            script.onerror = () => reject(new Error("Could not load the Word reader."));
            document.head.appendChild(script);
        });
    }
    return mammothPromise;
}

async function pdfAttachments(file) {
    const pdfjs = await loadPdfJs();
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let text = "";
    for (let pageNo = 1; pageNo <= pdf.numPages && text.length < MAX_STORED_TEXT_CHARS; pageNo += 1) {
        const page = await pdf.getPage(pageNo);
        const content = await page.getTextContent();
        const pageText = content.items.map((item) => (item.str || "") + (item.hasEOL ? "\n" : " ")).join("");
        text += `\n--- Page ${pageNo} ---\n${pageText.trim()}\n`;
    }

    const readable = text.replace(/--- Page \d+ ---/g, "").trim();
    if (readable.length >= 10) {
        return [{ kind: "document", name: file.name, size: file.size, mime: "application/pdf", text: text.slice(0, MAX_STORED_TEXT_CHARS) }];
    }

    // Scanned PDF (no text layer): send the first pages as images so the vision model can read them.
    const pages = [];
    for (let pageNo = 1; pageNo <= Math.min(pdf.numPages, 2); pageNo += 1) {
        const page = await pdf.getPage(pageNo);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2, MAX_IMAGE_SIDE / Math.max(base.width, base.height)) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        pages.push(await imageAttachment(canvas, `${file.name} (page ${pageNo})`, file.size));
    }
    return pages;
}

async function docxAttachment(file) {
    const mammoth = await loadMammoth();
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return { kind: "document", name: file.name, size: file.size, mime: file.type, text: (result.value || "").slice(0, MAX_STORED_TEXT_CHARS) };
}

async function textAttachment(file, ext) {
    let text = await file.text();
    if (ext === "ipynb") {
        try {
            const nb = JSON.parse(text);
            text = (nb.cells || [])
                .map((cell) => `# [${cell.cell_type}]\n${Array.isArray(cell.source) ? cell.source.join("") : cell.source || ""}`)
                .join("\n\n");
        } catch {
            // keep raw JSON
        }
    }
    return { kind: "document", name: file.name, size: file.size, mime: file.type || "text/plain", text: text.slice(0, MAX_STORED_TEXT_CHARS) };
}

/** Turns one File into one or more attachments ({kind, name, size, mime, data?, thumb?, text?}). */
export async function processFile(file) {
    const ext = extensionOf(file.name);
    if (file.type.startsWith("image/")) {
        const img = await loadImage(await readAsDataUrl(file));
        return [await imageAttachment(img, file.name, file.size)];
    }
    if (ext === "pdf" || file.type === "application/pdf") return pdfAttachments(file);
    if (ext === "docx") return [await docxAttachment(file)];
    if (TEXT_EXTENSIONS.has(ext) || file.type.startsWith("text/")) return [await textAttachment(file, ext)];
    const error = new Error("unsupported");
    error.code = "unsupported";
    throw error;
}

// ---------- Firestore storage ----------

function fileDoc(db, uid, id) {
    return doc(db, "users", uid, "files", id);
}

export async function saveFileToCloud(db, uid, att) {
    const record = { name: att.name, kind: att.kind, mime: att.mime || "", size: att.size || 0, createdAt: Date.now() };
    if (att.kind === "image") record.data = att.data;
    else record.text = att.text || "";
    await setDoc(fileDoc(db, uid, att.id), record);
}

export async function loadFileFromCloud(db, uid, id) {
    const snap = await getDoc(fileDoc(db, uid, id));
    return snap.exists() ? snap.data() : null;
}

export function deleteFileFromCloud(db, uid, id) {
    return deleteDoc(fileDoc(db, uid, id)).catch((error) => console.warn("Could not delete file", id, error));
}
