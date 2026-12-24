const adminKhata = () => window.supabase;
const adminKhataRoot = () => document.getElementById("khataAdminRoot");
const adminKhataEscape = value => String(value ?? "").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const adminKhataMoney = value => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(Number(value)||0);
let adminKhataData={customers:[],requests:[],accessRequests:[],balances:[],nameAccounts:[],ledgerEntries:[]};
let adminKhataBusy=false;
let adminKhataOrderCustomers=[];
let adminKhataQuickCustomerMobile="";
let adminKhataQuickJamaCustomerMobile="";
async function adminKhataCall(action,body={}) {
  const {data:{session}}=await adminKhata().auth.getSession();
  if(!session?.access_token)throw new Error("Admin session expire ho gaya. Dobara login karein.");
  const {data,error}=await adminKhata().functions.invoke("customer-khata",{body:{action,...body},headers:{Authorization:"Bearer "+session.access_token}});
  if(error)throw new Error(error.message||"Khata service unavailable.");
  if(data?.error)throw new Error(data.error);
  return data;
}
async function loadAdminKhata() {
  if(adminKhataBusy||!adminKhata())return;
  adminKhataBusy=true;
  const root=adminKhataRoot();if(root)root.innerHTML='<p class="muted">Khata records load ho rahe hain…</p>';
  try {
    const [data,balancesResult,ordersResult]=await Promise.all([
      adminKhataCall("admin-list"),
      adminKhata().rpc("admin_get_debtor_balances",{p_customer_mobile:null})
    ]);
    if(balancesResult.error)throw balancesResult.error;
    try {
      const ordersResult=await adminKhata().rpc("admin_list_store_orders");
      if(!ordersResult.error)adminKhataOrderCustomers=dedupeKhataOrderCustomers(Array.isArray(ordersResult.data)?ordersResult.data:[]);
      else console.warn("Khata customer directory unavailable:",ordersResult.error.message);
    } catch(directoryError) { console.warn("Khata customer directory unavailable:",directoryError); }
    adminKhataData={customers:data.customers||[],requests:data.requests||[],accessRequests:data.access_requests||[],balances:balancesResult.data||[],nameAccounts:data.name_accounts||[],ledgerEntries:data.ledger_entries||[]};
    renderAdminKhata();
  } catch(error) {if(root)root.innerHTML='<div class="notice">'+adminKhataEscape(error.message||"Khata load nahi hua.")+' <button type="button" class="btn light tiny" id="khataAdminRetry">Retry</button></div>';document.getElementById("khataAdminRetry")?.addEventListener("click",loadAdminKhata);}
  finally{adminKhataBusy=false;}
}
function dedupeKhataOrderCustomers(rows) {
  const map=new Map();
  for(const order of rows){const mobile=String(order.customer_mobile||"").replace(/\D/g,"");const name=String(order.customer_name||"").trim();if(mobile.length<10||name.length<2)continue;const key=mobile.slice(-10);const old=map.get(key);if(!old||new Date(order.created_at||0)>new Date(old.last_order_at||0))map.set(key,{name,mobile:key,last_order_at:order.created_at});}
  return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name,"en-IN"));
}
function renderAdminKhata() {
  const root=adminKhataRoot();if(!root)return;
  const {customers,requests,accessRequests,balances,nameAccounts,ledgerEntries}=adminKhataData;
  const pendingCustomers=customers.filter(x=>x.status==="pending");
  const pendingAccessRequests=accessRequests.filter(x=>x.status==="pending");
  const pendingRequests=requests.filter(x=>x.status==="pending");
  const balanceByMobile=new Map(balances.filter(x=>x.account_type!=="name_only").map(x=>[String(x.customer_mobile),Number(x.balance)||0]));
  const balanceByNameAccount=new Map(balances.filter(x=>x.account_type==="name_only").map(x=>[String(x.manual_account_id),Number(x.balance)||0]));
  const todayIndia=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata"}).format(new Date());
  const reminderRows=customers.filter(c=>c.status==="approved"&&c.reminder_enabled!==false&&(balanceByMobile.get(String(c.customer_mobile))||0)>0);
  const reminderPhone=mobile=>{const digits=String(mobile||"").replace(/\D/g,"");return digits.length===10?"91"+digits:digits;};
  const reminderMessage=c=>{
    const balance=balanceByMobile.get(String(c.customer_mobile))||0,limit=Number(c.credit_limit??200);
    return balance>=limit
      ? "Namaste "+c.customer_name+" ji, Yaseen Kirana Store ke hisaab se aapka ₹"+balance.toFixed(2)+" udhaar baki hai aur aapki ₹"+limit.toFixed(2)+" ki limit poori ho gayi hai. Kripya pehle purana balance jama karein, uske baad naya udhaar mil sakega. Dhanyavaad."
      : "Namaste "+c.customer_name+" ji, Yaseen Kirana Store ke hisaab se aapka ₹"+balance.toFixed(2)+" udhaar baki hai. Kripya suvidha anusar payment jama karein. Dhanyavaad.";
  };
  root.innerHTML=`
    <div class="stats" style="margin-bottom:14px">
      <div class="stat">Registered Customers<strong>${customers.filter(x=>x.status==="approved").length}</strong></div>
      <div class="stat">Pending Access Approvals<strong>${pendingAccessRequests.length}</strong></div><div class="stat">Legacy Registrations<strong>${pendingCustomers.length}</strong></div>
      <div class="stat">Pending Udhaar Requests<strong>${pendingRequests.length}</strong></div>
      <div class="stat">Total Customer Bakaya<strong>${adminKhataMoney(balances.reduce((s,x)=>s+(Number(x.balance)||0),0))}</strong></div>
    </div>
    <section class="panel"><h2>Common Customer QR</h2><p class="muted">Is ek QR ko dukaan par lagayein. Scan karne par Customer Page ka Mera Khata khulega.</p><div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap"><canvas id="khataQrCanvas" width="220" height="220" style="width:190px;height:190px;background:#fff;padding:8px;border:1px solid var(--line);border-radius:12px"></canvas><div><b>Yaseen Kirana Store · Mera Khata</b><p class="hint">QR URL: ${adminKhataEscape(location.origin+"/?open=khata")}</p><div class="actions"><button class="btn gold" type="button" id="khataQrPrint">Print QR</button><button class="btn light" type="button" id="khataQrCopy">Copy Link</button></div></div></div></section>
    <section class="panel"><h2>Customer Khata Access Requests (${pendingAccessRequests.length})</h2><p class="muted">Customer ne apne phone se request bheji hai. Dukaan par customer ko saamne verify karke hi Approve karein. Approval ke baad usi device par automatic login aur FCM linking hogi.</p>
      ${pendingAccessRequests.length?pendingAccessRequests.map(r=>'<div class="row"><div><b>'+adminKhataEscape(r.customer_name)+'</b><small>'+adminKhataEscape(r.customer_mobile)+' · '+adminKhataEscape(String(r.platform||"device").toUpperCase())+(r.device_label?' · '+adminKhataEscape(r.device_label):'')+' · '+adminKhataEscape(new Date(r.created_at).toLocaleString("en-IN"))+'</small></div><div class="actions"><button class="btn tiny" data-khata-access="approve" data-id="'+r.id+'">Approve Device</button><button class="btn danger tiny" data-khata-access="reject" data-id="'+r.id+'">Reject</button></div></div>').join(""):'<p class="muted">Koi pending device approval nahi hai.</p>'}
    </section>
    <section class="panel"><h2>Existing Store Customers</h2><p class="muted">Order history se customer search karein. Legacy PIN-based account create karne ke liye hi use karein; naye customers ke liye upar Access Request approve karein.</p><input id="khataExistingCustomerSearch" type="search" placeholder="Customer naam ya mobile search karein"><div id="khataExistingCustomerList" class="bulk-product-list"></div></section>
    <section class="panel"><h2>Create Customer Khata</h2><p class="muted">Admin yahin se account bana sakta hai. Customer scan karega toh isi mobile + PIN se isi account mein login karega; duplicate account create nahi hoga.</p>
      <form id="khataCreateCustomerForm"><div class="grid"><div><label>Customer Name</label><input id="khataCreateName" required minlength="2" maxlength="120"></div><div><label>Mobile Number</label><input id="khataCreateMobile" required inputmode="numeric" minlength="10" maxlength="10" pattern="[0-9]{10}"></div><div><label>Initial 6-digit PIN</label><input id="khataCreatePin" type="password" required inputmode="numeric" minlength="6" maxlength="6" pattern="[0-9]{6}" autocomplete="new-password"></div></div><button class="btn gold" type="submit">Create Approved Khata</button><div class="status" id="khataCreateMsg" role="status"></div></form>
    </section>
    <section class="panel"><h2>Pending Customer Registrations (${pendingCustomers.length})</h2><p class="muted">Customer ka naam/mobile check karke dukaan par identity confirm karne ke baad hi approve karein.</p>
      ${pendingCustomers.length?pendingCustomers.map(c=>'<div class="row"><div><b>'+adminKhataEscape(c.customer_name)+'</b><small>'+adminKhataEscape(c.customer_mobile)+' · '+adminKhataEscape(new Date(c.created_at).toLocaleString("en-IN"))+'</small></div><div class="actions"><button class="btn tiny" data-khata-customer="approved" data-id="'+c.id+'">Approve</button><button class="btn danger tiny" data-khata-customer="rejected" data-id="'+c.id+'">Reject</button></div></div>').join(""):'<p class="muted">Koi pending registration nahi hai.</p>'}
    </section>
    <section class="panel"><h2>Customer Udhaar Requests (${pendingRequests.length} pending)</h2>
      ${pendingRequests.length?pendingRequests.map(r=>'<div class="row"><div><b>'+adminKhataEscape(r.customer?.customer_name||"Customer")+' · '+adminKhataMoney(r.amount)+'</b><small>'+adminKhataEscape(r.customer?.customer_mobile||"")+' · '+adminKhataEscape(r.description)+'<br>'+adminKhataEscape(new Date(r.created_at).toLocaleString("en-IN"))+'</small></div><div class="actions"><button class="btn tiny" data-khata-request="approve" data-id="'+r.id+'">Approve</button><button class="btn danger tiny" data-khata-request="reject" data-id="'+r.id+'">Reject</button></div></div>').join(""):'<p class="muted">Koi pending request nahi hai.</p>'}
    </section>
    <section class="panel"><h2>Quick Udhar Entry</h2><p class="muted">Approved customer ka Khata ek baar select karein. Uske baad sirf amount enter karke udhaar add karein; naam aur mobile dobara bharne ki zaroorat nahi.</p>
      <form id="khataQuickForm"><label for="khataQuickCustomer">Existing Customer Khata</label><select id="khataQuickCustomer" required><option value="">Customer select karein</option>${customers.filter(c=>c.status==="approved").map(c=>'<option value="'+adminKhataEscape(c.customer_mobile)+'" '+(String(c.customer_mobile)===adminKhataQuickCustomerMobile?'selected':'')+'>'+adminKhataEscape(c.customer_name)+' · '+adminKhataEscape(c.customer_mobile)+'</option>').join("")}</select>
        <div id="khataQuickBalance" class="hint" style="margin:8px 0">Pehle customer select karein.</div>
        <div class="actions" style="margin:8px 0"><button class="btn light tiny" type="button" data-khata-quick-amount="10">₹10</button><button class="btn light tiny" type="button" data-khata-quick-amount="20">₹20</button><button class="btn light tiny" type="button" data-khata-quick-amount="50">₹50</button><button class="btn light tiny" type="button" data-khata-quick-amount="100">₹100</button></div>
        <label for="khataQuickAmount">Amount (₹)</label><input id="khataQuickAmount" type="number" min="0.01" max="10000000" step="0.01" required placeholder="Jaise 20">
         <label for="khataQuickDescription">Kya samaan diya? (Optional)</label><input id="khataQuickDescription" type="text" maxlength="240" placeholder="Jaise Aata 5kg, Tel 1L, Biscuit"><label for="khataQuickReceipt">Bill ki photo (optional)</label><input id="khataQuickReceipt" type="file" accept="image/jpeg,image/png,image/webp">
        <button class="btn gold" style="margin-top:12px" type="submit">Add Udhar</button><div class="status" id="khataQuickMsg" role="status"></div>
      </form>
    </section>
    <section class="panel"><h2>Quick Jama Entry</h2><p class="muted">Approved customer ka Khata select karein. Payment milte hi sirf amount enter karke Jama save karein; naam aur mobile dobara bharne ki zaroorat nahi.</p>
      <form id="khataQuickJamaForm"><label for="khataQuickJamaCustomer">Existing Customer Khata</label><select id="khataQuickJamaCustomer" required><option value="">Customer select karein</option>${customers.filter(c=>c.status==="approved").map(c=>'<option value="'+adminKhataEscape(c.customer_mobile)+'" '+(String(c.customer_mobile)===adminKhataQuickJamaCustomerMobile?'selected':'')+'>'+adminKhataEscape(c.customer_name)+' · '+adminKhataEscape(c.customer_mobile)+'</option>').join("")}</select>
        <div id="khataQuickJamaBalance" class="hint" style="margin:8px 0">Pehle customer select karein.</div>
        <div class="actions" style="margin:8px 0"><button class="btn light tiny" type="button" data-khata-jama-amount="10">₹10</button><button class="btn light tiny" type="button" data-khata-jama-amount="20">₹20</button><button class="btn light tiny" type="button" data-khata-jama-amount="50">₹50</button><button class="btn light tiny" type="button" data-khata-jama-amount="100">₹100</button></div>
        <label for="khataQuickJamaAmount">Jama Amount (₹)</label><input id="khataQuickJamaAmount" type="number" min="0.01" max="10000000" step="0.01" required placeholder="Jaise 100">
         <label for="khataQuickJamaDescription">Payment detail (Optional)</label><input id="khataQuickJamaDescription" type="text" maxlength="240" placeholder="Jaise UPI, Cash, PhonePe, Google Pay"><label for="khataQuickJamaReceipt">Receipt photo (optional)</label><input id="khataQuickJamaReceipt" type="file" accept="image/jpeg,image/png,image/webp">
        <button class="btn gold" style="margin-top:12px" type="submit">＋ Add Jama</button><div class="status" id="khataQuickJamaMsg" role="status"></div>
      </form>
    </section>
    <section class="panel"><h2>Manual Khata Entry</h2><p class="muted">Agar customer entry karna bhool jaye toh yahan se uska udhaar ya jama add karein.</p>
      <form id="khataManualForm"><div class="grid"><div><label>Customer Name</label><input id="khataManualName" required minlength="2" maxlength="120"></div><div><label>Mobile Number</label><input id="khataManualMobile" required inputmode="numeric" minlength="10" maxlength="10" pattern="[0-9]{10}"></div><div><label>Entry Type</label><select id="khataManualType"><option value="debit">Udhaar diya (Add)</option><option value="payment">Paisa jama (Subtract)</option></select></div><div><label>Amount (₹)</label><input id="khataManualAmount" type="number" min="0.01" step="0.01" required></div></div><label>Details</label><input id="khataManualDescription" maxlength="240" value="Shopkeeper entry"><label for="khataManualReceipt">Bill ki photo (optional)</label><input id="khataManualReceipt" type="file" accept="image/jpeg,image/png,image/webp"><button class="btn gold" style="margin-top:12px" type="submit">Save Khata Entry</button><div class="status" id="khataManualMsg" role="status"></div></form>
    </section>
    <section class="panel"><h2>Name-only Khata (Mobile nahi hai)</h2><p class="muted">Jis customer ke paas mobile phone nahi hai, uska account sirf naam se banayein. Har account ka alag ID rahega, isliye ek jaise naam wale customers mix nahi honge.</p>
      <form id="khataNameAccountForm"><label>Customer Name</label><input id="khataNameAccountName" required minlength="2" maxlength="120" placeholder="Customer ka naam"><button class="btn gold" type="submit">Create Name-only Khata</button><div class="status" id="khataNameAccountMsg" role="status"></div></form>
      <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
      <form id="khataNameEntryForm"><label>Existing Name-only Account</label><select id="khataNameEntryAccount" required><option value="">Account select karein</option>${nameAccounts.map(a=>'<option value="'+adminKhataEscape(a.id)+'">'+adminKhataEscape(a.customer_name)+' · #'+adminKhataEscape(a.id.slice(0,8))+'</option>').join("")}</select><div class="grid"><div><label>Entry Type</label><select id="khataNameEntryType"><option value="debit">Udhaar diya (Add)</option><option value="payment">Paisa jama (Subtract)</option></select></div><div><label>Amount (₹)</label><input id="khataNameEntryAmount" type="number" min="0.01" max="10000000" step="0.01" required></div></div><label>Details</label><input id="khataNameEntryDescription" maxlength="240" value="Shopkeeper entry"><label for="khataNameEntryReceipt">Bill ki photo (optional)</label><input id="khataNameEntryReceipt" type="file" accept="image/jpeg,image/png,image/webp"><button class="btn gold" type="submit">Save Name-only Khata Entry</button><div class="status" id="khataNameEntryMsg" role="status"></div></form>
      <h3>All Name-only Accounts</h3><div class="bulk-product-list">${nameAccounts.length?nameAccounts.map(a=>'<div class="row"><div><b>'+adminKhataEscape(a.customer_name)+'</b><small>No mobile · Account #'+adminKhataEscape(a.id.slice(0,8))+' · Created '+adminKhataEscape(new Date(a.created_at).toLocaleDateString("en-IN"))+'</small></div><b>'+adminKhataMoney(balanceByNameAccount.get(String(a.id))||0)+'</b></div>').join(""):'<p class="muted">Abhi koi name-only account nahi hai.</p>'}</div>
    </section>
    <section class="panel"><h2>Khata Receipt Photos</h2><p class="muted">Har Udhaar/Jama entry ki receipt yahan attach karein. Photo private rahegi aur upload hone ke 30 din baad permanently delete hogi. Delete karne se ledger entry ya balance par koi asar nahi padega.</p>
      <div class="bulk-product-list">${ledgerEntries.length?ledgerEntries.map(e=>{const expiryMs=Date.parse(e.receipt_expires_at||""),has=!!String(e.receipt_storage_path||"").trim()&&Number.isFinite(expiryMs)&&expiryMs>Date.now(),expiry=e.receipt_expires_at?new Date(e.receipt_expires_at).toLocaleString("en-IN"):"",deleted=e.receipt_deleted_at?new Date(e.receipt_deleted_at).toLocaleString("en-IN"):"";return '<div class="row" style="align-items:flex-start"><div style="min-width:180px"><b>'+adminKhataEscape(e.customer_name)+' · '+adminKhataMoney(e.amount)+'</b><small>'+(e.manual_account_id?'Name-only account':'Mobile: '+adminKhataEscape(e.customer_mobile||''))+' · '+(e.entry_type==='debit'?'Udhaar':'Jama')+' · '+adminKhataEscape(new Date(e.created_at).toLocaleString("en-IN"))+'</small><small>'+(has?'Receipt available till '+adminKhataEscape(expiry):deleted?'Deleted by Shopkeeper on '+adminKhataEscape(deleted):'No receipt attached')+'</small></div><div class="actions" style="flex-wrap:wrap">'+(has?'<button type="button" class="btn light tiny" data-khata-receipt-view="'+e.id+'">View</button><button type="button" class="btn danger tiny" data-khata-receipt-delete="'+e.id+'">Delete Photo</button>':'')+'<label class="btn gold tiny">'+(has?'Replace Photo':'Attach Photo')+'<input type="file" accept="image/jpeg,image/png,image/webp" data-khata-receipt-upload="'+e.id+'" style="display:none"></label></div></div>';}).join(""):'<p class="muted">Abhi ledger entries nahi hain.</p>'}</div>
    </section>
    <section class="panel"><h2>WhatsApp Udhaar Reminders (${reminderRows.length})</h2><p class="muted">Configured time par reminder due dikhega. WhatsApp khud open hoga; message tum check karke manually Send karoge. Send karne ke baad hi Mark Sent dabana.</p>
      ${reminderRows.length?reminderRows.map(c=>{const balance=balanceByMobile.get(String(c.customer_mobile))||0,limit=Number(c.credit_limit??200),sentToday=String(c.last_reminder_sent_at||"").slice(0,10)===todayIndia,phone=reminderPhone(c.customer_mobile),nowTime=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Kolkata",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date()),due=nowTime>=String(c.reminder_time||"19:00").slice(0,5),text=reminderMessage(c);return '<div class="row"><div><b>'+adminKhataEscape(c.customer_name)+' · '+adminKhataMoney(balance)+'</b><small>'+adminKhataEscape(c.customer_mobile)+' · Limit '+adminKhataMoney(limit)+' · Reminder '+adminKhataEscape(String(c.reminder_time||"19:00").slice(0,5))+' IST · '+(balance>=limit?'Limit reached':due?'Reminder due':'Scheduled')+(sentToday?' · Sent today':'')+'</small></div><div class="actions"><button class="btn light tiny" type="button" data-khata-reminder-open="'+c.id+'" data-phone="'+phone+'" data-message="'+adminKhataEscape(text)+'">Open WhatsApp</button><button class="btn tiny" type="button" data-khata-mark-reminder="'+c.id+'" '+(sentToday?'disabled':'')+'>'+(sentToday?'Marked Sent':'Mark Sent')+'</button></div></div>';}).join(""):'<p class="muted">Abhi kisi approved customer ka outstanding udhaar nahi hai.</p>'}
    </section>
    <section class="panel"><h2>Customer Ledger</h2><div class="bulk-product-list">${balances.length?balances.map(b=>'<div class="row"><div><b>'+adminKhataEscape(b.customer_name)+'</b><small>'+adminKhataEscape(b.customer_mobile)+'</small></div><b>'+adminKhataMoney(b.balance)+'</b></div>').join(""):'<p class="muted">Abhi koi outstanding balance nahi hai.</p>'}</div>
      <h3>All Registered Accounts & Limit Controls</h3>${customers.length?customers.map(c=>'<div class="row" style="align-items:flex-start"><div style="min-width:180px"><b>'+adminKhataEscape(c.customer_name)+'</b><small>'+adminKhataEscape(c.customer_mobile)+' · '+adminKhataEscape(c.status)+' · Limit '+adminKhataMoney(c.credit_limit??200)+' · '+(c.last_login_at?'Last login '+adminKhataEscape(new Date(c.last_login_at).toLocaleDateString("en-IN")):'Never logged in')+'</small></div><div class="actions" style="flex-wrap:wrap"><input aria-label="Udhaari limit" type="number" min="0" max="100000" step="1" value="'+Number(c.credit_limit??200)+'" data-khata-limit-input="'+c.id+'" style="width:105px" '+(c.status!=="approved"?'disabled':'')+'><input aria-label="Reminder time" type="time" value="'+adminKhataEscape(String(c.reminder_time||"19:00").slice(0,5))+'" data-khata-time-input="'+c.id+'" '+(c.status!=="approved"?'disabled':'')+'><label class="hint"><input type="checkbox" data-khata-reminder-enabled="'+c.id+'" '+(c.reminder_enabled!==false?'checked':'')+' '+(c.status!=="approved"?'disabled':'')+'> Reminder ON</label>'+(c.status==="approved"?'<button class="btn gold tiny" data-khata-save-settings="'+c.id+'">Save Limit</button><button class="btn light tiny" data-khata-reset="'+c.id+'">Reset PIN</button>':'')+'</div></div>').join(""):'<p class="muted">Abhi koi account nahi hai.</p>'}
    </section>
    <div class="status" id="khataAdminMsg" role="status"></div>`;
  renderKhataExistingCustomers();
  const quickCustomer=document.getElementById("khataQuickCustomer");
  if(quickCustomer){
    quickCustomer.value=adminKhataQuickCustomerMobile;
    quickCustomer.addEventListener("change",()=>{adminKhataQuickCustomerMobile=quickCustomer.value;renderKhataQuickBalance();});
    renderKhataQuickBalance();
  }
  document.querySelectorAll("[data-khata-quick-amount]").forEach(button=>button.addEventListener("click",()=>{
    const amount=document.getElementById("khataQuickAmount");if(amount){amount.value=button.dataset.khataQuickAmount||"";amount.focus();}
  }));
  document.getElementById("khataQuickForm")?.addEventListener("submit",saveQuickKhataEntry);
  const quickJamaCustomer=document.getElementById("khataQuickJamaCustomer");
  if(quickJamaCustomer){
    quickJamaCustomer.value=adminKhataQuickJamaCustomerMobile;
    quickJamaCustomer.addEventListener("change",()=>{adminKhataQuickJamaCustomerMobile=quickJamaCustomer.value;renderKhataQuickJamaBalance();});
    renderKhataQuickJamaBalance();
  }
  document.querySelectorAll("[data-khata-jama-amount]").forEach(button=>button.addEventListener("click",()=>{
    const amount=document.getElementById("khataQuickJamaAmount");if(amount){amount.value=button.dataset.khataJamaAmount||"";amount.focus();}
  }));
  document.getElementById("khataQuickJamaForm")?.addEventListener("submit",saveQuickKhataPayment);

  document.getElementById("khataExistingCustomerSearch")?.addEventListener("input",renderKhataExistingCustomers);
  const qrCanvas=document.getElementById("khataQrCanvas");
  if(qrCanvas){
    import("https://esm.sh/qrcode@1.5.4").then(module=>(module.default||module).toCanvas(qrCanvas,location.origin+"/?open=khata",{width:220,margin:2,color:{dark:"#173d32",light:"#ffffff"}})).catch(error=>{
      const qrHint=document.createElement("p");qrHint.className="muted";qrHint.textContent="QR library load nahi hui. Baaki Khata controls active hain; QR link neeche se copy kar sakte hain.";
      qrCanvas.replaceWith(qrHint);console.warn("Khata QR unavailable:",error);
    });
  }
  document.getElementById("khataQrPrint")?.addEventListener("click",()=>{const canvas=document.getElementById("khataQrCanvas");const win=window.open("","_blank","width=480,height=560");if(!win)return;win.document.write('<title>Yaseen Kirana Store - Mera Khata QR</title><div style="font:20px Arial;text-align:center;padding:24px"><h2>Yaseen Kirana Store</h2><p>Mera Khata</p><img style="width:300px;height:300px" src="'+canvas.toDataURL("image/png")+'"><p>Scan karke apna Khata kholein</p></div>');win.document.close();win.focus();win.print();});
  document.getElementById("khataQrCopy")?.addEventListener("click",async()=>{await navigator.clipboard.writeText(location.origin+"/?open=khata");const n=document.getElementById("khataAdminMsg");if(n)n.textContent="Khata link copied."});
  root.addEventListener("click",event=>{const button=event.target.closest("[data-khata-access]");if(button)reviewKhataAccess(button.dataset.id,button.dataset.khataAccess);});
  root.addEventListener("click",event=>{const button=event.target.closest("[data-khata-customer]");if(button)reviewKhataCustomer(button.dataset.id,button.dataset.khataCustomer);});
  root.addEventListener("click",event=>{const button=event.target.closest("[data-khata-request]");if(button)reviewKhataRequest(button.dataset.id,button.dataset.khataRequest);});
  root.addEventListener("click",event=>{const button=event.target.closest("[data-khata-reset]");if(button)resetKhataPin(button.dataset.khataReset);});
  root.addEventListener("click",event=>{const button=event.target.closest("[data-khata-save-settings]");if(button)saveKhataCustomerSettings(button.dataset.khataSaveSettings);});
  root.addEventListener("click",event=>{const button=event.target.closest("[data-khata-reminder-open]");if(!button)return;const phone=button.dataset.phone||"",message=button.dataset.message||"";if(!phone){alert("Customer mobile number valid nahi hai.");return;}window.open("https://wa.me/"+phone+"?text="+encodeURIComponent(message),"_blank","noopener");});
  root.addEventListener("click",event=>{const button=event.target.closest("[data-khata-mark-reminder]");if(button)markKhataReminderSent(button.dataset.khataMarkReminder);});
  document.getElementById("khataManualForm")?.addEventListener("submit",saveManualKhataEntry);
  document.getElementById("khataCreateCustomerForm")?.addEventListener("submit",createKhataCustomer);
  document.getElementById("khataNameAccountForm")?.addEventListener("submit",createNameOnlyKhata);
  document.getElementById("khataNameEntryForm")?.addEventListener("submit",saveNameOnlyKhataEntry);
  root.querySelectorAll("[data-khata-receipt-upload]").forEach(input=>input.addEventListener("change",()=>uploadKhataReceipt(input)));
  root.querySelectorAll("[data-khata-receipt-view]").forEach(button=>button.addEventListener("click",()=>viewKhataReceipt(button.dataset.khataReceiptView)));
  root.querySelectorAll("[data-khata-receipt-delete]").forEach(button=>button.addEventListener("click",()=>deleteKhataReceipt(button.dataset.khataReceiptDelete)));
}
function renderKhataExistingCustomers(){
  const host=document.getElementById("khataExistingCustomerList"),search=document.getElementById("khataExistingCustomerSearch");if(!host)return;
  const q=String(search?.value||"").trim().toLowerCase();const rows=adminKhataOrderCustomers.filter(c=>!q||c.name.toLowerCase().includes(q)||c.mobile.includes(q));
  host.innerHTML=rows.length?rows.slice(0,80).map(c=>`<div class="row"><div><b>${adminKhataEscape(c.name)}</b><small>${adminKhataEscape(c.mobile)} · Last order ${adminKhataEscape(c.last_order_at?new Date(c.last_order_at).toLocaleDateString("en-IN"):"-")}</small></div><button type="button" class="btn gold tiny" data-khata-use-customer="${adminKhataEscape(c.mobile)}" data-customer-name="${adminKhataEscape(c.name)}">Use for Khata</button></div>`).join(""):'<p class="muted">Order history mein matching customer nahi mila.</p>';
  host.onclick=event=>{const button=event.target.closest("[data-khata-use-customer]");if(!button)return;document.getElementById("khataCreateName").value=button.dataset.customerName||"";document.getElementById("khataCreateMobile").value=button.dataset.khataUseCustomer||"";document.getElementById("khataCreatePin").focus();document.getElementById("khataCreateCustomerForm").scrollIntoView({behavior:"smooth",block:"center"});};
}
async function saveKhataCustomerSettings(id) {
  const limit=Number(document.querySelector('[data-khata-limit-input="'+id+'"]')?.value);
  const time=document.querySelector('[data-khata-time-input="'+id+'"]')?.value||"19:00";
  const enabled=!!document.querySelector('[data-khata-reminder-enabled="'+id+'"]')?.checked;
  if(!Number.isFinite(limit)||limit<0||limit>100000){alert("Credit limit ₹0 se ₹1,00,000 ke beech rakhein.");return;}
  try{await adminKhataCall("admin-update-customer-settings",{customer_id:id,credit_limit:limit,reminder_time:time,reminder_enabled:enabled});await loadAdminKhata();}
  catch(e){alert(e.message||"Khata settings save nahi hui.");}
}
async function markKhataReminderSent(id) {
  if(!confirm("Kya tumne WhatsApp par message manually Send kar diya hai?"))return;
  try{await adminKhataCall("admin-mark-reminder-sent",{customer_id:id});await loadAdminKhata();}
  catch(e){alert(e.message||"Reminder status save nahi hua.");}
}
async function createKhataCustomer(event) {
  event.preventDefault();
  const form=event.currentTarget;
  const name=document.getElementById("khataCreateName").value.trim();
  const mobile=document.getElementById("khataCreateMobile").value.replace(/\D/g,"");
  const pin=document.getElementById("khataCreatePin").value;
  const status=document.getElementById("khataCreateMsg");
  const button=form.querySelector('button[type="submit"]');
  if(name.length<2||mobile.length!==10||!/^\d{6}$/.test(pin)){status.textContent="Naam, 10-digit mobile aur 6-digit PIN check karein.";return;}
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
async function reviewKhataAccess(id,decision){
  const promptText=decision==="approve"?"Customer saamne maujood hai aur mobile/Khata identity verify kar li? Is device ko approve karein?":"Is device ki Khata access request reject karein?";
  if(!confirm(promptText))return;
  try{const result=await adminKhataCall("admin-review-access",{request_id:id,decision});if(!result.ok)throw new Error(result.error||"Access approval update nahi hua.");await loadAdminKhata();}
  catch(error){alert(error.message||"Khata access update nahi hua.");}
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
function renderKhataQuickBalance(){
  const customer=adminKhataData.customers.find(c=>c.status==="approved"&&String(c.customer_mobile)===adminKhataQuickCustomerMobile);
  const host=document.getElementById("khataQuickBalance");if(!host)return;
  if(!customer){host.textContent="Pehle approved customer select karein.";return;}
  const balance=adminKhataData.balances.find(row=>String(row.customer_mobile)===adminKhataQuickCustomerMobile);
  host.textContent="Selected: "+customer.customer_name+" · Current baaki: "+adminKhataMoney(balance?.balance||0);
}
async function notifyKhataEntry(clientRequestId){
  try{const {data:{session}}=await adminKhata().auth.getSession();if(!session?.access_token)return {sent:0,failed:1};const {data,error}=await adminKhata().functions.invoke("yaseen-fcm",{body:{action:"khata-entry",client_request_id:clientRequestId},headers:{Authorization:"Bearer "+session.access_token}});if(error||data?.error)return {sent:0,failed:1};return {sent:Number(data?.sent)||0,failed:Number(data?.failed)||0};}
  catch(error){console.warn("Khata FCM notification:",error);return {sent:0,failed:1};}
}
async function saveQuickKhataEntry(event){
  let entrySaved=false;
  event.preventDefault();
  const form=event.currentTarget;
  const customer=adminKhataData.customers.find(c=>c.status==="approved"&&String(c.customer_mobile)===adminKhataQuickCustomerMobile);
  const amount=Number(document.getElementById("khataQuickAmount")?.value);
  const description=document.getElementById("khataQuickDescription")?.value.trim()||"Quick Udhar";
  const status=document.getElementById("khataQuickMsg");
  if(!customer){status.textContent="Pehle approved customer ka Khata select karein.";return;}
  if(!Number.isFinite(amount)||amount<=0||amount>10000000){status.textContent="Valid amount ₹0.01 se ₹1,00,00,000 ke beech enter karein.";return;}
  const button=form.querySelector('button[type="submit"]');if(!button)return;
  button.disabled=true;button.textContent="Adding…";
  try{
    const clientRequestId=crypto.randomUUID();
    const {data,error}=await adminKhata().rpc("admin_add_debtor_ledger_entry",{
      p_client_request_id:clientRequestId,p_customer_name:customer.customer_name,
      p_customer_mobile:customer.customer_mobile,p_entry_type:"debit",p_amount:amount,p_description:description
    });
    if(error)throw error;entrySaved=true;
    const receiptFile=document.getElementById("khataQuickReceipt")?.files?.[0];if(receiptFile)await uploadKhataReceiptFile(data?.id,receiptFile);
    const push=await notifyKhataEntry(clientRequestId);
    status.textContent=adminKhataMoney(amount)+" "+customer.customer_name+" ke Khata mein add ho gaya."+(push.sent>0?" · FCM ne "+push.sent+" device ko accept kiya.":" · FCM device abhi linked/available nahi.");
    document.getElementById("khataQuickAmount").value="";
    document.getElementById("khataQuickDescription").value="";document.getElementById("khataQuickReceipt").value="";
    await loadAdminKhata();
  }catch(error){status.textContent=(entrySaved?"Entry save ho gayi, lekin photo attach nahi hui. Khata receipt list se dobara attach karein. ":"")+(error.message||"Quick udhar add nahi hua.");}
  finally{button.disabled=false;button.textContent="Add Udhar";}
}
function renderKhataQuickJamaBalance(){
  const customer=adminKhataData.customers.find(c=>c.status==="approved"&&String(c.customer_mobile)===adminKhataQuickJamaCustomerMobile);
  const host=document.getElementById("khataQuickJamaBalance");if(!host)return;
  if(!customer){host.textContent="Pehle approved customer select karein.";return;}
  const balance=adminKhataData.balances.find(row=>String(row.customer_mobile)===adminKhataQuickJamaCustomerMobile);
  host.textContent="Selected: "+customer.customer_name+" · Jama ke baad current baaki: "+adminKhataMoney(balance?.balance||0);
}
async function saveQuickKhataPayment(event){
  let entrySaved=false;
  event.preventDefault();
  const form=event.currentTarget;
  const customer=adminKhataData.customers.find(c=>c.status==="approved"&&String(c.customer_mobile)===adminKhataQuickJamaCustomerMobile);
  const amount=Number(document.getElementById("khataQuickJamaAmount")?.value);
  const description=document.getElementById("khataQuickJamaDescription")?.value.trim()||"Quick Jama";
  const status=document.getElementById("khataQuickJamaMsg");
  if(!customer){status.textContent="Pehle approved customer ka Khata select karein.";return;}
  if(!Number.isFinite(amount)||amount<=0||amount>10000000){status.textContent="Valid amount ₹0.01 se ₹1,00,00,000 ke beech enter karein.";return;}
  const button=form.querySelector('button[type="submit"]');if(!button)return;
  button.disabled=true;button.textContent="Saving…";
  try{
    const clientRequestId=crypto.randomUUID();
    const {data,error}=await adminKhata().rpc("admin_add_debtor_ledger_entry",{
      p_client_request_id:clientRequestId,p_customer_name:customer.customer_name,
      p_customer_mobile:customer.customer_mobile,p_entry_type:"payment",p_amount:amount,p_description:description
    });
    if(error)throw error;entrySaved=true;
    const receiptFile=document.getElementById("khataQuickJamaReceipt")?.files?.[0];if(receiptFile)await uploadKhataReceiptFile(data?.id,receiptFile);
    const push=await notifyKhataEntry(clientRequestId);
    status.textContent=adminKhataMoney(amount)+" "+customer.customer_name+" ke Khata mein jama ho gaya."+(push.sent>0?" · FCM ne "+push.sent+" device ko accept kiya.":" · FCM device abhi linked/available nahi.");
    document.getElementById("khataQuickJamaAmount").value="";
    document.getElementById("khataQuickJamaDescription").value="";document.getElementById("khataQuickJamaReceipt").value="";
    await loadAdminKhata();
  }catch(error){status.textContent=(entrySaved?"Jama entry save ho gayi, lekin photo attach nahi hui. Receipt list se dobara attach karein. ":"")+(error.message||"Quick Jama save nahi hua.");}
  finally{button.disabled=false;button.textContent="＋ Add Jama";}
}
async function saveManualKhataEntry(event) {
  let entrySaved=false;
  event.preventDefault();
  const form=event.currentTarget;
  if(!(form instanceof HTMLFormElement)){console.error("Khata manual form submit target missing.");return;}
  const name=document.getElementById("khataManualName").value.trim(),mobile=document.getElementById("khataManualMobile").value.replace(/\D/g,"");
  const amount=Number(document.getElementById("khataManualAmount").value),type=document.getElementById("khataManualType").value;
  const description=document.getElementById("khataManualDescription").value.trim()||"Shopkeeper entry";
  const status=document.getElementById("khataManualMsg");
  if(mobile.length!==10||!Number.isFinite(amount)||amount<=0){status.textContent="10 digit mobile aur valid amount enter karein.";return;}
  const button=form.querySelector('button[type="submit"]');
  if(!button){status.textContent="Save button nahi mila. Page refresh karke dobara try karein.";return;}
  button.disabled=true;button.textContent="Saving…";
  try{
    const clientRequestId=crypto.randomUUID();
    const {data,error}=await adminKhata().rpc("admin_add_debtor_ledger_entry",{p_client_request_id:clientRequestId,p_customer_name:name,p_customer_mobile:mobile,p_entry_type:type,p_amount:amount,p_description:description});
    if(error)throw error;entrySaved=true;
    const receiptFile=document.getElementById("khataManualReceipt")?.files?.[0];if(receiptFile)await uploadKhataReceiptFile(data?.id,receiptFile);
    const push=await notifyKhataEntry(clientRequestId);
    status.textContent="Khata entry successfully save ho gayi."+(push.sent>0?" · FCM ne "+push.sent+" device ko accept kiya.":" · FCM device abhi linked/available nahi.");
    form.reset();document.getElementById("khataManualDescription").value="Shopkeeper entry";
    await loadAdminKhata();
  }catch(e){status.textContent=(entrySaved?"Khata entry save ho gayi, lekin photo attach nahi hui. Receipt list se dobara attach karein. ":"")+(e.message||"Khata entry save nahi hui.");}
  finally{button.disabled=false;button.textContent="Save Khata Entry";}
}
async function createNameOnlyKhata(event){
  event.preventDefault();
  const name=document.getElementById("khataNameAccountName")?.value.trim()||"";
  const status=document.getElementById("khataNameAccountMsg");
  if(name.length<2){status.textContent="Customer name kam se kam 2 characters ka hona chahiye.";return;}
  try{
    const result=await adminKhataCall("admin-create-name-account",{customer_name:name});
    if(!result.ok)throw new Error(result.error||"Name-only account create nahi hua.");
    status.textContent="Name-only Khata create ho gaya.";
    document.getElementById("khataNameAccountForm").reset();
    await loadAdminKhata();
  }catch(error){status.textContent=error.message||"Name-only Khata create nahi hua.";}
}
async function saveNameOnlyKhataEntry(event){
  let entrySaved=false;
  event.preventDefault();
  const accountId=document.getElementById("khataNameEntryAccount")?.value||"";
  const type=document.getElementById("khataNameEntryType")?.value||"debit";
  const amount=Number(document.getElementById("khataNameEntryAmount")?.value);
  const description=document.getElementById("khataNameEntryDescription")?.value.trim()||"Shopkeeper entry";
  const status=document.getElementById("khataNameEntryMsg");
  if(!accountId||!Number.isFinite(amount)||amount<=0||amount>10000000){status.textContent="Account aur valid amount select karein.";return;}
  try{
    const result=await adminKhataCall("admin-add-name-entry",{account_id:accountId,client_request_id:crypto.randomUUID(),entry_type:type,amount,description});
    entrySaved=true;const receiptFile=document.getElementById("khataNameEntryReceipt")?.files?.[0];if(receiptFile)await uploadKhataReceiptFile(result?.id,receiptFile);
    status.textContent="Name-only Khata entry save ho gayi.";
    document.getElementById("khataNameEntryAmount").value="";
    await loadAdminKhata();
  }catch(error){status.textContent=(entrySaved?"Name-only entry save ho gayi, lekin photo attach nahi hui. Receipt list se dobara attach karein. ":"")+(error.message||"Name-only entry save nahi hui.");}
}
async function uploadKhataReceiptFile(entryId,file){
  if(!entryId)throw new Error("Entry save hui, lekin receipt link ID nahi mili. Entry list se photo attach karein.");
  if(!["image/jpeg","image/png","image/webp"].includes(file.type))throw new Error("Sirf JPG, PNG ya WEBP receipt photo upload karein.");
  if(file.size>4*1024*1024)throw new Error("Receipt photo 4 MB se chhoti honi chahiye.");
  const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||""));reader.onerror=()=>reject(new Error("Photo read nahi ho payi."));reader.readAsDataURL(file);});
  const imageBase64=String(dataUrl).split(",")[1]||"";
  await adminKhataCall("admin-upload-receipt",{entry_id:entryId,mime_type:file.type,image_base64:imageBase64});
}
async function uploadKhataReceipt(input){
  const file=input.files?.[0];if(!file)return;const entryId=input.dataset.khataReceiptUpload||"";input.disabled=true;
  try{await uploadKhataReceiptFile(entryId,file);await loadAdminKhata();}
  catch(error){alert(error.message||"Receipt upload nahi hui.");}
  finally{input.disabled=false;input.value="";}
}
async function viewKhataReceipt(entryId){
  try{const result=await adminKhataCall("admin-view-receipt",{entry_id:entryId});if(!result.receipt_url)throw new Error("Receipt open nahi hui.");window.open(result.receipt_url,"_blank","noopener");}
  catch(error){alert(error.message||"Receipt open nahi hui.");}
}
async function deleteKhataReceipt(entryId){
  if(!confirm("Sirf is entry ki receipt photo permanently delete hogi. Customer ke Khata history mein deletion status rahega; amount aur balance unchanged rahenge. Delete karein?"))return;
  try{
    await adminKhataCall("admin-delete-receipt",{entry_id:entryId});
    let notice=null;
    try{
      const {data:{session}}=await adminKhata().auth.getSession();
      const {data,error}=await adminKhata().functions.invoke("yaseen-fcm",{body:{action:"khata-receipt-deleted",entry_id:entryId},headers:{Authorization:"Bearer "+session.access_token}});
      if(error)throw error;if(data?.error)throw new Error(data.error);notice=data;
    }catch(notificationError){console.warn("Khata receipt deletion push failed:",notificationError);}
    await loadAdminKhata();
    alert(notice?.sent>0?"Receipt delete ho gayi. Customer ko notification bhej di gayi.":"Receipt delete ho gayi aur customer history mein status save hai. Push notification deliver nahi ho payi ya customer ka device linked nahi hai.");
  }catch(error){alert(error.message||"Receipt delete nahi hui.");}
}
window.loadAdminKhata=loadAdminKhata;
