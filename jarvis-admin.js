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
'<div class="ja-note">Cashbook entry ek final confirmation ke baad save hoti hai. Abhi safe navigation aur Cashbook entry enabled hain; baaki actions enable hone par hi chalenge.</div>'
].join('');
document.body.append(panel);
const $=id=>panel.querySelector('#'+id),status=$('jaStatus'),input=$('jaTranscript'),send=$('jaSend'),mic=$('jaMic'),confirm=$('jaConfirm'),cancel=$('jaCancel'),pendingBox=$('jaPending'),confirmControls=$('jaConfirmControls');
function speak(t){if(!('speechSynthesis'in window))return;try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(String(t||''));u.lang='hi-IN';u.rate=1;u.pitch=.96;speechSynthesis.speak(u)}catch(_){}}
function say(t,voice=true){status.textContent=t;if(voice)speak(t)}
function setBusy(v){busy=v;send.disabled=v;mic.disabled=v;confirm.disabled=v;cancel.disabled=v}
function renderPending(){pendingBox.hidden=!pending;confirmControls.hidden=!pending;if(!pending)return;if(pending.kind==='feedback'){pendingBox.textContent='Final confirmation required\nCustomer: '+pending.customer+'\nFeedback: '+pending.message+'\nReply: '+pending.reply;return}pendingBox.textContent='Final confirmation required\n₹'+pending.amount.toLocaleString('en-IN',{maximumFractionDigits:2})+' · '+(pending.type==='expense'?'Expense / Kharcha':'Income / Jama')+'\n'+pending.description+'\nDate: '+pending.date}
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
async function savePending(){if(pending?.kind==='feedback')return saveFeedbackReply();return saveEntry()}
async function handle(t){t=String(t||'').trim();if(!t||busy)return;input.value=t;if(pending){if(isNo(t)){pending=null;renderPending();say('Theek hai, entry cancel kar di. Koi nayi entry nahi bani.');return}if(isYes(t)){if(pending.kind!=='feedback'){const a=amountIn(t);if(a!==null&&Math.abs(a-pending.amount)>.005){say('Confirmation amount match nahi hua. Entry save nahi ki. Preview ko dobara sahi amount ke saath confirm karein.');return}}await savePending();return}say('Preview pending hai. “Haan confirm” bolein ya “Nahi” bolkar cancel karein.');return}setBusy(true);try{const r=await interpret(t);if(r.intent==='cashbook_entry'){const amount=Number(r.amount),description=String(r.description||'').trim(),type=r.entry_type;if(r.needs_clarification||Number(r.confidence)<.65||!Number.isFinite(amount)||amount<=0||!description||!['income','expense'].includes(type)){say(r.clarification||'Amount, income/expense ya entry ka naam clear nahi hua. Dobara saaf bolein.');return}pending={id:crypto.randomUUID(),date:indiaDate(),amount:Math.round(amount*100)/100,description:description.slice(0,160),type};renderPending();say('Final confirmation: ₹'+pending.amount.toLocaleString('en-IN')+' '+pending.description+' '+(type==='expense'?'ka kharcha':'ki jama entry')+'. Kya ye sahi hai? Haan confirm ya Nahi.');return}if(r.intent==='navigation'&&r.navigation&&tabMap[r.navigation]){document.querySelector('.tabs [data-tab="'+tabMap[r.navigation]+'"]')?.click();say(r.summary||r.navigation+' section khol diya.');return}if(r.needs_clarification){say(r.clarification||'Is command ke liye thodi aur detail chahiye.');return}if(r.intent==='review_reply'){await prepareFeedbackReply(r);return}if(['orders','products','inventory','reports','complaints'].includes(r.intent)){say('Request samajh aayi, lekin is section ka live-data answer abhi enable nahi hai. Main koi number guess nahi karunga; koi store data change nahi hua.');return}say(r.intent==='general'?(r.summary||'Ji, boliye. Main sun raha hoon.'):'Command samajh aaya, lekin is action ka safe execution abhi enable nahi hai. Koi store data change nahi hua.')}catch(e){say('JARVIS command process nahi kar saka: '+(e?.message||'Unknown error')+'. Koi store action perform nahi hua.')}finally{setBusy(false)}}
send.addEventListener('click',()=>handle(input.value));
input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();handle(input.value)}});
confirm.addEventListener('click',savePending);
cancel.addEventListener('click',()=>{if(busy)return;pending=null;renderPending();say('Theek hai, entry cancel kar di. Koi nayi entry nahi bani.')});
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
if(SR){recognition=new SR();recognition.lang='hi-IN';recognition.continuous=false;recognition.interimResults=false;recognition.maxAlternatives=4;recognition.onstart=()=>{listening=true;mic.textContent='🎙 Listening…';say('Ji, boliye. Main sun raha hoon.',false)};recognition.onresult=e=>{const t=e.results?.[0]?.[0]?.transcript||'';if(t)handle(t)};recognition.onerror=e=>{listening=false;mic.textContent='🎙 Speak';say('Voice recognition error: '+(e.error||'unknown')+'. Text command bhi use kar sakte hain.',false)};recognition.onend=()=>{listening=false;mic.textContent='🎙 Speak'}}else mic.textContent='🎙 Voice unavailable';
mic.addEventListener('click',()=>{if(!recognition){say('Is browser mein voice recognition available nahi hai. Text command use karein.',false);return}if(listening){try{recognition.stop()}catch(_){};return}try{recognition.start()}catch(e){say('Mic start nahi hua: '+(e?.message||'permission check karein'),false)}});
