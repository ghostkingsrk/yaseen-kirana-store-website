/* Yaseen Kirana Store Counter POS enhancements */
(() => {
 const $ = id => document.getElementById(id);
 const root = $('counter');
 if (!root || typeof supabase === 'undefined') return;
 const css = document.createElement('style');
 css.textContent = '.pos-extra{border:1px solid #e9e3d8;background:#fbfaf7;border-radius:12px;padding:12px;margin:12px 0}.pos-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.pos-extra label{display:block;font-size:12px;font-weight:700;margin:8px 0 5px}.pos-extra input,.pos-extra select{width:100%;padding:10px;border:1px solid #ddd7cb;border-radius:8px;background:white}.pos-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:9px}.pos-hold-row{display:flex;justify-content:space-between;gap:8px;align-items:center;border-bottom:1px solid #eee;padding:9px 0}@media(max-width:600px){.pos-grid{grid-template-columns:1fr}}';
 document.head.appendChild(css);

 const weightBox = document.createElement('div');
 weightBox.className = 'pos-extra';
 weightBox.innerHTML = '<b>Weight / Pack Pricing</b><div class="pos-grid"><div><label>Pack / Weight option</label><select id="counterWeightOption"><option value="">Regular quantity / unit</option></select></div><div id="counterCustomWeightWrap" class="hidden"><label>Seedha weight likhein (grams)</label><input id="counterCustomWeight" type="number" min="1" step="1" placeholder="450"></div></div><div class="hint" id="counterWeightHint">Product select karne par saved weight rates yahan load honge.</div><div class="hint" id="counterWeightEstimate">450 gram jaise custom weight yahin type karein; amount automatic calculate hoga.</div>';
 $('counterPricingHint').insertAdjacentElement('beforebegin', weightBox);

 const pay = $('counterPaymentMethod');
 if (![...pay.options].some(o => o.value === 'split')) pay.add(new Option('Split Payment (Cash + UPI etc.)','split'));
 const splitBox = document.createElement('div');
 splitBox.className = 'pos-extra hidden';
 splitBox.innerHTML = '<b>Split Payment Breakdown</b><div class="hint">Bill ka poora total alag-alag payment methods mein baantein. Udhaar bhi add kar sakte hain.</div><div class="pos-grid"><div><label>Cash (₹)</label><input id="splitCashAmount" type="number" min="0" step=".01" value="0"></div><div><label>UPI (₹)</label><input id="splitUpiAmount" type="number" min="0" step=".01" value="0"></div><div><label>Card (₹)</label><input id="splitCardAmount" type="number" min="0" step=".01" value="0"></div><div><label>Udhaar / Credit (₹)</label><input id="splitCreditAmount" type="number" min="0" step=".01" value="0"></div></div><div class="hint" id="counterSplitSummary">Split amounts ka total bill total ke barabar hona chahiye.</div>';
 pay.closest('.grid').insertAdjacentElement('afterend',splitBox);

 const holdBox = document.createElement('div');
 holdBox.className = 'pos-extra';
 holdBox.innerHTML = '<div class="row" style="padding:0;border:0"><b>Hold / Resume Bills</b><span class="pill" id="counterHeldCount">0 saved</span></div><div class="pos-actions"><button type="button" class="btn light" id="holdCounterBill">Hold Current Bill</button></div><div id="heldCounterBills" class="hint">Abhi koi bill hold nahi hai.</div>';
 const billHeading = [...root.querySelectorAll('h3')].find(x => /Bill Items/i.test(x.textContent));
 if (billHeading) billHeading.insertAdjacentElement('beforebegin',holdBox);

 // Quick custom-amount line: no catalog lookup or product-rate dependency.
 const customAmountBox=document.createElement('div');
 customAmountBox.className='pos-extra';
 customAmountBox.id='counterCustomAmountBox';
 customAmountBox.innerHTML='<b>Custom Amount Item</b><div class="pos-grid"><div><label>Item name</label><input id="counterCustomAmountName" type="text" maxlength="120" placeholder="Jaise loose saman / extra charge"></div><div><label>Seedha amount (₹)</label><input id="counterCustomAmountValue" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="50.00"></div></div><div class="pos-actions"><button type="button" class="btn gold" id="addCounterCustomAmount">Add Custom Amount</button></div><div class="hint">Catalog product ya saved rate ki zarurat nahi; bill total automatically update hoga.</div>';
 if(billHeading)billHeading.insertAdjacentElement('beforebegin',customAmountBox);
 $('addCounterCustomAmount').addEventListener('click',()=>{
  const name=$('counterCustomAmountName').value.trim(),amount=Number($('counterCustomAmountValue').value);
  if(!name){msg('counterMsg','Custom item ka naam bharein.');$('counterCustomAmountName').focus();return}
  if(!Number.isFinite(amount)||amount<=0){msg('counterMsg','Valid amount ₹0 se zyada bharein.');$('counterCustomAmountValue').focus();return}
  if(typeof addCounterLine!=='function'){msg('counterMsg','Counter bill add handler available nahi hai.');return}
  addCounterLine({product_id:null,product_name:name,unit:'custom',quantity:1,unit_price:Number(amount.toFixed(2)),is_custom:true,mrp_snapshot:null});
  $('counterCustomAmountName').value='';$('counterCustomAmountValue').value='';
 });

 const receipt = $('counterReceipt');
 if (receipt) {
  const actions = document.createElement('div');
  actions.className = 'pos-actions no-print';
  actions.innerHTML = '<button type="button" class="btn light" id="shareCounterReceiptImage">Share Receipt Image</button><button type="button" class="btn light" id="downloadCounterReceiptImage">Save Receipt Image</button><button type="button" class="btn gold" id="saveCounterReceiptPdf">Save Receipt PDF</button><button type="button" class="btn light" id="printCounterReceiptHtml">Print Receipt</button><button type="button" class="btn light" id="shareCounterReceiptPdf">Share PDF (WhatsApp)</button>';
  $('printCounterReceipt').insertAdjacentElement('beforebegin',actions);
  $('printCounterReceipt').style.display='none';
  // PDF export has its own handler below; printing is a separate action.
 }

 const HOLD_KEY='yks_counter_held_bills_v1', SPLIT_QUEUE_KEY='yks_counter_split_pending_v1';
 let held=[];
 try{held=JSON.parse(localStorage.getItem(HOLD_KEY)||'[]')}catch(e){held=[]}
 const persistHeld=()=>{try{localStorage.setItem(HOLD_KEY,JSON.stringify(held))}catch(e){}};
 const previousBalanceValid=()=>{const raw=String($('counterPreviousBalance')?.value||'').trim();if(!raw)return true;const amount=Number(raw);return Number.isFinite(amount)&&amount>=0};
 const previousBalance=()=>{const raw=String($('counterPreviousBalance')?.value||'').trim(),amount=Number(raw);return raw&&Number.isFinite(amount)&&amount>=0?amount:0};
 const total=()=>counterCart.reduce((s,x)=>s+Number(x.quantity)*Number(x.unit_price),0)+previousBalance();
 const billItems=()=>counterCart.map(x=>({product_id:x.product_id,product_name:x.product_name,unit:x.unit,quantity:x.quantity,unit_price:x.unit_price,is_custom:x.is_custom,mrp_snapshot:x.mrp_snapshot??null}));
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const n=v=>{const x=Number(v);return Number.isFinite(x)&&x>=0?x:0};

 let weightOptions=[], weightPricing=null;
 const weightCache=new Map();
 async function loadWeights(){
  const id=$('counterProduct').value, sel=$('counterWeightOption'), hint=$('counterWeightHint');
  weightOptions=[];weightPricing=null;sel.innerHTML='<option value="">Regular quantity / unit</option>';
  $('counterCustomWeightWrap').classList.add('hidden');
  if(!id){hint.textContent='Product select karne par saved weight rates yahan load honge.';return}
  try{
   let cached=weightCache.get(id);
   if(!cached){
    const results=await Promise.all([
     supabase.from('store_product_price_options').select('id,label,weight_grams,price,mrp,option_kind').eq('product_id',id).eq('is_active',true).order('sort_order'),
     supabase.from('store_product_pricing').select('custom_weight_enabled,custom_weight_rate_per_kg,custom_weight_min_grams,custom_weight_max_grams,custom_weight_step_grams').eq('product_id',id).maybeSingle()
    ]);
    if(results[0].error)throw results[0].error;if(results[1].error)throw results[1].error;
    cached={options:(results[0].data||[]).filter(x=>x.option_kind==='weight'),pricing:results[1].data||null};weightCache.set(id,cached);
   }
   weightOptions=cached.options;weightPricing=cached.pricing;
   weightOptions.forEach(o=>sel.add(new Option(o.label+' · ₹'+Number(o.price).toFixed(2),o.id)));
   const selectedProduct=products.find(x=>x.id===id),baseUnit=String(selectedProduct?.unit||'').toLowerCase(),supportsLooseWeight=!!weightPricing?.custom_weight_enabled||['kg','kgs','kilogram','kilograms','g','gm','gms','gram','grams'].includes(baseUnit);if(supportsLooseWeight){sel.add(new Option('Custom weight','__custom__'));$('counterCustomWeightWrap').classList.remove('hidden');$('counterCustomWeight').min=String(weightPricing?.custom_weight_min_grams||1);$('counterCustomWeight').step='1';$('counterCustomWeight').max=weightPricing?.custom_weight_max_grams||'';}
   hint.textContent=weightOptions.length||weightPricing?.custom_weight_enabled||supportsLooseWeight?'Saved rate use hoga; 450 jaise grams seedhe likhein ya saved pack chunein.':'Is product ka saved weight rate nahi hai.';
  }catch(e){hint.textContent='Weight rates load nahi hue: '+(e.message||'Internet check karein.')}
 }
 function renderWeightEstimate(){const selected=$('counterWeightOption').value,qty=Number($('counterProductQty').value)||1;let rate=Number($('counterProductPrice').value)||0,label='Regular item';if(selected==='__custom__'){const grams=Number($('counterCustomWeight').value),cfg=weightPricing,product=products.find(x=>x.id===$('counterProduct').value),baseUnit=String(product?.unit||'').toLowerCase(),min=Number(cfg?.custom_weight_min_grams||1),max=cfg?.custom_weight_max_grams==null?Infinity:Number(cfg.custom_weight_max_grams),step=Number(cfg?.custom_weight_step_grams||1);if(!Number.isInteger(grams)||grams<min||grams>max||(grams-min)%step!==0){$('counterWeightEstimate').textContent='Allowed weight: '+min+'g'+(Number.isFinite(max)?'–'+max+'g':'')+' · step '+step+'g';return}const ratePerKg=Number(cfg?.custom_weight_rate_per_kg)||(baseUnit==='g'||baseUnit==='gm'||baseUnit==='gms'||baseUnit==='gram'||baseUnit==='grams'?Number(product?.price||0)*1000:Number(product?.price||0));rate=(baseUnit==='g'||baseUnit==='gm'||baseUnit==='gms'||baseUnit==='gram'||baseUnit==='grams'?Number(product?.price||0)*grams:ratePerKg*grams/1000);label=grams+'g'}else if(selected){const option=weightOptions.find(x=>x.id===selected);if(option){rate=Number(option.price||0);label=option.label}}$('counterWeightEstimate').textContent=label+' · '+qty+' × ₹'+rate.toFixed(2)+' = ₹'+(rate*qty).toFixed(2)}
 $('counterProduct').addEventListener('change',()=>{ $('counterWeightOption').value='';$('counterCustomWeight').value='';loadWeights().then(renderWeightEstimate); });
 $('counterWeightOption').addEventListener('change',()=>{
  const custom=$('counterWeightOption').value==='__custom__';
  $('counterCustomWeightWrap').classList.toggle('hidden',!custom);
  if(custom&&weightPricing){$('counterCustomWeight').min=String(weightPricing.custom_weight_min_grams||1);$('counterCustomWeight').step=String(weightPricing.custom_weight_step_grams||1);$('counterCustomWeight').max=weightPricing.custom_weight_max_grams||'';}
  renderWeightEstimate();
 });
 $('counterCustomWeight').addEventListener('input',()=>{if($('counterCustomWeight').value.trim())$('counterWeightOption').value='__custom__';renderWeightEstimate()});$('counterProductQty').addEventListener('input',renderWeightEstimate);$('counterProductPrice').addEventListener('input',renderWeightEstimate);
 const oldAdd=$('addCounterProduct').onclick;
 $('addCounterProduct').onclick=()=>{
  const gramsText=$('counterCustomWeight').value.trim();
  const selected=gramsText?'__custom__':$('counterWeightOption').value;
  if(!selected){if(oldAdd)oldAdd();return}
  const p=products.find(x=>x.id===$('counterProduct').value);
  if(!p){msg('counterMsg','Pehle product select karein.');return}
  let unit,price;
  if(selected==='__custom__'){
   const grams=Number($('counterCustomWeight').value),cfg=weightPricing,min=Number(cfg?.custom_weight_min_grams||1),max=cfg?.custom_weight_max_grams==null?Infinity:Number(cfg.custom_weight_max_grams),step=Number(cfg?.custom_weight_step_grams||1);
   if(!Number.isInteger(grams)||grams<min||grams>max||(grams-min)%step!==0){msg('counterMsg','Weight allowed range aur step ke hisaab se bharein.');return}
   unit=grams+'g';const baseUnit=String(p.unit||'').toLowerCase(),isGramUnit=['g','gm','gms','gram','grams'].includes(baseUnit),ratePerKg=Number(cfg?.custom_weight_rate_per_kg)||(isGramUnit?Number(p.price||0)*1000:Number(p.price||0));price=Number((isGramUnit?Number(p.price||0)*grams:ratePerKg*grams/1000).toFixed(2));
  }else{
   const o=weightOptions.find(x=>x.id===selected);if(!o){msg('counterMsg','Weight option available nahi hai.');return}unit=o.label;price=Number(o.price);
  }
  const quantity=Number($('counterProductQty').value)||1;if(!Number.isFinite(quantity)||quantity<=0){msg('counterMsg','Valid quantity bharein.');return}
  $('counterProductPrice').value=price.toFixed(2);$('counterProductUnit').value=unit;
  const baseMrp=Number(p.mrp)||0,baseUnit=String(p.unit||'').toLowerCase(),grams=Number($('counterCustomWeight').value),gramBase=['g','gm','gms','gram','grams'].includes(baseUnit);const optionMrp=selected==='__custom__'?(baseMrp>0&&['kg','kgs','kilogram','kilograms'].includes(baseUnit)?Number((baseMrp*grams/1000).toFixed(2)):baseMrp>0&&gramBase?Number((baseMrp*grams).toFixed(2)):null):selected?Number(weightOptions.find(x=>x.id===selected)?.mrp)||null:baseMrp||null;addCounterLine({product_id:p.id,product_name:p.name_en||p.name_hi,unit,quantity,unit_price:price,is_custom:false,mrp_snapshot:optionMrp});
  $('counterProductQty').value='1';
  $('counterWeightOption').value='';$('counterCustomWeight').value='';$('counterCustomWeightWrap').classList.toggle('hidden',!weightPricing?.custom_weight_enabled);renderWeightEstimate();
 };

 function renderHeld(){
  $('counterHeldCount').textContent=held.length+' saved';
  $('heldCounterBills').innerHTML=held.length?held.map((b,i)=>'<div class="pos-hold-row"><div><b>'+esc(b.name||'Walk-in customer')+'</b><small>'+b.items.length+' items · ₹'+Number(b.total).toFixed(2)+' · '+new Date(b.at).toLocaleString('en-IN')+'</small></div><div class="actions"><button class="btn tiny light" data-resume-hold="'+i+'">Resume</button><button class="btn tiny danger" data-delete-hold="'+i+'">Delete</button></div></div>').join(''):'Abhi koi bill hold nahi hai.';
 }
 $('holdCounterBill').onclick=()=>{
  if(!previousBalanceValid()){msg('counterMsg','Pichla bakaya valid amount mein bharein ya blank chhodein.');return}
  if(!counterCart.length){msg('counterMsg','Hold karne ke liye bill mein items add karein.');return}
  held.unshift({at:new Date().toISOString(),name:$('counterCustomerName').value,mobile:$('counterCustomerMobile').value,method:pay.value,status:$('counterPaymentStatus').value,breakdown:pay.value==='split'?breakdown():[],notes:$('counterNotes').value,items:counterCart.map(x=>({...x})),previous_balance:previousBalance(),total:total()});
  persistHeld();counterCart=[];$('counterPreviousBalance').value='';renderCounterCart();$('counterCustomerName').value='';$('counterCustomerMobile').value='';$('counterNotes').value='';pay.value='cash';['splitCashAmount','splitUpiAmount','splitCardAmount','splitCreditAmount'].forEach(id=>$(id).value='0');splitBox.classList.add('hidden');renderHeld();
 const updatePendingCount=()=>{let count=0;try{count=JSON.parse(localStorage.getItem('yks_counter_pending_bills_v1')||'[]').length+JSON.parse(localStorage.getItem(SPLIT_QUEUE_KEY)||'[]').length}catch(e){}const el=$('counterPendingCount');if(el)el.textContent=count+' pending';const hint=$('counterSyncHint');if(hint)hint.textContent=count?' '+count+' bills device par queued hain. Sync button dabayein ya internet aane par automatic sync hoga.':'Koi pending bill nahi hai.'};
 updatePendingCount();
 $('syncPendingCounterBillsBtn')?.addEventListener('click',async()=>{const b=$('syncPendingCounterBillsBtn');b.disabled=true;b.textContent='Syncing...';try{await syncPendingCounterBills();await syncSplit();updatePendingCount();msg('counterMsg','Pending bills sync check complete.',true)}catch(e){msg('counterMsg','Sync abhi complete nahi hua: '+(e.message||'Internet check karein.'))}finally{b.disabled=false;b.textContent='Sync Pending Bills Now';updatePendingCount()}});
 window.addEventListener('online',updatePendingCount);
 setInterval(updatePendingCount,5000);
 msg('counterMsg','Bill device mein hold ho gaya.',true);
 };
 holdBox.addEventListener('click',e=>{
  const r=e.target.closest('[data-resume-hold]'),d=e.target.closest('[data-delete-hold]');
  if(r){if(counterCart.length&&!confirm('Current bill replace karke held bill resume karein?'))return;const i=Number(r.dataset.resumeHold),b=held[i];if(!b)return;counterCart=b.items.map(x=>({...x}));$('counterPreviousBalance').value=Number(b.previous_balance||0)>0?String(b.previous_balance):'';$('counterCustomerName').value=b.name||'';$('counterCustomerMobile').value=b.mobile||'';$('counterNotes').value=b.notes||'';pay.value=b.method||'cash';$('counterPaymentStatus').value=b.status||'paid';['cash','upi','card','credit'].forEach(m=>{const input=$('split'+m.charAt(0).toUpperCase()+m.slice(1)+'Amount');if(input)input.value=String((b.breakdown||[]).find(x=>x.method===m)?.amount||0)});held.splice(i,1);persistHeld();renderCounterCart();updateSplit();renderHeld();msg('counterMsg','Held bill resume ho gaya.',true)}
  if(d){held.splice(Number(d.dataset.deleteHold),1);persistHeld();renderHeld()}
 });
 renderHeld();

 function breakdown(){return [['cash','splitCashAmount'],['upi','splitUpiAmount'],['card','splitCardAmount'],['credit','splitCreditAmount']].map(([method,id])=>({method,amount:Math.round(n($(id).value)*100)/100})).filter(x=>x.amount>0)}
 function updateSplit(){
  const active=pay.value==='split';splitBox.classList.toggle('hidden',!active);
  if(!active)return;
  const rows=breakdown(),sum=rows.reduce((a,x)=>a+x.amount,0),diff=Math.round((total()-sum)*100)/100;
  $('counterSplitSummary').textContent='Payment ₹'+sum.toFixed(2)+' / Bill ₹'+total().toFixed(2)+' · '+(Math.abs(diff)<0.01?(rows.some(x=>x.method==='credit')?'Udhaar included — pending':'Full payment covered'):'Difference ₹'+diff.toFixed(2));
  return {rows,valid:previousBalanceValid()&&rows.length>=2&&Math.abs(diff)<0.01};
 }
 pay.addEventListener('change',updateSplit);
 ['splitCashAmount','splitUpiAmount','splitCardAmount','splitCreditAmount'].forEach(id=>$(id).addEventListener('input',updateSplit));
 const oldRender=renderCounterCart;
 renderCounterCart=function(){oldRender();updateSplit()};
 updateSplit();

 const readQueue=()=>{try{return JSON.parse(localStorage.getItem(SPLIT_QUEUE_KEY)||'[]')}catch(e){return[]}};
 const writeQueue=q=>{try{localStorage.setItem(SPLIT_QUEUE_KEY,JSON.stringify(q))}catch(e){}};
 async function syncSplit(){
  if(!navigator.onLine)return;
  let q=readQueue();
  for(const b of q){
   const {error}=await supabase.rpc('create_counter_sale_split_with_balance',{p_client_bill_id:b.client_bill_id,p_customer_name:b.customer_name,p_customer_mobile:b.customer_mobile,p_notes:b.notes,p_items:b.items,p_payment_breakdown:b.payment_breakdown,p_previous_balance:b.previous_balance||0});
   if(error)throw error;
   q=readQueue().filter(x=>x.client_bill_id!==b.client_bill_id);writeQueue(q);
  }
  if(!q.length)msg('counterMsg','Pending split-payment bills sync ho gaye.',true);
 }
 window.addEventListener('online',()=>setTimeout(()=>syncSplit().catch(e=>console.warn('Split bill sync',e)),700));
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncSplit().catch(e=>console.warn('Split bill sync',e))});

 const oldSave=$('saveCounterSale').onclick;
 $('saveCounterSale').onclick=async()=>{
  if(pay.value!=='split'){if(oldSave)return oldSave();return}
  if(!counterCart.length&&previousBalance()<=0){msg('counterMsg','Bill mein item add karein ya pichla bakaya bharein.');return}
  const s=updateSplit();if(!s?.valid){msg('counterMsg','Kam se kam do payment methods add karein aur total bill ke barabar rakhein.');return}
  const btn=$('saveCounterSale');btn.disabled=true;btn.textContent='Saving split bill...';
  const id=crypto.randomUUID(),items=billItems();
  const b={client_bill_id:id,customer_name:$('counterCustomerName').value.trim()||null,customer_mobile:$('counterCustomerMobile').value.trim()||null,notes:$('counterNotes').value.trim()||null,items,payment_breakdown:s.rows,previous_balance:previousBalance()};
  const receiptItems=billItems().map(x=>({...x,line_total:Number(x.quantity)*Number(x.unit_price)})),billTotal=total();
  try{
   if(!navigator.onLine){const q=readQueue();q.push(b);writeQueue(q);window.showCounterReceipt({counter_number:'LOCAL-'+id.slice(0,6).toUpperCase(),created_at:new Date().toISOString(),customer_name:b.customer_name,payment_method:'split',payment_status:s.rows.some(x=>x.method==='credit'||x.method==='upi')?'pending':'paid',total:billTotal,previous_balance:b.previous_balance,notes:b.notes,payment_breakdown:s.rows},receiptItems);counterCart=[];$('counterPreviousBalance').value='';renderCounterCart();$('counterCustomerName').value='';$('counterCustomerMobile').value='';$('counterNotes').value='';pay.value='cash';['splitCashAmount','splitUpiAmount','splitCardAmount','splitCreditAmount'].forEach(id=>$(id).value='0');updateSplit();msg('counterMsg','Split bill offline safe hai; internet par sync hoga.',true)}
   else{
    const {data,error}=await supabase.rpc('create_counter_sale_split_with_balance',{p_client_bill_id:id,p_customer_name:b.customer_name,p_customer_mobile:b.customer_mobile,p_notes:b.notes,p_items:items,p_payment_breakdown:s.rows,p_previous_balance:b.previous_balance||0});
    if(error)throw error;
    window.showCounterReceipt({counter_number:data.counter_number,created_at:new Date().toISOString(),customer_name:b.customer_name,payment_method:'split',payment_status:data.payment_status,total:data.total,previous_balance:data.previous_balance??b.previous_balance,notes:b.notes,payment_breakdown:s.rows},receiptItems);
    counterCart=[];$('counterPreviousBalance').value='';renderCounterCart();$('counterCustomerName').value='';$('counterCustomerMobile').value='';$('counterNotes').value='';pay.value='cash';['splitCashAmount','splitUpiAmount','splitCardAmount','splitCreditAmount'].forEach(id=>$(id).value='0');updateSplit();msg('counterMsg','Split bill #'+data.counter_number+' save ho gaya.',true);
   }
  }catch(e){msg('counterMsg','Split bill save nahi hua: '+(e.message||'Try again.'))}
  finally{btn.disabled=false;btn.textContent='Save Bill & Generate Receipt'}
 };

 window.enhanceCounterReceipt=async function(sale){
   const rows=Array.isArray(sale.payment_breakdown)?sale.payment_breakdown:[];
   if(rows.length){
    const div=document.createElement('div');div.style.marginTop='8px';
    div.innerHTML='<b>Payment Breakdown:</b> '+rows.map(x=>esc(String(x.method||'').toUpperCase())+' ₹'+Number(x.amount).toFixed(2)).join(' + ');
    $('counterReceiptBody').appendChild(div);
   }
   const upiRow=rows.find(x=>String(x.method).toLowerCase()==='upi');
   const upiAmount=rows.length?(Number(upiRow?.amount)||0):(String(sale.payment_method||'').toLowerCase()==='upi'?(Number(sale.total)||0):0);
   const pending=String(sale.payment_status||'pending').toLowerCase()!=='paid';
   const settings=window.activeUpiSettings;
   if(upiAmount>0&&pending&&(!settings?.upi_enabled||!settings?.upi_id)){
    const warning=document.createElement('div');warning.className='notice';warning.dataset.qrRequiredFailed='true';warning.style.color='#a33b32';
    warning.textContent='Is bill ka UPI amount ₹'+upiAmount.toFixed(2)+' hai, lekin UPI settings disabled hain ya UPI ID missing hai. Settings theek karke bill dobara banayein.';
    $('counterReceiptBody').appendChild(warning);return;
   }
   if(upiAmount>0&&pending&&settings?.upi_enabled&&settings?.upi_id){
    const section=document.createElement('section');section.className='counter-receipt-upi';
    section.style.cssText='text-align:center;margin:0 auto;padding:5px 3px;border:1px dashed #999;border-radius:8px;break-inside:avoid;max-width:100%';
    section.innerHTML='<b style="font-size:10px">Scan & Pay UPI</b><div style="font-size:16px;font-weight:bold;margin:4px 0">₹'+upiAmount.toFixed(2)+'</div><canvas style="display:block;width:116px;height:116px;max-width:100%;margin:5px auto;background:#fff"></canvas><small>'+esc(settings.upi_id)+'</small><div style="font-size:9px;color:#666;margin-top:4px">Payee aur amount verify karein. Payment confirm hone tak Pending.</div>';
    const qrHost=$('counterReceiptHeaderQr');if(qrHost)qrHost.appendChild(section);else $('counterReceiptBody').appendChild(section);
    section._qrReady=(async()=>{try{await (await window.getQRCode()).toCanvas(section.querySelector('canvas'),window.buildUpiUri(upiAmount),{width:512,margin:4,errorCorrectionLevel:'H'})}catch(error){section.dataset.qrFailed='true';section.querySelector('canvas')?.remove();const note=document.createElement('small');note.style.color='#a33b32';note.textContent='UPI QR generate nahi hua. Is bill ko QR ke bina save/export na karein; UPI ID aur internet check karke dobara bill banayein.';section.appendChild(note);console.error('Counter receipt UPI QR:',error)}})();
   }
  };
 async function receiptCanvas(){
  const body=$('counterReceiptBody');
  if(!body||!body.innerText.trim())throw new Error('Pehle bill save karke receipt generate karein.');
  await Promise.all([...body.querySelectorAll('img')].map(img=>img.decode?img.decode().catch(()=>{}):Promise.resolve()));
  await Promise.all([...body.querySelectorAll('.counter-receipt-upi')].map(section=>section._qrReady||Promise.resolve()));
   if(body.querySelector('.counter-receipt-upi[data-qr-failed="true"],[data-qr-required-failed="true"]'))throw new Error('UPI QR generate nahi hua ya UPI settings incomplete hain; QR ke bina receipt export rok diya gaya hai.');
  const mod=await import('https://esm.sh/html2canvas@1.4.1');
  const render=mod.default||mod;
  const sourceWidth=Math.max(body.scrollWidth,320);const exportScale=Math.max(3,1748/sourceWidth);return await render(body,{scale:exportScale,backgroundColor:'#ffffff',useCORS:true,allowTaint:false,logging:false,windowWidth:sourceWidth,windowHeight:Math.max(body.scrollHeight,652)});
 }
 async function receiptPng(){
  const canvas=await receiptCanvas();
  return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Receipt image create nahi hui.')),'image/png'));
 }
 async function receiptPdfBlob(){
  const canvas=await receiptCanvas();
  const {jsPDF}=await import('https://esm.sh/jspdf@2.5.2');
  const widthPt=Math.max(180,canvas.width*(72/300)),heightPt=Math.max(240,canvas.height*(72/300));
  const doc=new jsPDF({orientation:'p',unit:'pt',format:[widthPt,heightPt],compress:true});
  doc.addImage(canvas.toDataURL('image/png'),'PNG',0,0,widthPt,heightPt,undefined,'FAST');
  return doc.output('blob');
 }
 function downloadBlob(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;a.style.display='none';document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
 }
 async function imageAction(share){
  const blob=await receiptPng(),file=new File([blob],'Yaseen-Counter-Receipt.png',{type:'image/png'});
  if(share&&navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:'Yaseen Kirana Store Receipt',text:'Yaseen Kirana Store ka bill'});return}
  downloadBlob(blob,file.name);
  if(share)window.open('https://wa.me/?text='+encodeURIComponent('Yaseen Kirana Store ka bill image download ho gaya hai. Image attach karke bhejein.'),'_blank','noopener');
 }
 $('shareCounterReceiptImage')?.addEventListener('click',()=>imageAction(true).catch(e=>msg('counterMsg',e.message||'Image share nahi hui.')));
 $('downloadCounterReceiptImage')?.addEventListener('click',()=>imageAction(false).catch(e=>msg('counterMsg',e.message||'Image save nahi hui.')));
 $('saveCounterReceiptPdf')?.addEventListener('click',async()=>{
  const btn=$('saveCounterReceiptPdf');btn.disabled=true;const label=btn.textContent;btn.textContent='PDF bana raha hai...';
  try{const blob=await receiptPdfBlob();downloadBlob(blob,'Yaseen-Counter-Receipt.pdf');msg('counterMsg','Receipt PDF download shuru ho gaya.',true)}
  catch(e){msg('counterMsg','PDF save nahi hua: '+(e.message||'Dobara try karein.'))}
  finally{btn.disabled=false;btn.textContent=label}
 });
 $('printCounterReceiptHtml')?.addEventListener('click',()=>window.print());
 $('shareCounterReceiptPdf')?.addEventListener('click',async()=>{
  try{const blob=await receiptPdfBlob(),file=new File([blob],'Yaseen-Counter-Receipt.pdf',{type:'application/pdf'});
   if(navigator.share&&navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:'Yaseen Kirana Store Receipt',text:'Yaseen Kirana Store bill'});return}
   downloadBlob(blob,file.name);msg('counterMsg','PDF download ho gaya. WhatsApp mein attach karke bhejein.',true);
  }catch(e){msg('counterMsg',e.message||'PDF share nahi hui.')}
 });
 const qrButton = $('generateCounterUpiQr');
 if (qrButton) qrButton.onclick = async () => {
  try {
   const isSplit = pay.value === 'split';
   if (!isSplit && pay.value !== 'upi') pay.value = 'upi';
   if (!activeUpiSettings.upi_enabled) throw new Error('UPI payment disabled hai.');
   const amount = isSplit ? (Number($('splitUpiAmount').value)||0) : counterTotal();
   if (amount <= 0) throw new Error(isSplit ? 'Split payment mein UPI amount enter karein.' : 'Pehle bill mein items add karein.');
   await (await getQRCode()).toCanvas($('counterUpiQrCanvas'), buildUpiUri(amount), {width:230, margin:2, errorCorrectionLevel:'M'});
   $('counterUpiArea').classList.remove('hidden');
   $('counterUpiQrCaption').textContent = '₹' + amount.toFixed(2) + ' · ' + activeUpiSettings.upi_id + (isSplit ? ' · Split UPI portion' : '');
  } catch (error) { msg('counterMsg', error.message || 'UPI QR generate nahi hua.'); }
 };

 setTimeout(() => syncSplit().catch(error => console.warn('Split bill startup sync:', error)), 900);
})();