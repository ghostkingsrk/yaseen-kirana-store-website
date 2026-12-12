package `in`.yaseenkirana.admin

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessaging
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.barcode.common.Barcode
import java.util.UUID
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import `in`.yaseenkirana.core.SupabaseAuthClient
import `in`.yaseenkirana.core.StoreFcmRegistration
import `in`.yaseenkirana.core.StoreRepository
import `in`.yaseenkirana.core.SupabaseRestClient
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

class MainActivity : ComponentActivity() {
    private lateinit var auth: SupabaseAuthClient
    private var pendingOrderId by mutableStateOf("")
    private var scannedBarcode by mutableStateOf("")

    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        auth = SupabaseAuthClient(this)
        handleNotificationIntent(intent)
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (!auth.currentAccessToken().isNullOrBlank()) registerFcm()
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = androidx.compose.ui.graphics.Color(0xFF173D32), secondary = androidx.compose.ui.graphics.Color(0xFFC9A96E))) {
                AdminApp(auth, pendingOrderId, scannedBarcode, onScanBarcode = { launchBarcodeScanner() }, onSignedIn = { registerFcm() }, onSignOut = { auth.signOut(); pendingOrderId = ""; scannedBarcode = "" })
            }
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNotificationIntent(intent)
    }

    private fun handleNotificationIntent(intent: android.content.Intent?) {
        pendingOrderId = intent?.getStringExtra("order_id").orEmpty()
    }

    private fun launchBarcodeScanner() {
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_ALL_FORMATS).build()
        GmsBarcodeScanning.getClient(this, options).startScan().addOnSuccessListener { barcode -> scannedBarcode = barcode.rawValue.orEmpty() }
    }

    private fun registerFcm() {
        FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
            StoreFcmRegistration.register(this, token, "admin")
        }
    }
}

@Composable
private fun AdminApp(auth: SupabaseAuthClient, orderId: String, scannedBarcode: String, onScanBarcode: () -> Unit, onSignedIn: () -> Unit, onSignOut: () -> Unit) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var loggedIn by remember { mutableStateOf(!auth.currentAccessToken().isNullOrBlank()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var orders by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var orderError by remember { mutableStateOf("") }
    var ordersLoading by remember { mutableStateOf(false) }
    var selectedOrder by remember { mutableStateOf<JSONObject?>(null) }
    var paymentSettings by remember { mutableStateOf<JSONObject?>(null) }
    var settingsLoading by remember { mutableStateOf(false) }
    var settingsError by remember { mutableStateOf("") }
    var selectedModule by remember { mutableStateOf("") }
    var barcodeMessage by remember { mutableStateOf("") }
    var counterItems by remember { mutableStateOf<List<CounterCartItem>>(emptyList()) }
    var counterBusy by remember { mutableStateOf(false) }
    var counterPayment by remember { mutableStateOf("cash") }
    var counterCustomer by remember { mutableStateOf("") }
    var counterMobile by remember { mutableStateOf("") }
    var counterNotes by remember { mutableStateOf("") }
    var savedCounterBill by remember { mutableStateOf<JSONObject?>(null) }
    val scope = rememberCoroutineScope()
    val repository = remember(auth) { StoreRepository(SupabaseRestClient(accessToken = { auth.currentAccessToken() })) }

    suspend fun refreshOrders() {
        ordersLoading = true
        try {
            val rows = repository.adminOrders()
            orders = (0 until rows.length()).map { rows.getJSONObject(it) }
            selectedOrder?.let { old ->
                selectedOrder = orders.firstOrNull { it.optString("id") == old.optString("id") }
            }
            orderError = ""
        } catch (e: Exception) {
            orderError = e.message ?: "Orders load nahi hue."
        } finally {
            ordersLoading = false
        }
    }

    LaunchedEffect(loggedIn) {
        if (loggedIn) refreshOrders()
    }

    LaunchedEffect(scannedBarcode) {
        if (scannedBarcode.isNotBlank() && loggedIn) {
            try {
                val row = repository.findCounterBarcode(scannedBarcode)
                if (row == null) barcodeMessage = "Barcode $scannedBarcode catalog mein nahi mila. Barcode mapping add karein."
                else {
                    val id = row.optString("id")
                    val existing = counterItems.indexOfFirst { it.barcodeId == id }
                    counterItems = if (existing >= 0) counterItems.mapIndexed { i, item -> if (i == existing) item.copy(quantity = item.quantity + 1.0) else item }
                    else counterItems + CounterCartItem(id, scannedBarcode, row.optString("product_name"), row.optString("unit"), row.optDouble("unit_price"), 1.0)
                    barcodeMessage = "${row.optString("product_name")} bill mein add ho gaya."
                }
            } catch (e: Exception) { barcodeMessage = e.message ?: "Barcode lookup fail hua." }
        }
    }

    LaunchedEffect(selectedOrder?.optString("id")) {
        paymentSettings = null
        settingsError = ""
        if (selectedOrder != null) {
            settingsLoading = true
            try {
                val rows = repository.paymentSettings()
                paymentSettings = if (rows.length() > 0) rows.getJSONObject(0) else JSONObject()
            } catch (e: Exception) {
                settingsError = e.message ?: "UPI settings load nahi hui."
            } finally {
                settingsLoading = false
            }
        }
    }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("Yaseen Kirana Store", style = MaterialTheme.typography.headlineMedium)
            Text("ADMIN CONTROL PANEL", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
            if (!loggedIn) {
                Text("Secure Admin Login", style = MaterialTheme.typography.titleLarge)
                OutlinedTextField(email, { email = it }, label = { Text("Admin email") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(password, { password = it }, label = { Text("Password") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                if (error.isNotBlank()) Text(error, color = MaterialTheme.colorScheme.error)
                Button(onClick = {
                    busy = true; error = ""
                    scope.launch {
                        try { auth.signInAdmin(email, password); loggedIn = true; onSignedIn() }
                        catch (e: Exception) { error = e.message ?: "Login nahi ho paya." }
                        finally { busy = false }
                    }
                }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text(if (busy) "Please wait..." else "Secure Login") }
                Text("Sirf store_admin_users mein registered Supabase admin account ko access milega.", style = MaterialTheme.typography.bodySmall)
            } else {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Store Dashboard", style = MaterialTheme.typography.titleLarge)
                    TextButton(onClick = { loggedIn = false; selectedOrder = null; onSignOut() }) { Text("Logout") }
                }
                if (orderId.isNotBlank()) {
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer), modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(14.dp)) {
                            Text("Notification se khola gaya order", style = MaterialTheme.typography.titleMedium)
                            Text(orderId, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
                Text("Customer Orders", style = MaterialTheme.typography.titleLarge)
                Button(onClick = { scope.launch { refreshOrders() } }, enabled = !ordersLoading) {
                    Text(if (ordersLoading) "Refreshing..." else "Refresh Orders")
                }
                if (orderError.isNotBlank()) Text(orderError, color = MaterialTheme.colorScheme.error)
                if (orders.isEmpty() && !ordersLoading) Text("Abhi koi order nahi mila.", style = MaterialTheme.typography.bodySmall)
                orders.forEach { order ->
                    val id = order.optString("id")
                    val isSelected = selectedOrder?.optString("id") == id
                    Card(
                        modifier = Modifier.fillMaxWidth().clickable { selectedOrder = order },
                        colors = CardDefaults.cardColors(containerColor = if (isSelected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surface)
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text("Order #${order.optString("order_number")}", style = MaterialTheme.typography.titleMedium)
                            Text("${order.optString("customer_name")} • ₹${money(order.optString("total"))}")
                            Text("${order.optString("order_status")} • ${order.optString("payment_method").uppercase(Locale.ROOT)} • ${order.optString("payment_status").uppercase(Locale.ROOT)}", style = MaterialTheme.typography.bodySmall)
                            Text(if (isSelected) "Order details neeche khule hain" else "Tap karke order details dekhein", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }

                selectedOrder?.let { order ->
                    Divider()
                    Text("Order Details · #${order.optString("order_number")}", style = MaterialTheme.typography.titleLarge)
                    Text("Customer: ${order.optString("customer_name")}")
                    Text("Mobile: ${order.optString("customer_mobile")}")
                    Text("Order total: ₹${money(order.optString("total"))}", style = MaterialTheme.typography.titleMedium)
                    Text("Payment: ${order.optString("payment_method").uppercase(Locale.ROOT)} · ${order.optString("payment_status").uppercase(Locale.ROOT)}")
                    val items = order.optJSONArray("items")
                    if (items != null) {
                        for (i in 0 until items.length()) {
                            val item = items.optJSONObject(i) ?: continue
                            Text("• ${item.optString("product_name")}  × ${item.optString("quantity")}  — ₹${money(item.optString("line_total"))}", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    when {
                        order.optString("payment_status").equals("paid", ignoreCase = true) -> {
                            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer), modifier = Modifier.fillMaxWidth()) {
                                Text("✓ Payment Paid — QR ki zaroorat nahi hai.", Modifier.padding(14.dp), color = MaterialTheme.colorScheme.primary)
                            }
                        }
                        settingsLoading -> CircularProgressIndicator()
                        settingsError.isNotBlank() -> Text("UPI settings error: $settingsError", color = MaterialTheme.colorScheme.error)
                        paymentSettings != null -> {
                            val settings = paymentSettings!!
                            val upiEnabled = settings.optBoolean("upi_enabled", false)
                            val upiId = settings.optString("upi_id").trim()
                            val payee = settings.optString("payee_name").ifBlank { "Yaseen Kirana Store" }
                            val amount = order.optDouble("total", 0.0)
                            when {
                                !upiEnabled -> Text("Customer app mein UPI payment disabled hai; QR available nahi hai.", color = MaterialTheme.colorScheme.error)
                                upiId.isBlank() -> Text("Customer bill ka payment QR banane ke liye Admin UPI Settings mein UPI ID save karein.", color = MaterialTheme.colorScheme.error)
                                amount <= 0.0 -> Text("Order amount valid nahi hai; QR generate nahi hua.", color = MaterialTheme.colorScheme.error)
                                else -> {
                                    val upiUri = remember(order.optString("id"), upiId, payee, amount) {
                                        Uri.Builder().scheme("upi").authority("pay")
                                            .appendQueryParameter("pa", upiId)
                                            .appendQueryParameter("pn", payee)
                                            .appendQueryParameter("am", String.format(Locale.US, "%.2f", amount))
                                            .appendQueryParameter("cu", "INR")
                                            .appendQueryParameter("tn", "Yaseen Order ${order.optString("order_number")}")
                                            .build().toString()
                                    }
                                    val qr = remember(upiUri) { createQrBitmap(upiUri) }
                                    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                                        Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                            Text("Customer Bill Payment QR", style = MaterialTheme.typography.titleLarge)
                                            Text("Customer ke bill wala same QR · exact order amount", style = MaterialTheme.typography.bodySmall)
                                            if (qr != null) {
                                                Image(bitmap = qr.asImageBitmap(), contentDescription = "UPI payment QR for ₹${money(amount)}", modifier = Modifier.size(240.dp))
                                                Text("₹${money(amount)}", style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.primary)
                                                Text(payee, style = MaterialTheme.typography.titleMedium)
                                                Text(upiId, style = MaterialTheme.typography.bodySmall)
                                                Text("Customer bill ki tarah isi order ka exact ₹${money(amount)} UPI QR.", style = MaterialTheme.typography.bodySmall)
                                            } else {
                                                Text("QR generate nahi ho paya. Order refresh karke dobara dekhein.", color = MaterialTheme.colorScheme.error)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                val modules = listOf("Products & Pricing", "Categories", "Offers & Banners", "Delivery Management", "Offline Barcode Billing", "Inventory & Sales", "Customer Complaints", "Shop Control", "UPI Payment Settings", "Notification History")
                modules.forEach { name ->
                    Card(Modifier.fillMaxWidth().clickable { selectedModule = if (selectedModule == name) "" else name }) {
                        Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(name, style = MaterialTheme.typography.titleMedium)
                            Text(if (selectedModule == name) "⌄" else "›", color = MaterialTheme.colorScheme.primary)
                        }
                    }
                }
                if (selectedModule == "Offline Barcode Billing") {
                    Divider()
                    Text("Counter Barcode Billing", style = MaterialTheme.typography.titleLarge)
                    Text("Phone camera se product barcode scan karein. Scanned item bill mein add hoga; quantity aur payment confirm karke sale save karein.", style = MaterialTheme.typography.bodySmall)
                    Button(onClick = onScanBarcode, modifier = Modifier.fillMaxWidth()) { Text("Scan Product Barcode") }
                    if (barcodeMessage.isNotBlank()) Text(barcodeMessage, color = MaterialTheme.colorScheme.primary)
                    if (counterItems.isEmpty()) Text("Bill abhi khaali hai.")
                    counterItems.forEachIndexed { index, item ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(12.dp)) {
                                Text(item.name, style = MaterialTheme.typography.titleMedium)
                                Text("₹${money(item.price)} / ${item.unit}  •  ${item.barcode}")
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    TextButton(onClick = { counterItems = counterItems.mapIndexed { i, it -> if (i == index) it.copy(quantity = (it.quantity - 1).coerceAtLeast(0.0)) else it }.filter { it.quantity > 0 } }) { Text("−") }
                                    Text(item.quantity.toString())
                                    TextButton(onClick = { counterItems = counterItems.mapIndexed { i, it -> if (i == index) it.copy(quantity = it.quantity + 1.0) else it } }) { Text("+") }
                                    Spacer(Modifier.weight(1f))
                                    Text("₹${money(item.price * item.quantity)}")
                                }
                            }
                        }
                    }
                    val billTotal = counterItems.sumOf { it.price * it.quantity }
                    OutlinedTextField(counterCustomer, { counterCustomer = it }, label = { Text("Customer name (optional)") }, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(counterMobile, { counterMobile = it }, label = { Text("Mobile (optional)") }, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(counterNotes, { counterNotes = it }, label = { Text("Bill notes (optional)") }, modifier = Modifier.fillMaxWidth())
                    Text("Payment method", style = MaterialTheme.typography.titleSmall)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("cash", "upi", "card").forEach { method ->
                            FilterChip(selected = counterPayment == method, onClick = { counterPayment = method }, label = { Text(method.uppercase(Locale.ROOT)) })
                        }
                    }
                    Text("Total: ₹${money(billTotal)}", style = MaterialTheme.typography.headlineSmall)
                    Button(onClick = {
                        counterBusy = true
                        scope.launch {
                            try {
                                val items = JSONArray()
                                counterItems.forEach { item ->
                                    items.put(JSONObject().put("product_id", JSONObject.NULL).put("product_name", item.name)
                                        .put("unit", item.unit).put("quantity", item.quantity).put("unit_price", item.price)
                                        .put("line_total", item.price * item.quantity).put("is_custom", false))
                                }
                                val sale = repository.createCounterSale(UUID.randomUUID().toString(), if (counterCustomer.isBlank()) JSONObject.NULL else counterCustomer, if (counterMobile.isBlank()) JSONObject.NULL else counterMobile, counterPayment, "paid", if (counterNotes.isBlank()) JSONObject.NULL else counterNotes, items)
                                savedCounterBill = sale
                                counterItems = emptyList(); counterCustomer = ""; counterMobile = ""; counterNotes = ""
                                barcodeMessage = "Counter bill #${sale.optString("counter_number")} successfully save ho gaya. Bill barcode ready hai."
                            } catch (e: Exception) { barcodeMessage = e.message ?: "Sale save nahi hui." }
                            finally { counterBusy = false }
                        }
                    }, enabled = counterItems.isNotEmpty() && !counterBusy, modifier = Modifier.fillMaxWidth()) { Text(if (counterBusy) "Saving..." else "Save Counter Bill") }
                    savedCounterBill?.let { bill ->
                        val billNo = bill.optString("counter_number")
                        val billCode = "YKS-BILL-$billNo"
                        val barcode = remember(billCode) { createBillBarcodeBitmap(billCode) }
                        Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                            Column(Modifier.fillMaxWidth().padding(14.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text("Saved Counter Bill", style = MaterialTheme.typography.titleLarge)
                                Text("Bill #$billNo", style = MaterialTheme.typography.titleMedium)
                                Text("Total: ₹${money(bill.optString("total"))}", style = MaterialTheme.typography.headlineSmall)
                                if (barcode != null) Image(bitmap = barcode.asImageBitmap(), contentDescription = "Barcode for counter bill $billNo", modifier = Modifier.fillMaxWidth().height(110.dp))
                                Text(billCode, style = MaterialTheme.typography.labelLarge)
                                Text("Bill ID: ${bill.optString("id")}", style = MaterialTheme.typography.bodySmall)
                                Text("Is unique barcode ko receipt par print/attach karke bill reference ke liye use kar sakte hain.", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                    TextButton(onClick = { counterItems = emptyList(); barcodeMessage = "Current bill clear ho gaya." }) { Text("Clear Bill") }
                    Text("Note: is build mein scan aur online sale-save working hain. Network na hone par sale queue/sync abhi add nahi hui.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
                Text("Admin order details now include the exact-amount UPI payment QR for unpaid UPI orders.", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

private data class CounterCartItem(val barcodeId: String, val barcode: String, val name: String, val unit: String, val price: Double, val quantity: Double)

private fun money(value: Double): String = String.format(Locale.US, "%.2f", value)

private fun money(value: String): String {
    val amount = value.toDoubleOrNull() ?: 0.0
    return String.format(Locale.US, "%.2f", amount)
}

private fun createBillBarcodeBitmap(contents: String): Bitmap? = try {
    val matrix = com.google.zxing.oned.Code128Writer().encode(contents, BarcodeFormat.CODE_128, 1000, 240)
    Bitmap.createBitmap(matrix.width, matrix.height, Bitmap.Config.ARGB_8888).also { bitmap ->
        for (x in 0 until matrix.width) for (y in 0 until matrix.height) {
            bitmap.setPixel(x, y, if (matrix[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
        }
    }
} catch (_: Exception) { null }

private fun createQrBitmap(contents: String): Bitmap? = try {
    val hints = mapOf(
        EncodeHintType.MARGIN to 2,
        EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M
    )
    val matrix = QRCodeWriter().encode(contents, BarcodeFormat.QR_CODE, 720, 720, hints)
    val bitmap = Bitmap.createBitmap(matrix.width, matrix.height, Bitmap.Config.ARGB_8888)
    for (x in 0 until matrix.width) {
        for (y in 0 until matrix.height) {
            bitmap.setPixel(x, y, if (matrix[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
        }
    }
    bitmap
} catch (_: Exception) {
    null
}
