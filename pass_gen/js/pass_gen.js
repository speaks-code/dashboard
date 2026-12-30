/* ============================================================
   CONFIGURACIÓN
   Cambia esta URL por la de tu Worker desplegado
   ============================================================ */
const WORKER_URL = "https://passgen.despachodigitalizacion.workers.dev/store";

/* Conjuntos sin caracteres ambiguos (0/O, 1/l/I) */
const CHARSETS = {
    upper:   "ABCDEFGHJKLMNPQRSTUVWXYZ",
    lower:   "abcdefghijkmnopqrstuvwxyz",
    numbers: "23456789",
    symbols: "!@#$%^&*()-_=+[]{}|;:,.<>?"
};

let currentPassword = null;
let alreadySaved = false;

const $ = id => document.getElementById(id);

const lengthInput     = $("length");
const lengthValue     = $("lengthValue");
const passwordDisplay = $("passwordDisplay");
const btnGenerate     = $("btnGenerate");
const btnCopy         = $("btnCopy");
const btnClear        = $("btnClear");
const btnSave         = $("btnSave");
const statusMsg       = $("statusMsg");
const strengthFill    = $("strengthFill");
const strengthLabel   = $("strengthLabel");
const statusDot       = $("statusDot");
const connectionLabel = $("connectionLabel");

lengthInput.addEventListener("input", () => {
    lengthValue.textContent = lengthInput.value;
});

/* Indicador de configuración del Worker */
if (WORKER_URL.includes("tu-worker") || WORKER_URL.includes("tu-subdominio")) {
    statusDot.style.background = "#e7ae48";
    connectionLabel.textContent = "Worker no configurado";
} else {
    statusDot.style.background = "#27c997";
    connectionLabel.textContent = "Worker listo";
}

function generatePassword() {
    const length = parseInt(lengthInput.value, 10);
    let charset = "";

    if ($("optUpper").checked)   charset += CHARSETS.upper;
    if ($("optLower").checked)   charset += CHARSETS.lower;
    if ($("optNumbers").checked) charset += CHARSETS.numbers;
    if ($("optSymbols").checked) charset += CHARSETS.symbols;

    if (!charset) {
        showStatus("Selecciona al menos un conjunto de caracteres.", "error");
        return;
    }

    const values = new Uint32Array(length);
    crypto.getRandomValues(values);

    let password = "";
    for (let i = 0; i < length; i++) {
        password += charset[values[i] % charset.length];
    }

    password = enforceCharset(password);
    currentPassword = password;
    alreadySaved = false;

    passwordDisplay.textContent = password;
    passwordDisplay.classList.remove("empty", "hidden-pw");

    btnCopy.disabled = false;
    btnClear.disabled = false;
    btnSave.disabled = false;

    updateStrength(password);
    hideStatus();
}

function enforceCharset(pwd) {
    const sets = [];
    if ($("optUpper").checked)   sets.push(CHARSETS.upper);
    if ($("optLower").checked)   sets.push(CHARSETS.lower);
    if ($("optNumbers").checked) sets.push(CHARSETS.numbers);
    if ($("optSymbols").checked) sets.push(CHARSETS.symbols);

    const arr = pwd.split("");
    sets.forEach(set => {
        if (![...arr].some(c => set.includes(c))) {
            const pos = Math.floor(Math.random() * arr.length);
            arr[pos] = set[Math.floor(Math.random() * set.length)];
        }
    });
    return arr.join("");
}

function updateStrength(pwd) {
    let score = 0;
    if (pwd.length >= 12) score++;
    if (pwd.length >= 16) score++;
    if (pwd.length >= 24) score++;
    if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score++;
    if (/\d/.test(pwd)) score++;
    if (/[^A-Za-z0-9]/.test(pwd)) score++;

    const percent = Math.min(100, (score / 6) * 100);
    strengthFill.style.width = percent + "%";

    let label = "Débil", color = "#f16b75";
    if (score >= 5)      { label = "Muy fuerte"; color = "#27c997"; }
    else if (score >= 4) { label = "Fuerte";     color = "#4d9cff"; }
    else if (score >= 3) { label = "Media";       color = "#e7ae48"; }

    strengthFill.style.background = color;
    strengthLabel.textContent = "Fuerza: " + label;
}

async function copyPassword() {
    if (!currentPassword) return;
    try {
        await navigator.clipboard.writeText(currentPassword);
        showStatus("Contraseña copiada al portapapeles.", "success");
    } catch {
        showStatus("No se pudo copiar. Selecciónala manualmente.", "error");
    }
}

function clearPassword() {
    currentPassword = null;
    passwordDisplay.textContent = "Contraseña eliminada de la pantalla";
    passwordDisplay.classList.add("hidden-pw");
    btnCopy.disabled = true;
    btnClear.disabled = true;
    btnSave.disabled = true;
    strengthFill.style.width = "0%";
    strengthLabel.textContent = "—";
    hideStatus();
}

async function saveToD1() {
    if (!currentPassword || alreadySaved) return;

    const label = $("label").value.trim();
    if (!label) {
        showStatus("Indica una etiqueta antes de guardar.", "error");
        return;
    }

    if (WORKER_URL.includes("tu-worker") || WORKER_URL.includes("tu-subdominio")) {
        showStatus("Configura la URL del Worker en js/pass_gen.js (WORKER_URL).", "error");
        return;
    }

    btnSave.disabled = true;
    btnSave.textContent = "Guardando…";

    try {
        const res = await fetch(WORKER_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                label,
                password: currentPassword,
                length: currentPassword.length,
                created_at: new Date().toISOString()
            })
        });

        if (!res.ok) {
            const err = await res.text();
            throw new Error(err || "Error del servidor");
        }

        alreadySaved = true;
        showStatus("Guardado en D1. La contraseña se eliminó de esta página.", "success");

        currentPassword = null;
        passwordDisplay.textContent = "•••••••••••••••••••• (eliminada)";
        passwordDisplay.classList.add("hidden-pw");
        btnCopy.disabled = true;
        btnClear.disabled = true;

    } catch (err) {
        showStatus("Error al guardar: " + err.message, "error");
        btnSave.disabled = false;
    } finally {
        btnSave.textContent = "Guardar en D1";
    }
}

function showStatus(msg, type) {
    statusMsg.textContent = msg;
    statusMsg.className = "status-msg " + type;
}
function hideStatus() {
    statusMsg.className = "status-msg";
    statusMsg.textContent = "";
}

btnGenerate.addEventListener("click", generatePassword);
btnCopy.addEventListener("click", copyPassword);
btnClear.addEventListener("click", clearPassword);
btnSave.addEventListener("click", saveToD1);
