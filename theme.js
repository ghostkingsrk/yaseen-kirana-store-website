import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.107.0';
const supabase=createClient('https://ijlakzfwilussjrrkpfr.supabase.co','sb_publishable_4I3c2y9_ieT3gzhsextedw_eca-AgP8');
const defaults={primary:'#173d32',accent:'#c9a96e',background:'#f7f5ef',pattern:'plain',mode:'light',card:'rounded',button:'rounded',font:'Georgia',brandName:'Yaseen Kirana Store',brandNameEnabled:true};
function validColor(value,fallback){return /^#[0-9a-f]{6}$/i.test(value||'')?value:fallback}
function applyTheme(theme){
 const t={...defaults,...(theme||{})};
 const root=document.documentElement;
 root.style.setProperty('--green',validColor(t.primary,defaults.primary));
 root.style.setProperty('--green2',t.primary.toLowerCase()==='#173d32'?'#285a45':validColor(t.primary,defaults.primary));
 root.style.setProperty('--gold',validColor(t.accent,defaults.accent));
 root.style.setProperty('--paper',validColor(t.background,defaults.background));
 root.style.setProperty('--ink',t.mode==='dark'?'#f4f4ee':'#20251f');
 root.style.setProperty('--line',t.mode==='dark'?'#45534a':'#e9e2d6');
 root.style.setProperty('--muted',t.mode==='dark'?'#c2c8c2':'#777');
 root.style.setProperty('--card-bg',t.mode==='dark'?'#2d3931':'#fff');
 root.style.setProperty('--theme-card-radius',t.card==='square'?'4px':t.card==='soft'?'20px':'13px');
 root.style.setProperty('--theme-button-radius',t.button==='pill'?'999px':t.button==='square'?'4px':'10px');
 root.style.setProperty('--theme-font',t.font==='system'?'system-ui,-apple-system,sans-serif':t.font+',sans-serif');
 document.body.dataset.themePattern=['plain','gradient','shapes','dots'].includes(t.pattern)?t.pattern:'plain';
 document.body.dataset.themeMode=t.mode==='dark'?'dark':'light';
 document.body.style.fontFamily='var(--theme-font)';
 document.body.style.background=t.mode==='dark'?'#202923':'var(--paper)';
 document.body.style.color='var(--ink)';
 const brandName=document.querySelector('#customerBrandName');
 if(brandName){brandName.textContent=typeof t.brandName==='string'&&t.brandName.trim()?t.brandName.trim():'Yaseen Kirana Store';brandName.style.display=t.brandNameEnabled===false?'none':'block'}
 const brandTag=document.querySelector('header .brand small');
 if(brandTag){brandTag.textContent=typeof t.headerTagline==='string'?t.headerTagline:'';brandTag.style.display=t.headerTaglineEnabled===false||!t.headerTagline?'none':'block'}
 const intro=document.querySelector('#hero .hero-copy');
 if(intro){
  const eyebrow=intro.querySelector('small'),heading=intro.querySelector('h1'),description=intro.querySelector('p');
  if(eyebrow)eyebrow.textContent=typeof t.homeIntroEyebrow==='string'?t.homeIntroEyebrow:'YOUR NEIGHBOURHOOD STORE';
  if(heading)heading.textContent=typeof t.homeIntroTitle==='string'?t.homeIntroTitle:'Roz ki zaroorat, ab aasaan shopping.';
  if(description)description.textContent=typeof t.homeIntroDescription==='string'?t.homeIntroDescription:'Quality groceries, daily essentials aur bharosemand shopping — sab ek jagah.';
  const section=intro.closest('section');
  if(section)section.style.display=t.homeIntroEnabled===false?'none':'';
 }
 const headerNote=document.querySelector('header .header-note');
 if(headerNote){headerNote.textContent=typeof t.headerNote==='string'?t.headerNote:'';headerNote.style.whiteSpace='pre-line';headerNote.style.display=t.headerNoteEnabled===false||!t.headerNote?'none':'block'}
 root.classList.add('store-theme-ready');

}
async function loadTheme(){
 try{const {data,error}=await supabase.from('store_site_theme').select('theme').eq('id',1).maybeSingle();if(error)throw error;applyTheme(data?.theme||defaults)}
 catch(e){console.warn('Theme load skipped; Admin-controlled copy remains suppressed.',e);applyTheme({...defaults,brandNameEnabled:false,headerTaglineEnabled:false,headerNoteEnabled:false,homeIntroEnabled:false})}
}
const style=document.createElement('style');
style.textContent=`
body[data-theme-mode="dark"]{background:#202923!important;color:#f4f4ee!important}
body[data-theme-mode="dark"] .wrap,body[data-theme-mode="dark"] section{color:#f4f4ee}
body[data-theme-mode="dark"] .product,body[data-theme-mode="dark"] .product-card,body[data-theme-mode="dark"] .cart-dock,body[data-theme-mode="dark"] .modal,body[data-theme-mode="dark"] .location-banner{background:#2d3931!important;color:#f4f4ee!important;border-color:#45534a!important}
body[data-theme-mode="dark"] input,body[data-theme-mode="dark"] select,body[data-theme-mode="dark"] textarea{background:#26332b!important;color:#f4f4ee!important;border-color:#526157!important}
body[data-theme-pattern="gradient"]{background:linear-gradient(145deg,var(--paper),color-mix(in srgb,var(--gold) 10%,var(--paper)))!important}
body[data-theme-pattern="shapes"]{background:radial-gradient(circle at 8% 12%,color-mix(in srgb,var(--gold) 17%,transparent) 0 90px,transparent 92px),radial-gradient(circle at 94% 38%,color-mix(in srgb,var(--green) 9%,transparent) 0 120px,transparent 122px),var(--paper)!important}
body[data-theme-pattern="dots"]{background-image:radial-gradient(color-mix(in srgb,var(--green) 13%,transparent) 1px,transparent 1px)!important;background-size:18px 18px!important}
body header{background:var(--green)!important}
body .product,body .product-card{border-radius:var(--theme-card-radius)!important}
body button{border-radius:var(--theme-button-radius)}
body .cart-dock{background:var(--card-bg)}
`;
document.head.appendChild(style);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',loadTheme,{once:true});else loadTheme();
