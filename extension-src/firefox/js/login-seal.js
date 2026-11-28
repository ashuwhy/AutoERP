// The saved login, read and written by main.js and login.js. In chrome.storage.local it is
// { roll, sealed: { key, iv, data } }: the password and answers as AES-GCM under a key made fresh on
// each save and kept in the same record. That keeps them out of DevTools, a storage viewer and a
// screenshot, not from anyone who reads this file and the storage on purpose. A key stored anywhere
// else could be cleared without the login, leaving a login nobody can open and you retyping it.
// The roll stays plain: the notice board reads it.
const sealText = new TextEncoder();
const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function sealLogin({ roll, password, answers }) {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
    const data = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: sealText.encode(roll) },
        aes,
        sealText.encode(JSON.stringify({ password, answers })),
    );
    return { roll, sealed: { key: toBase64(key), iv: toBase64(iv), data: toBase64(data) } };
}

async function unsealLogin({ roll, sealed }) {
    const aes = await crypto.subtle.importKey("raw", fromBase64(sealed.key), "AES-GCM", false, ["decrypt"]);
    const secrets = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(sealed.iv), additionalData: sealText.encode(roll) },
        aes,
        fromBase64(sealed.data),
    );
    return { roll, ...JSON.parse(new TextDecoder().decode(secrets)) };
}

// One set for the whole record, so two tabs saving at once can never pair one key with the other's data.
async function storeLogin({ roll, password, answers }) {
    let login = { roll, password, answers };
    try {
        login = await sealLogin(login);
    } catch {
        // Working beats hidden: stored plain as 2.6.4 did, it still fills ERP, and the next read seals it.
    }
    await chrome.storage.local.set({ login });
}

// A sealed record that will not open is only ever left as it is: a read never rewrites or drops it.
async function loadLogin() {
    const { login } = await chrome.storage.local.get("login");
    if (login?.sealed) {
        try {
            return await unsealLogin(login);
        } catch {
            return { roll: login.roll, answers: {}, lost: true };
        }
    }
    // A login saved by 2.6.4 or before is plain. It is replaced only by a sealed copy that opens back
    // to the same password and answers; anything that throws leaves it plain and working.
    if (login && ("password" in login || "answers" in login)) {
        try {
            const sealed = await sealLogin(login);
            const back = await unsealLogin(sealed);
            if (JSON.stringify([back.password, back.answers]) === JSON.stringify([login.password, login.answers])) {
                await chrome.storage.local.set({ login: sealed });
            }
        } catch {}
    }
    return login;
}
