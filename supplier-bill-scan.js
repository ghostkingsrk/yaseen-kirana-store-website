const $ = id => document.getElementById(id);
const root = $("supplierBillScan");
const client = window.__storeSupabase || window.supabase;
let currentFile = null;
let currentObjectUrl = null;
let scanBusy = false;
let suppliers = [];
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const norm = value => String(value || "").trim().replace(/\s+/g," ").toLocaleLowerCase();
function status(message, ok=false) {
  const el=$("supplierBillScanStatus");
  if(el){el.textContent=message;el.style.color=ok?"#286341":"#a33b32";}
}
function setBusy(value) {
  scanBusy=value;
  ["supplierBillScanAdd","supplierBillArchiveSave","supplierBillShare","supplierBillCreateSupplier"].forEach(id=>{
    const el=$(id); if(el) el.disabled=value || (id==="supplierBillArchiveSave" || id==="supplierBillShare" ? !currentFile : false);
  });
}
async function currentAdmin() {
  const {data,error}=await client.auth.getSession();
  if(error) throw error;
  const userId=data?.session?.user?.id;
  if(!userId) throw new Error("Admin login session nahi mili.");
  return userId;
}
async function loadSuppliers(preselectName="") {
  const select=$("supplierBillSupplierSelect");
  const {data,error}=await client.from("store_suppliers").select("id,name").order("name");
  if(error) throw error;
  suppliers=data||[];
  const match=suppliers.find(s=>norm(s.name)===norm(preselectName));
  select.innerHTML='<option value="">Supplier select karein…</option>'+suppliers.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>').join("");
  if(match) select.value=match.id;
  return match||null;
}
async function identifySupplier(file) {
  const dataUrl=await new Promise((resolve,reject)=>{
    const reader=new FileReader(); reader.onerror=()=>reject(new Error("Bill file read nahi hui."));
    reader.onload=()=>resolve(String(reader.result||"")); reader.readAsDataURL(file);
  });
  const {data,error}=await client.functions.invoke("supplier-bill-name",{body:{
    image_base64:dataUrl.split(",").pop(),mime_type:file.type
  }});
  if(error) throw new Error(error.message||"AI supplier name nahi padh paaya.");
  return {name:String(data?.supplier_name||"").trim(),confidence:Number(data?.confidence)||0};
}
async function validateOriginalBillSignature(file) {
  const header=new Uint8Array(await file.slice(0,12).arrayBuffer());
  const ascii=(start,end)=>String.fromCharCode(...header.slice(start,end));
  const isJpeg=header.length>=3&&header[0]===0xff&&header[1]===0xd8&&header[2]===0xff;
  const isPng=header.length>=8&&header[0]===0x89&&ascii(1,4)==="PNG"&&header[4]===0x0d&&header[5]===0x0a&&header[6]===0x1a&&header[7]===0x0a;
  const isWebp=header.length>=12&&ascii(0,4)==="RIFF"&&ascii(8,12)==="WEBP";
  const isPdf=header.length>=5&&ascii(0,5)==="%PDF-";
  const matches={"image/jpeg":isJpeg,"image/png":isPng,"image/webp":isWebp,"application/pdf":isPdf};
  if(!matches[file.type]) throw new Error("Bill ka actual file format uske selected type se match nahi karta. Original JPG, PNG, WebP ya PDF select karein.");
}
async function scan(file) {
  const allowed=["image/jpeg","image/png","image/webp","application/pdf"];
  if(!file||!allowed.includes(file.type)) throw new Error("JPG, PNG, WebP ya PDF bill select karein.");
  if(file.size>12*1024*1024) throw new Error("Bill file 12 MB se chhoti honi chahiye.");
  await validateOriginalBillSignature(file);
  currentFile=file;
  if(currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
  currentObjectUrl=URL.createObjectURL(file);
  const img=$("supplierBillPreview"), note=$("supplierBillPreviewNote");
  if(file.type==="application/pdf"){
    img.classList.add("hidden"); img.removeAttribute("src");
    note.classList.remove("hidden");
    note.innerHTML='PDF original preview: <a href="'+esc(currentObjectUrl)+'" target="_blank" rel="noopener">PDF ko naye tab mein kholein</a>';
  } else {
    img.src=currentObjectUrl; img.classList.remove("hidden"); note.classList.add("hidden"); note.textContent="";
  }
  $("supplierBillArchiveSave").disabled=false; $("supplierBillShare").disabled=false;
  setBusy(true);
  try {
    if(file.type==="application/pdf") {
      status("PDF original file select ho gayi. Supplier naam manually choose karein ya likhein.",true);
    } else {
      const result=await identifySupplier(file);
      if(result.name){
        const match=await loadSuppliers(result.name);
        if(match) status("AI suggestion: "+result.name+" — existing supplier Khata select kar diya. Save se pehle confirm karein.",true);
        else {$("supplierBillNewSupplierName").value=result.name;status("AI suggestion: "+result.name+" — naya supplier add karein, phir bill save karein.",true);}
      } else status("AI supplier nahi pehchan paaya. Existing supplier choose karein ya naya naam likhein.");
    }
  } catch(error) {
    status((error.message||"AI scan fail hua.")+" Supplier manually choose/add kar sakte hain.");
  } finally {setBusy(false);}
}
async function createSupplier() {
  const name=$("supplierBillNewSupplierName").value.trim();
  if(name.length<2) throw new Error("Naye supplier ka naam likhein.");
  setBusy(true);
  try {
    const userId=await currentAdmin();
    const {data,error}=await client.from("store_suppliers").insert({name,created_by:userId}).select("id,name").single();
    if(error){
      if(error.code==="23505"){
        await loadSuppliers(name);
        const existing=suppliers.find(s=>norm(s.name)===norm(name));
        if(existing){$("supplierBillSupplierSelect").value=existing.id;$("supplierBillNewSupplierName").value="";status("Ye supplier pehle se hai. Wahi Khata select kar diya.",true);return;}
      }
      throw error;
    }
    await loadSuppliers(data.name);
    $("supplierBillSupplierSelect").value=data.id;
    $("supplierBillNewSupplierName").value="";
    status(data.name+" ka Supplier Khata ban gaya. Ab original bill save karein.",true);
  } finally {setBusy(false);}
}
async function saveOriginalBill() {
  if(scanBusy) return;
  if(!currentFile) throw new Error("Pehle original bill scan/choose karein.");
  const supplierId=$("supplierBillSupplierSelect").value;
  if(!supplierId) throw new Error("Existing supplier Khata select karein ya pehle naya supplier add karein.");
  const supplier=suppliers.find(s=>s.id===supplierId);
  if(!supplier) throw new Error("Supplier selection refresh karein.");
  setBusy(true);
  let uploadedPath=null;
  try {
    const userId=await currentAdmin();
    const ext=currentFile.type==="application/pdf"?"pdf":currentFile.type==="image/png"?"png":currentFile.type==="image/webp"?"webp":"jpg";
    uploadedPath=userId+"/"+crypto.randomUUID()+"."+ext;
    const {error:uploadError}=await client.storage.from("supplier-bills").upload(uploadedPath,currentFile,{contentType:currentFile.type,upsert:false});
    if(uploadError) throw uploadError;
    const {error:insertError}=await client.from("store_supplier_bill_scans").insert({
      supplier_id:supplier.id,supplier_name:supplier.name,storage_path:uploadedPath,
      original_file_name:currentFile.name||("supplier-bill."+ext),mime_type:currentFile.type,created_by:userId
    });
    if(insertError) throw insertError;
    status("Original "+(ext==="pdf"?"PDF":"photo")+" unchanged save ho gaya — "+supplier.name+" Khata mein. Stock, purchase, balance aur cashbook untouched.",true);
    await loadArchiveHistory();
    clearDraft(false);
  } catch(error) {
    if(uploadedPath) await client.storage.from("supplier-bills").remove([uploadedPath]);
    throw error;
  } finally {setBusy(false);}
}
async function shareOriginal() {
  if(!currentFile) throw new Error("Pehle original bill select karein.");
  const supplier=suppliers.find(s=>s.id===$("supplierBillSupplierSelect").value )?.name||"Supplier";
  if(navigator.share&&navigator.canShare?.({files:[currentFile]})){
    await navigator.share({title:"Original Supplier Bill · "+supplier,text:"Unchanged original bill file",files:[currentFile]});
    status("Original file device share sheet mein ready hai. WhatsApp select kar sakte hain.",true);
  } else {
    status("Is browser mein original file sharing supported nahi hai. Original file ko device Gallery/Files se WhatsApp par share karein.");
  }
}
async function shareArchivedOriginal(button) {
  const url=button.dataset.url||"",name=button.dataset.fileName||"supplier-bill",mime=button.dataset.mime||"application/octet-stream";
  if(!url)throw new Error("Original bill URL nahi mili.");
  const response=await fetch(url);
  if(!response.ok)throw new Error("Original bill download nahi ho paya.");
  const file=new File([await response.blob()],name,{type:mime});
  if(navigator.share&&navigator.canShare?.({files:[file]})){
    await navigator.share({title:"Original Supplier Bill",text:"Unchanged original supplier bill",files:[file]});
    status("Original archived bill share sheet mein ready hai. WhatsApp select kar sakte hain.",true);
  } else {
    window.open(url,"_blank","noopener");
    status("Share sheet supported nahi hai. Original file open ho gayi; browser download/share option se WhatsApp par bhejein.");
  }
}
async function loadArchiveHistory() {
  const host=$("supplierBillArchiveHistory"); if(!host)return;
  host.textContent="Supplier Khata load ho rahe hain…";
  try {
    const {data,error}=await client.from("store_supplier_bill_scans")
      .select("id,supplier_id,supplier_name,storage_path,original_file_name,mime_type,created_at,supplier:store_suppliers(id,name)")
      .order("created_at",{ascending:false}).limit(500);
    if(error) throw error;
    const groups=new Map();
    (data||[]).forEach(row=>{
      const supplierName=row.supplier?.name||row.supplier_name||"Unassigned supplier";
      const key=row.supplier_id||("legacy:"+norm(supplierName));
      if(!groups.has(key)) groups.set(key,{name:supplierName,bills:[]});
      groups.get(key).bills.push(row);
    });
    if(!groups.size){host.innerHTML='<p class="muted">Abhi koi supplier Khata/bill nahi hai. Pehla bill scan karke supplier add karein.</p>';return;}
    const cards=await Promise.all([...groups.entries()].map(async([key,g])=>{
      const bills=await Promise.all(g.bills.map(async row=>{
        const {data:signed}=await client.storage.from("supplier-bills").createSignedUrl(row.storage_path,3600);
        const url=signed?.signedUrl||"";
        const date=new Date(row.created_at).toLocaleString("en-IN");
        const isPdf=row.mime_type==="application/pdf";
        return '<div class="panel" style="padding:11px;margin:8px 0;background:#fff"><div class="row" style="align-items:center;gap:8px"><div style="min-width:0;flex:1"><b>'+esc(row.original_file_name)+'</b><small style="display:block">'+(isPdf?"PDF":"Original photo")+' · '+esc(date)+'</small></div>'+(url?'<div class="actions"><a class="btn light tiny" href="'+esc(url)+'" target="_blank" rel="noopener">View Original</a><button class="btn gold tiny" type="button" data-share-archived-bill="1" data-url="'+esc(url)+'" data-file-name="'+esc(row.original_file_name)+'" data-mime="'+esc(row.mime_type)+'">Share Original</button></div>':'<span class="muted">File unavailable</span>')+'</div></div>';
      }));
      return '<details class="panel" style="padding:13px;margin:10px 0"><summary style="cursor:pointer;display:flex;justify-content:space-between;gap:10px;align-items:center"><b>'+esc(g.name)+'</b><span class="badge">'+g.bills.length+' bills</span></summary><div style="padding-top:10px">'+bills.join("")+'</div></details>';
    }));
    host.innerHTML=cards.join("");
  } catch(error){host.textContent="Supplier Khata load nahi hua: "+(error.message||error);}
}
function clearDraft(clearStatus=true) {
  $("supplierBillPhoto").value="";
  $("supplierBillPreview").removeAttribute("src"); $("supplierBillPreview").classList.add("hidden");
  $("supplierBillPreviewNote").classList.add("hidden"); $("supplierBillPreviewNote").textContent="";
  if(currentObjectUrl){URL.revokeObjectURL(currentObjectUrl);currentObjectUrl=null;}
  currentFile=null; $("supplierBillArchiveSave").disabled=true; $("supplierBillShare").disabled=true;
  $("supplierBillNewSupplierName").value=""; loadSuppliers().catch(e=>status(e.message));
  if(clearStatus) status("Ready. Bill scan karne ke liye button dabayein.",true);
}
if(root&&client){
  $("supplierBillScanAdd").addEventListener("click",()=>$("supplierBillPhoto").click());
  $("supplierBillPhoto").addEventListener("change",async e=>{const file=e.target.files?.[0];if(file)try{await scan(file);}catch(error){status(error.message||"Scan fail hua.");}});
  $("supplierBillCreateSupplier").addEventListener("click",async()=>{try{await createSupplier();}catch(error){status(error.message||"Supplier create nahi hua.");}});
  $("supplierBillArchiveSave").addEventListener("click",async()=>{try{await saveOriginalBill();}catch(error){status(error.message||"Original bill save nahi hua.");}});
  $("supplierBillShare").addEventListener("click",async()=>{try{await shareOriginal();}catch(error){if(error.name!=="AbortError")status(error.message||"Share fail hua.");}});
  $("supplierBillClear").addEventListener("click",()=>clearDraft());
  $("supplierBillArchiveHistory").addEventListener("click",async event=>{const button=event.target.closest("[data-share-archived-bill]");if(!button)return;button.disabled=true;try{await shareArchivedOriginal(button);}catch(error){if(error.name!=="AbortError")status(error.message||"Archived bill share nahi hua.");}finally{button.disabled=false;}});
  window.loadSupplierScanWorkspace=async()=>{await loadSuppliers();await loadArchiveHistory();};
}
