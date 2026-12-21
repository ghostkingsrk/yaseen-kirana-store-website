const khataSupabase = window.__storeSupabase;
const KHATA_SESSION_KEY = "yaseen_khata_session_v1";
const khataPanel = () => document.getElementById("khataPanel");
const khataContent = () => document.getElementById("khataContent");
const khataEscape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const khataMoney = value => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(Number(value)||0);
let khataBusy = false;
let khataMode = "login";
let khataSnapshot = null;
const khataCall = async (action, body = {}) => {
  if (!khataSupabase) throw new Error("Customer service abhi load nahi hui. Page refresh karein.");
  const {data,error} = await khataSupabase.functions.invoke("customer-khata",{body:{action,...body}});
  if (error) throw new Error(error.message || "Khata service se response nahi mila.");
  if (data?.error) throw new Error(data.error);
  return data;
};
function khataAuthView(message = "") {
  const register = khataMode === "register";
  khataContent().innerHTML = `
    <div class="khata-card">
      <div class="khata-eyebrow">YASEEN KIRANA STORE</div>
      <h3>${register ? "Naya Khata Banayein" : "Apna Khata Kholein"}</h3>
      <p class="muted">${register ? "Pehli baar registration karein. Admin approval ke baad Khata use kar sakenge." : "Apne registered mobile number aur 6-digit PIN se login karein."}</p>
      <form id="khataAuthForm">
        ${register ? '<label for="khataName">Aapka naam</label><input id="khataName" name="name" minlength="2" maxlength="120" required placeholder="Jaise Ramesh Kumar">' : ""}
        <label for="khataMobile">Mobile number</label>
        <input id="khataMobile" name="mobile" inputmode="numeric" autocomplete="tel" maxlength="10" minlength="10" pattern="[0-9]{10}" required placeholder="10 digit mobile number">
        <label for="khataPin">6-digit PIN</label>
        <input id="khataPin" name="pin" inputmode="numeric" autocomplete="current-password" maxlength="6" minlength="6" pattern="[0-9]{6}" type="password" required placeholder="••••••">
        <button class="add-cart" type="submit" style="width:100%;margin-top:14px" >${khataBusy?"Please wait…":register?"Registration bhejein":"Login karein"}</button>
      </form>
      <div class="status" id="khataAuthMsg" role="status">${khataEscape(message)}</div>
      <button type="button" class="khata-link" id="khataModeToggle">${register?"Pehle se Khata hai? Login karein":"Naya Khata banana hai? Register karein"}</button>
      <p class="hint">OTP/SMS ki zaroorat nahi. PIN bhoolne ya phone badalne par dukaan ke Admin se PIN reset karwayein.</p>
    </div>`;
  document.getElementById("khataModeToggle")?.addEventListener("click",()=>{khataMode=register?"login":"register";khataAuthView();});
  document.getElementById("khataAuthForm")?.addEventListener("submit",khataSubmitAuth);
}
async function khataSubmitAuth(event) {
  event.preventDefault();
  if(khataBusy)return;
  const form = new FormData(event.currentTarget);
  const mobile = String(form.get("mobile")||"").replace(/\D/g,"");
  const pin = String(form.get("pin")||"");
  const name = String(form.get("name")||"").trim();
  if(mobile.length!==10 || !/^\d{6}$/.test(pin)){document.getElementById("khataAuthMsg").textContent="10 digit mobile aur 6 digit PIN enter karein.";return;}
  khataBusy=true;khataAuthView();
  try {
    if(khataMode==="register") {
      const data=await khataCall("register",{customer_name:name,customer_mobile:mobile,pin});
      const authMessage=document.getElementById("khataAuthMsg");
      if(data.ok && data.status==="pending") {
        if(authMessage)authMessage.textContent="Registration Admin approval ke liye bhej diya gaya hai. Approval ke baad isi mobile aur PIN se login karein.";
        document.getElementById("khataAuthForm")?.reset();
      } else if(authMessage) {
        authMessage.textContent=data.error||"Is mobile ka Khata pehle se ho sakta hai. Existing account ke liye Login karein ya Admin se sampark karein.";
      }
    } else {
      const data=await khataCall("login",{customer_mobile:mobile,pin});
      if(!data.ok || !data.session_token) {document.getElementById("khataAuthMsg").textContent=data.error||"Login nahi ho paya.";return;}
      localStorage.setItem(KHATA_SESSION_KEY,data.session_token);
      await khataLoad();
    }
  } catch(error) {
    const msg=document.getElementById("khataAuthMsg");if(msg)msg.textContent=error.message||"Khata request fail hui.";
  } finally {khataBusy=false;const authButton=document.querySelector("#khataAuthForm button[type=submit]");if(authButton){authButton.disabled=false;authButton.textContent=khataMode==="register"?"Registration bhejein":"Login karein";}}
}
async function khataLoad() {
  const token=localStorage.getItem(KHATA_SESSION_KEY)||"";
  if(!token){khataAuthView();return;}
  khataContent().innerHTML='<div class="muted">Aapka Khata load ho raha hai…</div>';
  try {
    khataSnapshot=await khataCall("me",{session_token:token});
    khataRender();
  } catch(error) {
    localStorage.removeItem(KHATA_SESSION_KEY);khataSnapshot=null;khataMode="login";khataAuthView(error.message||"Session expire ho gaya. Dobara login karein.");
  }
}
function khataRender() {
  const data=khataSnapshot||{}, customer=data.customer||{};
  const ledger=Array.isArray(data.ledger)?data.ledger:[];
  const requests=Array.isArray(data.requests)?data.requests:[];
  const approvedBalance=Number(data.balance)||0;
  const creditLimit=Number(customer.credit_limit??200);
  const pendingReserved=Number(data.pending_reserved_amount)||0;
  const availableCredit=Math.max(0,creditLimit-approvedBalance-pendingReserved);
  const limitReached=availableCredit<=0;
  khataContent().innerHTML=`
    <div class="khata-card">
      <div class="khata-topline"><div><div class="khata-eyebrow">PERSONAL LEDGER</div><h3>Namaste, ${khataEscape(customer.customer_name||"Customer")}</h3><small>${khataEscape(customer.customer_mobile||"")}</small></div><div style="display:flex;gap:8px;align-items:center"><button type="button" class="khata-link" id="khataRefresh">Refresh</button><button type="button" class="khata-link" id="khataLogout">Logout</button></div></div>
      <div class="khata-balance"><small>Abhi ka baaki udhaar</small><strong>${khataMoney(data.balance)}</strong><span>Sirf aapka personal hisaab</span></div>
      <div class="khata-limit-note" style="margin:10px 0;padding:12px;border:1px solid #e5e0d4;border-radius:12px;background:#faf9f5"><b>Udhaari limit: ${khataMoney(creditLimit)}</b><p style="margin:5px 0 0">Approved baki: ${khataMoney(approvedBalance)} · Pending request: ${khataMoney(pendingReserved)} · Available: <strong>${khataMoney(availableCredit)}</strong></p>${limitReached?'<p class="status" style="margin:8px 0 0">Aapki udhaari limit poori ho gayi hai. Pehle purana balance jama karein, phir nayi request bhej sakenge.</p>':''}</div>
      <form id="khataRequestForm">
        <h3>Naya Udhaar Jodein</h3>
        <div class="khata-amount-chips">${[10,20,50,100].map(n=>'<button type="button" data-khata-amount="'+n+'">₹'+n+'</button>').join("")}</div>
        <label for="khataAmount">Amount (₹)</label><input id="khataAmount" type="number" min="1" max="10000" step="0.01" required placeholder="Amount enter karein">
        <label for="khataDescription">Kis cheez ka? (optional)</label><input id="khataDescription" maxlength="160" placeholder="Samaan / Other">
        <button class="add-cart" type="submit" style="width:100%;margin-top:12px"  ${limitReached?"disabled":""}>${limitReached?"Limit poori ho gayi":"＋ Request bhejein"}</button>
        <div class="status" id="khataRequestMsg" role="status"></div>
      </form>
      <h3>Recent Hisaab</h3>
      <div class="khata-history">${ledger.length?ledger.map(row=>'<div class="khata-history-row"><div><b>'+khataEscape(row.description||"Khata entry")+'</b><small>'+khataEscape(new Date(row.created_at).toLocaleString("en-IN"))+'</small></div><strong class="'+(row.entry_type==="debit"?"debit":"credit")+'">'+(row.entry_type==="debit"?"+":"−")+khataMoney(row.amount)+'</strong></div>').join(""):'<p class="muted">Abhi koi purani entry nahi hai.</p>'}</div>
      <h3>Meri Requests</h3>
      <div class="khata-history">${requests.length?requests.slice(0,12).map(row=>'<div class="khata-history-row"><div><b>'+khataMoney(row.amount)+' · '+khataEscape(row.description)+'</b><small>'+khataEscape(new Date(row.created_at).toLocaleString("en-IN"))+(row.admin_note?' · '+khataEscape(row.admin_note):'')+'</small></div><span class="khata-status '+khataEscape(row.status)+'">'+(row.status==="pending"?"Pending":row.status==="approved"?"Approved":"Rejected")+'</span></div>').join(""):'<p class="muted">Abhi koi request nahi hai.</p>'}</div>
      <p class="hint">Nayi entry Admin approval ke baad hi final balance mein judegi. Galat request ko Admin reject kar sakta hai.</p>
    </div>`;
  document.getElementById("khataRefresh")?.addEventListener("click",()=>khataLoad());
  document.getElementById("khataLogout")?.addEventListener("click",async()=>{const token=localStorage.getItem(KHATA_SESSION_KEY);localStorage.removeItem(KHATA_SESSION_KEY);khataSnapshot=null;try{if(token)await khataCall("logout",{session_token:token});}catch(_){}khataAuthView("Aap logout ho gaye.");});
  document.querySelectorAll("[data-khata-amount]").forEach(button=>button.addEventListener("click",()=>{document.getElementById("khataAmount").value=button.dataset.khataAmount;}));
  document.getElementById("khataRequestForm")?.addEventListener("submit",khataSubmitRequest);
}
async function khataSubmitRequest(event) {
  event.preventDefault();if(khataBusy)return;
  const amount=Number(document.getElementById("khataAmount").value);
  const description=document.getElementById("khataDescription").value.trim()||"Customer self-entry";
  if(!Number.isFinite(amount)||amount<=0||amount>10000){document.getElementById("khataRequestMsg").textContent="₹1 se ₹10,000 ke beech amount enter karein.";return;}
  const customer=khataSnapshot?.customer||{}, approvedBalance=Number(khataSnapshot?.balance)||0, pendingReserved=Number(khataSnapshot?.pending_reserved_amount)||0, available=Math.max(0,Number(customer.credit_limit??200)-approvedBalance-pendingReserved);
  if(amount>available){document.getElementById("khataRequestMsg").textContent="Aapki available udhaari limit "+khataMoney(available)+" hai. Isse kam ya barabar amount enter karein.";return;}
  khataBusy=true;
  const button=event.currentTarget.querySelector('button[type="submit"]');button.disabled=true;button.textContent="Submitting…";
  try {
    const data=await khataCall("submit-request",{session_token:localStorage.getItem(KHATA_SESSION_KEY),amount,description,client_request_id:crypto.randomUUID()});
    document.getElementById("khataRequestMsg").textContent=data.already_submitted?"Ye request pehle hi submit ho chuki hai.":"Request Admin approval ke liye bhej di gayi hai.";
    await khataLoad();
  } catch(error) {const msg=document.getElementById("khataRequestMsg");if(msg)msg.textContent=error.message||"Request submit nahi hui.";}
  finally{khataBusy=false;const currentButton=document.querySelector("#khataRequestForm button[type=submit]");if(currentButton){currentButton.disabled=false;currentButton.textContent="＋ Request bhejein";}}
}
function openCustomerKhata(){const panel=khataPanel();if(!panel)return;panel.classList.add("open");khataLoad();}
function closeCustomerKhata(){khataPanel()?.classList.remove("open");}
document.getElementById("openKhataBtn")?.addEventListener("click",openCustomerKhata);
document.getElementById("closeKhataBtn")?.addEventListener("click",closeCustomerKhata);
document.getElementById("khataPanel")?.addEventListener("click",event=>{if(event.target===khataPanel())closeCustomerKhata();});
if(new URLSearchParams(location.search).get("open")==="khata")openCustomerKhata();
