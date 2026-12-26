const caDb = window.__storeSupabase;
const CA_SESSION = "yaseen_customer_account_session_v1";
const CA_PROFILE = "yaseen_customer_account_profile_v1";
let caProfile = null, caMode = "login", caResume = "none", caBusy = false;
const caToken = () => localStorage.getItem(CA_SESSION) || "";
const caHash = async value => {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [...b].map(x => x.toString(16).padStart(2, "0")).join("");
};
async function caCall(action, extra = {}) {
  if (!caDb) throw new Error("Customer service load nahi hui. Page refresh karein.");
  const { data, error } = await caDb.functions.invoke("customer-account", {
    body: { action, ...(caToken() ? { session_token: caToken() } : {}), ...extra }
  });
  if (error) throw new Error(data?.error || error.message || "Customer service response nahi mila.");
  if (data?.error) throw new Error(data.error);
  return data;
}
function caEnsureAccountStatus() {
  const panel = document.getElementById("myOrdersPanel");
  const box = panel?.querySelector(".orders-box");
  if (!box || document.getElementById("caAccountStatus")) return;
  const host = document.createElement("div");
  host.id = "caAccountStatus";
  host.style.cssText = "margin:12px 0;padding:12px;border:1px solid #dfe8df;border-radius:13px;background:linear-gradient(145deg,#fff,#f5f8f3);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap";
  const intro = box.querySelector("p");
  if (intro) intro.after(host); else box.prepend(host);
}
function caRenderAccountStatus() {
  caEnsureAccountStatus();
  const host = document.getElementById("caAccountStatus");
  if (!host) return;
  host.replaceChildren();
  const info = document.createElement("span");
  info.style.cssText = "font-size:12px;line-height:1.5;color:#385345;flex:1 1 170px";
  const button = document.createElement("button");
  button.type = "button";
  button.style.cssText = "border:1px solid #d6e2d5;border-radius:10px;padding:9px 12px;background:#fff;color:#24513b;font-weight:700";
  if (caToken() && caProfile) {
    info.textContent = "Signed in: " + caProfile.name + " · +91 " + caProfile.mobile;
    button.textContent = "Logout";
    button.onclick = async () => {
      button.disabled = true;
      button.textContent = "Logging out…";
      try {
        await window.yaseenCustomerAccount.logout();
        caProfile = null;
        caFillProfile();
        caRenderAccountStatus();
        const results = document.getElementById("myOrdersResults");
        if (results) results.textContent = "Aap logout ho gaye. My Orders dekhne ke liye dobara login karein.";
      } catch (error) {
        button.disabled = false;
        button.textContent = "Logout";
        const results = document.getElementById("myOrdersResults");
        if (results) results.textContent = error.message || "Logout complete nahi hua. Dobara try karein.";
      }
    };
  } else {
    info.textContent = "My Orders dekhne ke liye apne shopping account mein login karein.";
    button.textContent = "Login / Create account";
    button.onclick = () => caOpen("login", "orders");
  }
  host.append(info, button);
}
function caFillProfile() {
  const n = document.getElementById("checkoutName"), m = document.getElementById("checkoutMobile");
  if (!caProfile) {
    if (n) n.readOnly = false;
    if (m) m.readOnly = false;
    caRenderAccountStatus();
    return;
  }
  localStorage.setItem("yaseen_customer_mobile", caProfile.mobile);
  if (n) { n.value = caProfile.name; n.readOnly = true; }
  if (m) { m.value = caProfile.mobile; m.readOnly = true; }
  caRenderAccountStatus();
}
function caSave(data) {
  if (!data?.session_token || !data?.customer_id) throw new Error("Secure session response incomplete hai.");
  localStorage.setItem(CA_SESSION, data.session_token);
  caProfile = { id: data.customer_id, name: data.customer_name || "", mobile: data.customer_mobile || "" };
  localStorage.setItem(CA_PROFILE, JSON.stringify(caProfile));
  caFillProfile();
  window.yaseenFcmSyncAccount?.().catch(error => console.warn("Order notification session link will retry:", error.message));
}
function caEnsureUi() {
  if (document.getElementById("caOverlay")) return;
  const style = document.createElement("style");
  style.id = "caAccountStyle";
  style.textContent = "#caOverlay{position:fixed;inset:0;z-index:10050;display:none;align-items:center;justify-content:center;padding:14px;background:rgba(8,24,18,.64);backdrop-filter:blur(12px)}#caOverlay.open{display:flex}#caCard{width:min(100%,430px);max-height:88vh;overflow:auto;border:1px solid #fff;border-radius:22px;padding:22px;background:linear-gradient(145deg,#fff,#f4f3ed);box-shadow:0 24px 80px #0005;color:#183b30}#caCard h2{margin:8px 0 5px;font-size:24px}#caCard p{font-size:13px;line-height:1.5;color:#68756e}#caCard label{display:block;margin:12px 0 5px;font-size:12px;font-weight:700}#caCard input{box-sizing:border-box;width:100%;min-height:46px;border:1px solid #d9ded7;border-radius:11px;padding:10px 12px;font-size:16px}#caCard .caPrimary{width:100%;min-height:48px;margin-top:16px;border:0;border-radius:12px;background:linear-gradient(110deg,#173d32,#285a45);color:white;font-weight:750}#caCard .caLink{border:0;background:transparent;color:#285a45;font-weight:700;padding:10px 4px}#caCard .caError{min-height:20px;color:#a33b32;font-size:12px;margin-top:8px}#caCard .caClose{float:right;border:0;border-radius:50%;width:34px;height:34px;font-size:20px}";
  document.head.appendChild(style);
  const overlay = document.createElement("div");
  overlay.id = "caOverlay";
  overlay.innerHTML = '<section id="caCard" role="dialog" aria-modal="true"><button class="caClose" id="caClose" type="button">×</button><small style="letter-spacing:1.5px;color:#9a7740;font-weight:800">YASEEN KIRANA STORE</small><div id="caBody"></div></section>';
  document.body.appendChild(overlay);
  overlay.addEventListener("click", e => { if (e.target === overlay) caClose(); });
  document.getElementById("caClose").onclick = caClose;
}
function caClose() { document.getElementById("caOverlay")?.classList.remove("open"); caResume = "none"; }
function caOpen(mode = "login", resume = "none", message = "") {
  caEnsureUi(); caMode = mode; caResume = resume; caRender(message);
  document.getElementById("caOverlay").classList.add("open");
}
function caRender(message = "") {
  const body = document.getElementById("caBody");
  const title = caMode === "register" ? "Create your account" : caMode === "recover" ? "Forgot PIN?" : caMode === "setpin" ? "Set new PIN" : "Welcome back";
  const intro = caMode === "register" ? "Website aur Customer APK par ek hi account use karein."
    : caMode === "recover" ? "Admin ko reset request bhejein. Admin dukaan par aapki identity verify karega."
    : caMode === "setpin" ? "Admin se mila one-time code aur apna naya PIN enter karein."
    : "Mobile number aur 6-digit PIN se login karein.";
  let fields = "";
  if (caMode === "register") fields = '<label>Full name</label><input id="caName" maxlength="120" required placeholder="Apna naam"><label>Mobile number</label><input id="caMobile" inputmode="numeric" maxlength="10" required placeholder="10 digit mobile"><label>Create 6-digit PIN</label><input id="caPin" type="password" inputmode="numeric" maxlength="6" required><label>Confirm PIN</label><input id="caConfirm" type="password" inputmode="numeric" maxlength="6" required>';
  else if (caMode === "recover") fields = '<label>Registered mobile number</label><input id="caMobile" inputmode="numeric" maxlength="10" required placeholder="10 digit mobile"><p>Admin verification ke baad one-time reset code dega. SMS/WhatsApp OTP ki zaroorat nahi.</p>';
  else if (caMode === "setpin") fields = '<label>Registered mobile number</label><input id="caMobile" inputmode="numeric" maxlength="10" required><label>Admin one-time code</label><input id="caCode" inputmode="numeric" maxlength="12" required><label>New 6-digit PIN</label><input id="caPin" type="password" inputmode="numeric" maxlength="6" required><label>Confirm new PIN</label><input id="caConfirm" type="password" inputmode="numeric" maxlength="6" required>';
  else fields = '<label>Mobile number</label><input id="caMobile" inputmode="numeric" maxlength="10" autocomplete="tel" required placeholder="10 digit mobile"><label>6-digit PIN</label><input id="caPin" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password" required>';
  const action = caMode === "register" ? "Create account" : caMode === "recover" ? "Send reset request" : caMode === "setpin" ? "Set new PIN" : "Login & continue";
  let links = caMode === "login" ? '<button class="caLink" type="button" data-ca="register">New customer? Create account</button><button class="caLink" type="button" data-ca="recover">Forgot PIN?</button>'
    : caMode === "register" ? '<button class="caLink" type="button" data-ca="login">Already registered? Login</button>'
    : caMode === "recover" ? '<button class="caLink" type="button" data-ca="setpin">Admin gave me a reset code</button><button class="caLink" type="button" data-ca="login">Back to login</button>'
    : '<button class="caLink" type="button" data-ca="login">Back to login</button>';
  body.innerHTML = '<h2>' + title + '</h2><p>' + intro + '</p><form id="caForm">' + fields + '<button class="caPrimary" type="submit">' + action + '</button></form><div id="caMessage" class="caError" role="status">' + String(message).replace(/[&<>]/g, "") + '</div>' + links;
  body.querySelectorAll("[data-ca]").forEach(b => b.onclick = () => { caMode = b.dataset.ca; caRender(); });
  document.getElementById("caForm").onsubmit = caSubmit;
}
async function caClaimOldOrders() {
  const key = localStorage.getItem("yaseen_customer_order_access_key_v1") || "";
  if (!/^[0-9a-f]{64}$/i.test(key)) return;
  try { await caCall("claim-legacy-orders", { access_key: key }); }
  catch (e) { console.warn("Legacy order verification skipped:", e.message); }
}
async function caSubmit(event) {
  event.preventDefault(); if (caBusy) return;
  const val = id => document.getElementById(id)?.value || "";
  const mobile = val("caMobile").replace(/\D/g, "");
  caBusy = true;
  const button = document.querySelector("#caForm button[type=submit]");
  if (button) { button.disabled = true; button.textContent = "Please wait…"; }
  try {
    if (caMode === "register" || caMode === "setpin") {
      const pin = val("caPin");
      if (mobile.length !== 10 || !/^\d{6}$/.test(pin) || pin !== val("caConfirm")) throw new Error("Mobile number aur matching 6-digit PIN check karein.");
      if (caMode === "register") {
        const data = await caCall("register", { customer_name: val("caName").trim(), customer_mobile: mobile, pin, platform: "web", device_label: "Customer Website" });
        if (!data?.ok) {
          if (data?.code === "ACCOUNT_EXISTS") { caMode = "login"; caRender("Is mobile ka account pehle se hai. Login karein."); return; }
          throw new Error(data?.error || "Account create nahi hua.");
        }
        caSave(data);
      } else {
        const data = await caCall("complete-pin-reset", { customer_mobile: mobile, reset_code: val("caCode"), new_pin: pin });
        if (!data?.ok) throw new Error(data?.error || "PIN reset nahi hua.");
        caMode = "login"; caRender("PIN update ho gaya. Ab login karein."); return;
      }
    } else if (caMode === "recover") {
      const data = await caCall("request-pin-reset", { customer_mobile: mobile, channel: "website" });
      if (!data?.ok) throw new Error(data?.error || "Reset request submit nahi hui.");
      caMode = "setpin"; caRender("Agar account maujood hai to request Admin ko bhej di gayi hai. Verification ke baad Admin se one-time code lein."); return;
    } else {
      const data = await caCall("login", { customer_mobile: mobile, pin: val("caPin"), platform: "web", device_label: "Customer Website" });
      if (!data?.ok) throw new Error(data?.error || "Login nahi ho paya.");
      caSave(data);
    }
    await caClaimOldOrders();
    const resume = caResume; caClose();
    if (resume === "checkout") document.getElementById("checkoutForm")?.requestSubmit();
    else if (resume === "orders") window.openMyOrders?.();
  } catch (error) {
    const el = document.getElementById("caMessage"); if (el) el.textContent = error.message || "Account request fail hui.";
  } finally {
    caBusy = false;
    const b = document.querySelector("#caForm button[type=submit]"); if (b) b.disabled = false;
  }
}
async function caValidateSession() {
  if (!caToken()) return;
  try {
    const data = await caCall("me");
    if (data?.ok && data.customer) {
      caProfile = { id: data.customer.customer_id, name: data.customer.customer_name, mobile: data.customer.customer_mobile };
      localStorage.setItem(CA_PROFILE, JSON.stringify(caProfile)); caFillProfile();
    }
  } catch (e) {
    if (/expire|revoke|invalid|active nahi/i.test(e.message || "")) {
      localStorage.removeItem(CA_SESSION); localStorage.removeItem(CA_PROFILE); caProfile = null; caFillProfile();
      window.yaseenFcmSyncAccount?.().catch(error => console.warn("Anonymous campaign token refresh will retry:", error.message));
    } else console.warn("Customer session check temporarily unavailable:", e.message);
  }
}
window.yaseenCustomerAccount = {
  getSessionToken: caToken, getProfile: () => caProfile, hashSession: caHash, call: caCall,
  openLogin: reason => caOpen("login", reason || "none"),
  logout: async () => {
    if (caToken()) await caCall("logout");
    localStorage.removeItem(CA_SESSION); localStorage.removeItem(CA_PROFILE); caProfile = null;
    await window.yaseenFcmSyncAccount?.();
  }
};
function caEnsureDashboard() {
  if (document.getElementById("caDashboardShortcut")) return;
  const style = document.createElement("style");
  style.id = "caDashboardStyle";
  style.textContent = "#caDashboardShortcut{width:100%;display:flex;align-items:center;gap:12px;text-align:left;padding:13px 15px;border:1px solid #dce7dc;border-radius:15px;background:linear-gradient(110deg,#f1f7f0,#fff);color:#173d32;box-shadow:0 3px 12px #173d3210;cursor:pointer;margin:10px 0}#caDashboardShortcut .caDashIcon{width:42px;height:42px;flex:0 0 42px;display:grid;place-items:center;border-radius:12px;background:#173d32;color:#fff;font-size:21px}#caDashboardShortcut .caDashCopy{display:flex;flex:1;min-width:0;flex-direction:column;gap:4px}#caDashboardShortcut strong{font-size:14px;font-weight:800}#caDashboardShortcut small{font-size:11px;line-height:1.4;color:#68776b}#caDashboardOverlay{position:fixed;inset:0;z-index:10040;display:none;align-items:flex-end;justify-content:center;padding:12px;background:rgba(8,24,18,.58);backdrop-filter:blur(9px)}#caDashboardOverlay.open{display:flex}#caDashboardCard{width:min(100%,560px);max-height:88vh;overflow:auto;border:1px solid #fff;border-radius:22px;padding:20px;background:linear-gradient(145deg,#fff,#f4f3ed);box-shadow:0 24px 80px #0005;color:#183b30}#caDashboardCard .caDashAction{width:100%;min-height:48px;margin:7px 0;border:1px solid #d9e3d7;border-radius:12px;padding:12px;background:#fff;color:#24513b;font-weight:750;text-align:left}#caDashboardCard .caDashClose{float:right;border:0;border-radius:50%;width:34px;height:34px;font-size:20px}";
  document.head.appendChild(style);
  const shortcut=document.createElement("button");
  shortcut.id="caDashboardShortcut";shortcut.type="button";
  shortcut.innerHTML='<span class="caDashIcon" aria-hidden="true">👤</span><span class="caDashCopy"><strong>My Account</strong><small>Profile, My Orders, Khata aur support ek jagah</small></span><span aria-hidden="true" style="font-size:27px">›</span>';
  const orders=document.querySelector(".orders-shortcut-wrap");
  if(orders)orders.after(shortcut);
  const overlay=document.createElement("div");overlay.id="caDashboardOverlay";
  overlay.innerHTML='<section id="caDashboardCard" role="dialog" aria-modal="true"><button class="caDashClose" id="caDashboardClose" type="button" aria-label="Close">×</button><small style="letter-spacing:1.5px;color:#9a7740;font-weight:800">YASEEN KIRANA STORE</small><div id="caDashboardBody"></div></section>';
  document.body.appendChild(overlay);
  const close=()=>overlay.classList.remove("open");
  document.getElementById("caDashboardClose").onclick=close;
  overlay.addEventListener("click",e=>{if(e.target===overlay)close();});
  const render=()=>{
    const body=document.getElementById("caDashboardBody");
    const profile=caProfile;
    body.innerHTML='<h2 style="margin:10px 0 5px;font-size:24px">My Account</h2><p style="font-size:13px;line-height:1.5;color:#68756e">'+(profile?'Namaste, '+String(profile.name||"Customer").replace(/[&<>]/g,"")+' · +91 '+String(profile.mobile||"").replace(/[&<>]/g,""):'Shopping account login karein. Guest shopping ke liye account optional hai.')+'</p>'+
      '<button class="caDashAction" id="caDashOrders">📦 My Orders <small style="display:block;color:#68776b;font-weight:400">Order status, history aur revised bills</small></button>'+
      '<button class="caDashAction" id="caDashKhata">📒 My Khata <small style="display:block;color:#68776b;font-weight:400">Balance, requests aur transaction history</small></button>'+
      '<button class="caDashAction" id="caDashFeedback">⭐ Notifications & Feedback</button>'+
      (profile?'<button class="caDashAction" id="caDashLogout">↪ Logout</button>':'<button class="caDashAction" id="caDashLogin">🔐 Login / Create Account</button>')+
      '<a class="caDashAction" style="display:block;text-decoration:none;box-sizing:border-box" href="https://wa.me/917742586706?text=Namaste%20Yaseen%20Kirana%20Store%2C%20mujhe%20support%20chahiye." target="_blank" rel="noopener">💬 WhatsApp Support</a>';
    document.getElementById("caDashOrders").onclick=()=>{close();window.openMyOrders?.();};
    document.getElementById("caDashKhata").onclick=()=>{close();document.getElementById("openKhataBtn")?.click();};
    document.getElementById("caDashFeedback").onclick=()=>{close();document.getElementById("openFeedbackBtn")?.click();};
    document.getElementById("caDashLogin")?.addEventListener("click",()=>{close();caOpen("login","none");});
    document.getElementById("caDashLogout")?.addEventListener("click",async e=>{e.currentTarget.disabled=true;e.currentTarget.textContent="Logging out…";try{await window.yaseenCustomerAccount.logout();caProfile=null;caFillProfile();render();}catch(error){e.currentTarget.disabled=false;e.currentTarget.textContent="Logout";alert(error.message||"Logout complete nahi hua.");}});
  };
  shortcut.onclick=()=>{render();overlay.classList.add("open");};
}
caEnsureUi();
caEnsureDashboard();
try { caProfile = JSON.parse(localStorage.getItem(CA_PROFILE) || "null"); } catch { caProfile = null; }
caFillProfile(); caValidateSession();
document.getElementById("checkoutForm")?.addEventListener("submit", event => {
  if (!caToken()) { event.preventDefault(); event.stopImmediatePropagation(); caOpen("login", "checkout"); }
  else caFillProfile();
}, true);
document.getElementById("myOrdersForm")?.addEventListener("submit", event => {
  if (!caToken()) { event.preventDefault(); event.stopImmediatePropagation(); caOpen("login", "orders"); }
}, true);
if (new URLSearchParams(location.search).get("open") === "my-orders") {
  if (caToken()) window.openMyOrders?.();
  else caOpen("login", "orders");
}
