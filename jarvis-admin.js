const supabase=window.__storeSupabase;
if(!supabase)throw new Error('JARVIS: Admin Supabase client unavailable.');
const JARVIS_URL='https://ijlakzfwilussjrrkpfr.supabase.co/functions/v1/jarvis-assistant';
const JARVIS_KEY='sb_publishable_4I3c2y9_ieT3gzhsextedw_eca-AgP8';
const tabMap={Dashboard:'products',Orders:'orders',Customers:'feedback',Products:'products',Categories:'categories',Banners:'banners',Offers:'offers',Festivals:'festival','WhatsApp Import':'whatsappImport',Delivery:'delivery',Counter:'counter',Inventory:'inventory',Reports:'salesReport',Cashbook:'cashbook',Complaints:'complaints',Feedback:'feedback',Notifications:'notifications',Settings:'theme'};
let session=null,pending=null,busy=false,recognition=null,listening=false;
const style=document.createElement('style');
style.textContent='#jarvisAdminFab{position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:9998;border:1px solid #d8c79f;border-radius:999px;background:linear-gradient(145deg,#fff9e9,#ead9ad);color:#173d32;padding:12px 17px;font:700 14px system-ui;box-shadow:0 8px 26px #173d3230;cursor:pointer}#jarvisAdminPanel{position:fixed;right:12px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:9999;width:min(410px,calc(100vw - 24px));max-height:min(76vh,650px);overflow:auto;background:#fffdf7;color:#173d32;border:1px solid #d9d0bc;border-radius:20px;box-shadow:0 18px 55px #102a2240;padding:15px;font:14px system-ui}#jarvisAdminPanel[hidden],#jarvisAdminFab[hidden]{display:none!important}#jarvisAdminPanel .ja-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}#jarvisAdminPanel .ja-title{font-weight:800;font-size:17px}#jarvisAdminPanel .ja-sub{font-size:12px;color:#68766e;margin-top:2px}#jarvisAdminPanel button{border:1px solid #d8d0bf;border-radius:11px;padding:9px 12px;background:#f6f2e8;color:#173d32;font-weight:650;cursor:pointer}#jarvisAdminPanel button:disabled{opacity:.55;cursor:not-allowed}#jarvisAdminPanel .ja-controls{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}#jarvisAdminPanel .ja-primary{background:#173d32;color:white;border-color:#173d32}#jarvisAdminPanel .ja-gold{background:#ead9ad;border-color:#d5bd83}#jarvisAdminPanel textarea{box-sizing:border-box;width:100%;min-height:64px;resize:vertical;border:1px solid #d8d0bf;border-radius:12px;padding:10px;font:14px system-ui;background:#fff}#jarvisAdminPanel .ja-status{white-space:pre-wrap;background:#f5f2e9;border-radius:12px;padding:11px;min-height:42px;line-height:1.45}#jarvisAdminPanel .ja-pending{background:#fff6dc;border:1px solid #e4cf91;border-radius:12px;padding:11px;margin:10px 0}#jarvisAdminPanel .ja-note{font-size:11px;color:#6b756d;margin-top:9px}@media(max-width:520px){#jarvisAdminFab{right:10px;bottom:calc(10px + env(safe-area-inset-bottom))}#jarvisAdminPanel{right:7px;bottom:calc(68px + env(safe-area-inset-bottom));width:calc(100vw - 14px)}}';
document.head.append(style);
const fab=document.createElement('button');fab.id='jarvisAdminFab';fab.type='button';fab.textContent='✦ JARVIS';fab.hidden=true;fab.setAttribute('aria-label','Open JARVIS voice assistant');document.body.append(fab);
const panel=document.createElement('section');panel.id='jarvisAdminPanel';panel.hidden=true;panel.setAttribute('aria-label','JARVIS Admin Assistant');
panel.innerHTML=[
'<div class="ja-head"><div><div class="ja-title">✦ JARVIS</div><div class="ja-sub">Admin assistant · Hindi / Hinglish</div></div><button type="button" id="jaClose" aria-label="Close">✕</button></div>',
'<div class="ja-status" id="jaStatus" role="status" aria-live="polite">Namaste. Aap kisi bhi Admin section se command de sakte hain.</div>',
'<div class="ja-controls"><button type="button" class="ja-primary" id="jaMic">🎙 Speak</button><button type="button" id="jaStop">Stop voice</button></div>',
'<label for="jaTranscript" style="display:block;font-weight:650;margin:8px 0 5px">Command / voice transcript</label><textarea id="jaTranscript" maxlength="1200" placeholder="Cashbook mein 1500 rupaye shakkar ka kharcha likho…"></textarea>',
'<div class="ja-controls"><button type="button" class="ja-primary" id="jaSend">Send command</button></div>',
'<div id="jaPending" class="ja-pending" hidden></div><div class="ja-controls" id="jaConfirmControls" hidden><button type="button" class="ja-gold" id="jaConfirm">Haan, confirm</button><button type="button" id="jaCancel">Cancel</button></div>',
'<div class="ja-note">Catalog create/update/archive, Festival save, Counter billing with automatic debtor linkage, Debtor ledger, Inventory purchase and supplier payment settlement, Feedback reply, Cashbook, live order/product/inventory/report/complaint lookups ek final confirmation ke baad execute aur database read-back se verify hote hain. Voice ke saath text command bhi available hai.</div>'
].join('');
document.body.append(panel);
const $=id=>panel.querySelector('#'+id),status=$('jaStatus'),input=$('jaTranscript'),send=$('jaSend'),mic=$('jaMic'),confirm=$('jaConfirm'),cancel=$('jaCancel'),pendingBox=$('jaPending'),confirmControls=$('jaConfirmControls');
function speak(t){if(!('speechSynthesis'in window))return;try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(String(t||''));u.lang='hi-IN';u.rate=1;u.pitch=.96;speechSynthesis.speak(u)}catch(_){}}
function say(t,voice=true){status.textContent=t;if(voice)speak(t)}
function setBusy(v){busy=v;send.disabled=v;mic.disabled=v;confirm.disabled=v;cancel.disabled=v}
function renderPending(){pendingBox.hidden=!pending;confirmControls.hidden=!pending;if(!pending)return;if(pending.kind==='feedback'){pendingBox.textContent='Final confirmation required\nCustomer: '+pending.customer+'\nFeedback: '+pending.message+'\nReply: '+pending.reply;return}if(['catalog','counter','debtor','purchase','supplierPayment','packing'].includes(pending.kind)){pendingBox.textContent='Final confirmation required\n'+pending.summary;return}pendingBox.textContent='Final confirmation required\n₹'+pending.amount.toLocaleString('en-IN',{maximumFractionDigits:2})+' · '+(pending.type==='expense'?'Expense / Kharcha':'Income / Jama')+'\n'+pending.description+'\nDate: '+pending.date}
function syncVisibility(){const d=document.getElementById('dashboard'),visible=!!d&&!d.classList.contains('hidden')&&!!session?.access_token;fab.hidden=!visible;if(!visible)panel.hidden=true}
const dash=document.getElementById('dashboard');if(dash)new MutationObserver(syncVisibility).observe(dash,{attributes:true,attributeFilter:['class']});
fab.addEventListener('click',()=>{panel.hidden=!panel.hidden;if(!panel.hidden)input.focus()});
$('jaClose').addEventListener('click',()=>panel.hidden=true);
$('jaStop').addEventListener('click',()=>{try{recognition?.stop()}catch(_){};if('speechSynthesis'in window)speechSynthesis.cancel();say('Voice stop kar di.',false)});
supabase.auth.onAuthStateChange((_e,s)=>{session=s||null;syncVisibility()});
const initial=await supabase.auth.getSession();session=initial.data?.session||null;syncVisibility();
function norm(s){return String(s||'').toLocaleLowerCase('hi-IN').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim()}
function isYes(s){const n=norm(s),w=new Set(n.split(' '));return ['haan','हाँ','हां','yes','confirm','bilkul','बिल्कुल'].some(x=>w.has(x))||['sahi hai','सही है','theek hai','ठीक है','kar do','कर दो','entry kar do','save kar do'].some(x=>n.includes(x))}
function isNo(s){const n=norm(s),w=new Set(n.split(' '));return ['nahi','नहीं','नही','no','cancel','रद्द'].some(x=>w.has(x))||['mat karo','मत करो','rehne do','रहने दो','galat hai','गलत है'].some(x=>n.includes(x))}
function amountIn(s){const m=norm(s).match(/\b\d+(?:[.,]\d+)?\b/);return m?Number(m[0].replace(',','.')):null}
function indiaDate(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}
async function freshSession(){const {data,error}=await supabase.auth.getSession();if(error)throw error;if(!data?.session?.access_token)throw new Error('Admin login session nahi mila. Dobara login karein.');session=data.session;return session}
async function interpret(t){const s=await freshSession(),r=await fetch(JARVIS_URL,{method:'POST',headers:{'Content-Type':'application/json','apikey':JARVIS_KEY,'Authorization':'Bearer '+s.access_token},body:JSON.stringify({action:'interpret',transcript:t.slice(0,1200),conversation_context:pending?'Cashbook confirmation pending':''})}),data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||'JARVIS AI request failed ('+r.status+')');return data}
async function ensureDay(date){let q=await supabase.from('store_cashbook_days').select('id,business_date,opening_cash,closing_cash').eq('business_date',date).maybeSingle();if(q.error)throw q.error;if(q.data)return q.data;const prev=await supabase.from('store_cashbook_days').select('business_date,closing_cash').lt('business_date',date).not('closing_cash','is',null).order('business_date',{ascending:false}).limit(1).maybeSingle();if(prev.error)throw prev.error;const made=await supabase.from('store_cashbook_days').insert({business_date:date,opening_cash:Number(prev.data?.closing_cash||0)}).select('id,business_date,opening_cash,closing_cash').single();if(!made.error&&made.data)return made.data;const retry=await supabase.from('store_cashbook_days').select('id,business_date,opening_cash,closing_cash').eq('business_date',date).maybeSingle();if(retry.error||!retry.data)throw made.error||retry.error||new Error('Cashbook day create verify nahi hua.');return retry.data}
async function saveEntry(){if(!pending||busy)return;const p=pending;setBusy(true);say('₹'+p.amount.toLocaleString('en-IN')+' '+p.description+' entry save aur verify kar raha hoon…');try{await freshSession();await ensureDay(p.date);const payload={id:p.id,business_date:p.date,entry_type:p.type,category:p.description,description:p.description,amount:p.amount};const inserted=await supabase.from('store_cashbook_entries').insert(payload).select('id').single();if(inserted.error){const recovered=await supabase.from('store_cashbook_entries').select('id,business_date,entry_type,category,description,amount,is_voided').eq('id',p.id).maybeSingle();if(recovered.error||!recovered.data)throw inserted.error}const verify=await supabase.from('store_cashbook_entries').select('id,business_date,entry_type,category,description,amount,is_voided').eq('id',p.id).single();if(verify.error)throw verify.error;const row=verify.data,ok=row.business_date===p.date&&row.entry_type===p.type&&row.category===p.description&&row.description===p.description&&Math.abs(Number(row.amount)-p.amount)<.005&&row.is_voided===false;if(!ok)throw new Error('Database read-back preview se match nahi hua. Success confirm nahi kiya.');pending=null;renderPending();document.querySelector('.tabs [data-tab="cashbook"]')?.click();say('Ji, ₹'+p.amount.toLocaleString('en-IN')+' '+p.description+' ki '+(p.type==='expense'?'expense':'income')+' entry Cashbook mein save aur database se verify ho gayi. Cashbook khol diya hai.')}catch(e){say('Entry save verify nahi hui: '+(e?.message||'Unknown error')+'. Dobara confirm karne se pehle Cashbook mein check karein.')}finally{setBusy(false)}}
async function prepareFeedbackReply(r){
 if(r.needs_clarification||Number(r.confidence)<.65){say(r.clarification||'Feedback ka target clear nahi hua. Customer ka naam ya mobile batayein.');return}
 const target=String(r.target||'').trim(),reply=String(r.reply_text||'').trim();
 if(!target||!reply){say('Kis customer ke feedback ka jawab dena hai aur kya reply likhna hai, dono clear nahi hue.');return}
 const {data,error}=await supabase.from('store_customer_feedback').select('id,customer_name,customer_mobile,message,feedback_type,rating,status,admin_reply').order('created_at',{ascending:false}).limit(100);
 if(error)throw error;
 const t=norm(target),digits=target.replace(/\D/g,'');
 const matches=(data||[]).filter(x=>{
  const name=norm(x.customer_name),mobile=String(x.customer_mobile||'').replace(/\D/g,''),message=norm(x.message);
  return (digits.length>=10&&mobile===digits)||(name&&(name===t||t.includes(name)||name.includes(t)))||(t.length>=5&&message.includes(t));
 });
 if(matches.length!==1){const names=matches.slice(0,4).map(x=>x.customer_name||'Customer').join(', ');say(matches.length?'Ek se zyada feedback match hue ('+names+'). Sahi customer ka naam ya mobile batayein.':'Is target se koi exact customer feedback nahi mila. Customer ka naam ya mobile batayein.');return}
 const row=matches[0];
 pending={kind:'feedback',id:row.id,customer:row.customer_name||'Customer',message:String(row.message||'').slice(0,240),reply:reply.slice(0,1000),oldReply:String(row.admin_reply||''),status:row.status||'new'};
 renderPending();
 say('Final confirmation: '+pending.customer+' ke feedback ka jawab “'+pending.reply+'” save karna hai? Haan confirm ya Nahi.');
}
async function saveFeedbackReply(){
 if(!pending||pending.kind!=='feedback'||busy)return;
 const p=pending;setBusy(true);say(p.customer+' ko reply save aur verify kar raha hoon…');
 try{
  await freshSession();
  const update=await supabase.from('store_customer_feedback').update({status:'reviewed',admin_reply:p.reply,updated_at:new Date().toISOString()}).eq('id',p.id).select('id').single();
  if(update.error){
   const recovered=await supabase.from('store_customer_feedback').select('id,admin_reply,status').eq('id',p.id).maybeSingle();
   if(recovered.error||!recovered.data||recovered.data.admin_reply!==p.reply||recovered.data.status!=='reviewed')throw update.error;
  }
  const verify=await supabase.from('store_customer_feedback').select('id,admin_reply,status').eq('id',p.id).single();
  if(verify.error||verify.data?.admin_reply!==p.reply||verify.data?.status!=='reviewed')throw verify.error||new Error('Feedback reply database read-back mismatch.');
  pending=null;renderPending();
  document.querySelector('.tabs [data-tab="feedback"]')?.click();
  document.getElementById('refreshFeedback')?.click();
  let note='Reply database mein save aur verify ho gaya.';
  if(p.reply&&p.reply!==p.oldReply){
   try{const {data,error}=await supabase.functions.invoke('yaseen-fcm',{body:{action:'feedback-reply',feedback_id:p.id}});if(error)throw error;note+=Number(data?.sent||0)>0?' Customer notification sent.':data?.skipped?' Customer push skipped.':' Customer push delivery confirm nahi hui.'}
   catch(e){note+=' Reply save hai, lekin customer notification send nahi ho saki.'}
  }
  say('Ji, '+p.customer+' ka reply “'+p.reply+'” '+note);
 }catch(e){say('Feedback reply save verify nahi hua: '+(e?.message||'Unknown error')+'. Koi success claim nahi kiya.')}
 finally{setBusy(false)}
}
async function prepareCatalogAction(r){
 if(r.needs_clarification||Number(r.confidence)<.65||!r.catalog_action){say(r.clarification||'Catalog action ki details clear nahi hui.');return}
 const a=r.catalog_action,kind=String(a.kind||''),fields=a.fields||{},target=String(a.target||'').trim();
 const slug=n=>String(n||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 const exact=(rows,n,keys)=>rows.filter(x=>keys.some(k=>String(x[k]||'').trim().toLowerCase()===String(n||'').trim().toLowerCase()));
 let plan={kind,fields,target};
 if(kind.startsWith('product_')){
  const {data,error}=await supabase.from('store_products').select('id,name_en,name_hi,slug,sku,price,stock_qty,unit,is_available,category_id').limit(1000);if(error)throw error;
  if(kind==='product_create'){
   const name=String(fields.name_en||'').trim(),price=Number(fields.price),stock=fields.stock_qty==null?0:Number(fields.stock_qty),catName=String(fields.category_name||'').trim();
   if(name.length<2||!Number.isFinite(price)||price<0||!Number.isFinite(stock)||stock<0)throw new Error('Product ke liye English name, valid price aur non-negative stock chahiye.');
   const key=slug(name);if(!key||data.some(x=>x.slug===key))throw new Error('Product slug invalid hai ya product pehle se hai.');
   let categoryId=null;if(catName){const cats=await supabase.from('store_categories').select('id,name_en,name_hi,slug').limit(1000);if(cats.error)throw cats.error;const match=exact(cats.data||[],catName,['name_en','name_hi','slug']);if(match.length!==1)throw new Error('Category exact match nahi hui.');categoryId=match[0].id}
   plan.body={name_en:name,name_hi:String(fields.name_hi||''),slug:key,price,stock_qty:stock,unit:String(fields.unit||'piece'),is_available:true,category_id:categoryId,description_hi:String(fields.description_hi||''),description_en:String(fields.description_en||''),brand:fields.brand||null,sku:fields.sku||null,purchase_cost:fields.purchase_cost==null?null:Number(fields.purchase_cost),expires_on:fields.expires_on||null,image_url:fields.image_url||null};
   plan.summary='Naya product '+name+' · ₹'+price+' · stock '+stock+' '+plan.body.unit+' add hoga.';
  }else{
   const matches=exact(data,target,['name_en','name_hi','sku']);if(matches.length!==1)throw new Error(matches.length?'Product ke multiple matches hain. Exact SKU batayein.':'Exact product nahi mila.');
   plan.id=matches[0].id;plan.summary=kind==='product_archive'?'Product '+matches[0].name_en+' customer store se hide hoga.':'Product '+matches[0].name_en+' ki details update hongi.';
   if(kind==='product_archive')plan.body={is_available:false};
   else{
    const allowed=['name_en','name_hi','price','stock_qty','unit','brand','sku','purchase_cost','description_hi','description_en','expires_on','image_url'];
    plan.body=Object.fromEntries(allowed.filter(k=>Object.hasOwn(fields,k)).map(k=>[k,fields[k]]));
    if(Object.hasOwn(fields,'category_name')){const cats=await supabase.from('store_categories').select('id,name_en,name_hi,slug').limit(1000);if(cats.error)throw cats.error;const match=exact(cats.data||[],fields.category_name,['name_en','name_hi','slug']);if(match.length!==1)throw new Error('Category exact match nahi hui.');plan.body.category_id=match[0].id}
    if(!Object.keys(plan.body).length)throw new Error('Update ke liye kam se kam ek field chahiye.');
   }
  }
 }else if(kind.startsWith('category_')){
  const {data,error}=await supabase.from('store_categories').select('id,name_en,name_hi,slug,parent_id,is_active').limit(1000);if(error)throw error;
  if(kind==='category_create'){
   const name=String(fields.name_en||'').trim(),key=slug(name),parent=String(fields.parent_name||'').trim();if(name.length<2||!key)throw new Error('Category ka English naam chahiye.');if(data.some(x=>x.slug===key))throw new Error('Category pehle se maujood hai.');
   let parentId=null;if(parent){const matches=exact(data,parent,['name_en','name_hi','slug']);if(matches.length!==1||matches[0].parent_id)throw new Error('Exact main category nahi mili.');parentId=matches[0].id}
   plan.body={name_en:name,name_hi:String(fields.name_hi||''),slug:key,parent_id:parentId,description_hi:String(fields.description_hi||''),description_en:String(fields.description_en||'')};plan.summary=(parent?'Subcategory '+name+' under '+parent:'Main category '+name)+' add hogi.';
  }else{
   const matches=exact(data,target,['name_en','name_hi','slug']);if(matches.length!==1)throw new Error(matches.length?'Multiple categories match hui.':'Exact category nahi mili.');plan.id=matches[0].id;
   if(kind==='category_archive')plan.body={is_active:false};else{plan.body={};for(const k of ['name_en','name_hi','description_hi','description_en'])if(Object.hasOwn(fields,k))plan.body[k]=fields[k];if(Object.hasOwn(fields,'parent_name')){const parent=String(fields.parent_name||'').trim();if(!parent)plan.body.parent_id=null;else{const matches=exact(data,parent,['name_en','name_hi','slug']);if(matches.length!==1||matches[0].parent_id||matches[0].id===plan.id)throw new Error('Parent main category exact match nahi hui.');plan.body.parent_id=matches[0].id}}if(!Object.keys(plan.body).length)throw new Error('Category update field missing.');if(plan.body.name_en){const key=slug(plan.body.name_en);if(!key||data.some(x=>x.id!==plan.id&&x.slug===key))throw new Error('New category name/slug unique nahi hai.');plan.body.slug=key}}
   plan.summary=kind==='category_archive'?'Category '+matches[0].name_en+' hide hogi.':'Category '+matches[0].name_en+' update hogi.';
  }
 }else if(kind.startsWith('banner_')){
  const {data,error}=await supabase.from('store_banners').select('id,title,image_url,placement,is_active,sort_order').limit(500);if(error)throw error;
  const placements=new Set(['home_hero','home_middle','category']);
  if(kind==='banner_create'){
   const title=String(fields.title||'').trim(),image=String(fields.image_url||'').trim(),placement=String(fields.placement||'home_hero');
   const mobileImage=String(fields.mobile_image_url||'').trim(),link=String(fields.link_url||'').trim();
   if(title.length<2||!/^https:\/\//i.test(image))throw new Error('Banner title aur existing public HTTPS image URL chahiye. Voice se image upload nahi hota.');
   if(mobileImage&&!/^https:\/\//i.test(mobileImage))throw new Error('Mobile banner image URL HTTPS hona chahiye.');
   if(link&&!/^https?:\/\//i.test(link))throw new Error('Banner link valid HTTP/HTTPS URL hona chahiye.');
   if(!placements.has(placement))throw new Error('Placement home_hero, home_middle ya category hona chahiye.');
   if(data.some(x=>String(x.title||'').trim().toLowerCase()===title.toLowerCase()))throw new Error('Same title ka banner pehle se hai; exact existing banner update karein.');
   const sort=Number(fields.sort_order??0);if(!Number.isInteger(sort))throw new Error('Banner sort order whole number hona chahiye.');
   plan.body={title,subtitle:String(fields.subtitle||''),image_url:image,mobile_image_url:fields.mobile_image_url||null,link_url:fields.link_url||null,placement,sort_order:sort,is_active:fields.is_active!==false};
   plan.summary='Naya banner '+title+' · '+placement+' · '+(plan.body.is_active?'Active':'Inactive')+' create hoga.';
  }else{
   const matches=exact(data,target,['title']);if(matches.length!==1)throw new Error(matches.length?'Multiple banners match hue.':'Exact banner title nahi mila.');
   plan.id=matches[0].id;
   if(kind==='banner_archive'){plan.body={is_active:false};plan.summary='Banner '+matches[0].title+' customer website se hide hoga.'}
   else{
    const allowed=['title','subtitle','image_url','mobile_image_url','link_url','placement','sort_order','is_active'];
    plan.body=Object.fromEntries(allowed.filter(k=>Object.hasOwn(fields,k)).map(k=>[k,fields[k]]));
    if(Object.hasOwn(plan.body,'image_url')&&!/^https:\/\//i.test(String(plan.body.image_url)))throw new Error('Banner image URL HTTPS hona chahiye.');
    if(Object.hasOwn(plan.body,'mobile_image_url')&&plan.body.mobile_image_url&&!/^https:\/\//i.test(String(plan.body.mobile_image_url)))throw new Error('Mobile banner image URL HTTPS hona chahiye.');
    if(Object.hasOwn(plan.body,'link_url')&&plan.body.link_url&&!/^https?:\/\//i.test(String(plan.body.link_url)))throw new Error('Banner link valid HTTP/HTTPS URL hona chahiye.');
    if(Object.hasOwn(plan.body,'title')&&data.some(x=>x.id!==plan.id&&String(x.title||'').trim().toLowerCase()===String(plan.body.title||'').trim().toLowerCase()))throw new Error('New banner title kisi existing banner se duplicate hai.');
    if(Object.hasOwn(plan.body,'placement')&&!placements.has(String(plan.body.placement)))throw new Error('Placement home_hero, home_middle ya category hona chahiye.');
    if(Object.hasOwn(plan.body,'sort_order')&&!Number.isInteger(Number(plan.body.sort_order)))throw new Error('Banner sort order whole number hona chahiye.');
    if(!Object.keys(plan.body).length)throw new Error('Banner update field missing.');
    plan.summary='Banner '+matches[0].title+' ki details update hongi.';
   }
  }
 }else if(kind==='offer_create'){
  const title=String(fields.title||'').trim(),description=String(fields.description||''),code=String(fields.code||'').trim().toUpperCase(),kindValue=String(fields.offer_kind||''),rewardName=String(fields.reward_product_name||'').trim(),minimum=Number(fields.minimum_order),rewardPrice=Number(fields.reward_price),starts=String(fields.starts_at||'').trim(),ends=String(fields.ends_at||'').trim();
  if(title.length<3||!rewardName||!['discounted_product','free_product'].includes(kindValue)||!Number.isFinite(minimum)||minimum<0||!Number.isFinite(rewardPrice)||rewardPrice<0||(kindValue==='free_product'&&rewardPrice!==0)||!Number.isInteger(minimum*100)||!Number.isInteger(rewardPrice*100))throw new Error('Offer title, exact reward product, offer kind, minimum cart aur valid 2-decimal reward price chahiye.');
  if(code&&!/^[A-Z0-9-]{3,20}$/.test(code))throw new Error('Offer code 3-20 characters A-Z, 0-9 ya hyphen hona chahiye.');
  const hasZone=x=>/Z$|[+-]\d{2}:\d{2}$/.test(x);
  if((starts&&!hasZone(starts))||(ends&&!hasZone(ends))||(starts&&!Number.isFinite(Date.parse(starts)))||(ends&&!Number.isFinite(Date.parse(ends)))||(starts&&ends&&Date.parse(ends)<=Date.parse(starts)))throw new Error('Offer dates valid ISO timestamp with timezone mein dein; end time start se baad ho.');
  const p=await supabase.from('store_products').select('id,name_en,name_hi,is_available').limit(1000);if(p.error)throw p.error;
  const matches=exact(p.data||[],rewardName,['name_en','name_hi']);if(matches.length!==1||!matches[0].is_available)throw new Error('Reward product exact match aur customer store par active hona chahiye.');
  if(code){const c=await supabase.from('store_offers').select('id').eq('code',code).maybeSingle();if(c.error)throw c.error;if(c.data)throw new Error('Offer code pehle se use ho raha hai. Unique code dein.')}
  plan.clientRequestId=crypto.randomUUID();plan.title=title;plan.description=description;plan.code=code;plan.startsAt=starts||null;plan.endsAt=ends||null;plan.minimum=minimum;plan.offerKind=kindValue;plan.rewardProductId=matches[0].id;plan.rewardProductName=matches[0].name_en||matches[0].name_hi;plan.rewardPrice=rewardPrice;plan.firstOrder=fields.is_first_order_only===true;
  plan.summary='Naya active offer '+title+' · Minimum cart ₹'+minimum.toFixed(2)+' · '+plan.rewardProductName+' · '+kindValue+' · Reward ₹'+rewardPrice.toFixed(2)+' create hoga; existing active offer deactivate hogi.';
 }else if(kind==='offer_toggle'){
  const {data,error}=await supabase.from('store_offers').select('id,title,is_active').limit(500);if(error)throw error;
  const matches=exact(data||[],target,['title']);if(matches.length!==1)throw new Error(matches.length?'Multiple offers match hui; exact title dein.':'Exact offer title nahi mila.');
  if(typeof fields.is_active!=='boolean')throw new Error('Offer ko activate ya deactivate karna hai, clear boliye.');
  plan.offerId=matches[0].id;plan.desired=fields.is_active;plan.summary='Offer '+matches[0].title+' ko '+(plan.desired?'ACTIVE':'INACTIVE')+' karna hai'+(plan.desired?' aur baaki active offers deactivate honge.':'.');
 }else if(kind==='festival_save'){
  const title=String(fields.title||'').trim(),start=String(a.start_date||''),end=String(a.end_date||''),names=Array.isArray(a.product_names)?a.product_names:[];
  if(!title||!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||start>end||!names.length)throw new Error('Festival title, valid dates aur exact products chahiye.');
  const {data:products,error}=await supabase.from('store_products').select('id,name_en,name_hi,sku').limit(1000);if(error)throw error;const ids=[];
  for(const n of names){const m=exact(products,n,['name_en','name_hi','sku']);if(m.length!==1)throw new Error('Festival product exact match nahi hua: '+n);ids.push(m[0].id)}
  let campaignId=null;if(target){const q=await supabase.from('store_festival_campaigns').select('id,title').eq('title',target);if(q.error)throw q.error;if(q.data?.length!==1)throw new Error('Existing festival title exact match nahi hua.');campaignId=q.data[0].id}
  plan.campaignId=campaignId;plan.title=title;plan.subtitle=String(fields.subtitle||'');plan.imageUrl=String(fields.image_url||'');plan.startDate=start;plan.endDate=end;plan.active=fields.is_active!==false;plan.sortOrder=Number(a.sort_order||0);plan.productIds=ids;plan.summary='Festival '+title+' · '+start+' se '+end+' · '+ids.length+' products save honge.';
 }else throw new Error('Ye catalog action supported nahi hai.');
 pending={kind:'catalog',plan,summary:plan.summary};renderPending();say('Final confirmation: '+plan.summary+' Haan confirm ya Nahi boliye.');
}
async function saveCatalogAction(){
 if(!pending||pending.kind!=='catalog'||busy)return;const p=pending.plan;setBusy(true);say('Catalog action save aur verify kar raha hoon…');
 try{
  await freshSession();let savedName='';
  if(p.kind==='product_create'||p.kind==='category_create'){
   const table=p.kind==='product_create'?'store_products':'store_categories';const {error}=await supabase.from(table).insert(p.body);if(error)throw error;
   const q=await supabase.from(table).select('id,name_en,name_hi,slug').eq('slug',p.body.slug).maybeSingle();if(q.error||!q.data)throw q.error||new Error('Inserted row read-back missing.');savedName=q.data.name_en||q.data.name_hi;
  }else if(['product_update','product_archive','category_update','category_archive'].includes(p.kind)){
   const table=p.kind.startsWith('product_')?'store_products':'store_categories';const {error}=await supabase.from(table).update(p.body).eq('id',p.id);if(error)throw error;
   const q=await supabase.from(table).select('*').eq('id',p.id).single();if(q.error)throw q.error;
   for(const [k,v] of Object.entries(p.body))if(String(q.data[k]??'')!==String(v??''))throw new Error('Database read-back mismatch: '+k);
   savedName=q.data.name_en||q.data.name_hi;
  }else if(p.kind==='banner_create'){
   const q=await supabase.from('store_banners').insert(p.body).select('id,title,image_url,placement,is_active').single();if(q.error)throw q.error;
   if(q.data.title!==p.body.title||q.data.image_url!==p.body.image_url||q.data.placement!==p.body.placement||q.data.is_active!==p.body.is_active)throw new Error('Banner create read-back mismatch.');savedName=q.data.title;
  }else if(['banner_update','banner_archive'].includes(p.kind)){
   const {error}=await supabase.from('store_banners').update(p.body).eq('id',p.id);if(error)throw error;
   const q=await supabase.from('store_banners').select('*').eq('id',p.id).single();if(q.error)throw q.error;
   for(const [k,v] of Object.entries(p.body))if(String(q.data[k]??'')!==String(v??''))throw new Error('Banner read-back mismatch: '+k);
   savedName=q.data.title;
  }else if(p.kind==='offer_toggle'){
   const {data,error}=await supabase.rpc('admin_set_active_offer',{p_offer_id:p.offerId,p_is_active:p.desired});if(error)throw error;
   if(!data?.ok||data.is_active!==p.desired)throw new Error('Offer status RPC response mismatch.');
   const q=await supabase.from('store_offers').select('id,title,is_active').eq('id',p.offerId).single();if(q.error)throw q.error;if(q.data.is_active!==p.desired)throw new Error('Offer status read-back mismatch.');
   if(p.desired){const active=await supabase.from('store_offers').select('id').eq('is_active',true).limit(3);if(active.error)throw active.error;if((active.data||[]).length!==1||(active.data||[])[0].id!==p.offerId)throw new Error('Single-active-offer rule verification failed.')}
   savedName=q.data.title;
  }else if(p.kind==='offer_create'){
   const {data,error}=await supabase.rpc('admin_create_replace_active_offer',{p_client_request_id:p.clientRequestId,p_title:p.title,p_description:p.description||null,p_code:p.code||null,p_starts_at:p.startsAt,p_ends_at:p.endsAt,p_minimum_order:p.minimum,p_offer_kind:p.offerKind,p_reward_product_id:p.rewardProductId,p_reward_price:p.rewardPrice,p_is_first_order_only:p.firstOrder});if(error)throw error;
   const id=data?.offer_id;if(!id)throw new Error('Offer RPC returned no offer ID.');
   const q=await supabase.from('store_offers').select('id,title,is_active,minimum_order,offer_kind,reward_product_id,reward_price').eq('id',id).single();if(q.error)throw q.error;
   if(q.data.title!==p.title||!q.data.is_active||Number(q.data.minimum_order)!==p.minimum||q.data.offer_kind!==p.offerKind||q.data.reward_product_id!==p.rewardProductId||Number(q.data.reward_price)!==p.rewardPrice)throw new Error('Offer exact read-back mismatch.');
   const active=await supabase.from('store_offers').select('id').eq('is_active',true).limit(3);if(active.error)throw active.error;if((active.data||[]).length!==1||(active.data||[])[0].id!==id)throw new Error('Single-active-offer rule verification failed.');
   savedName=q.data.title;
  }else if(p.kind==='festival_save'){
   const {data,error}=await supabase.rpc('admin_save_store_festival_campaign',{p_campaign_id:p.campaignId,p_title:p.title,p_subtitle:p.subtitle||null,p_image_url:p.imageUrl||null,p_start_date:p.startDate,p_end_date:p.endDate,p_is_active:p.active,p_sort_order:p.sortOrder,p_product_ids:p.productIds});if(error)throw error;
   const id=data?.campaign_id||p.campaignId;if(!id)throw new Error('Festival RPC returned no campaign ID.');const q=await supabase.from('store_festival_campaigns').select('id,title').eq('id',id).single();if(q.error||q.data?.title!==p.title)throw q.error||new Error('Festival read-back mismatch.');savedName=q.data.title;
  }
  pending=null;renderPending();document.querySelector('.tabs [data-tab="'+(p.kind.startsWith('product_')?'products':p.kind.startsWith('category_')?'categories':p.kind.startsWith('banner_')?'banners':p.kind==='offer_create'?'offers':'festival')+'"]')?.click();say('Ji, '+savedName+' ka catalog action save aur database se verify ho gaya.');
 }catch(e){say('Catalog action save verify nahi hua: '+(e?.message||'Unknown error')+'. Success confirm nahi kiya.')}finally{setBusy(false)}
}
async function prepareCounterSale(r){
 if(r.needs_clarification||Number(r.confidence)<.65||!r.counter_sale){say(r.clarification||'Counter bill ki details clear nahi hui.');return}
 const a=r.counter_sale,method=String(a.payment_method||''),status=String(a.payment_status||''),customer=String(a.customer_name||'').trim(),mobile=String(a.customer_mobile||'').trim();
 if(!['cash','upi','card','credit'].includes(method)||!['paid','pending'].includes(status)||!Array.isArray(a.items)||!a.items.length){say('Bill items aur payment method/status clear karein.');return}
 if(status==='pending'&&(customer.length<2||mobile.replace(/\D/g,'').length<10||mobile.replace(/\D/g,'').length>15)){say('Udhaar bill ke liye customer ka naam aur 10-15 digit mobile zaroori hai.');return}
 const q=await supabase.from('store_products').select('id,name_en,name_hi,sku,price,stock_qty,unit,is_available').limit(1000);if(q.error)throw q.error;
 const productIds=(q.data||[]).map(x=>x.id);
 const [pricingQuery,optionsQuery]=await Promise.all([
  productIds.length?supabase.from('store_product_pricing').select('product_id,pricing_mode,single_unit_price,bundle_quantity,bundle_price,custom_weight_enabled').in('product_id',productIds):Promise.resolve({data:[],error:null}),
  productIds.length?supabase.from('store_product_price_options').select('product_id,option_kind,label,price,is_active').eq('is_active',true).in('product_id',productIds):Promise.resolve({data:[],error:null})
 ]);
 if(pricingQuery.error)throw pricingQuery.error;if(optionsQuery.error)throw optionsQuery.error;
 const items=[];let total=0;
 for(const item of a.items){
  const name=String(item.product_name||'').trim(),qty=Number(item.quantity);
  if(!name||!Number.isFinite(qty)||qty<=0)throw new Error('Har bill item ka exact naam aur positive quantity chahiye.');
  const matches=(q.data||[]).filter(x=>[x.name_en,x.name_hi,x.sku].some(v=>String(v||'').trim().toLowerCase()===name.toLowerCase()));
  if(matches.length!==1)throw new Error(matches.length?'Product '+name+' multiple match hua.':'Product '+name+' exact match nahi hua.');
  const p=matches[0],price=Number(p.price),stock=Number(p.stock_qty),unit=String(p.unit||'piece');
  if(!p.is_available)throw new Error(name+' available nahi hai.');
  if(!Number.isFinite(price)||price<0||qty>stock)throw new Error(name+' ka current price/stock valid nahi hai.');
  const pr=(pricingQuery.data||[]).find(x=>x.product_id===p.id),weightOptions=(optionsQuery.data||[]).filter(x=>x.product_id===p.id&&x.option_kind==='weight');
  if(pr?.custom_weight_enabled||weightOptions.length)throw new Error(name+' ke pack/weight options configured hain. Exact pack select karne ke liye Counter screen use karein; JARVIS ne guessed rate se bill nahi banaya.');
  const single=pr?.pricing_mode==='quantity'?Number(pr.single_unit_price??p.price):price;
  const bundleQty=pr?.pricing_mode==='quantity'?Number(pr.bundle_quantity||0):0,bundlePrice=Number(pr?.bundle_price??0),whole=Math.trunc(qty);
  const lineTotal=pr?.pricing_mode==='quantity'&&Number.isInteger(qty)&&bundleQty>1&&bundlePrice>=0?Math.floor(whole/bundleQty)*bundlePrice+(whole%bundleQty)*single:qty*single;
  const effectivePrice=lineTotal/qty;
  items.push({product_id:p.id,product_name:p.name_en||p.name_hi,unit,quantity:qty,unit_price:effectivePrice,is_custom:false});total+=lineTotal;
 }
 if(method==='credit'&&status!=='pending')throw new Error('Credit payment status pending hona chahiye.');
 const plan={clientBillId:crypto.randomUUID(),customer,mobile,method,status,notes:String(a.notes||'JARVIS counter bill'),items,total};pending={kind:'counter',plan,summary:items.map(x=>x.product_name+' × '+x.quantity+' '+x.unit).join(', ')+' · Total ₹'+total.toFixed(2)+' · '+customer+' · '+method+'/'+status};renderPending();say('Final confirmation: '+pending.summary+'. Haan confirm ya Nahi boliye.');
}
async function saveCounterSale(){
 if(!pending||pending.kind!=='counter'||busy)return;const p=pending;setBusy(true);say('Counter bill save aur verify kar raha hoon…');
 try{await freshSession();const {data,error}=await supabase.rpc('create_counter_sale_with_balance',{p_client_bill_id:p.clientBillId,p_customer_name:p.customer,p_customer_mobile:p.mobile,p_payment_method:p.method,p_payment_status:p.status,p_notes:p.notes,p_items:p.items,p_previous_balance:0});if(error)throw error;const id=data?.id;if(!id)throw new Error('Counter RPC returned no sale ID.');const q=await supabase.from('store_counter_sales').select('id,counter_number,total,subtotal,payment_method,payment_status').eq('id',id).single();if(q.error||Number(q.data?.total)!==Number(p.total)||q.data?.payment_method!==p.method||q.data?.payment_status!==p.status)throw q.error||new Error('Counter bill read-back mismatch.');if(p.status==='pending'){const d=await supabase.from('store_debtor_ledger').select('id,counter_sale_id,customer_mobile,entry_type,amount').eq('counter_sale_id',id).single();if(d.error)throw d.error;if(d.data.customer_mobile!==p.mobile.replace(/\D/g,'')||d.data.entry_type!=='debit'||Math.abs(Number(d.data.amount)-Number(q.data.subtotal))>.009)throw new Error('Counter debtor ledger link mismatch.')}pending=null;renderPending();document.querySelector('.tabs [data-tab="counter"]')?.click();say('Ji, Counter Bill #'+q.data.counter_number+' ₹'+Number(q.data.total).toFixed(2)+' save aur verify ho gaya. Stock database RPC se deduct hua.');}
 catch(e){say('Counter bill save verify nahi hua: '+(e?.message||'Unknown error')+'. Preview pending rahega; same bill ID se retry safe hai.')}finally{setBusy(false)}
}

async function prepareDebtorEntry(r){
 const a=r.debtor_entry||{},name=String(a.customer_name||'').trim(),mobile=String(a.customer_mobile||'').replace(/\D/g,''),type=String(a.entry_type||''),amount=Number(a.amount),description=String(a.description||'').trim();
 if(r.needs_clarification||Number(r.confidence)<.65||name.length<2||mobile.length<10||mobile.length>15||!['debit','payment'].includes(type)||!Number.isFinite(amount)||amount<=0||!description){say(r.clarification||'Customer ka exact naam, 10-15 digit mobile, udhaar/payment aur amount clear karein. Koi ledger entry save nahi hui.');return}
 pending={kind:'debtor',clientRequestId:crypto.randomUUID(),name,mobile,type,amount:Math.round(amount*100)/100,description,summary:'Customer '+name+' • '+mobile+' • '+(type==='debit'?'naya udhaar':'jama payment')+' ₹'+(Math.round(amount*100)/100).toFixed(2)+' • '+description};
 renderPending();say('Debtor ledger preview: '+name+' • '+mobile+' • '+(type==='debit'?'naya udhaar':'jama payment')+' ₹'+pending.amount.toFixed(2)+' • '+description+'. Ek baar haan confirm boliye.');
}
async function saveDebtorEntry(){
 if(!pending||pending.kind!=='debtor'||busy)return;const p=pending;setBusy(true);say('Debtor ledger entry save aur verify kar raha hoon…');
 try{
  await freshSession();
  const {data,error}=await supabase.rpc('admin_add_debtor_ledger_entry',{p_client_request_id:p.clientRequestId,p_customer_name:p.name,p_customer_mobile:p.mobile,p_entry_type:p.type,p_amount:p.amount,p_description:p.description});
  if(error)throw error;if(!data?.id)throw new Error('Debtor RPC returned no entry ID.');
  const q=await supabase.from('store_debtor_ledger').select('id,customer_name,customer_mobile,entry_type,amount,balance_after,cashbook_entry_id').eq('id',data.id).single();
  if(q.error)throw q.error;const row=q.data;
  if(row.customer_mobile!==p.mobile||row.entry_type!==p.type||Math.abs(Number(row.amount)-p.amount)>.009||Math.abs(Number(row.balance_after)-Number(data.balance_after))>.009)throw new Error('Debtor ledger read-back mismatch.');
  if(p.type==='payment'){
   if(!row.cashbook_entry_id)throw new Error('Debtor payment cashbook link missing.');
   const cb=await supabase.from('store_cashbook_entries').select('id,entry_type,category,amount,is_voided').eq('id',row.cashbook_entry_id).single();
   if(cb.error)throw cb.error;if(cb.data.entry_type!=='income'||cb.data.category!=='Debtor collection'||cb.data.is_voided||Math.abs(Number(cb.data.amount)-p.amount)>.009)throw new Error('Debtor collection cashbook mismatch.');
  }
  pending=null;renderPending();say('Ji, '+row.customer_name+' ki '+(p.type==='debit'?'udhaar':'payment')+' ₹'+p.amount.toFixed(2)+' save aur verify ho gayi. Current bakaya ₹'+Number(row.balance_after).toFixed(2)+' hai.');
 }catch(e){say('Debtor entry verify nahi hui: '+(e?.message||'Unknown error')+'. Same request ID se safe retry karein.')}finally{setBusy(false)}
}
async function lookupDebtorBalance(r){
 const target=String(r.debtor_balance?.target||'').trim();if(r.needs_clarification||!target){say(r.clarification||'Customer ka exact naam ya mobile batayein.');return}
 try{
  await freshSession();const digits=target.replace(/\D/g,'');
  const {data,error}=await supabase.rpc('admin_get_debtor_balances',{p_customer_mobile:digits.length>=10&&digits.length<=15?digits:null});
  if(error)throw error;let rows=Array.isArray(data)?data:[];
  if(!(digits.length>=10&&digits.length<=15))rows=rows.filter(x=>String(x.customer_name||'').trim().toLowerCase()===target.toLowerCase());
  if(!(digits.length>=10&&digits.length<=15)&&rows.length!==1){say(rows.length?'Is naam se multiple customers mile. Exact mobile number batayein.':target+' ka outstanding debtor record nahi mila.');return}
  if(digits.length>=10&&digits.length<=15)rows.sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
  const row=rows[0];if(!row){say(target+' ka outstanding debtor record nahi mila.');return}say(row.customer_name+' ka current bakaya ₹'+Number(row.balance??row.balance_after??0).toFixed(2)+' hai.');
 }catch(e){say('Debtor balance load nahi hua: '+(e?.message||'Unknown error'))}
}
async function prepareInventoryPurchase(r){
 const a=r.inventory_purchase||{},supplier=String(a.supplier_name||'').trim(),method=String(a.payment_method||''),paid=Number(a.paid_amount),raw=Array.isArray(a.items)?a.items:[];
 if(r.needs_clarification||Number(r.confidence)<.65||supplier.length<2||!['cash','upi','bank','credit'].includes(method)||!raw.length||!Number.isFinite(paid)||paid<0||(method==='credit'&&paid!==0)){say(r.clarification||'Supplier, products, quantities, per-unit cost, payment method aur paid amount clear karein.');return}
 const {data:products,error}=await supabase.from('store_products').select('id,name_en,name_hi,sku,unit,stock_qty,purchase_cost').limit(1000);if(error)throw error;
 const items=[];let total=0;
 for(const x of raw){
  const name=String(x.product_name||'').trim(),quantity=Number(x.quantity),unitCost=Number(x.unit_cost);
  if(!name||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(unitCost)||unitCost<0)throw new Error('Har purchase item ka exact product, positive quantity aur valid unit cost chahiye.');
  const matches=(products||[]).filter(p=>[p.name_en,p.name_hi,p.sku].some(v=>String(v||'').trim().toLowerCase()===name.toLowerCase()));
  if(matches.length!==1)throw new Error(matches.length?'Product '+name+' multiple match hua.':'Product '+name+' exact match nahi hua.');
  const p=matches[0];if(items.some(v=>v.product_id===p.id))throw new Error('Same product ko purchase list mein do baar na boliye; quantity combine karke boliye.');items.push({product_id:p.id,product_name:p.name_en||p.name_hi,unit:p.unit||'piece',quantity,unit_cost:unitCost,stock_before:Number(p.stock_qty||0)});total+=Math.round(quantity*unitCost*100)/100;
 }
 total=Math.round(total*100)/100;if(total<=0||paid>total+.009)throw new Error('Paid amount purchase total se zyada nahi ho sakta. Total ₹'+total.toFixed(2)+'.');
 const date=String(a.purchase_date||'').trim()||indiaDate();if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error('Purchase date YYYY-MM-DD format mein honi chahiye.');
 pending={kind:'purchase',clientRequestId:crypto.randomUUID(),supplier,invoice:String(a.invoice_number||''),date,method,paid,notes:String(a.notes||''),items,total};
 pending.summary='Supplier '+supplier+' • '+items.map(x=>x.product_name+' × '+x.quantity+' @ ₹'+x.unit_cost).join(', ')+' • Total ₹'+total.toFixed(2)+' • Paid ₹'+paid.toFixed(2)+' • '+method.toUpperCase()+'. Stock badhega; paid amount Cashbook expense mein jayega.';
 renderPending();say('Purchase preview: '+pending.summary+' Ek baar haan confirm boliye.');
}
async function saveInventoryPurchase(){
 if(!pending||pending.kind!=='purchase'||busy)return;const p=pending;setBusy(true);say('Inventory purchase save aur stock verify kar raha hoon…');
 try{
  await freshSession();
  const {data,error}=await supabase.rpc('admin_record_inventory_purchase',{p_client_request_id:p.clientRequestId,p_supplier_name:p.supplier,p_invoice_number:p.invoice||null,p_purchase_date:p.date,p_payment_method:p.method,p_paid_amount:p.paid,p_notes:p.notes||null,p_items:p.items.map(({product_id,quantity,unit_cost})=>({product_id,quantity,unit_cost}))});
  if(error)throw error;if(!data?.id)throw new Error('Purchase RPC returned no ID.');
  const q=await supabase.from('store_inventory_purchases').select('id,supplier_name,total_amount,paid_amount,pending_amount,payment_method').eq('id',data.id).single();
  if(q.error)throw q.error;const row=q.data;
  if(row.supplier_name!==p.supplier||Math.abs(Number(row.total_amount)-p.total)>.02||Math.abs(Number(row.paid_amount)-p.paid)>.02||row.payment_method!==p.method)throw new Error('Purchase header read-back mismatch.');
  const iq=await supabase.from('store_inventory_purchase_items').select('product_id,quantity,unit_cost').eq('purchase_id',data.id);if(iq.error)throw iq.error;
  if(iq.data.length!==p.items.length)throw new Error('Purchase item count mismatch.');
  for(const expected of p.items){
   const line=iq.data.find(x=>x.product_id===expected.product_id);if(!line||Math.abs(Number(line.quantity)-expected.quantity)>.0001||Math.abs(Number(line.unit_cost)-expected.unit_cost)>.009)throw new Error('Purchase item read-back mismatch.');
   const stock=await supabase.from('store_products').select('stock_qty,purchase_cost').eq('id',expected.product_id).single();if(stock.error)throw stock.error;
   if(Math.abs(Number(stock.data.stock_qty)-(expected.stock_before+expected.quantity))>.0001||Math.abs(Number(stock.data.purchase_cost)-expected.unit_cost)>.009)throw new Error('Stock/cost update read-back mismatch.');
  }
  pending=null;renderPending();document.querySelector('.tabs [data-tab="inventory"]')?.click();
  say('Ji, '+row.supplier_name+' ka purchase ₹'+Number(row.total_amount).toFixed(2)+' save ho gaya. Paid ₹'+Number(row.paid_amount).toFixed(2)+', pending ₹'+Number(row.pending_amount).toFixed(2)+'. Stock aur cashbook verify ho gaye.');
 }catch(e){say('Inventory purchase verify nahi hua: '+(e?.message||'Unknown error')+'. Same request ID se safe retry karein.')}finally{setBusy(false)}
}
async function prepareSupplierPayment(r){
 const a=r.supplier_payment||{},supplier=String(a.supplier_name||'').trim(),invoice=String(a.invoice_number||'').trim(),amount=Number(a.amount),method=String(a.payment_method||''),notes=String(a.notes||'');
 if(r.needs_clarification||Number(r.confidence)<.65||supplier.length<2||!Number.isFinite(amount)||amount<=0||!['cash','upi','bank'].includes(method)){say(r.clarification||'Supplier ka exact naam, positive payment amount aur cash/UPI/bank method clear karein.');return}
 await freshSession();
 const q=await supabase.from('store_inventory_purchases').select('id,supplier_name,invoice_number,total_amount,paid_amount,pending_amount,purchase_date').gt('pending_amount',0).order('purchase_date',{ascending:false}).limit(1000);
 if(q.error)throw q.error;
 const matches=(q.data||[]).filter(x=>String(x.supplier_name||'').trim().toLowerCase()===supplier.toLowerCase()&&(!invoice||String(x.invoice_number||'').trim().toLowerCase()===invoice.toLowerCase()));
 if(!matches.length){say('Is supplier/invoice ka outstanding purchase nahi mila. Koi payment save nahi hui.');return}
 if(matches.length!==1){say('Is supplier ke '+matches.length+' outstanding purchase records mile. Exact invoice number batayein.');return}
 const row=matches[0],pendingAmount=Number(row.pending_amount||0),paidBefore=Number(row.paid_amount||0);
 if(amount>pendingAmount+.009){say('Supplier ka pending ₹'+pendingAmount.toFixed(2)+' hai; payment isse zyada nahi ho sakti.');return}
 pending={kind:'supplierPayment',clientRequestId:crypto.randomUUID(),purchaseId:row.id,supplier:row.supplier_name,invoice:row.invoice_number||'',amount:Math.round(amount*100)/100,method,notes,paidBefore,pendingBefore:pendingAmount,summary:'Supplier '+row.supplier_name+' • Invoice '+(row.invoice_number||'not set')+' • Payment ₹'+amount.toFixed(2)+' • '+method.toUpperCase()+' • Naya pending ₹'+(pendingAmount-amount).toFixed(2)+'. Cashbook expense bhi banega.'};
 renderPending();say('Supplier payment preview: '+pending.summary+' Ek baar haan confirm boliye.');
}
async function saveSupplierPayment(){
 if(!pending||pending.kind!=='supplierPayment'||busy)return;const p=pending;setBusy(true);say('Supplier payment save aur verify kar raha hoon…');
 try{
  await freshSession();
  const {data,error}=await supabase.rpc('admin_settle_supplier_purchase',{p_client_request_id:p.clientRequestId,p_purchase_id:p.purchaseId,p_amount:p.amount,p_payment_method:p.method,p_notes:p.notes||null});
  if(error)throw error;if(!data?.payment_id||data.purchase_id!==p.purchaseId)throw new Error('Supplier settlement RPC returned invalid IDs.');
  const q=await supabase.from('store_inventory_purchases').select('id,supplier_name,paid_amount,pending_amount').eq('id',p.purchaseId).single();
  if(q.error)throw q.error;
  if(Math.abs(Number(q.data.paid_amount)-p.paidBefore-p.amount)>.009||Math.abs(Number(q.data.pending_amount)-(p.pendingBefore-p.amount))>.009)throw new Error('Supplier outstanding balance read-back mismatch.');
  const tx=await supabase.from('store_supplier_payment_transactions').select('id,purchase_id,amount,payment_method,cashbook_entry_id').eq('id',data.payment_id).single();
  if(tx.error)throw tx.error;
  if(tx.data.purchase_id!==p.purchaseId||Math.abs(Number(tx.data.amount)-p.amount)>.009||tx.data.payment_method!==p.method||!tx.data.cashbook_entry_id)throw new Error('Supplier payment transaction mismatch.');
  const cb=await supabase.from('store_cashbook_entries').select('id,entry_type,category,amount').eq('id',tx.data.cashbook_entry_id).single();
  if(cb.error)throw cb.error;
  if(cb.data.entry_type!=='expense'||cb.data.category!=='Supplier payment'||Math.abs(Number(cb.data.amount)-p.amount)>.009)throw new Error('Supplier payment Cashbook read-back mismatch.');
  pending=null;renderPending();document.querySelector('.tabs [data-tab="inventory"]')?.click();
  say('Ji, '+q.data.supplier_name+' ko ₹'+p.amount.toFixed(2)+' payment save aur verify ho gayi. Ab pending ₹'+Number(q.data.pending_amount).toFixed(2)+' hai. Cashbook bhi verify ho gaya.');
 }catch(e){say('Supplier payment verify nahi hui: '+(e?.message||'Unknown error')+'. Same request ID se safe retry karein.')}finally{setBusy(false)}
}
async function preparePackingVerification(r){
 const a=r.packing_verify||{},type=String(a.target_type||''),number=Number(a.target_number),bags=Number(a.bag_count),note=String(a.note||'').trim();
 if(r.needs_clarification||Number(r.confidence)<.65||!['order','counter_sale'].includes(type)||!Number.isInteger(number)||number<=0||!Number.isInteger(bags)||bags<0||bags>1000||a.all_items_packed!==true){say(r.clarification||'Exact order/counter bill number, bag count aur saare items packed hone ki confirmation clear karein.');return}
 await freshSession();
 let header,items;
 if(type==='order'){
  const q=await supabase.from('store_orders').select('id,order_number,customer_name,order_type,order_status,packing_verified_at').eq('order_number',number).maybeSingle();if(q.error)throw q.error;header=q.data;
  if(!header){say('Order #'+number+' nahi mila. Koi packing update nahi hua.');return}
  if(['completed','cancelled'].includes(String(header.order_status||'').toLowerCase())){say('Order #'+number+' already '+header.order_status+' hai. Packing edit nahi ki.');return}
  const it=await supabase.from('store_order_items').select('id,product_name,unit,quantity').eq('order_id',header.id).order('id');if(it.error)throw it.error;items=it.data||[];
 }else{
  const q=await supabase.from('store_counter_sales').select('id,counter_number,customer_name,packing_verified_at').eq('counter_number',number).maybeSingle();if(q.error)throw q.error;header=q.data;
  if(!header){say('Counter Bill #'+number+' nahi mila. Koi packing update nahi hua.');return}
  const it=await supabase.from('store_counter_sale_items').select('id,product_name,unit,quantity').eq('sale_id',header.id).order('id');if(it.error)throw it.error;items=it.data||[];
 }
 if(!items.length){say('Is bill ke items load nahi hue. Koi packing status update nahi hua.');return}
 if(header.packing_verified_at){say((type==='order'?'Order #':'Counter Bill #')+number+' ki packing pehle hi verified hai. Koi duplicate update nahi kiya.');return}
 const label=type==='order'?'Order #':'Counter Bill #';
 const itemSummary=items.slice(0,8).map(x=>(x.product_name||'Item')+' × '+Number(x.quantity||0)+' '+(x.unit||'')).join(', ');
 pending={kind:'packing',targetType:type,targetId:header.id,number,bagCount:bags,note,items:items.map(x=>({id:x.id,name:x.product_name,quantity:Number(x.quantity),unit:x.unit})),summary:label+number+' · '+(header.customer_name||'Customer')+' · '+items.length+' items · '+bags+' bags · '+itemSummary+(items.length>8?' …':'')};
 renderPending();say('Packing verification preview: '+pending.summary+'. Main saare listed items ko packed mark karunga. Ek baar haan confirm boliye.');
}
async function savePackingVerification(){
 if(!pending||pending.kind!=='packing'||busy)return;const p=pending;setBusy(true);say('Packing checklist save aur verify kar raha hoon…');
 try{
  await freshSession();let items,table,numberField,numberValue,rpc,args;
  if(p.targetType==='order'){
   const h=await supabase.from('store_orders').select('id,order_number,order_status,packing_verified_at').eq('id',p.targetId).single();if(h.error)throw h.error;
   if(Number(h.data.order_number)!==p.number||['completed','cancelled'].includes(String(h.data.order_status||'').toLowerCase()))throw new Error('Order target/status changed. Refresh Orders and retry.');
   if(h.data.packing_verified_at)throw new Error('Packing already verified; duplicate update not needed.');
   const q=await supabase.from('store_order_items').select('id,product_name,unit,quantity').eq('order_id',p.targetId).order('id');if(q.error)throw q.error;items=q.data||[];
   table='store_orders';numberField='order_number';numberValue=p.number;rpc='admin_update_order_packing';args={p_order_id:p.targetId,p_checklist:items.map(x=>({item_id:x.id,packed_quantity:Number(x.quantity)})),p_bag_count:p.bagCount,p_note:p.note||null};
  }else{
   const h=await supabase.from('store_counter_sales').select('id,counter_number,packing_verified_at').eq('id',p.targetId).single();if(h.error)throw h.error;
   if(Number(h.data.counter_number)!==p.number)throw new Error('Counter bill target changed. Refresh Counter and retry.');
   if(h.data.packing_verified_at)throw new Error('Packing already verified; duplicate update not needed.');
   const q=await supabase.from('store_counter_sale_items').select('id,product_name,unit,quantity').eq('sale_id',p.targetId).order('id');if(q.error)throw q.error;items=q.data||[];
   table='store_counter_sales';numberField='counter_number';numberValue=p.number;rpc='admin_update_counter_sale_packing';args={p_sale_id:p.targetId,p_checklist:items.map(x=>({item_id:x.id,packed_quantity:Number(x.quantity)})),p_bag_count:p.bagCount,p_note:p.note||null};
  }
  if(!items.length||items.length!==p.items.length||items.some((x,i)=>x.id!==p.items[i].id||Number(x.quantity)!==p.items[i].quantity))throw new Error('Bill items changed after preview. Nothing was marked packed; prepare a fresh preview.');
  const {data,error}=await supabase.rpc(rpc,args);if(error)throw error;
  if(data?.packing_complete!==true||Number(data.total_items)!==items.length||Number(data.verified_items)!==items.length)throw new Error('Packing RPC did not confirm every item.');
  const q=await supabase.from(table).select('id,'+numberField+',packing_verified_at,packing_bag_count,packing_note,packing_checklist').eq('id',p.targetId).single();if(q.error)throw q.error;
  if(Number(q.data[numberField])!==numberValue||!q.data.packing_verified_at||Number(q.data.packing_bag_count)!==p.bagCount||String(q.data.packing_note||'')!==p.note||!Array.isArray(q.data.packing_checklist)||q.data.packing_checklist.length!==items.length||q.data.packing_checklist.some(x=>Number(x.packed_quantity)!==Number(x.ordered_quantity)))throw new Error('Exact packing read-back mismatch.');
  pending=null;renderPending();document.querySelector('.tabs [data-tab="'+(p.targetType==='order'?'orders':'counter')+'"]')?.click();say((p.targetType==='order'?'Order #':'Counter Bill #')+p.number+' ki packing '+items.length+' items aur '+p.bagCount+' bags ke saath save aur verify ho gayi.');
 }catch(e){say('Packing verify nahi hui: '+(e?.message||'Unknown error')+'. Koi successful confirmation nahi de raha; bill ka packing status check karein.')}finally{setBusy(false)}
}
async function prepareOrderAction(r){
 const a=r.order_action||{},number=Number(a.order_number),action=String(a.action||''),reason=String(a.reason||'').trim();
 if(r.needs_clarification||Number(r.confidence)<.65||!Number.isInteger(number)||number<=0||!['accept','prepare','dispatch','complete','cancel'].includes(action)){say(r.clarification||'Exact order number aur action (accept/prepare/dispatch/complete/cancel) clear karein.');return}
 await freshSession();
 const q=await supabase.from('store_orders').select('id,order_number,customer_name,order_type,order_status,packing_verified_at').eq('order_number',number).maybeSingle();if(q.error)throw q.error;
 const row=q.data;if(!row){say('Order #'+number+' nahi mila. Koi change nahi hua.');return}
 const from=row.order_status;let to='';
 if(action==='accept'&&from==='new')to='accepted';
 else if(action==='prepare'&&from==='accepted')to='processing';
 else if(action==='dispatch'&&from==='processing'&&row.order_type==='home_delivery'&&row.packing_verified_at)to='out_for_delivery';
 else if(action==='complete'&&row.packing_verified_at&&((row.order_type==='pickup'&&from==='processing')||(row.order_type==='home_delivery'&&from==='out_for_delivery')))to='completed';
 else if(action==='cancel'&&['new','accepted','processing'].includes(from))to='cancelled';
 else{say('Order #'+number+' ka current status '+from+' hai. Requested action is status/packing rules ke hisaab se allowed nahi. Koi change nahi hua.');return}
 pending={kind:'order',id:row.id,number,customer:row.customer_name||'Customer',from,to,reason,summary:'Order #'+number+' · '+row.customer_name+' · '+from+' → '+to+(to==='out_for_delivery'||to==='completed'?' · Packing verified':'')+(reason?' · '+reason:'')};
 renderPending();say('Order action preview: '+pending.summary+'. Customer status notification trigger hogi. Ek baar haan confirm boliye.');
}
async function saveOrderAction(){
 if(!pending||pending.kind!=='order'||busy)return;const p=pending;setBusy(true);say('Order status update aur verify kar raha hoon…');
 try{
  await freshSession();const patch={order_status:p.to,updated_at:new Date().toISOString()};
  if(p.to==='accepted')patch.accepted_at=new Date().toISOString();if(p.to==='completed')patch.completed_at=new Date().toISOString();
  const q=await supabase.from('store_orders').update(patch).eq('id',p.id).eq('order_status',p.from).select('id,order_number,order_status').single();
  if(q.error)throw q.error;if(q.data.order_status!==p.to||Number(q.data.order_number)!==p.number)throw new Error('Order status exact read-back mismatch.');
  pending=null;renderPending();document.querySelector('.tabs [data-tab="orders"]')?.click();say('Ji, Order #'+p.number+' status '+p.to+' save aur verify ho gaya. Customer notification database trigger se process hogi.');
 }catch(e){say('Order status verify nahi hua: '+(e?.message||'Unknown error')+'. Same current status check karein; success confirm nahi kar raha.')}finally{setBusy(false)}
}
async function prepareServiceAction(r){
 const a=r.service_action||{},key=String(a.key||''),value=a.value;
 const boolKeys=['shop_open','delivery_orders_enabled','pickup_orders_enabled','busy_mode','schedule_enabled'];
 if(r.needs_clarification||Number(r.confidence)<.65||(!boolKeys.includes(key)&&!['extra_prep_minutes','customer_notice'].includes(key))||(boolKeys.includes(key)&&typeof value!=='boolean')||(key==='extra_prep_minutes'&&(!Number.isInteger(value)||value<0||value>180))||(key==='customer_notice'&&(typeof value!=='string'||value.length>300))){say(r.clarification||'Shop setting aur uski exact value clear karein.');return}
 await freshSession();const q=await supabase.from('store_shop_control').select('*').eq('id',1).single();if(q.error)throw q.error;
 if(q.data[key]===value){say('Setting '+key+' pehle se isi value par hai. Koi change nahi kiya.');return}
 const labels={shop_open:'Shop open',delivery_orders_enabled:'Home delivery',pickup_orders_enabled:'Pickup',busy_mode:'Busy mode',schedule_enabled:'Scheduled orders',extra_prep_minutes:'Extra preparation time',customer_notice:'Customer notice'};
 pending={kind:'service',key,value,oldValue:q.data[key],summary:(labels[key]||key)+': '+String(q.data[key])+' → '+String(value)};
 renderPending();say('Shop setting preview: '+pending.summary+'. Customer-facing setting update hogi. Ek baar haan confirm boliye.');
}
async function saveServiceAction(){
 if(!pending||pending.kind!=='service'||busy)return;const p=pending;setBusy(true);say('Shop setting save aur verify kar raha hoon…');
 try{
  await freshSession();const patch={[p.key]:p.value,updated_at:new Date().toISOString()};
  const q=await supabase.from('store_shop_control').update(patch).eq('id',1).select(p.key).single();if(q.error)throw q.error;
  if(q.data[p.key]!==p.value)throw new Error('Shop setting exact read-back mismatch.');
  pending=null;renderPending();document.querySelector('.tabs [data-tab="settings"]')?.click();say('Ji, '+p.key+' save aur verify ho gaya.');
 }catch(e){say('Shop setting verify nahi hui: '+(e?.message||'Unknown error')+'. Current setting check karein.')}finally{setBusy(false)}
}
async function savePending(){if(pending?.kind==='packing')return savePackingVerification();if(pending?.kind==='order')return saveOrderAction();if(pending?.kind==='service')return saveServiceAction();if(pending?.kind==='feedback')return saveFeedbackReply();if(pending?.kind==='catalog')return saveCatalogAction();if(pending?.kind==='counter')return saveCounterSale();if(pending?.kind==='debtor')return saveDebtorEntry();if(pending?.kind==='purchase')return saveInventoryPurchase();if(pending?.kind==='supplierPayment')return saveSupplierPayment();return saveEntry()}
async function answerReadOnly(r){
 await freshSession();
 const target=String(r.target||'').trim(),digits=target.replace(/\D/g,'');
 if(r.intent==='orders'){
  let q=supabase.from('store_orders').select('order_number,customer_name,customer_mobile,total,order_status,payment_status,order_type,created_at').order('created_at',{ascending:false}).limit(20);
  if(digits.length>=3&&/^\d+$/.test(digits))q=q.eq('order_number',Number(digits));
  const {data,error}=await q;if(error)throw error;const rows=data||[];
  if(!rows.length){say(target?'Order #'+digits+' nahi mila.':'Abhi koi recent order record nahi mila.');return}
  const summary=rows.slice(0,8).map(x=>'#'+x.order_number+' '+(x.customer_name||'Customer')+' ₹'+Number(x.total||0).toFixed(2)+' · '+x.order_status+' · '+x.payment_status).join('\n');
  say((target?'Order detail':'Latest '+rows.length+' orders')+':\n'+summary,false);return;
 }
 if(r.intent==='products'){
  const {data,error}=await supabase.from('store_products').select('id,name_en,name_hi,sku,price,stock_qty,unit,is_available').limit(1000);if(error)throw error;
  const rows=data||[],n=norm(target);
  const matches=n?rows.filter(x=>[x.name_en,x.name_hi,x.sku].some(v=>norm(v)===n)):rows.slice(0,8);
  if(!matches.length){say(target?'Exact product '+target+' nahi mila. Product ka poora naam/SKU batayein.':'Product ka exact naam ya SKU batayein.');return}
  if(n&&matches.length>1){say('Is naam se multiple products mile. Exact SKU batayein.');return}
  say(matches.slice(0,8).map(x=>(x.name_en||x.name_hi)+' · ₹'+Number(x.price||0).toFixed(2)+' · Stock '+Number(x.stock_qty||0)+' '+(x.unit||'piece')+' · '+(x.is_available?'Available':'Hidden')).join('\n'),false);return;
 }
 if(r.intent==='inventory'){
  const {data,error}=await supabase.from('store_products').select('name_en,name_hi,sku,stock_qty,unit,is_available').order('stock_qty',{ascending:true}).limit(1000);if(error)throw error;
  let rows=data||[];
  if(target&&digits.length>=3&&/^\d+$/.test(target))rows=rows.filter(x=>String(x.sku||'')===target);
  else if(target&&!/low|kam|zero|out|stock|inventory|स्टॉक|कम|खत्म/i.test(target)){const n=norm(target);rows=rows.filter(x=>[x.name_en,x.name_hi,x.sku].some(v=>norm(v)===n))}
  else rows=rows.filter(x=>Number(x.stock_qty||0)<=5);
  if(!rows.length){say('Is filter mein koi low/zero stock product nahi mila. Low-stock check ka threshold 5 '+(rows[0]?.unit||'units')+' rakha gaya hai.',false);return}
  say('Inventory / low stock ('+rows.length+' products):\n'+rows.slice(0,12).map(x=>(x.name_en||x.name_hi)+' · '+Number(x.stock_qty||0)+' '+(x.unit||'piece')+' · '+(x.is_available?'Active':'Hidden')).join('\n'),false);return;
 }
 if(r.intent==='supplier_balance'){
  if(!target){say('Supplier ka exact naam batayein.');return}
  const {data,error}=await supabase.from('store_inventory_purchases').select('supplier_name,invoice_number,total_amount,paid_amount,pending_amount,purchase_date').gt('pending_amount',0).order('purchase_date',{ascending:false}).limit(1000);if(error)throw error;
  const rows=(data||[]).filter(x=>String(x.supplier_name||'').trim().toLowerCase()===target.toLowerCase());
  if(!rows.length){say(target+' ka koi outstanding supplier balance nahi mila.');return}
  const total=rows.reduce((n,x)=>n+Number(x.pending_amount||0),0);
  const detail=rows.slice(0,5).map(x=>'Invoice '+(x.invoice_number||'not set')+' · Pending ₹'+Number(x.pending_amount||0).toFixed(2)).join('\\n');
  say(target+' ka total supplier outstanding ₹'+total.toFixed(2)+' hai. Open invoices: '+rows.length+'\\n'+detail,false);return;
 }
 if(r.intent==='reports'){
  const date=indiaDate(),start=new Date(date+'T00:00:00+05:30').toISOString(),end=new Date(new Date(date+'T00:00:00+05:30').getTime()+86400000).toISOString();
  const [orders,counter]=await Promise.all([
   supabase.from('store_orders').select('total,payment_status,order_status').gte('created_at',start).lt('created_at',end),
   supabase.from('store_counter_sales').select('total,payment_status').gte('created_at',start).lt('created_at',end)
  ]);
  if(orders.error)throw orders.error;if(counter.error)throw counter.error;
  const online=(orders.data||[]).filter(x=>!['cancelled','canceled','rejected'].includes(String(x.order_status||'').toLowerCase())),offline=counter.data||[],all=[...online,...offline],total=all.reduce((n,x)=>n+Number(x.total||0),0),paid=all.filter(x=>x.payment_status==='paid').reduce((n,x)=>n+Number(x.total||0),0),pending=all.filter(x=>x.payment_status!=='paid').reduce((n,x)=>n+Number(x.total||0),0);
  say('Aaj ka sales report ('+date+')\nTotal sale: ₹'+total.toFixed(2)+'\nPaid: ₹'+paid.toFixed(2)+' · Pending: ₹'+pending.toFixed(2)+'\nOnline orders: '+online.length+' · Counter bills: '+offline.length,false);return;
 }
 if(r.intent==='complaints'){
  let q=supabase.from('store_complaints').select('complaint_number,customer_name,item_name,complaint_type,description,status,created_at').order('created_at',{ascending:false}).limit(100);
  if(digits.length>=2&&/^\d+$/.test(digits))q=q.eq('complaint_number',Number(digits));
  const {data,error}=await q;if(error)throw error;let rows=data||[];
  if(!(digits.length>=2&&/^\d+$/.test(digits)))rows=rows.filter(x=>!['resolved','rejected'].includes(String(x.status||'').toLowerCase()));
  if(!rows.length){say(target?'Complaint #'+digits+' nahi mili.':'Koi open complaint nahi hai.');return}
  say((target?'Complaint #'+digits:'Open complaints')+':\n'+rows.slice(0,10).map(x=>'#'+x.complaint_number+' '+(x.customer_name||'Customer')+' · '+x.status+' · '+(x.item_name||x.complaint_type||'Complaint')).join('\n'),false);return;
 }
 if(r.intent==='cashbook_summary'){
  const {data,error}=await supabase.from('store_cashbook_entries').select('entry_type,amount,is_voided').eq('business_date',indiaDate()).eq('is_voided',false);if(error)throw error;
  const rows=data||[],income=rows.filter(x=>x.entry_type==='income').reduce((n,x)=>n+Number(x.amount||0),0),expense=rows.filter(x=>x.entry_type==='expense').reduce((n,x)=>n+Number(x.amount||0),0);
  say('Aaj ka Cashbook ('+indiaDate()+')\\nIncome: ₹'+income.toFixed(2)+'\\nExpense: ₹'+expense.toFixed(2)+'\\nNet: ₹'+(income-expense).toFixed(2)+' · Entries: '+rows.length,false);return;
 }
 if(r.intent==='shop_status'){
  const {data,error}=await supabase.from('store_shop_control').select('shop_open,delivery_orders_enabled,pickup_orders_enabled,busy_mode,schedule_enabled,opening_time,closing_time,extra_prep_minutes,customer_notice,pause_until,holiday_start,holiday_end,closed_message').limit(1).maybeSingle();if(error)throw error;
  if(!data){say('Shop control record nahi mila.');return}
  say('Shop '+(data.shop_open?'OPEN':'CLOSED')+' · Delivery '+(data.delivery_orders_enabled?'ON':'OFF')+' · Pickup '+(data.pickup_orders_enabled?'ON':'OFF')+' · Busy mode '+(data.busy_mode?'ON':'OFF')+' · Scheduled orders '+(data.schedule_enabled?'ON':'OFF')+' · Timing '+(data.opening_time||'not set')+'–'+(data.closing_time||'not set')+' · Extra prep '+Number(data.extra_prep_minutes||0)+' min'+(data.customer_notice?'\\nCustomer notice: '+data.customer_notice:''),false);return;
 }
 if(r.intent==='offers'){
  const {data,error}=await supabase.from('store_offers').select('title,description,discount_type,discount_value,minimum_order,ends_at,offer_kind,is_active').eq('is_active',true).order('sort_order',{ascending:true}).limit(20);if(error)throw error;
  const now=Date.now(),rows=(data||[]).filter(x=>(!x.starts_at||Date.parse(x.starts_at)<=now)&&(!x.ends_at||Date.parse(x.ends_at)>=now));say(rows.length?'Active offers ('+rows.length+'):\\n'+rows.map(x=>x.title+' · '+x.discount_type+' '+x.discount_value+' · Min order ₹'+Number(x.minimum_order||0).toFixed(2)+(x.ends_at?' · Ends '+x.ends_at.slice(0,10):'')).join('\\n'):'Koi active offer nahi hai.',false);return;
 }
 if(r.intent==='categories'){
  const {data,error}=await supabase.from('store_categories').select('name_en,name_hi,is_active,parent_id').order('sort_order',{ascending:true}).limit(200);if(error)throw error;
  const rows=data||[],active=rows.filter(x=>x.is_active),hidden=rows.length-active.length;
  say('Categories '+rows.length+' · Active '+active.length+' · Hidden '+hidden+'\\n'+active.slice(0,15).map(x=>(x.name_en||x.name_hi)+(x.parent_id?' · Subcategory':'')).join('\\n'),false);return;
 }
 if(r.intent==='reviews'){
  const {data,error}=await supabase.from('store_product_reviews').select('customer_name,rating,review_text,status,created_at').order('created_at',{ascending:false}).limit(20);if(error)throw error;
  const rows=data||[],pendingRows=rows.filter(x=>!['approved','rejected'].includes(String(x.status||'').toLowerCase()));
  say('Product reviews: '+rows.length+' recent · Pending review '+pendingRows.length+'\\n'+rows.slice(0,6).map(x=>(x.customer_name||'Customer')+' · '+x.rating+'/5 · '+x.status+' · '+String(x.review_text||'').slice(0,100)).join('\\n'),false);return;
 }
 if(r.intent==='feedback'){
  const {data,error}=await supabase.from('store_customer_feedback').select('customer_name,rating,message,status,created_at').order('created_at',{ascending:false}).limit(20);if(error)throw error;
  const rows=data||[],open=rows.filter(x=>!['resolved','reviewed'].includes(String(x.status||'').toLowerCase()));
  say('Customer feedback: '+rows.length+' recent · Open/unreviewed '+open.length+'\\n'+rows.slice(0,6).map(x=>(x.customer_name||'Customer')+' · '+(x.rating?x.rating+'/5 · ':'')+x.status+' · '+String(x.message||'').slice(0,100)).join('\\n'),false);return;
 }
 if(r.intent==='customers'){
  const {data,error}=await supabase.from('store_orders').select('customer_name,customer_mobile,created_at').order('created_at',{ascending:false}).limit(1000);if(error)throw error;
  const seen=new Set(),unique=[];for(const x of data||[]){const key=String(x.customer_mobile||'').replace(/\D/g,'')||String(x.customer_name||'').toLowerCase();if(key&&!seen.has(key)){seen.add(key);unique.push(x)}}
  say('Recent order customers: '+unique.length+' unique customers in latest 1,000 orders\\n'+unique.slice(0,8).map(x=>(x.customer_name||'Customer')+' · '+(x.customer_mobile||'mobile not saved')).join('\\n'),false);return;
 }
 if(r.intent==='top_products'){
  const since=new Date(Date.now()-7*86400000).toISOString();
  const [orders,counter]=await Promise.all([supabase.from('store_orders').select('id,order_status').gte('created_at',since),supabase.from('store_counter_sales').select('id').gte('created_at',since)]);
  if(orders.error)throw orders.error;if(counter.error)throw counter.error;
  const onlineIds=(orders.data||[]).filter(x=>!['cancelled','canceled','rejected'].includes(String(x.order_status||'').toLowerCase())).map(x=>x.id),counterIds=(counter.data||[]).map(x=>x.id);
  const [oi,ci]=await Promise.all([onlineIds.length?supabase.from('store_order_items').select('product_name,quantity,line_total').in('order_id',onlineIds):Promise.resolve({data:[],error:null}),counterIds.length?supabase.from('store_counter_sale_items').select('product_name,quantity,line_total').in('sale_id',counterIds):Promise.resolve({data:[],error:null})]);
  if(oi.error)throw oi.error;if(ci.error)throw ci.error;
  const totals=new Map();for(const x of [...(oi.data||[]),...(ci.data||[])]){const k=String(x.product_name||'Unknown');const v=totals.get(k)||{quantity:0,sales:0};v.quantity+=Number(x.quantity||0);v.sales+=Number(x.line_total||0);totals.set(k,v)}
  const rows=[...totals.entries()].map(([name,v])=>({name,...v})).sort((a,b)=>b.quantity-a.quantity).slice(0,8);
  say(rows.length?'Last 7 days ke top products:\\n'+rows.map((x,i)=>(i+1)+'. '+x.name+' · Qty '+x.quantity+' · ₹'+x.sales.toFixed(2)).join('\\n'):'Last 7 days mein product sales data nahi mila.',false);return;
 }
 if(r.intent==='daily_briefing'){
  const date=indiaDate(),start=new Date(date+'T00:00:00+05:30').toISOString(),end=new Date(new Date(date+'T00:00:00+05:30').getTime()+86400000).toISOString();
  const [orders,counter,cash,products,complaints]=await Promise.all([
   supabase.from('store_orders').select('total,payment_status,order_status').gte('created_at',start).lt('created_at',end),
   supabase.from('store_counter_sales').select('total,payment_status').gte('created_at',start).lt('created_at',end),
   supabase.from('store_cashbook_entries').select('entry_type,amount').eq('business_date',date).eq('is_voided',false),
   supabase.from('store_products').select('name_en,name_hi,stock_qty').lte('stock_qty',5).eq('is_available',true).limit(100),
   supabase.from('store_complaints').select('status').order('created_at',{ascending:false}).limit(100)
  ]);
  for(const x of [orders,counter,cash,products,complaints])if(x.error)throw x.error;
  const online=(orders.data||[]).filter(x=>!['cancelled','canceled','rejected'].includes(String(x.order_status||'').toLowerCase())),offline=counter.data||[],all=[...online,...offline],sales=all.reduce((n,x)=>n+Number(x.total||0),0),paid=all.filter(x=>x.payment_status==='paid').reduce((n,x)=>n+Number(x.total||0),0),income=(cash.data||[]).filter(x=>x.entry_type==='income').reduce((n,x)=>n+Number(x.amount||0),0),expense=(cash.data||[]).filter(x=>x.entry_type==='expense').reduce((n,x)=>n+Number(x.amount||0),0),openComplaints=(complaints.data||[]).filter(x=>!['resolved','rejected'].includes(String(x.status||'').toLowerCase())).length;
  say('Daily briefing · '+date+'\\nSales ₹'+sales.toFixed(2)+' · Paid ₹'+paid.toFixed(2)+' · Pending ₹'+(sales-paid).toFixed(2)+'\\nOrders '+online.length+' · Counter bills '+offline.length+'\\nCashbook income ₹'+income.toFixed(2)+' · Expense ₹'+expense.toFixed(2)+'\\nLow-stock products '+(products.data||[]).length+' · Open complaints '+openComplaints,false);return;
 }
}
async function handle(t){t=String(t||'').trim();if(!t||busy)return;input.value=t;if(pending){if(isNo(t)){pending=null;renderPending();say('Theek hai, action cancel kar diya. Koi change save nahi hua.');return}if(isYes(t)){const spokenAmount=amountIn(t);const expectedAmounts=pending.kind==='cashbook'||pending.kind==='debtor'||pending.kind==='supplierPayment'?[pending.amount]:pending.kind==='purchase'?[pending.total,pending.paid]:pending.kind==='counter'?[pending.total]:[];const validExpected=expectedAmounts.map(Number).filter(Number.isFinite);if(spokenAmount!==null&&validExpected.length&&!validExpected.some(x=>Math.abs(spokenAmount-x)<=.009)){say('Confirmation amount match nahi hua. Preview amount ₹'+validExpected.map(x=>x.toFixed(2)).join(' / ')+' hai. Koi entry save nahi hui; sahi amount ke saath confirm karein.');return}await savePending();return}say('Preview pending hai. “Haan confirm” bolein ya “Nahi” bolkar cancel karein.');return}setBusy(true);try{const r=await interpret(t);if(r.intent==='packing_verify'){await preparePackingVerification(r);return}if(r.order_action){await prepareOrderAction(r);return}if(r.service_action){await prepareServiceAction(r);return}if(r.intent==='catalog_action'){await prepareCatalogAction(r);return}if(r.intent==='counter_sale'){await prepareCounterSale(r);return}if(r.intent==='debtor_entry'){await prepareDebtorEntry(r);return}if(r.intent==='debtor_balance'){await lookupDebtorBalance(r);return}if(r.intent==='inventory_purchase'){await prepareInventoryPurchase(r);return}if(r.intent==='supplier_payment'){await prepareSupplierPayment(r);return}if(['orders','products','inventory','reports','complaints','supplier_balance','cashbook_summary','top_products','reviews','feedback','customers','shop_status','offers','categories','daily_briefing'].includes(r.intent)){await answerReadOnly(r);return}if(r.intent==='cashbook_entry'){const amount=Number(r.amount),description=String(r.description||'').trim(),type=r.entry_type;if(r.needs_clarification||Number(r.confidence)<.65||!Number.isFinite(amount)||amount<=0||!description||!['income','expense'].includes(type)){say(r.clarification||'Amount, income/expense ya entry ka naam clear nahi hua. Dobara saaf bolein.');return}pending={id:crypto.randomUUID(),date:indiaDate(),amount:Math.round(amount*100)/100,description:description.slice(0,160),type};renderPending();say('Final confirmation: ₹'+pending.amount.toLocaleString('en-IN')+' '+pending.description+' '+(type==='expense'?'ka kharcha':'ki jama entry')+'. Kya ye sahi hai? Haan confirm ya Nahi.');return}if(r.intent==='navigation'&&r.navigation&&tabMap[r.navigation]){document.querySelector('.tabs [data-tab="'+tabMap[r.navigation]+'"]')?.click();say(r.summary||r.navigation+' section khol diya.');return}if(r.needs_clarification){say(r.clarification||'Is command ke liye thodi aur detail chahiye.');return}if(r.intent==='review_reply'){await prepareFeedbackReply(r);return}say(r.intent==='general'?(r.summary||'Ji, boliye. Main sun raha hoon.'):'Command samajh aaya, lekin is action ka safe execution abhi enable nahi hai. Koi store data change nahi hua.')}catch(e){say('JARVIS command process nahi kar saka: '+(e?.message||'Unknown error')+'. Koi store action perform nahi hua.')}finally{setBusy(false)}}
send.addEventListener('click',()=>handle(input.value));
input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();handle(input.value)}});
confirm.addEventListener('click',savePending);
cancel.addEventListener('click',()=>{if(busy)return;pending=null;renderPending();say('Theek hai, entry cancel kar di. Koi nayi entry nahi bani.')});
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
if(SR){recognition=new SR();recognition.lang='hi-IN';recognition.continuous=false;recognition.interimResults=false;recognition.maxAlternatives=4;recognition.onstart=()=>{listening=true;mic.textContent='🎙 Listening…';say('Ji, boliye. Main sun raha hoon.',false)};recognition.onresult=e=>{const t=e.results?.[0]?.[0]?.transcript||'';if(t)handle(t)};recognition.onerror=e=>{listening=false;mic.textContent='🎙 Speak';say('Voice recognition error: '+(e.error||'unknown')+'. Text command bhi use kar sakte hain.',false)};recognition.onend=()=>{listening=false;mic.textContent='🎙 Speak'}}else mic.textContent='🎙 Voice unavailable';
mic.addEventListener('click',()=>{if(!recognition){say('Is browser mein voice recognition available nahi hai. Text command use karein.',false);return}if(listening){try{recognition.stop()}catch(_){};return}try{recognition.start()}catch(e){say('Mic start nahi hua: '+(e?.message||'permission check karein'),false)}});
