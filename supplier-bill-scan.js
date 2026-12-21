const $ = id => document.getElementById(id);
const root = $("supplierBillScan");
const client = window.__storeSupabase || window.supabase;
let currentFile = null;
let currentArchivePath = null;
let scanBusy = false;
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function status(message, ok = false) {
  const el = $("supplierBillScanStatus");
  if (el) { el.textContent = message; el.style.color = ok ? "#286341" : "#a33b32"; }
}
function setBusy(value) {
  scanBusy = value;
  ["supplierBillScanAdd","supplierBillArchiveSave","supplierBillShare"].forEach(id => { const el=$(id); if(el) el.disabled=value || (id!=="supplierBillScanAdd" && !currentFile); });
  $("supplierBillScanAdd").textContent = value ? "AI reading bill…" : "📷 Scan Bill";
}
function base64Of(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Bill photo read nahi hui."));
    reader.onload = () => resolve(String(reader.result || "").split(",").pop());
    reader.readAsDataURL(file);
  });
}
async function identifySupplier(file) {
  const image_base64 = await base64Of(file);
  const { data, error } = await client.functions.invoke("supplier-bill-name", {
    body: { image_base64, mime_type: file.type }
  });
  if (error) throw new Error(error.message || "AI supplier name nahi padh paaya.");
  const name = String(data?.supplier_name || "").trim();
  if (name) $("supplierBillSupplier").value = name;
  return { name, confidence: Number(data?.confidence) || 0 };
}
async function scan(file) {
  if (!file || !["image/jpeg","image/png","image/webp"].includes(file.type)) throw new Error("JPG, PNG ya WebP bill photo select karein.");
  if (file.size > 9 * 1024 * 1024) throw new Error("Bill photo 9 MB se chhoti honi chahiye.");
  currentFile = file; currentArchivePath = null;
  const preview=$("supplierBillPreview"); preview.src=URL.createObjectURL(file); preview.classList.remove("hidden");
  $("supplierBillSupplier").value="";
  setBusy(true);
  try {
    const result = await identifySupplier(file);
    if (result.name) status("Supplier name AI se read hua. Original bill abhi save nahi hua; Save Original Bill dabayein.", true);
    else status("AI supplier ka naam confidently nahi pehchan paaya. Naam manually enter karke Save Original Bill karein.");
  } catch (error) {
    status((error.message || "AI scan fail hua.") + " Naam manually enter karke original bill save kar sakte hain.");
  } finally {
    setBusy(false);
    $("supplierBillArchiveSave").disabled=false;
    $("supplierBillShare").disabled=false;
  }
}
async function saveOriginalBill() {
  if (scanBusy) return;
  const supplier=$("supplierBillSupplier").value.trim();
  if (supplier.length < 2) throw new Error("Supplier name confirm karein.");
  if (!currentFile) throw new Error("Pehle bill scan karein.");
  setBusy(true);
  try {
    const { data: sessionData } = await client.auth.getSession();
    const userId=sessionData?.session?.user?.id;
    if (!userId) throw new Error("Admin login session nahi mili.");
    const ext=currentFile.type==="image/png"?"png":currentFile.type==="image/webp"?"webp":"jpg";
    const path=userId+"/"+crypto.randomUUID()+"."+ext;
    const { error: uploadError } = await client.storage.from("supplier-bills").upload(path,currentFile,{contentType:currentFile.type,upsert:false});
    if (uploadError) throw uploadError;
    const { error: insertError } = await client.from("store_supplier_bill_scans").insert({
      supplier_name:supplier, storage_path:path, original_file_name:currentFile.name || ("supplier-bill."+ext),
      mime_type:currentFile.type, created_by:userId
    });
    if (insertError) {
      await client.storage.from("supplier-bills").remove([path]);
      throw insertError;
    }
    currentArchivePath=path;
    status("Original bill safely save ho gaya. Stock, purchase, supplier balance aur cashbook mein koi change nahi hua.",true);
    await loadArchiveHistory();
  } finally { setBusy(false); }
}
async function shareOriginal() {
  if (!currentFile) throw new Error("Pehle bill scan karein.");
  const supplier=$("supplierBillSupplier").value.trim() || "Supplier";
  if (navigator.share && navigator.canShare?.({files:[currentFile]})) {
    await navigator.share({title:"Original Supplier Bill · "+supplier, text:"Yaseen Kirana Store · Original supplier bill", files:[currentFile]});
    status("Original bill share sheet mein ready hai. Koi purchase entry nahi hui.",true);
    return;
  }
  if (navigator.share) {
    const signed = currentArchivePath ? await client.storage.from("supplier-bills").createSignedUrl(currentArchivePath,3600) : null;
    const url=signed?.data?.signedUrl;
    await navigator.share({title:"Original Supplier Bill · "+supplier,text:url || "Original bill photo is available on this device. Please use device share menu."});
    return;
  }
  status("Is browser mein original photo share support nahi mila. Phone ke share menu ka use karein.");
}
async function loadArchiveHistory() {
  const host=$("supplierBillArchiveHistory"); if(!host)return;
  host.textContent="Saved bills load ho rahe hain…";
  const {data,error}=await client.from("store_supplier_bill_scans").select("id,supplier_name,storage_path,original_file_name,mime_type,created_at").order("created_at",{ascending:false}).limit(100);
  if(error){host.textContent="Saved bills load nahi hue: "+error.message;return;}
  if(!data?.length){host.innerHTML='<p class="muted">Abhi koi original bill save nahi hai.</p>';return;}
  const rows=await Promise.all(data.map(async row=>{
    const {data: signed}=await client.storage.from("supplier-bills").createSignedUrl(row.storage_path,3600);
    return {...row,url:signed?.signedUrl||""};
  }));
  host.innerHTML=rows.map(row=>'<div class="panel" style="padding:12px;margin:9px 0;border:1px solid #e7e1d6"><div class="row"><div><b>'+escapeHtml(row.supplier_name)+'</b><small>'+escapeHtml(row.original_file_name)+' · '+escapeHtml(new Date(row.created_at).toLocaleString("en-IN"))+'</small></div><a class="btn light tiny" href="'+escapeHtml(row.url)+'" target="_blank" rel="noopener" '+(!row.url?'aria-disabled="true"':'')+'>View Original Bill</a></div></div>').join("");
}
function clearDraft() {
  $("supplierBillPhoto").value=""; $("supplierBillPreview").removeAttribute("src"); $("supplierBillPreview").classList.add("hidden");
  $("supplierBillSupplier").value=""; currentFile=null; currentArchivePath=null;
  $("supplierBillArchiveSave").disabled=true; $("supplierBillShare").disabled=true;
  status("Ready. Bill scan karne ke liye button dabayein.",true);
}
if(root && client) {
  $("supplierBillScanAdd").addEventListener("click",()=>$("supplierBillPhoto").click());
  $("supplierBillPhoto").addEventListener("change",async e=>{
    const file=e.target.files?.[0]; if(!file)return;
    try { await scan(file); } catch(error) { status(error.message || "Bill scan fail hua."); }
  });
  $("supplierBillArchiveSave").addEventListener("click",async()=>{try{await saveOriginalBill();}catch(error){status(error.message||"Original bill save nahi hua.");}});
  $("supplierBillShare").addEventListener("click",async()=>{try{await shareOriginal();}catch(error){if(error.name!=="AbortError")status(error.message||"Bill share nahi hua.");}});
  $("supplierBillClear").addEventListener("click",clearDraft);
  window.loadSupplierScanWorkspace=loadArchiveHistory;
}
