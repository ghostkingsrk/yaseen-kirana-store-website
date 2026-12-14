const cashbookSupabase = window.__storeSupabase;
const cashbook$ = id => document.getElementById(id);
const indiaDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
let cashbookDay = null;
let cashbookRows = [];
let cashbookUpiOrderRows = [];
let cashbookUpiCounterRows = [];
let cashbookLoading = false;

function cashbookEscape(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;').replace(/'/g, '&#39;');
}
function cashbookMoney(value) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value) || 0);
}
function cashbookMessage(text, ok = false) {
  const node = cashbook$('cashbookMsg');
  if (!node) return;
  node.textContent = text;
  node.style.color = ok ? '#286341' : '#a33b32';
}
function cashbookCashSale() {
  const opening = Number(cashbook$('cashbookOpening')?.value);
  const closingText = cashbook$('cashbookClosing')?.value?.trim() ?? '';
  const closing = Number(closingText);
  const expenses = cashbookRows.filter(row => row.entry_type === 'expense').reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const income = cashbookRows.filter(row => row.entry_type === 'income').reduce((sum, row) => sum + Number(row.amount || 0), 0);
  return closingText !== '' && Number.isFinite(opening) && Number.isFinite(closing)
    ? closing + expenses - income - opening
    : null;
}
function cashbookUpiSaleTotal() {
  return [...cashbookUpiOrderRows, ...cashbookUpiCounterRows].reduce((sum, row) => sum + Number(row.total || 0), 0);
}
function cashbookActualSale() {
  const cashSale = cashbookCashSale();
  return cashSale === null ? null : cashSale + cashbookUpiSaleTotal();
}
function cashbookRender() {
  const opening = Number(cashbook$('cashbookOpening')?.value) || 0;
  const expenses = cashbookRows.filter(row => row.entry_type === 'expense').reduce((sum, row) => sum + Number(row.amount || 0), 0);
  const cashSale = cashbookCashSale();
  const actualSale = cashbookActualSale();
  cashbook$('cashbookOpeningSummary').textContent = cashbookMoney(opening);
  const income = cashbookRows.filter(row => row.entry_type === 'income').reduce((sum, row) => sum + Number(row.amount || 0), 0);
  cashbook$('cashbookExpenseSummary').textContent = cashbookMoney(expenses);
  cashbook$('cashbookIncomeSummary').textContent = cashbookMoney(income);
  cashbook$('cashbookUpiSaleSummary').textContent = cashbookMoney(cashbookUpiSaleTotal());
  cashbook$('cashbookSaleSummary').textContent = actualSale === null
    ? 'Closing cash save karein · UPI ' + cashbookMoney(cashbookUpiSaleTotal())
    : cashbookMoney(actualSale) + ' (Cash ' + cashbookMoney(cashSale) + ' + UPI ' + cashbookMoney(cashbookUpiSaleTotal()) + ')';
  const verifiedUpiRows = [
    ...cashbookUpiOrderRows.map(row => ({ ...row, saleLabel: 'Online Order #' + row.order_number })),
    ...cashbookUpiCounterRows.map(row => ({ ...row, saleLabel: 'Counter Bill #' + String(row.counter_number).padStart(5, '0') }))
  ].sort((a, b) => new Date(b.paid_at || 0) - new Date(a.paid_at || 0));
  cashbook$('cashbookUpiSaleList').innerHTML = verifiedUpiRows.length
    ? verifiedUpiRows.map(row => '<div class="row"><div><b>' + cashbookEscape(row.saleLabel) + ' · ' + cashbookEscape(row.customer_name || 'Customer') + '</b><small>' + cashbookEscape((row.paid_at || '').replace('T', ' ').slice(0, 16)) + (row.payment_reference ? '<br>UTR: ' + cashbookEscape(row.payment_reference) : '') + '</small></div><b>' + cashbookMoney(row.total) + '</b></div>').join('')
    : '<p class="muted">Is date par koi UPI payment verify nahi hui.</p>';
  cashbook$('cashbookExpenseList').innerHTML = cashbookRows.length
    ? cashbookRows.map(row => { const isIncome = row.entry_type === 'income'; return '<div class="row"><div><b>' + cashbookEscape(row.category || (isIncome ? 'Income' : 'Expense')) + ' · ' + (isIncome ? 'Income' : 'Expense') + '</b><small>' + cashbookEscape(row.description || '') + '<br>' + cashbookEscape((row.created_at || '').replace('T', ' ').slice(0, 16)) + '</small></div><div style="text-align:right"><b style="color:' + (isIncome ? '#286341' : '#a33b32') + '">' + (isIncome ? '+' : '−') + cashbookMoney(row.amount) + '</b><br><button class="btn light tiny" type="button" data-cashbook-void="' + cashbookEscape(row.id) + '">Void</button></div></div>'; }).join('')
    : '<p class="muted">Is date par abhi koi income ya expense entry nahi hai.</p>';
}
async function cashbookLoad() {
  if (!cashbookSupabase || cashbookLoading) return;
  const date = cashbook$('cashbookDate').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00'))) {
    cashbookMessage('Valid date YYYY-MM-DD format mein bharein.');
    return;
  }
  cashbookLoading = true;
  cashbookMessage('Cashbook load ho raha hai…', true);
  try {
    const start = new Date(date + 'T00:00:00+05:30');
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const [{ data: day, error: dayError }, { data: expenses, error: expenseError }, { data: upiOrders, error: upiOrderError }, { data: upiCounterSales, error: upiCounterError }] = await Promise.all([
      cashbookSupabase.from('store_cashbook_days').select('id,business_date,opening_cash,closing_cash').eq('business_date', date).maybeSingle(),
      cashbookSupabase.from('store_cashbook_entries').select('id,entry_type,category,description,amount,created_at').eq('business_date', date).eq('is_voided', false).order('created_at', { ascending: false }),
      cashbookSupabase.from('store_orders').select('id,order_number,customer_name,total,paid_at,payment_reference').eq('payment_method', 'upi').eq('payment_status', 'paid').neq('order_status', 'cancelled').gte('paid_at', start.toISOString()).lt('paid_at', end.toISOString()).order('paid_at', { ascending: false }),
      cashbookSupabase.from('store_counter_sales').select('id,counter_number,customer_name,total,payment_method,payment_breakdown,paid_at,payment_reference').in('payment_method', ['upi','split']).eq('payment_status', 'paid').gte('paid_at', start.toISOString()).lt('paid_at', end.toISOString()).order('paid_at', { ascending: false })
    ]);
    if (dayError) throw dayError;
    if (expenseError) throw expenseError;
    if (upiOrderError) throw upiOrderError;
    if (upiCounterError) throw upiCounterError;
    cashbookDay = day || null;
    cashbookRows = expenses || [];
    cashbookUpiOrderRows = upiOrders || [];
    cashbookUpiCounterRows = (upiCounterSales || []).flatMap(row => {
      const method = String(row.payment_method || '').toLowerCase();
      const upiAmount = method === 'upi'
        ? Number(row.total || 0)
        : (Array.isArray(row.payment_breakdown) ? row.payment_breakdown : [])
            .filter(part => String(part.method || '').toLowerCase() === 'upi')
            .reduce((sum, part) => sum + Number(part.amount || 0), 0);
      return upiAmount > 0 ? [{ ...row, total: upiAmount }] : [];
    });
    if (cashbookDay) {
      cashbook$('cashbookOpening').value = String(cashbookDay.opening_cash ?? 0);
      cashbook$('cashbookClosing').value = cashbookDay.closing_cash == null ? '' : String(cashbookDay.closing_cash);
    } else {
      const { data: previous, error: previousError } = await cashbookSupabase.from('store_cashbook_days')
        .select('business_date,closing_cash').lt('business_date', date).not('closing_cash', 'is', null)
        .order('business_date', { ascending: false }).limit(1).maybeSingle();
      if (previousError) throw previousError;
      cashbook$('cashbookOpening').value = String(previous?.closing_cash ?? 0);
      cashbook$('cashbookClosing').value = '';
    }
    cashbookRender();
    cashbookMessage('Cashbook load ho gaya.', true);
  } catch (error) {
    cashbookMessage(error?.message || 'Cashbook load nahi hua. Retry karein.');
  } finally {
    cashbookLoading = false;
  }
}
async function cashbookEnsureDay() {
  const opening = Number(cashbook$('cashbookOpening').value);
  if (!Number.isFinite(opening) || opening < 0) throw new Error('Opening cash 0 ya positive amount hona chahiye.');
  const user = (await cashbookSupabase.auth.getUser()).data.user;
  if (cashbookDay?.id) {
    const { data, error } = await cashbookSupabase.from('store_cashbook_days').update({
      opening_cash: opening, updated_by: user.id, updated_at: new Date().toISOString()
    }).eq('id', cashbookDay.id).select('id,business_date,opening_cash,closing_cash').single();
    if (error) throw error;
    cashbookDay = data;
    return data;
  }
  const { data, error } = await cashbookSupabase.from('store_cashbook_days')
    .insert({ business_date: cashbook$('cashbookDate').value, opening_cash: opening }).select('id,business_date,opening_cash,closing_cash').single();
  if (error) throw error;
  cashbookDay = data;
  return data;
}
cashbook$('cashbookDate').value = indiaDate();
cashbook$('cashbookDate').addEventListener('change', cashbookLoad);
cashbook$('cashbookOpening').addEventListener('input', cashbookRender);
cashbook$('cashbookClosing').addEventListener('input', cashbookRender);
cashbook$('cashbookRefresh').addEventListener('click', cashbookLoad);
cashbook$('cashbookSaveClosing').addEventListener('click', async () => {
  const button = cashbook$('cashbookSaveClosing');
  button.disabled = true;
  try {
    const opening = Number(cashbook$('cashbookOpening').value);
    const closing = Number(cashbook$('cashbookClosing').value);
    if (!Number.isFinite(opening) || opening < 0 || !Number.isFinite(closing) || closing < 0 || cashbook$('cashbookClosing').value.trim() === '') {
      throw new Error('Opening aur closing cash dono 0 ya positive valid amount hone chahiye.');
    }
    const user = (await cashbookSupabase.auth.getUser()).data.user;
    const day = await cashbookEnsureDay();
    const { data, error } = await cashbookSupabase.from('store_cashbook_days').update({
      opening_cash: opening, closing_cash: closing, updated_by: user.id, updated_at: new Date().toISOString()
    }).eq('id', day.id).select('id,business_date,opening_cash,closing_cash').single();
    if (error) throw error;
    cashbookDay = data;
    cashbookRender();
    cashbookMessage('Closing cash save ho gaya. Total actual sale (cash + verified UPI): ' + cashbookMoney(closing + cashbookRows.reduce((sum, row) => sum + Number(row.amount || 0), 0) - opening + cashbookUpiSaleTotal()), true);
  } catch (error) {
    cashbookMessage(error?.message || 'Closing cash save nahi hua.');
  } finally { button.disabled = false; }
});
cashbook$('cashbookExpenseForm').addEventListener('submit', async event => {
  event.preventDefault();
  const button = cashbook$('cashbookAddExpense');
  button.disabled = true;
  try {
    const entryType = cashbook$('cashbookEntryType').value;
    const category = cashbook$('cashbookCategory').value.trim();
    const description = cashbook$('cashbookDescription').value.trim() || category;
    const amount = Number(cashbook$('cashbookAmount').value);
    if (!category || !['income','expense'].includes(entryType) || !Number.isFinite(amount) || amount <= 0) throw new Error('Entry ka naam aur positive amount bharein.');
    await cashbookEnsureDay();
    const { error } = await cashbookSupabase.from('store_cashbook_entries').insert({
      business_date: cashbook$('cashbookDate').value, entry_type: entryType,
      category, description, amount
    });
    if (error) throw error;
    cashbook$('cashbookExpenseForm').reset();
    cashbook$('cashbookCategory').value = 'Stock Purchase';
    await cashbookLoad();
    cashbookMessage((entryType === 'income' ? 'Income' : 'Kharcha') + ' entry save ho gayi.', true);
  } catch (error) {
    cashbookMessage(error?.message || 'Kharcha save nahi hua.');
  } finally { button.disabled = false; }
});
cashbook$('cashbookExpenseList').addEventListener('click', async event => {
  const button = event.target.closest('[data-cashbook-void]');
  if (!button || !confirm('Is entry ko void karna hai? Record audit ke liye safe rahega.')) return;
  button.disabled = true;
  try {
    const user = (await cashbookSupabase.auth.getUser()).data.user;
    const { error } = await cashbookSupabase.from('store_cashbook_entries').update({
      is_voided: true, voided_at: new Date().toISOString(), voided_by: user.id
    }).eq('id', button.dataset.cashbookVoid);
    if (error) throw error;
    await cashbookLoad();
    cashbookMessage('Entry void ho gayi; purana record audit ke liye safe hai.', true);
  } catch (error) {
    cashbookMessage(error?.message || 'Entry void nahi hui.');
    button.disabled = false;
  }
});
window.loadCashbook = cashbookLoad;
document.querySelector('[data-tab="cashbook"]')?.addEventListener('click', cashbookLoad);
