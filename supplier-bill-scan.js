import { createWorker } from "https://esm.sh/tesseract.js@6.0.1";

const $ = id => document.getElementById(id);
const root = $("supplierBillScan");
const client = window.__storeSupabase || window.supabase;
let products = [];
let workerPromise = null;
let draftRows = [];
let busy = false;
let settlementPurchaseId = null;
let settlementBusy = false;
const todayIndia = () => new Intl.DateTimeFormat("en-CA", { timeZone:"Asia/Kolkata", year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date());
const money = value => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(Number(value)||0);
const escapeHtml = value => String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function status(text,ok=false){const el=$("supplierBillScanStatus");if(el){el.textContent=text;el.style.color=ok?"#286341":"#a33b32";}}
function normalize(value){return String(value||"").toLocaleLowerCase("hi").replace(/[^\p{L}\p{N}]+/gu," ").trim();}
function matchProduct(line){
 const words=new Set(normalize(line).split(/\s+/).filter(w=>w.length>1));
 let best=null,bestScore=0;
 for(const p of products){
  const names=[p.name_en,p.name_hi,p.sku].filter(Boolean).map(normalize).filter(n=>n.length>1);
  for(const name of names){
   if(normalize(line).includes(name))return p;
   const tokens=name.split(/\s+/).filter(w=>w.length>1);
   if(!tokens.length)continue;
   const score=tokens.filter(w=>words.has(w)).length/tokens.length;
   if(score>bestScore){best=p;bestScore=score;}
  }
 }
 return bestScore>=0.66?best:null;
}
function numbers(line){return (String(line).match(/\d+(?:,\d{3})*(?:\.\d+)?/g)||[]).map(v=>Number(v.replace(/,/g,""))).filter(Number.isFinite);}
function parseBill(text){
 const lines=String(text||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const invoice=(text.match(/(?:invoice|inv\.?|bill)\s*(?:no\.?|number|#)?\s*[:\-]?\s*([A-Z0-9][A-Z0-9\/-]{2,})/i)||[])[1]||"";
 const dateMatch=text.match(/\b(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|20\d{2}[\/\-.]\d{1,2}[\/\-.]\d{1,2})\b/);
 let date=todayIndia();
 if(dateMatch){const raw=dateMatch[1],parts=raw.split(/[\/\-.]/);if(parts[0].length===4)date=parts.map(x=>x.padStart(2,"0")).join("-");else{let y=parts[2];if(y.length===2)y="20"+y;date=y+"-"+parts[1].padStart(2,"0")+"-"+parts[0].padStart(2,"0");}if(Number.isNaN(Date.parse(date+"T00:00:00")))date=todayIndia();}
 const totalMatches=[...text.matchAll(/(?:grand\s*total|net\s*amount|invoice\s*total|total\s*amount|total)\s*[:\-]?\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/gi)];
 const total=totalMatches.length?Number(totalMatches.at(-1)[1].replace(/,/g,"")):0;
 const supplier=lines.find(x=>!/(tax invoice|invoice|bill no|gstin|date|phone|mobile|address|cash memo)/i.test(x)&&/[a-zA-Z\u0900-\u097F]{3}/.test(x))||"";
 const suggested=[];
 for(const line of lines){
  const n=normalize(line);if(!n)continue;
  const product=matchProduct(line);
  if(!product)continue;
  const nums=numbers(line);
  let quantity=1,unitCost=0;
  if(nums.length>=3){const tail=nums.slice(-3);quantity=tail[0]>0?tail[0]:1;unitCost=tail[1]>0?tail[1]:(tail[2]/quantity);}
  else if(nums.length===2){quantity=nums[0]>0?nums[0]:1;unitCost=nums[1];}
  else if(nums.length===1){unitCost=nums[0];}
  suggested.push({product_id:product.id,product_name:product.name_en,unit:product.unit||"piece",quantity:String(quantity),unit_cost:String(unitCost),source:line});
 }
 return {supplier,invoice,date,total,suggested};
}
async function loadProducts(){
 const {data,error}=await client.from("store_products").select("id,name_en,name_hi,unit,sku,stock_qty,purchase_cost,is_available").eq("is_available",true).order("name_en").limit(1000);
 if(error)throw error;products=data||[];
}
function renderRows(){
 const host=$("supplierBillItems");if(!host)return;
 host.innerHTML=draftRows.length?draftRows.map((row,i)=>'<div class="panel" style="padding:12px;margin:9px 0;border:1px solid #e7e1d6"><div class="row"><b>Item '+(i+1)+'</b><button type="button" class="btn light tiny" data-remove-supplier-row="'+i+'">Remove</button></div><label>Catalogue Product</label><select data-supplier-product="'+i+'"><option value="">Select product</option>'+products.map(p=>'<option value="'+escapeHtml(p.id)+'" '+(p.id===row.product_id?"selected":"")+'>'+escapeHtml(p.name_en)+(p.name_hi?' · '+escapeHtml(p.name_hi):'')+' · '+escapeHtml(p.unit||"piece")+'</option>').join("")+'</select><div class="grid"><div><label>Quantity (catalogue unit)</label><input data-supplier-qty="'+i+'" type="number" min="0.001" step="0.001" value="'+escapeHtml(row.quantity)+'"></div><div><label>Purchase cost per unit (₹)</label><input data-supplier-cost="'+i+'" type="number" min="0" step="0.01" value="'+escapeHtml(row.unit_cost)+'"></div></div><small class="hint">OCR line: '+escapeHtml(row.source||"Manual item")+'</small></div>').join(""):'<p class="muted">OCR ke baad matched products yahan aayenge. Zarurat par manually item add karein.</p>';
 const computed=draftRows.reduce((sum,r)=>sum+(Number(r.quantity)||0)*(Number(r.unit_cost)||0),0);
 $("supplierBillComputedTotal").textContent=money(computed);
 const ocr=Number($("supplierBillOcrTotal")?.value)||0;
 $("supplierBillTotalCheck").textContent=ocr>0?"OCR total: "+money(ocr)+" · Items total: "+money(computed)+(Math.abs(ocr-computed)>1?" · Difference review karein.":" · Match ✓"):"Items total: "+money(computed);
}
async function scanImage(file){
 if(!file||!file.type.startsWith("image/"))throw new Error("Bill ki photo select karein.");
 if(file.size>12*1024*1024)throw new Error("Photo 12 MB se chhoti honi chahiye.");
 status("OCR engine load ho raha hai…");
 if(!workerPromise)workerPromise=createWorker("eng+hin");
 const worker=await workerPromise;
 const result=await worker.recognize(file,{rotateAuto:true});
 $("supplierBillOcrText").value=result.data.text||"";
 const parsed=parseBill(result.data.text||"");
 if(parsed.supplier&&!$("supplierBillSupplier").value)$("supplierBillSupplier").value=parsed.supplier;
 if(parsed.invoice)$("supplierBillInvoice").value=parsed.invoice;
 $("supplierBillDate").value=parsed.date;
 $("supplierBillOcrTotal").value=parsed.total?String(parsed.total):"";
 draftRows=parsed.suggested;
 renderRows();
 status("Scan complete. OCR suggestions ko bill se milakar verify karein; kuch bhi auto-save nahi hua.",true);
}
function clearDraft(){
 $("supplierBillPhoto").value="";$("supplierBillPreview").removeAttribute("src");$("supplierBillPreview").classList.add("hidden");
 $("supplierBillOcrText").value="";$("supplierBillSupplier").value="";$("supplierBillInvoice").value="";$("supplierBillDate").value=todayIndia();$("supplierBillOcrTotal").value="";$("supplierBillPaid").value="0";$("supplierBillNotes").value="";$("supplierBillPaymentMethod").value="credit";draftRows=[];renderRows();status("Draft cleared. Koi purchase ya stock change nahi hua.",true);
}

async function shareBill(){
 const file=$("supplierBillPhoto").files?.[0];
 const supplier=$("supplierBillSupplier").value.trim()||"Not entered";
 const invoice=$("supplierBillInvoice").value.trim()||"Not entered";
 const date=$("supplierBillDate").value||"Not entered";
 const lines=draftRows.map((r,i)=>{const p=products.find(x=>x.id===r.product_id);return (i+1)+". "+(p?.name_en||"Product not selected")+" — "+r.quantity+" × ₹"+r.unit_cost;});
 const total=draftRows.reduce((sum,r)=>sum+(Number(r.quantity)||0)*(Number(r.unit_cost)||0),0);
 const summary=["Yaseen Kirana Store · Supplier Bill","Supplier: "+supplier,"Invoice: "+invoice,"Date: "+date,"Items:",...(lines.length?lines:["No verified catalogue items yet."]), "Items total: "+money(total),"OCR bill total: "+money($("supplierBillOcrTotal").value||0),"Note: Shared for reference only. Purchase/stock/supplier balance/cashbook are unchanged."].join("\n");
 if(file&&navigator.share&&navigator.canShare?.({files:[file]})){
  await navigator.share({title:"Supplier Bill · "+supplier,text:summary,files:[file]});
  status("Bill photo aur summary share sheet mein ready hai. Purchase save nahi hua.",true);
  return;
 }
 if(navigator.share){await navigator.share({title:"Supplier Bill · "+supplier,text:summary});status("Bill summary share hui. Is browser mein photo attachment supported nahi tha.",true);return;}
 window.open("https://wa.me/?text="+encodeURIComponent(summary),"_blank","noopener");
 status(file?"WhatsApp par summary open hui; photo attach karne ke liye device share option use karein.":"WhatsApp par bill summary open hui.",true);
}

async function savePurchase(){
 if(busy)return;
 const supplier=$("supplierBillSupplier").value.trim(),invoice=$("supplierBillInvoice").value.trim(),date=$("supplierBillDate").value,paid=Number($("supplierBillPaid").value||0),method=$("supplierBillPaymentMethod").value;
 if(supplier.length<2)throw new Error("Supplier ka naam confirm karein.");
 if(!date||Number.isNaN(Date.parse(date+"T00:00:00")))throw new Error("Valid purchase date select karein.");
 if(!draftRows.length)throw new Error("Kam se kam ek product item add karein.");
 const items=draftRows.map((r,i)=>{const product=products.find(p=>p.id===r.product_id),quantity=Number(r.quantity),unit_cost=Number(r.unit_cost);if(!product)throw new Error("Item "+(i+1)+": catalogue product select karein.");if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(unit_cost)||unit_cost<0)throw new Error("Item "+(i+1)+": quantity aur unit cost check karein.");return {product_id:product.id,quantity,unit_cost};});
 const computed=items.reduce((s,x)=>s+x.quantity*x.unit_cost,0);
 if(computed<=0)throw new Error("Purchase total zero se zyada hona chahiye.");
 if(!Number.isFinite(paid)||paid<0||paid>computed)throw new Error("Paid amount total ke andar hona chahiye.");
 if(method==="credit"&&paid!==0)throw new Error("Credit purchase mein paid amount zero rakhein.");
 if(invoice){
  const {data,error}=await client.from("store_inventory_purchases").select("id,supplier_name,invoice_number,purchase_date,total_amount").ilike("supplier_name",supplier).ilike("invoice_number",invoice).limit(2);
  if(error)throw error;
  if(data?.length)throw new Error("Ye supplier invoice pehle record ho chuka hai. Existing purchase ko check karein; duplicate stock add nahi hoga.");
 }
 busy=true;$("supplierBillSave").disabled=true;$("supplierBillSave").textContent="Saving purchase…";
 try{
  const {data,error}=await client.rpc("admin_record_inventory_purchase",{p_client_request_id:crypto.randomUUID(),p_supplier_name:supplier,p_invoice_number:invoice||null,p_purchase_date:date,p_payment_method:method,p_paid_amount:paid,p_notes:$("supplierBillNotes").value.trim()||null,p_items:items});
  if(error)throw error;if(!data?.ok)throw new Error("Purchase save confirm nahi hua.");
  status("Purchase saved. Total "+money(data.total_amount)+" · Paid "+money(data.paid_amount)+" · Supplier pending "+money(data.pending_amount)+". Stock update verified.",true);
  $("supplierBillInvoice").value="";$("supplierBillOcrText").value="";$("supplierBillPhoto").value="";$("supplierBillPreview").classList.add("hidden");$("supplierBillOcrTotal").value="";$("supplierBillPaid").value="0";$("supplierBillNotes").value="";draftRows=[];renderRows();await loadHistory();
 }finally{busy=false;$("supplierBillSave").disabled=false;$("supplierBillSave").textContent="Confirm Purchase & Update Stock";}
}
async function loadHistory(){
 const host=$("supplierBillHistory");if(!host)return;
 host.textContent="Supplier purchase history load ho rahi hai…";
 const {data,error}=await client.from("store_inventory_purchases").select("id,supplier_name,invoice_number,purchase_date,total_amount,paid_amount,pending_amount,payment_method,created_at").order("created_at",{ascending:false}).limit(50);
 if(error){host.textContent="History load nahi hui: "+error.message;return;}
 host.innerHTML=data?.length?data.map(r=>{
  const pending=Number(r.pending_amount)||0;
  return '<div class="panel" style="padding:12px;margin:9px 0;border:1px solid #e7e1d6"><div class="row"><div><b>'+escapeHtml(r.supplier_name)+'</b><small>'+escapeHtml(r.invoice_number||"No invoice")+' · '+escapeHtml(r.purchase_date)+' · '+escapeHtml(r.payment_method)+'</small></div><div style="text-align:right"><b>'+money(r.total_amount)+'</b><small>Paid '+money(r.paid_amount)+' · Pending '+money(pending)+'</small></div></div>'+(pending>0?'<button type="button" class="btn light tiny" data-open-supplier-settlement="'+escapeHtml(r.id)+'">Record Supplier Payment</button>':'<small class="hint">✓ Fully paid</small>')+(settlementPurchaseId===r.id?'<form data-supplier-settlement="'+escapeHtml(r.id)+'" style="margin-top:10px"><label>Payment Amount (₹) · Pending '+money(pending)+'</label><input name="amount" type="number" min="0.01" max="'+pending.toFixed(2)+'" step="0.01" required><label>Payment Method</label><select name="method"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank Transfer</option></select><label>Note (optional)</label><input name="notes" maxlength="240" placeholder="Supplier payment note"><div class="form-actions"><button class="btn gold" type="submit" '+(settlementBusy?'disabled':'')+'>Save Payment</button><button class="btn light" type="button" data-cancel-supplier-settlement>Cancel</button></div></form>':'')+'</div>';
 }).join(""):'<p class="muted">Abhi supplier purchase record nahi hai.</p>';
}
async function saveSupplierSettlement(form){
 if(settlementBusy)return;
 const id=form.dataset.supplierSettlement,amount=Number(form.elements.amount.value),method=form.elements.method.value,notes=form.elements.notes.value.trim();
 if(!Number.isFinite(amount)||amount<=0)throw new Error("Valid payment amount enter karein.");
 settlementBusy=true;
 try{
  const {data,error}=await client.rpc("admin_settle_supplier_purchase",{p_client_request_id:crypto.randomUUID(),p_purchase_id:id,p_amount:amount,p_payment_method:method,p_notes:notes||null});
  if(error)throw error;if(!data?.ok)throw new Error("Supplier payment save verify nahi hua.");
  settlementPurchaseId=null;status("Supplier payment saved: "+money(amount)+" · Remaining pending "+money(data.pending_amount)+". Cashbook entry linked.",true);
  await loadHistory();
 }finally{settlementBusy=false;}
}
if(root&&client){
 $("supplierBillDate").value=todayIndia();
 $("supplierBillScanAdd").addEventListener("click",()=>{$("supplierBillPhoto").click()});
 $("supplierBillPhoto").addEventListener("change",async e=>{const file=e.target.files?.[0];if(!file)return;const button=$("supplierBillScanAdd");button.disabled=true;button.textContent="Reading bill…";const preview=$("supplierBillPreview");preview.src=URL.createObjectURL(file);preview.classList.remove("hidden");try{await scanImage(file)}catch(error){status(error.message||"OCR scan fail hua.")}finally{button.disabled=false;button.textContent="Scan & Add Items"}});
 $("supplierBillAddItem").addEventListener("click",()=>{draftRows.push({product_id:"",quantity:"1",unit_cost:"0",source:"Manual item"});renderRows()});
 $("supplierBillItems").addEventListener("change",e=>{const p=e.target.closest("[data-supplier-product]");if(p){const row=draftRows[Number(p.dataset.supplierProduct)];row.product_id=p.value;const product=products.find(x=>x.id===p.value);if(product)row.source="Manual selection · "+product.name_en;renderRows()}});
 $("supplierBillItems").addEventListener("input",e=>{const q=e.target.closest("[data-supplier-qty]"),c=e.target.closest("[data-supplier-cost]");if(q)draftRows[Number(q.dataset.supplierQty)].quantity=q.value;if(c)draftRows[Number(c.dataset.supplierCost)].unit_cost=c.value;renderRows()});
 $("supplierBillItems").addEventListener("click",e=>{const b=e.target.closest("[data-remove-supplier-row]");if(b){draftRows.splice(Number(b.dataset.removeSupplierRow),1);renderRows()}});
 $("supplierBillSave").addEventListener("click",async()=>{try{await savePurchase()}catch(error){status(error.message||"Purchase save nahi hua.")}});
 $("supplierBillShare").addEventListener("click",async()=>{try{await shareBill()}catch(error){if(error.name!=="AbortError")status(error.message||"Share nahi hua.")}});
 $("supplierBillClear").addEventListener("click",clearDraft);
 $("supplierBillRefresh").addEventListener("click",loadHistory);
 $("supplierBillHistory").addEventListener("click",async e=>{const open=e.target.closest("[data-open-supplier-settlement]");if(open){settlementPurchaseId=open.dataset.openSupplierSettlement;await loadHistory();return;}if(e.target.closest("[data-cancel-supplier-settlement]")){settlementPurchaseId=null;await loadHistory();}});
 $("supplierBillHistory").addEventListener("submit",async e=>{const form=e.target.closest("[data-supplier-settlement]");if(!form)return;e.preventDefault();try{await saveSupplierSettlement(form)}catch(error){status(error.message||"Supplier payment save nahi hua.")}});
 window.loadSupplierScanWorkspace=async()=>{try{await loadProducts();await loadHistory()}catch(error){status("Supplier scan data load nahi hua: "+error.message)}};
 // Data loads only after an authenticated Admin opens this tab.
}
