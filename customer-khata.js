const khataSupabase = window.__storeSupabase;
const KHATA_SESSION_KEY = "yaseen_khata_session_v1";
const khataPanel = () => document.getElementById("khataPanel");
const khataContent = () => document.getElementById("khataContent");
const khataEscape = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const khataMoney = value => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(Number(value)||0);
let khataBusy = false;
let khataMode = "request";
let khataSnapshot = null;
const khataCall = async (action, body = {}) => {
  if (!khataSupabase) throw new Error("Customer service abhi load nahi hui. Page refresh karein.");
  const {data,error} = await khataSupabase.functions.invoke("customer-khata",{body:{action,...body}});
  if (error) throw new Error(error.message || "Khata service se response nahi mila.");
  if (data?.error) throw new Error(data.error);
  return data;
};
const KHATA_DEVICE_KEY = "yaseen_khata_device_request_v1";
const KHATA_DEVICE_SESSION_KEY = "yaseen_khata_device_session_v1";
function khataRandomHex(bytes=32){const value=crypto.getRandomValues(new Uint8Array(bytes));return [...value].map(x=>x.toString(16).padStart(2,"0")).join("");}
function khataRandomToken(bytes=32){const value=crypto.getRandomValues(new Uint8Array(bytes));return btoa(String.fromCharCode(...value)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"");}
function khataAuthView(message = "") {
  const legacy = khataMode === "legacy-login";
  khataContent().innerHTML = `
    <div class="khata-card">
      <div class="khata-eyebrow">YASEEN KIRANA STORE</div>
      <h3>${legacy ? "Purana Khata Login" : "Apna Khata Kholein"}</h3>
      <p class="muted">${legacy ? "Pehle se PIN wala Khata hai to purane 6-digit PIN se login karein." : "Naam aur mobile number dalein. Dukaan par Admin aapko pehchan kar approval dega."}</p>
      <form id="khataAuthForm">
        ${legacy ? "" : '<label for="khataName">Aapka naam</label><input id="khataName" name="name" minlength="2" maxlength="120" required placeholder="Jaise Ramesh Kumar">'}
        <label for="khataMobile">Mobile number</label>
        <input id="khataMobile" name="mobile" inputmode="numeric" autocomplete="tel" maxlength="10" minlength="10" pattern="[0-9]{10}" required placeholder="10 digit mobile number">
        ${legacy ? '<label for="khataPin">6-digit PIN</label><input id="khataPin" name="pin" inputmode="numeric" autocomplete="current-password" maxlength="6" minlength="6" pattern="[0-9]{6}" type="password" required placeholder="••••••">' : ""}
        <button class="add-cart" type="submit" style="width:100%;margin-top:14px">${khataBusy?"Please wait…":legacy?"Login karein":"Khata Access Request Bhejein"}</button>
      </form>
      <div class="status" id="khataAuthMsg" role="status">${khataEscape(message)}</div>
      <button type="button" class="khata-link" id="khataModeToggle">${legacy?"PIN-free approval login par wapas jaayein":"Pehle se PIN wala Khata hai? Purana Login"}</button>
      <p class="hint">${legacy?"Purane PIN account ke liye compatibility login.":"OTP, PIN ya password nahi. Admin saamne verify karke approve karega; approval ke baad isi device par automatic login hoga."}</p>
    </div>`;
  document.getElementById("khataModeToggle")?.addEventListener("click",()=>{khataMode=legacy?"request":"legacy-login";khataAuthView();});
  document.getElementById("khataAuthForm")?.addEventListener("submit",khataSubmitAuth);
}
async function khataSubmitAuth(event) {
  event.preventDefault();
  if(khataBusy)return;
  const form=new FormData(event.currentTarget);
  const mobile=String(form.get("mobile")||"").replace(/\D/g,"");
  const name=String(form.get("name")||"").trim();
  const pin=String(form.get("pin")||"");
  if(mobile.length!==10 || (khataMode!=="legacy-login" && name.length<2) || (khataMode==="legacy-login" && !/^\\d{6}$/.test(pin))){
    document.getElementById("khataAuthMsg").textContent=khataMode==="legacy-login"?"10 digit mobile aur 6 digit PIN enter karein.":"Naam aur 10 digit mobile number enter karein.";return;
  }
  khataBusy=true;
  const submit=document.querySelector("#khataAuthForm button[type=submit]");if(submit){submit.disabled=true;submit.textContent="Please wait…";}
  try {
    if(khataMode==="legacy-login"){
      const data=await khataCall("login",{customer_mobile:mobile,pin});
      if(!data.ok||!data.session_token)throw new Error(data.error||"Login nahi ho paya.");
      localStorage.setItem(KHATA_SESSION_KEY,data.session_token);
      await window.yaseenFcmSyncKhata?.(data.session_token,mobile);
      await khataLoad();
      return;
    }
    const deviceHash=khataRandomHex(32);
    const sessionToken=khataRandomToken(32);
    const data=await khataCall("request-access",{customer_name:name,customer_mobile:mobile,device_secret_hash:deviceHash,platform:"web",device_label:"Customer Website"});
    if(!data.ok)throw new Error(data.error||"Access request submit nahi hui.");
    localStorage.setItem(KHATA_DEVICE_KEY,deviceHash);
    localStorage.setItem(KHATA_DEVICE_SESSION_KEY,sessionToken);
    localStorage.setItem("yaseen_khata_request_mobile",mobile);
    khataContent().innerHTML='<div class="khata-card"><h3>Admin Approval ka intezar</h3><p class="muted">Aapki request dukaan par bhej di gayi hai. Admin aapko verify karke approve karega. Approval milte hi Khata isi device par khul jayega.</p><div class="status" id="khataAuthMsg" role="status">Approval check ho raha hai…</div></div>';
    khataPollAccess();
  } catch(error) {
    const msg=document.getElementById("khataAuthMsg");if(msg)msg.textContent=error.message||"Khata request fail hui.";
  } finally {khataBusy=false;const button=document.querySelector("#khataAuthForm button[type=submit]");if(button){button.disabled=false;button.textContent=khataMode==="legacy-login"?"Login karein":"Khata Access Request Bhejein";}}
}
async function khataPollAccess(){
  const deviceHash=localStorage.getItem(KHATA_DEVICE_KEY)||"";
  const sessionToken=localStorage.getItem(KHATA_DEVICE_SESSION_KEY)||"";
  if(!deviceHash||!sessionToken)return;
  try{
    const result=await khataCall("claim-access",{device_secret_hash:deviceHash,session_token:sessionToken});
    if(result.status==="approved"&&result.session_token){
      localStorage.setItem(KHATA_SESSION_KEY,result.session_token);
      localStorage.removeItem(KHATA_DEVICE_KEY);localStorage.removeItem(KHATA_DEVICE_SESSION_KEY);
      const mobile=localStorage.getItem("yaseen_khata_request_mobile")||"";
      localStorage.removeItem("yaseen_khata_request_mobile");
      await window.yaseenFcmSyncKhata?.(result.session_token,mobile);
      await khataLoad();return;
    }
    const msg=document.getElementById("khataAuthMsg");
    if(msg)msg.textContent="Admin approval ka intezar hai. Approve hote hi Khata apne aap khul jayega.";
    setTimeout(khataPollAccess,5000);
  }catch(error){
    const msg=document.getElementById("khataAuthMsg");
    if(msg)msg.textContent=error.message||"Approval status check nahi ho paya. Internet check karein.";
    if(/expire|reject|approve nahi/i.test(error.message||"")){
      localStorage.removeItem(KHATA_DEVICE_KEY);localStorage.removeItem(KHATA_DEVICE_SESSION_KEY);localStorage.removeItem("yaseen_khata_request_mobile");
    }else setTimeout(khataPollAccess,8000);
  }
}
async function khataLoad() {
  const token=localStorage.getItem(KHATA_SESSION_KEY)||"";
  if(!token){if(localStorage.getItem(KHATA_DEVICE_KEY)){khataContent().innerHTML='<div class="khata-card"><h3>Admin Approval ka intezar</h3><p class="muted">Approve hote hi Khata isi device par khul jayega.</p><div class="status" id="khataAuthMsg">Approval check ho raha hai…</div></div>';khataPollAccess();}else khataAuthView();return;}
  khataContent().innerHTML='<div class="muted">Aapka Khata load ho raha hai…</div>';
  try {
    khataSnapshot=await khataCall("me",{session_token:token});
    await window.yaseenFcmSyncKhata?.(token,khataSnapshot?.customer?.customer_mobile||"");
    khataRender();
  } catch(error) {
    localStorage.removeItem(KHATA_SESSION_KEY);khataSnapshot=null;khataMode="request";khataAuthView(error.message||"Session expire ho gaya. Dobara Khata approval request bhejein.");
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
      <div class="khata-history">${ledger.length?ledger.map(row=>'<div class="khata-history-row"><div><b>'+khataEscape(row.description||"Khata entry")+'</b><small>'+khataEscape(new Date(row.created_at).toLocaleString("en-IN"))+'</small>'+(row.receipt_url?'<small>Aapki receipt 30 din tak available rahegi. · <a href="'+khataEscape(row.receipt_url)+'" target="_blank" rel="noopener noreferrer">Receipt dekhein</a></small>':row.receipt_deleted_at?'<small>Receipt photo deleted by Shopkeeper · '+khataEscape(new Date(row.receipt_deleted_at).toLocaleString("en-IN"))+'</small>':'')+'</div><strong class="'+(row.entry_type==="debit"?"debit":"credit")+'">'+(row.entry_type==="debit"?"+":"−")+khataMoney(row.amount)+'</strong></div>').join(""):'<p class="muted">Abhi koi purani entry nahi hai.</p>'}</div>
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
