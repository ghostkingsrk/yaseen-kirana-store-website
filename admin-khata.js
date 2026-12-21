import QRCode from "https://esm.sh/qrcode@1.5.4";
const adminKhata = window.supabase;
const adminKhataRoot = () => document.getElementById("khataAdminRoot");
const adminKhataEscape = value => String(value ?? "").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const adminKhataMoney = value => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(Number(value)||0);
let adminKhataData={customers:[],requests:[],balances:[]};
let adminKhataBusy=false;
async function adminKhataCall(action,body={}) {
  const {data:{session}}=await adminKhata.auth.getSession();
  if(!session?.access_token)throw new Error("Admin session expire ho gaya. Dobara login karein.");
  const {data,error}=await adminKhata.functions.invoke("customer-khata",{body:{action,...body},headers:{Authorization:"Bearer "+session.access_token}});
  if(error)throw new Error(error.message||"Khata service unavailable.");
  if(data?.error)throw new Error(data.error);
  return data;
}
async function loadAdminKhata() {
  if(adminKhataBusy||!adminKhata)return;
  adminKhataBusy=true;
  const root=adminKhataRoot();if(root)root.innerHTML='<p class="muted">Khata records load ho rahe hain…</p>';
  try {
    const [data,balancesResult]=await Promise.all([
      adminKhataCall("admin-list"),
      adminKhata.rpc("admin_get_debtor_balances",{p_customer_mobile:null})
    ]);
    if(balancesResult.error)throw balancesResult.error;
    adminKhataData={customers:data.customers||[],requests:data.requests||[],balances:balancesResult.data||[]};
    renderAdminKhata();
  } catch(error) {if(root)root.innerHTML='<div class="notice">'+adminKhataEscape(error.message||"Khata load nahi hua.")+' <button type="button" class="btn light tiny" id="khataAdminRetry">Retry</button></div>';document.getElementById("khataAdminRetry")?.addEventListener("click",loadAdminKhata);}
  finally{adminKhataBusy=false;}
}
function renderAdminKhata() {
  const root=adminKhataRoot();if(!root)return;
  const {customers,requests,balances}=adminKhataData;
  const pendingCustomers=customers.filter(x=>x.status==="pending");
  const pendingRequests=requests.filter(x=>x.status==="pending");
  const balanceByMobile=new Map(balances.map(x=>[String(x.customer_mobile),Number(x.balance)||0]));
  root.innerHTML=`
    <div class="stats" style="margin-bottom:14px">
      <div class="stat">Registered Customers<strong>${customers.filter(x=>x.status==="approved").length}</strong></div>
      <div class="stat">Pending Registrations<strong>${pendingCustomers.length}</strong></div>
      <div class="stat">Pending Udhaar Requests<strong>${pendingRequests.length}</strong></div>
      <div class="stat">Total Customer Bakaya<strong>${adminKhataMoney(balances.reduce((s,x)=>s+(Number(x.balance)||0),0))}</strong></div>
    </div>
    <section class="panel"><h2>Common Customer QR</h2><p class="muted">Is ek QR ko dukaan par lagayein. Scan karne par Customer Page ka Mera Khata khulega.</p><div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap"><canvas id="khataQrCanvas" width="220" height="220" style="width:190px;height:190px;background:#fff;padding:8px;border:1px solid var(--line);border-radius:12px"></canvas><div><b>Yaseen Kirana Store · Mera Khata</b><p class="hint">QR URL: ${adminKhataEscape(location.origin+"/?open=khata")}</p><div class="actions"><button class="btn gold" type="button" id="khataQrPrint">Print QR</button><button class="btn light" type="button" id="khataQrCopy">Copy Link</button></div></div></div></section>
    <section class="panel"><h2>Create Customer Khata</h2><p class="muted">Admin yahin se account bana sakta hai. Customer scan karega toh isi mobile + PIN se isi account mein login karega; duplicate account create nahi hoga.</p>
      <form id="khataCreateCustomerForm"><div class="grid"><div><label>Customer Name</label><input id="khataCreateName" required minlength="2" maxlength="120"></div><div><label>Mobile Number</label><input id="khataCreateMobile" required inputmode="numeric" minlength="10" maxlength="10" pattern="[0-9]{10}"></div><div><label>Initial 6-digit PIN</label><input id="khataCreatePin" type="password" required inputmode="numeric" minlength="6" maxlength="6" pattern="[0-9]{6}" autocomplete="new-password"></div></div><button class="btn gold" type="submit">Create Approved Khata</button><div class="status" id="khataCreateMsg" role="status"></div></form>
    </section>
    <section class="panel"><h2>Pending Customer Registrations (${pendingCustomers.length})</h2><p class="muted">Customer ka naam/mobile check karke dukaan par identity confirm karne ke baad hi approve karein.</p>
      ${pendingCustomers.length?pendingCustomers.map(c=>'<div class="row"><div><b>'+adminKhataEscape(c.customer_name)+'</b><small>'+adminKhataEscape(c.customer_mobile)+' · '+adminKhataEscape(new Date(c.created_at).toLocaleString("en-IN"))+'</small></div><div class="actions"><button class="btn tiny" data-khata-customer="approved" data-id="'+c.id+'">Approve</button><button class="btn danger tiny" data-khata-customer="rejected" data-id="'+c.id+'">Reject</button></div></div>').join(""):'<p class="muted">Koi pending registration nahi hai.</p>'}
    </section>
    <section class="panel"><h2>Customer Udhaar Requests (${pendingRequests.length} pending)</h2>
      ${pendingRequests.length?pendingRequests.map(r=>'<div class="row"><div><b>'+adminKhataEscape(r.customer?.customer_name||"Customer")+' · '+adminKhataMoney(r.amount)+'</b><small>'+adminKhataEscape(r.customer?.customer_mobile||"")+' · '+adminKhataEscape(r.description)+'<br>'+adminKhataEscape(new Date(r.created_at).toLocaleString("en-IN"))+'</small></div><div class="actions"><button class="btn tiny" data-khata-request="approve" data-id="'+r.id+'">Approve</button><button class="btn danger tiny" data-khata-request="reject" data-id="'+r.id+'">Reject</button></div></div>').join(""):'<p class="muted">Koi pending request nahi hai.</p>'}
    </section>
    <section class="panel"><h2>Manual Khata Entry</h2><p class="muted">Agar customer entry karna bhool jaye toh yahan se uska udhaar ya jama add karein.</p>
      <form id="khataManualForm"><div class="grid"><div><label>Customer Name</label><input id="khataManualName" required minlength="2" maxlength="120"></div><div><label>Mobile Number</label><input id="khataManualMobile" required inputmode="numeric" minlength="10" maxlength="10" pattern="[0-9]{10}"></div><div><label>Entry Type</label><select id="khataManualType"><option value="debit">Udhaar diya (Add)</option><option value="payment">Paisa jama (Subtract)</option></select></div><div><label>Amount (₹)</label><input id="khataManualAmount" type="number" min="0.01" step="0.01" required></div></div><label>Details</label><input id="khataManualDescription" maxlength="240" value="Shopkeeper entry"><button class="btn gold" style="margin-top:12px" type="submit">Save Khata Entry</button><div class="status" id="khataManualMsg" role="status"></div></form>
    </section>
    <section class="panel"><h2>Customer Ledger</h2><div class="bulk-product-list">${balances.length?balances.map(b=>'<div class="row"><div><b>'+adminKhataEscape(b.customer_name)+'</b><small>'+adminKhataEscape(b.customer_mobile)+'</small></div><b>'+adminKhataMoney(b.balance)+'</b></div>').join(""):'<p class="muted">Abhi koi outstanding balance nahi hai.</p>'}</div>
      <h3>All Registered Accounts</h3>${customers.length?customers.map(c=>'<div class="row"><div><b>'+adminKhataEscape(c.customer_name)+'</b><small>'+adminKhataEscape(c.customer_mobile)+' · '+adminKhataEscape(c.status)+' · '+(c.last_login_at?'Last login '+adminKhataEscape(new Date(c.last_login_at).toLocaleDateString("en-IN")):'Never logged in')+'</small></div><div class="actions">'+(c.status==="approved"?'<button class="btn light tiny" data-khata-reset="'+c.id+'">Reset PIN</button>':'')+'</div></div>').join(""):'<p class="muted">Abhi koi account nahi hai.</p>'}
    </section>
    <div class="status" id="khataAdminMsg" role="status"></div>`;
  QRCode.toCanvas(document.getElementById("khataQrCanvas"),location.origin+"/?open=khata",{width:220,margin:2,color:{dark:"#173d32",light:"#ffffff"}}).catch(console.warn);
  document.getElementById("khataQrPrint")?.addEventListener("click",()=>{const canvas=document.getElementById("khataQrCanvas");const win=window.open("","_blank","width=480,height=560");if(!win)return;win.document.write('<title>Yaseen Kirana Store - Mera Khata QR</title><div style="font:20px Arial;text-align:center;padding:24px"><h2>Yaseen Kirana Store</h2><p>Mera Khata</p><img style="width:300px;height:300px" src="'+canvas.toDataURL("image/png")+'"><p>Scan karke apna Khata kholein</p></div>');win.document.close();win.focus();win.print();});
  document.getElementById("khataQrCopy")?.addEventListener("click",async()=>{await navigator.clipboard.writeText(location.origin+"/?open=khata");const n=document.getElementById("khataAdminMsg");if(n)n.textContent="Khata link copied."});
  document.querySelectorAll("[data-khata-customer]").forEach(button=>button.addEventListener("click",()=>reviewKhataCustomer(button.dataset.id,button.dataset.khataCustomer)));
  document.querySelectorAll("[data-khata-request]").forEach(button=>button.addEventListener("click",()=>reviewKhataRequest(button.dataset.id,button.dataset.khataRequest)));
  document.querySelectorAll("[data-khata-reset]").forEach(button=>button.addEventListener("click",()=>resetKhataPin(button.dataset.khataReset)));
  document.getElementById("khataManualForm")?.addEventListener("submit",saveManualKhataEntry);
  document.getElementById("khataCreateCustomerForm")?.addEventListener("submit",createKhataCustomer);
}
async function createKhataCustomer(event) {
  event.preventDefault();
  const form=event.currentTarget;
  const name=document.getElementById("khataCreateName").value.trim();
  const mobile=document.getElementById("khataCreateMobile").value.replace(/\\D/g,"");
  const pin=document.getElementById("khataCreatePin").value;
  const status=document.getElementById("khataCreateMsg");
  const button=form.querySelector('button[type="submit"]');
  if(name.length<2||mobile.length!==10||!/^\\d{6}$/.test(pin)){status.textContent="Naam, 10-digit mobile aur 6-digit PIN check karein.";return;}
  button.disabled=true;button.textContent="Creating…";
  try {
    const result=await adminKhataCall("admin-create-customer",{customer_name:name,customer_mobile:mobile,pin});
    if(!result.ok)throw new Error(result.error||"Is mobile ka Khata pehle se hai. Existing account ko dobara create na karein.");
    status.textContent="Khata create aur approve ho gaya. Customer isi mobile aur PIN se QR scan karke login karega.";
    form.reset();
    await loadAdminKhata();
  } catch(error) {status.textContent=error.message||"Customer Khata create nahi hua.";}
  finally {button.disabled=false;button.textContent="Create Approved Khata";}
}
async function reviewKhataCustomer(id,status) {
  if(!confirm(status==="approved"?"Customer identity verify kar li? Khata approve karein?":"Is customer registration ko reject karein?"))return;
  try{await adminKhataCall("admin-customer-status",{customer_id:id,status});await loadAdminKhata();}catch(e){alert(e.message||"Update nahi hua.");}
}
async function reviewKhataRequest(id,decision) {
  if(!confirm(decision==="approve"?"Is udhaar request ko approve karke balance mein jodein?":"Is request ko reject karein?"))return;
  try{await adminKhataCall("admin-review-request",{request_id:id,decision});await loadAdminKhata();}catch(e){alert(e.message||"Request update nahi hui.");}
}
async function resetKhataPin(id) {
  const pin=prompt("Customer ke liye naya 6-digit PIN enter karein:");
  if(pin===null)return;
  if(!/^\d{6}$/.test(pin)){alert("PIN exactly 6 digits ka hona chahiye.");return;}
  try{await adminKhataCall("admin-reset-pin",{customer_id:id,new_pin:pin});alert("PIN reset ho gaya. Customer ko naya PIN secure tareeke se bata dein.");await loadAdminKhata();}catch(e){alert(e.message||"PIN reset nahi hua.");}
}
async function saveManualKhataEntry(event) {
  event.preventDefault();
  const name=document.getElementById("khataManualName").value.trim(),mobile=document.getElementById("khataManualMobile").value.replace(/\D/g,"");
  const amount=Number(document.getElementById("khataManualAmount").value),type=document.getElementById("khataManualType").value;
  const description=document.getElementById("khataManualDescription").value.trim()||"Shopkeeper entry";
  const status=document.getElementById("khataManualMsg");
  if(mobile.length!==10||!Number.isFinite(amount)||amount<=0){status.textContent="10 digit mobile aur valid amount enter karein.";return;}
  const button=event.currentTarget.querySelector('button[type="submit"]');button.disabled=true;button.textContent="Saving…";
  try{
    const {error}=await adminKhata.rpc("admin_add_debtor_ledger_entry",{p_client_request_id:crypto.randomUUID(),p_customer_name:name,p_customer_mobile:mobile,p_entry_type:type,p_amount:amount,p_description:description});
    if(error)throw error;
    status.textContent="Khata entry successfully save ho gayi.";
    event.currentTarget.reset();document.getElementById("khataManualDescription").value="Shopkeeper entry";
    await loadAdminKhata();
  }catch(e){status.textContent=e.message||"Khata entry save nahi hui.";}
  finally{button.disabled=false;button.textContent="Save Khata Entry";}
}
document.querySelectorAll('[data-tab="khata"]').forEach(button=>button.addEventListener("click",()=>loadAdminKhata()));
