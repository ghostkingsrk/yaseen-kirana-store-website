const $ = id => document.getElementById(id);
const root = $("supplierBillScan");
const client = window.__storeSupabase || window.supabase;
let currentFile = null;
let currentArchivePath = null;
let suppliers = [];
let bills = [];
let selectedSupplierId = "";
let activeSupplierId = "";
let scanBusy = false;
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function status(message, ok = false) {
  const el = $("supplierBillScanStatus");
  if (el) { el.textContent = message; el.style.color = ok ? "#286341" : "#a33b32"; }
}
function setBusy(value) {
  scanBusy = value;
  ["supplierBillScanAdd","supplierBillArchiveSave","supplierBillShare","supplierBillCreateSupplier"].forEach(id => {
    const el=$(id); if(el) el.disabled=value || (id==="supplierBillArchiveSave" && !currentFile) || (id==="supplierBillShare" && !currentFile);
  });
  const scan=$("supplierBillScanAdd"); if(scan) scan.textContent=value ? "Processing…" : "📷 Scan Bill";
}
function normalized(value){return String(value||"").trim().replace(/\s+/g," ").toLocaleLowerCase("en-IN");}
function base64Of(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Bill photo read nahi hui."));
    reader.onload = () => resolve(String(reader.result || "").split(",").pop());
    reader.readAsDataURL(file);
  });
}
async function identifySupplier(file) {
  if(file.type==="application/pdf") return {name:"",confidence:0,pdf:true};
  const image_base64 = await base64Of(file);
  const { data, error } = await client.functions.invoke("supplier-bill-name", { body:{image_base64,mime_type:file.type} });
  if(error) throw new Error(error.message || "AI supplier name nahi padh paaya.");
  const name=String(data?.supplier_name||"").trim();
  if(name) {
    const match=suppliers.find(s=>normalized(s.name)===normalized(name));
    if(match){$("supplierBillSupplierSelect").value=match.id;selectedSupplierId=match.id;}
    else $("supplierBillNewSupplierName").value=name;
  }
  return {name,confidence:Number(data?.confidence)||0};
}
async function scan(file) {
  if(!file || !["image/jpeg","image/png","image/webp","application/pdf"].includes(file.type)) throw new Error("JPG, PNG, WebP photo ya PDF bill select karein.");
  if(file.size>9*1024*1024) throw new Error("Bill 9 MB se chhota hona chahiye.");
  currentFile=file;currentArchivePath=null;
  const preview=$("supplierBillPreview");
  if(file.type==="application/pdf"){
    preview.removeAttribute("src");preview.classList.add("hidden");
    $("supplierBillPreviewNote").textContent="PDF original file selected hai. Save/share karne par PDF format hi rahega.";
    $("supplierBillPreviewNote").classList.remove("hidden");
  }else{
    preview.src=URL.createObjectURL(file);preview.classList.remove("hidden");
    $("supplierBillPreviewNote").classList.add("hidden");
  }
  $("supplierBillNewSupplierName").value="";
  $("supplierBillSupplierSelect").value="";
  selectedSupplierId="";
  setBusy(true);
  try{
    const result=await identifySupplier(file);
    if(result.pdf) status("PDF original format mein rahega. AI image scan PDF par available nahi; supplier select karein ya naam add karein.");
    else if(result.name) status("AI supplier name suggest kar chuka hai. Existing supplier select hua ho sakta hai; confirm karein.",true);
    else status("AI supplier identify nahi kar paaya. Existing supplier select karein ya naam add karein.");
  }catch(error){status((error.message||"AI scan fail hua.")+" Supplier manually select/add kar sakte hain.");}
  finally{setBusy(false);$("supplierBillArchiveSave").disabled=false;$("supplierBillShare").disabled=false;}
}
async function loadSuppliers(){
  const [{data:s,error:se},{data:b,error:be}]=await Promise.all([
    client.from("store_suppliers").select("id,name,created_at").order("name",{ascending:true}),
    client.from("store_supplier_bill_scans").select("id,supplier_id,supplier_name,storage_path,original_file_name,mime_type,created_at").order("created_at",{ascending:false}).limit(500)
  ]);
  if(se) throw se;if(be) throw be;
  suppliers=s||[];bills=b||[];
  const select=$("supplierBillSupplierSelect");
  const previous=selectedSupplierId||select.value;
  select.innerHTML='<option value="">Supplier select karein…</option>'+suppliers.map(s=>'<option value="'+escapeHtml(s.id)+'">'+escapeHtml(s.name)+'</option>').join("");
  if(suppliers.some(s=>s.id===previous))select.value=previous;
  selectedSupplierId=select.value;
  renderSupplierList();
}
function renderSupplierList(){
  const host=$("supplierBillArchiveHistory");if(!host)return;
  if(!suppliers.length){host.innerHTML='<p class="muted">Abhi koi supplier add nahi hai. Pehla bill scan karke supplier add karein.</p>';return;}
  const counts=new Map();bills.forEach(b=>counts.set(b.supplier_id,(counts.get(b.supplier_id)||0)+1));
  if(activeSupplierId){
    const supplier=suppliers.find(s=>s.id===activeSupplierId);
    if(!supplier){activeSupplierId="";return renderSupplierList();}
    const rows=bills.filter(b=>b.supplier_id===activeSupplierId);
    host.innerHTML='<div class="row" style="align-items:center;justify-content:space-between"><div><b>'+escapeHtml(supplier.name)+'</b><small>'+rows.length+' original bills</small></div><button class="btn light tiny" type="button" id="supplierBillBack">← All Suppliers</button></div>'+
      (rows.length?rows.map(b=>'<div class="panel supplier-bill-row" style="padding:12px;margin:9px 0;border:1px solid #e7e1d6"><div class="row" style="justify-content:space-between;gap:10px"><div><b>'+escapeHtml(b.original_file_name)+'</b><small>'+escapeHtml(new Date(b.created_at).toLocaleString("en-IN"))+' · '+escapeHtml(b.mime_type)+'</small></div><div class="form-actions"><button class="btn light tiny" type="button" data-view-bill="'+escapeHtml(b.id)+'">View Original</button><button class="btn light tiny" type="button" data-share-bill="'+escapeHtml(b.id)+'">Share Original</button></div></div></div>').join(""):'<p class="muted">Is supplier ka abhi koi bill save nahi hai.</p>');
    $("supplierBillBack").addEventListener("click",()=>{activeSupplierId="";renderSupplierList();});
    host.querySelectorAll("[data-view-bill]").forEach(btn=>btn.addEventListener("click",()=>viewBill(btn.dataset.viewBill)));
    host.querySelectorAll("[data-share-bill]").forEach(btn=>btn.addEventListener("click",()=>shareArchivedBill(btn.dataset.shareBill)));
    return;
  }
  host.innerHTML='<div class="supplier-khata-grid">'+suppliers.map(s=>'<button class="supplier-khata-card" type="button" data-supplier-open="'+escapeHtml(s.id)+'"><span class="supplier-khata-avatar">🏪</span><span class="supplier-khata-name">'+escapeHtml(s.name)+'</span><span class="supplier-khata-count">'+(counts.get(s.id)||0)+' Bills</span><span class="supplier-khata-arrow">›</span></button>').join("")+'</div>';
  host.querySelectorAll("[data-supplier-open]").forEach(btn=>btn.addEventListener("click",()=>{activeSupplierId=btn.dataset.supplierOpen;renderSupplierList();}));
}
async function createSupplier(){
  const name=$("supplierBillNewSupplierName").value.trim();
  if(name.length<2)throw new Error("Naye supplier ka naam kam se kam 2 letters ka likhein.");
  const {data:sessionData}=await client.auth.getSession();const userId=sessionData?.session?.user?.id;
  if(!userId)throw new Error("Admin login session nahi mili.");
  const {data,error}=await client.from("store_suppliers").insert({name,created_by:userId}).select("id,name").single();
  if(error){
    if(error.code==="23505"){
      const {data:existing}=await client.from("store_suppliers").select("id,name").eq("name_key",normalized(name)).maybeSingle();
      if(existing){await loadSuppliers();$("supplierBillSupplierSelect").value=existing.id;selectedSupplierId=existing.id;$("supplierBillNewSupplierName").value="";status("Ye supplier pehle se hai; existing Khata select kar diya.",true);return existing;}
    }
    throw error;
  }
  await loadSuppliers();$("supplierBillSupplierSelect").value=data.id;selectedSupplierId=data.id;$("supplierBillNewSupplierName").value="";
  status("Naya supplier Khata create ho gaya. Ab bill save kar sakte hain.",true);return data;
}
async function saveOriginalBill(){
  if(scanBusy)return;
  const supplierId=$("supplierBillSupplierSelect").value;
  if(!supplierId)throw new Error("Pehle existing supplier select karein ya Add New Supplier karein.");
  if(!currentFile)throw new Error("Pehle bill scan/select karein.");
  const supplier=suppliers.find(s=>s.id===supplierId);if(!supplier)throw new Error("Selected supplier record nahi mila.");
  setBusy(true);
  try{
    const {data:sessionData}=await client.auth.getSession();const userId=sessionData?.session?.user?.id;
    if(!userId)throw new Error("Admin login session nahi mili.");
    const ext=currentFile.type==="image/png"?"png":currentFile.type==="image/webp"?"webp":currentFile.type==="application/pdf"?"pdf":"jpg";
    const path=userId+"/"+crypto.randomUUID()+"."+ext;
    const {error:uploadError}=await client.storage.from("supplier-bills").upload(path,currentFile,{contentType:currentFile.type,upsert:false});
    if(uploadError)throw uploadError;
    const {error:insertError}=await client.from("store_supplier_bill_scans").insert({supplier_id:supplier.id,supplier_name:supplier.name,storage_path:path,original_file_name:currentFile.name||("supplier-bill."+ext),mime_type:currentFile.type,created_by:userId});
    if(insertError){await client.storage.from("supplier-bills").remove([path]);throw insertError;}
    currentArchivePath=path;status("Original bill "+supplier.name+" ke Khata mein save ho gaya. Original file unchanged hai; stock/purchase/cashbook nahi badla.",true);
    await loadSuppliers();
  }finally{setBusy(false);}
}
async function shareFile(file,supplierName){
  if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({title:"Original Supplier Bill · "+supplierName,text:"Yaseen Kirana Store · Original supplier bill",files:[file]});status("Original file share sheet mein ready hai.",true);return;}
  status("Is browser mein original file share supported nahi. File ko device par download karke WhatsApp se attach karein.");
}
async function shareOriginal(){
  if(!currentFile)throw new Error("Pehle bill scan karein.");
  const supplier=suppliers.find(s=>s.id===$("supplierBillSupplierSelect").value)?.name||"Supplier";
  await shareFile(currentFile,supplier);
}
async function signedBill(row){
  const {data,error}=await client.storage.from("supplier-bills").createSignedUrl(row.storage_path,3600);
  if(error||!data?.signedUrl)throw error||new Error("Original file ka secure link nahi mila.");
  return data.signedUrl;
}
async function viewBill(id){
  const row=bills.find(b=>b.id===id);if(!row)return;
  const tab=window.open("about:blank","_blank");
  if(!tab){status("Browser ne new tab block kiya. Popup allow karke dobara View Original dabayein.");return;}
  try{const url=await signedBill(row);tab.location.href=url;}
  catch(error){tab.close();status(error.message||"Original bill open nahi hua.");}
}
async function shareArchivedBill(id){
  const row=bills.find(b=>b.id===id);if(!row)return;
  try{
    const url=await signedBill(row);
    const response=await fetch(url);if(!response.ok)throw new Error("Original file download nahi ho paayi.");
    const blob=await response.blob();const file=new File([blob],row.original_file_name,{type:row.mime_type});
    const supplier=suppliers.find(s=>s.id===row.supplier_id)?.name||row.supplier_name;
    if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({title:"Original Supplier Bill · "+supplier,files:[file]});status("Original bill WhatsApp/device share sheet ke liye ready hai.",true);}
    else{await shareFile(file,supplier);}
  }catch(error){if(error.name!=="AbortError")status(error.message||"Original bill share nahi hua.");}
}
function clearDraft(){
  $("supplierBillPhoto").value="";$("supplierBillPreview").removeAttribute("src");$("supplierBillPreview").classList.add("hidden");
  $("supplierBillPreviewNote").classList.add("hidden");$("supplierBillSupplierSelect").value="";$("supplierBillNewSupplierName").value="";
  currentFile=null;currentArchivePath=null;selectedSupplierId="";
  $("supplierBillArchiveSave").disabled=true;$("supplierBillShare").disabled=true;status("Ready. Agla original supplier bill scan karein.",true);
}
if(root&&client){
  $("supplierBillScanAdd").addEventListener("click",()=>$("supplierBillPhoto").click());
  $("supplierBillPhoto").addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;try{await scan(file);}catch(error){status(error.message||"Bill scan fail hua.");}});
  $("supplierBillSupplierSelect").addEventListener("change",e=>{selectedSupplierId=e.target.value;});
  $("supplierBillCreateSupplier").addEventListener("click",async()=>{try{setBusy(true);await createSupplier();}catch(error){status(error.message||"Supplier create nahi hua.");}finally{setBusy(false);}});
  $("supplierBillArchiveSave").addEventListener("click",async()=>{try{await saveOriginalBill();}catch(error){status(error.message||"Original bill save nahi hua.");}});
  $("supplierBillShare").addEventListener("click",async()=>{try{await shareOriginal();}catch(error){if(error.name!=="AbortError")status(error.message||"Bill share nahi hua.");}});
  $("supplierBillClear").addEventListener("click",clearDraft);
  window.loadSupplierScanWorkspace=async()=>{await loadSuppliers();};
}
