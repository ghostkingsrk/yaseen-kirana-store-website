import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import { getMessaging, getToken, onMessage, isSupported } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-messaging.js";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.107.0";
const SUPABASE_URL="https://ijlakzfwilussjrrkpfr.supabase.co";
const SUPABASE_KEY="sb_publishable_4I3c2y9_ieT3gzhsextedw_eca-AgP8";
const VAPID_KEY="BGHU3M5AXCEzjr9vfHMaOssxjGYTR-ocbbFCwm1oJnVCR3-9HlmG2EiULgX8pjJo2_lQa9-4iCCiUomnHFBbYjA";
const role=location.pathname.startsWith("/admin")?"admin":"customer";
const supabase=createClient(SUPABASE_URL,SUPABASE_KEY);
const app=initializeApp({apiKey:"AIzaSyAsI5t1O3LHrf3HGZuvtRAtoaFNlA6S7nc",authDomain:"yaseen-kirana-store-2ef24.firebaseapp.com",projectId:"yaseen-kirana-store-2ef24",storageBucket:"yaseen-kirana-store-2ef24.firebasestorage.app",messagingSenderId:"398082351936",appId:"1:398082351936:web:a313eb1854a6ba96ad50a5",measurementId:"G-Y4ECG3HC7W"});
let messaging=null;
const button=document.createElement("button");
button.type="button";button.textContent="🔔";button.title="Enable notifications";
button.style.cssText="border:1px solid #d7bd83;background:#fff;color:#173d32;border-radius:9px;padding:9px 10px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;margin:0 8px";
const header=document.querySelector("header");
if(header){if(role==="customer"){const actions=header.lastElementChild;if(actions)actions.insertBefore(button,actions.firstChild);else header.appendChild(button);}else{const logout=document.getElementById("logout");if(logout?.parentElement===header)header.insertBefore(button,logout);else header.appendChild(button);}}
function mobile(){return(localStorage.getItem("yaseen_customer_mobile")||"").replace(/\D/g,"");}
async function invoke(payload,accessToken){const r=await fetch(SUPABASE_URL+"/functions/v1/yaseen-fcm",{method:"POST",headers:{"Content-Type":"application/json","apikey":SUPABASE_KEY,"Authorization":"Bearer "+(accessToken||SUPABASE_KEY)},body:JSON.stringify(payload)});const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||"Notification service request failed.");return data;}
async function enableAndRegister(mobileOverride,khataSessionOverride){if(!messaging){if(!await isSupported())throw new Error("Is browser mein Firebase notifications supported nahi hain.");messaging=getMessaging(app);onMessage(messaging,payload=>{if(Notification.permission!=="granted")return;const n=new Notification(payload.notification?.title||"Yaseen Kirana Store",{body:payload.notification?.body||"Aapke liye nayi update hai.",data:{url:payload.data?.url||"/"}});n.onclick=()=>{window.focus();location.href=payload.data?.url||"/";};});}
const sw=await navigator.serviceWorker.register("/firebase-messaging-sw.js");
const token=await getToken(messaging,{vapidKey:VAPID_KEY,serviceWorkerRegistration:sw});
if(!token)throw new Error("FCM token nahi mila. Browser permission aur internet check karein.");
let auth=SUPABASE_KEY;
if(role==="admin"){const {data}=await supabase.auth.getSession();auth=data.session?.access_token||"";if(!auth)throw new Error("Pehle Admin login karein, phir notifications enable karein.");}
const khataSession=role==="customer"?(khataSessionOverride||localStorage.getItem("yaseen_khata_session_v1")||""):"";const accountSession=role==="customer"?(window.yaseenCustomerAccount?.getSessionToken?.()||""):"";const accountMobile=accountSession?(window.yaseenCustomerAccount?.getProfile?.()?.mobile||null):(mobileOverride||mobile());const result=await invoke({action:"register",role,token,customer_mobile:role==="customer"?accountMobile:null,khata_session_token:khataSession||undefined,customer_account_session_token:accountSession||undefined},auth);
localStorage.setItem("yaseen_fcm_enabled","1");
button.textContent="✓";button.title="Notifications enabled";button.disabled=true;button.style.opacity=".75";
return result;
}
button.addEventListener("click",async()=>{button.disabled=true;button.textContent="Please wait...";try{if(!("Notification"in window)||!("serviceWorker"in navigator))throw new Error("Is browser mein push notifications supported nahi hain.");const permission=await Notification.requestPermission();if(permission!=="granted"){button.textContent=permission==="denied"?"🔕":"🔔";throw new Error("Notifications Allow karein. Block ho gaya ho to browser site settings mein Allow karein.");}await enableAndRegister();}catch(e){button.disabled=false;alert(e.message||"Notifications enable nahi ho payi.");}});
window.yaseenFcmSyncMobile=async value=>{if(role==="customer"&&"Notification" in window&&Notification.permission==="granted")return enableAndRegister(value);};
window.yaseenFcmSyncAccount=async()=>{if(role==="customer"&&"Notification" in window&&Notification.permission==="granted")return enableAndRegister();};
window.yaseenFcmSyncKhata=async(sessionToken,value)=>{if(role==="customer"&&sessionToken&&"Notification" in window&&Notification.permission==="granted")return enableAndRegister(value,sessionToken);};
if("Notification"in window&&Notification.permission==="granted"&&localStorage.getItem("yaseen_fcm_enabled")==="1")enableAndRegister().catch(e=>console.warn("FCM token refresh:",e));
const campaign=document.getElementById("fcmCampaignForm");
if(campaign)campaign.addEventListener("submit",async e=>{e.preventDefault();const submit=campaign.querySelector('button[type="submit"]');const status=document.getElementById("fcmCampaignMsg");submit.disabled=true;status.textContent="Notification bheji ja rahi hai...";try{const {data,error}=await supabase.functions.invoke("yaseen-fcm",{body:{action:"campaign",title:document.getElementById("fcmCampaignTitle").value.trim(),body:document.getElementById("fcmCampaignBody").value.trim()}});if(error)throw error;if(data?.error)throw new Error(data.error);const failureSummary=(data.failures||[]).slice(0,3).map(x=>(x.error_code||"FCM_ERROR")+": "+(x.message||"")).join(" | ");status.textContent="Complete: "+data.sent+" devices par bheji, "+data.failed+" failed. Audience: "+data.audience+"."+(failureSummary?" Details: "+failureSummary:"");status.style.color=data.failed>0?"#a36b20":"#286341";campaign.reset();}catch(err){status.textContent=err.message||"Notification send nahi hui.";status.style.color="#a33b32";}finally{submit.disabled=false;}});
