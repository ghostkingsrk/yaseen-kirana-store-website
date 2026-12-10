const byId = (id) => document.getElementById(id);

function addShareableUpiQrTools() {
  const wrap = byId('upiQrWrap');
  if (!wrap || byId('upiShareCard')) return;

  const panel = document.createElement('div');
  panel.id = 'upiShareCard';
  panel.style.cssText = 'margin-top:16px;padding:16px;border:1px solid #e9e3d8;border-radius:14px;background:#faf9f6';
  panel.innerHTML = `
    <h3 style="margin:0 0 6px">Shareable UPI QR Image</h3>
    <p class="hint" style="margin:0 0 12px">Udhari ya kisi bhi pending amount ke liye naam ke saath QR image banayein aur customer ko bhejein.</p>
    <label for="upiQrCustomerName">Customer Name (optional)</label>
    <input id="upiQrCustomerName" maxlength="60" placeholder="Jaise: Ramesh ji">
    <label for="upiQrPurpose">Payment Note (optional)</label>
    <input id="upiQrPurpose" maxlength="70" placeholder="Jaise: Purani udhari">
    <div class="form-actions">
      <button type="button" class="btn gold" id="createUpiShareImage">Create High-Quality QR Image</button>
    </div>
    <div id="upiShareStatus" class="hint" aria-live="polite"></div>
    <div id="upiSharePreview" style="display:none;margin-top:12px;text-align:center">
      <img id="upiShareImagePreview" alt="Shareable UPI payment QR" style="display:block;width:min(100%,360px);height:auto;margin:0 auto;background:#fff;border:1px solid #e9e3d8;border-radius:10px">
      <div class="form-actions" style="justify-content:center">
        <button type="button" class="btn" id="downloadUpiShareImage">Download PNG Image</button>
        <button type="button" class="btn light" id="shareUpiShareImage">Share Image</button>
      </div>
      <p class="hint">WhatsApp par original quality rakhne ke liye downloaded PNG ko <b>Document</b> ke roop mein bhejein.</p>
    </div>`;
  wrap.insertAdjacentElement('afterend', panel);

  let generatedBlob = null;
  let generatedName = 'yaseen-kirana-upi-payment.png';

  const setStatus = (message, ok = false) => {
    const el = byId('upiShareStatus');
    el.textContent = message;
    el.style.color = ok ? '#286341' : '#a33b32';
  };

  byId('createUpiShareImage').addEventListener('click', async () => {
    const button = byId('createUpiShareImage');
    button.disabled = true;
    button.textContent = 'Creating image...';
    try {
      const amount = Number(byId('upiTestAmount')?.value);
      const settings = window.activeUpiSettings;
      if (!settings?.upi_enabled) throw new Error('UPI payment disabled hai.');
      if (!settings?.upi_id) throw new Error('Pehle valid UPI ID save karein.');
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount ₹1 ya usse zyada bharein.');

      const customer = byId('upiQrCustomerName').value.trim();
      const purpose = byId('upiQrPurpose').value.trim();
      const qrModule = await window.getQRCode();
      const transactionNote = ([purpose, customer].filter(Boolean).join(' - ') || 'Yaseen Kirana Store Payment').slice(0, 80);\n      const uri = 'upi://pay?' + new URLSearchParams({ pa: settings.upi_id, pn: settings.payee_name || 'Yaseen Kirana Store', am: amount.toFixed(2), cu: 'INR', tn: transactionNote }).toString();
      const qrCanvas = document.createElement('canvas');
      await qrModule.toCanvas(qrCanvas, uri, {
        width: 900,
        margin: 4,
        errorCorrectionLevel: 'H',
        color: { dark: '#000000', light: '#ffffff' }
      });

      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 1480;
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#173d32';
      ctx.fillRect(0, 0, canvas.width, 190);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 54px Arial, sans-serif';
      ctx.fillText('YASEEN KIRANA STORE', 600, 88);
      ctx.fillStyle = '#e8d4a8';
      ctx.font = '28px Arial, sans-serif';
      ctx.fillText('UPI PAYMENT REQUEST', 600, 140);

      ctx.fillStyle = '#202820';
      ctx.font = 'bold 74px Arial, sans-serif';
      ctx.fillText('₹' + amount.toFixed(2), 600, 300);
      ctx.fillStyle = '#626b63';
      ctx.font = '30px Arial, sans-serif';
      ctx.fillText('Scan to pay using any UPI app', 600, 355);

      if (customer) {
        ctx.fillStyle = '#202820';
        ctx.font = 'bold 32px Arial, sans-serif';
        ctx.fillText('For: ' + customer.slice(0, 42), 600, 420);
      }
      if (purpose) {
        ctx.fillStyle = '#626b63';
        ctx.font = '26px Arial, sans-serif';
        ctx.fillText(purpose.slice(0, 58), 600, customer ? 465 : 420);
      }

      const qrSize = 850;
      const qrX = (canvas.width - qrSize) / 2;
      const qrY = customer || purpose ? 500 : 445;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 36);
      ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

      ctx.fillStyle = '#173d32';
      ctx.font = 'bold 28px Arial, sans-serif';
      ctx.fillText(settings.upi_id, 600, 1400);
      ctx.fillStyle = '#626b63';
      ctx.font = '22px Arial, sans-serif';
      ctx.fillText('Please verify shop name and amount in your UPI app', 600, 1440);

      generatedBlob = await new Promise((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG image create nahi hui.')), 'image/png');
      });
      const objectUrl = URL.createObjectURL(generatedBlob);
      byId('upiShareImagePreview').src = objectUrl;
      byId('upiSharePreview').style.display = 'block';
      generatedName = 'yaseen-kirana-upi-' + Math.round(amount) + '.png';
      setStatus('High-quality PNG ready hai. QR mein ₹' + amount.toFixed(2) + ' ka amount set hai.', true);
    } catch (error) {
      generatedBlob = null;
      setStatus(error?.message || 'QR image generate nahi hui.');
    } finally {
      button.disabled = false;
      button.textContent = 'Create High-Quality QR Image';
    }
  });

  byId('downloadUpiShareImage').addEventListener('click', () => {
    if (!generatedBlob) return;
    const url = URL.createObjectURL(generatedBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = generatedName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });

  byId('shareUpiShareImage').addEventListener('click', async () => {
    if (!generatedBlob) return;
    const file = new File([generatedBlob], generatedName, { type: 'image/png' });
    try {
      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({ files: [file], title: 'Yaseen Kirana Store UPI Payment', text: 'UPI payment QR' });
      } else {
        setStatus('Is browser mein direct image sharing available nahi hai. PNG download karke WhatsApp par Document ke roop mein bhejein.', true);
      }
    } catch (error) {
      if (error?.name !== 'AbortError') setStatus(error?.message || 'Share nahi ho paya. PNG download karke bhejein.');
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', addShareableUpiQrTools, { once: true });
} else {
  addShareableUpiQrTools();
}
