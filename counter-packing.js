/* Counter-sale packaging checklist shared by Website Admin and Native Admin. */
(() => {
  const $ = id => document.getElementById(id);
  const root = $('counter');
  if (!root || !window.supabase) return;

  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.id = 'counterPackingQueue';
  panel.style.marginTop = '14px';
  panel.innerHTML = '<div class="row"><div><b>📦 Counter Bill Packaging</b><small>Counter bill ke har item ko pack karne ke baad verify karein.</small></div><button type="button" class="btn light tiny" id="refreshCounterPacking">Refresh</button></div><div id="counterPackingList" class="muted">Counter bills load ho rahe hain...</div>';
  $('counterHistory')?.insertAdjacentElement('afterend', panel);

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const client = window.supabase;
  async function load() {
    const host = $('counterPackingList');
    if (!host) return;
    host.textContent = 'Counter bills load ho rahe hain...';
    try {
      const { data: sales, error } = await client.from('store_counter_sales')
        .select('id,counter_number,customer_name,created_at,packing_checklist,packing_verified_at,packing_bag_count,packing_note')
        .order('created_at', { ascending: false }).limit(30);
      if (error) throw error;
      const ids = (sales || []).map(s => s.id);
      let items = [];
      if (ids.length) {
        const result = await client.from('store_counter_sale_items')
          .select('id,sale_id,product_name,unit,quantity')
          .in('sale_id', ids).order('created_at', { ascending: true });
        if (result.error) throw result.error;
        items = result.data || [];
      }
      const grouped = new Map();
      items.forEach(item => { const list = grouped.get(item.sale_id) || []; list.push(item); grouped.set(item.sale_id, list); });
      host.innerHTML = (sales || []).length ? sales.map(sale => {
        const lines = grouped.get(sale.id) || [];
        const saved = Array.isArray(sale.packing_checklist) ? sale.packing_checklist : [];
        const byId = new Map(saved.map(row => [String(row.item_id), Number(row.packed_quantity || 0)]));
        const packed = lines.filter(item => byId.get(item.id) >= Number(item.quantity)).length;
        return '<div class="panel" data-counter-sale="' + esc(sale.id) + '" style="padding:12px;margin:10px 0;background:#faf9f5"><div class="row"><div><b>Bill #' + esc(sale.counter_number) + ' · ' + esc(sale.customer_name || 'Walk-in Customer') + '</b><small>' + new Date(sale.created_at).toLocaleString('en-IN') + '</small></div><span class="pill">' + (sale.packing_verified_at ? '✓ Packed' : packed + '/' + lines.length + ' packed') + '</span></div>' +
          (lines.length ? lines.map(item => {
            const qty = Number(item.quantity || 0), done = byId.get(item.id) || 0;
            return '<label style="display:flex;align-items:center;gap:8px;padding:8px;border:1px solid #eee9df;border-radius:8px;margin:6px 0;font-weight:normal"><input type="checkbox" data-counter-pack-check="' + esc(item.id) + '" ' + (done >= qty && qty > 0 ? 'checked' : '') + '><span style="flex:1"><b>' + esc(item.product_name) + '</b><small>' + esc(qty + ' ' + (item.unit || '')) + '</small></span><input aria-label="Packed quantity" data-counter-pack-qty="' + esc(item.id) + '" type="number" min="0" max="' + qty + '" step="0.001" value="' + done + '" style="width:105px;padding:7px"></label>';
          }).join('') : '<small>Is bill ke items available nahi hain.</small>') +
          '<div class="grid"><div><label>Theli / katte ki ginti</label><input data-counter-pack-bags type="number" min="0" max="1000" step="1" value="' + Math.max(0, Number(sale.packing_bag_count || 0)) + '"></div><div><label>Packing note (optional)</label><input data-counter-pack-note maxlength="300" value="' + esc(sale.packing_note || '') + '" placeholder="Jaise: Tel alag theli mein"></div></div><div class="form-actions"><button type="button" class="btn gold tiny" data-counter-pack-save>Save Packing Checklist</button><span class="hint">' + (sale.packing_verified_at ? 'Verified ' + new Date(sale.packing_verified_at).toLocaleString('en-IN') : 'All quantities verify karne par packed mark hoga.') + '</span></div></div>';
      }).join('') : '<div class="notice">Abhi koi saved counter bill nahi hai.</div>';
    } catch (error) {
      host.textContent = 'Counter packing list load nahi hui: ' + (error.message || 'Unknown error');
    }
  }

  $('refreshCounterPacking').addEventListener('click', load);
  panel.addEventListener('click', async event => {
    const button = event.target.closest('[data-counter-pack-save]');
    if (!button) return;
    const card = button.closest('[data-counter-sale]');
    const checklist = [...card.querySelectorAll('[data-counter-pack-check]')].map(check => {
      const qtyInput = card.querySelector('[data-counter-pack-qty="' + CSS.escape(check.dataset.counterPackCheck) + '"]');
      const quantity = Number(qtyInput?.value || 0);
      return { item_id: check.dataset.counterPackCheck, packed_quantity: check.checked ? quantity : 0 };
    });
    const bags = Number(card.querySelector('[data-counter-pack-bags]')?.value || 0);
    const note = card.querySelector('[data-counter-pack-note]')?.value || '';
    if (!Number.isInteger(bags) || bags < 0 || bags > 1000) { alert('Theli/katte ki ginti 0 se 1000 ke beech dalein.'); return; }
    if (checklist.some(row => !Number.isFinite(row.packed_quantity) || row.packed_quantity < 0)) { alert('Packed quantity sahi bharein.'); return; }
    button.disabled = true;
    try {
      const { data, error } = await client.rpc('admin_update_counter_sale_packing', {
        p_sale_id: card.dataset.counterSale, p_checklist: checklist, p_bag_count: bags, p_note: note
      });
      if (error) throw error;
      alert(data?.packing_complete ? '✓ Counter bill packing complete.' : 'Packing progress save ho gaya. Kuch items pending hain.');
      await load();
    } catch (error) {
      alert('Packing save nahi hui: ' + (error.message || 'Unknown error'));
    } finally { button.disabled = false; }
  });

  document.addEventListener('click', event => {
    if (event.target?.id === 'saveCounterSale') setTimeout(load, 1800);
  }, true);
  load();
})();
