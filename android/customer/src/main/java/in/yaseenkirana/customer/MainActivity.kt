package `in`.yaseenkirana.customer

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
import coil.compose.AsyncImage
import androidx.compose.foundation.horizontalScroll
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
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import `in`.yaseenkirana.core.StoreFcmRegistration
import `in`.yaseenkirana.core.StoreRepository
import `in`.yaseenkirana.core.SupabaseRestClient
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

class MainActivity : ComponentActivity() {
    private var orderId by mutableStateOf("")
    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        orderId = intent?.getStringExtra("order_id").orEmpty()
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        registerFcm()
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = androidx.compose.ui.graphics.Color(0xFF173D32), secondary = androidx.compose.ui.graphics.Color(0xFFC9A96E))) { CustomerApp(orderId) }
        }
    }
    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent); setIntent(intent); orderId = intent.getStringExtra("order_id").orEmpty()
    }
    private fun registerFcm() {
        FirebaseMessaging.getInstance().token.addOnSuccessListener { StoreFcmRegistration.register(this, it, "customer") }
    }
}

private data class ProductRow(val id: String, val categoryId: String, val name: String, val detail: String, val price: Double, val mrp: Double, val unit: String, val image: String, val featured: Boolean)
private data class StoreBanner(val title: String, val subtitle: String, val image: String)
private data class StoreOffer(val title: String, val description: String, val minimum: Double, val kind: String, val rewardPrice: Double)
private data class CategoryRow(val id: String, val name: String)
private data class CustomerOrder(val id: String, val number: String, val total: String, val status: String, val paymentStatus: String, val items: String)

@Composable
private fun CustomerApp(orderId: String) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val prefs = remember { context.getSharedPreferences("yaseen_store_session", 0) }
    val scope = rememberCoroutineScope()
    val repository = remember { StoreRepository(SupabaseRestClient()) }
    var mobile by remember { mutableStateOf(prefs.getString("customer_mobile", "").orEmpty()) }
    var customerName by remember { mutableStateOf(prefs.getString("customer_name", "").orEmpty()) }
    var search by remember { mutableStateOf("") }
    var categories by remember { mutableStateOf<List<CategoryRow>>(emptyList()) }
    var banners by remember { mutableStateOf<List<StoreBanner>>(emptyList()) }
    var offers by remember { mutableStateOf<List<StoreOffer>>(emptyList()) }
    var shopOpen by remember { mutableStateOf(true) }
    var deliveryEnabled by remember { mutableStateOf(true) }
    var pickupEnabled by remember { mutableStateOf(true) }
    var shopNotice by remember { mutableStateOf("") }
    var products by remember { mutableStateOf<List<ProductRow>>(emptyList()) }
    var selectedCategory by remember { mutableStateOf("") }
    var cart by remember { mutableStateOf<Map<String, Int>>(emptyMap()) }
    var loading by remember { mutableStateOf(true) }
    var orders by remember { mutableStateOf<List<CustomerOrder>>(emptyList()) }
    var orderLoading by remember { mutableStateOf(false) }
    var checkoutOpen by remember { mutableStateOf(false) }
    var orderType by remember { mutableStateOf("home_delivery") }
    var address by remember { mutableStateOf(prefs.getString("customer_address", "").orEmpty()) }
    var pickupTime by remember { mutableStateOf("") }
    var paymentMethod by remember { mutableStateOf("upi") }
    var note by remember { mutableStateOf("") }
    var placingOrder by remember { mutableStateOf(false) }
    var paymentSettings by remember { mutableStateOf<JSONObject?>(null) }
    var message by remember { mutableStateOf("Store se products load ho rahe hain...") }

    fun persistCart(next: Map<String, Int>) {
        cart = next.filterValues { it > 0 }
        val saved = JSONObject()
        cart.forEach { (id, qty) -> saved.put(id, qty) }
        prefs.edit().putString("customer_cart", saved.toString()).apply()
    }

    suspend fun loadOrders() {
        orderLoading = true
        try {
            val found = repository.customerOrders(mobile)
            orders = (0 until found.length()).map { i ->
                val o = found.getJSONObject(i)
                val itemRows = o.optJSONArray("items")
                val summary = if (itemRows == null) "" else (0 until itemRows.length()).mapNotNull { n ->
                    val item = itemRows.optJSONObject(n) ?: return@mapNotNull null
                    item.optString("product_name") + " × " + item.optString("quantity") + " = ₹" + item.optString("line_total")
                }.joinToString("\n")
                CustomerOrder(o.optString("id"), o.optString("order_number"), o.optString("total"), o.optString("order_status"), o.optString("payment_status", "pending"), summary)
            }
            prefs.edit().putString("customer_mobile", mobile.filter(Char::isDigit)).apply()
            val settings = repository.paymentSettings()
            paymentSettings = if (settings.length() > 0) settings.getJSONObject(0) else JSONObject()
            message = if (orders.isEmpty()) "Is mobile par abhi order nahi mila." else "Aapke orders load ho gaye."
        } catch (e: Exception) {
            message = "Orders load nahi hue: " + (e.message ?: "Dobara try karein.")
        } finally { orderLoading = false }
    }

    LaunchedEffect(Unit) {
        try {
            val saved = JSONObject(prefs.getString("customer_cart", "{}") ?: "{}")
            val restored = mutableMapOf<String, Int>()
            saved.keys().forEach { key -> saved.optInt(key, 0).takeIf { it > 0 }?.let { restored[key] = it } }
            cart = restored
        } catch (_: Exception) { cart = emptyMap() }
        try {
            val cats = repository.categories()
            categories = (0 until cats.length()).map { i ->
                val row = cats.getJSONObject(i)
                CategoryRow(row.optString("id"), row.optString("name_hi").ifBlank { row.optString("name_en") })
            }
            val rows = repository.products()
            products = (0 until rows.length()).map { i ->
                val row = rows.getJSONObject(i)
                ProductRow(row.optString("id"), row.optString("category_id"), row.optString("name_hi").ifBlank { row.optString("name_en") },
                    row.optString("description_hi"), row.optDouble("price", 0.0), row.optDouble("mrp", row.optDouble("price", 0.0)),
                    row.optString("unit", "piece"), row.optString("image_url"), row.optBoolean("is_featured"))
            }
            val bannerRows = repository.banners()
            banners = (0 until bannerRows.length()).map { i -> bannerRows.getJSONObject(i) }.map { row ->
                StoreBanner(row.optString("title"), row.optString("subtitle"), row.optString("mobile_image_url").ifBlank { row.optString("image_url") })
            }
            val offerRows = repository.offers()
            offers = (0 until offerRows.length()).map { i -> offerRows.getJSONObject(i) }.map { row ->
                StoreOffer(row.optString("title"), row.optString("description"), row.optDouble("minimum_order"), row.optString("offer_kind"), row.optDouble("reward_price"))
            }
            val controlRows = repository.shopControl()
            if (controlRows.length() > 0) {
                val control = controlRows.getJSONObject(0)
                shopOpen = control.optBoolean("shop_open", true)
                deliveryEnabled = control.optBoolean("delivery_orders_enabled", true)
                pickupEnabled = control.optBoolean("pickup_orders_enabled", true)
                shopNotice = control.optString("customer_notice").ifBlank { control.optString("closed_message") }
            }
            message = if (products.isEmpty()) "Abhi products available nahi hain." else "Fresh products store se load hue."
        } catch (e: Exception) { message = "Store data load nahi hua: " + (e.message ?: "Connection check karein.") }
        finally { loading = false }
    }

    val visible = products.filter { p ->
        (search.isBlank() || p.name.contains(search, true) || p.detail.contains(search, true)) &&
            (selectedCategory.isBlank() || p.categoryId == selectedCategory)
    }
    val cartProducts = products.filter { (cart[it.id] ?: 0) > 0 }
    val cartCount = cart.values.sum()
    val subtotal = cartProducts.sumOf { it.price * (cart[it.id] ?: 0) }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Yaseen Kirana Store", style = MaterialTheme.typography.headlineSmall)
                    Text("Ghar ka ration, ab aasani se", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall)
                }
                AssistChip(onClick = { checkoutOpen = true }, label = { Text("Cart " + cartCount) })
            }
            if (orderId.isNotBlank()) {
                Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                    Column(Modifier.padding(12.dp)) { Text("Order notification", style = MaterialTheme.typography.titleMedium); Text("Order ID: " + orderId) }
                }
            }
            OutlinedTextField(search, { search = it }, label = { Text("Atta, dal, oil ya product search karein") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = if (shopOpen) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.errorContainer)) {
                Column(Modifier.padding(12.dp)) {
                    Text(if (shopOpen) "● Store Open" else "● Store Closed", style = MaterialTheme.typography.titleMedium)
                    if (shopNotice.isNotBlank()) Text(shopNotice, style = MaterialTheme.typography.bodySmall)
                    Text("Home delivery: ${if (deliveryEnabled) "Available" else "Paused"} · Pickup: ${if (pickupEnabled) "Available" else "Paused"}", style = MaterialTheme.typography.bodySmall)
                }
            }
            banners.forEach { banner ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.fillMaxWidth()) {
                        if (banner.image.isNotBlank()) AsyncImage(model = banner.image, contentDescription = banner.title, modifier = Modifier.fillMaxWidth().height(132.dp))
                        Column(Modifier.padding(14.dp)) {
                            if (banner.title.isNotBlank()) Text(banner.title, style = MaterialTheme.typography.titleLarge)
                            if (banner.subtitle.isNotBlank()) Text(banner.subtitle, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
            offers.firstOrNull()?.let { offer ->
                Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.tertiaryContainer)) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("SPECIAL OFFER", style = MaterialTheme.typography.labelSmall)
                        Text(offer.title, style = MaterialTheme.typography.titleLarge)
                        if (offer.description.isNotBlank()) Text(offer.description, style = MaterialTheme.typography.bodyMedium)
                        if (offer.minimum > 0) Text("Minimum order ₹" + fmt(offer.minimum), style = MaterialTheme.typography.bodySmall)
                        if (offer.kind == "reward_product") Text("Reward item available at ₹" + fmt(offer.rewardPrice) + " — manually claim/add karein.", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            Text("Shop by Category", style = MaterialTheme.typography.titleLarge)
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(selected = selectedCategory.isBlank(), onClick = { selectedCategory = "" }, label = { Text("All") })
                categories.forEach { category -> FilterChip(selected = selectedCategory == category.id, onClick = { selectedCategory = category.id }, label = { Text(category.name) }) }
            }
            Text(message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.secondary)
            Text("Products", style = MaterialTheme.typography.titleLarge)
            visible.forEach { product ->
                Card(Modifier.fillMaxWidth()) {
                    Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (product.image.isNotBlank()) AsyncImage(model = product.image, contentDescription = product.name, modifier = Modifier.size(88.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(product.name, style = MaterialTheme.typography.titleMedium)
                            if (product.detail.isNotBlank()) Text(product.detail, maxLines = 2, style = MaterialTheme.typography.bodySmall)
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("₹" + fmt(product.price), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleSmall)
                                if (product.mrp > product.price) Text("₹" + fmt(product.mrp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Text("/ " + product.unit, style = MaterialTheme.typography.bodySmall)
                            if (product.featured) Text("★ Featured", color = MaterialTheme.colorScheme.secondary, style = MaterialTheme.typography.labelSmall)
                        }
                        val qty = cart[product.id] ?: 0
                        if (qty == 0) Button(onClick = { persistCart(cart + (product.id to 1)) }) { Text("Add") }
                        else Row(verticalAlignment = Alignment.CenterVertically) {
                            OutlinedButton(onClick = { persistCart(if (qty <= 1) cart - product.id else cart + (product.id to (qty - 1))) }, contentPadding = PaddingValues(horizontal = 10.dp)) { Text("−") }
                            Text(" " + qty + " ")
                            Button(onClick = { persistCart(cart + (product.id to (qty + 1))) }, contentPadding = PaddingValues(horizontal = 10.dp)) { Text("+") }
                        }
                    }
                }
            }
            if (loading) CircularProgressIndicator()
            if (cart.isNotEmpty()) {
                Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Your Cart · " + cartCount + " items", style = MaterialTheme.typography.titleLarge)
                        cartProducts.forEach { p ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(p.name + " × " + cart[p.id])
                                Text("₹" + fmt(p.price * (cart[p.id] ?: 0)))
                            }
                        }
                        Divider()
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Estimated subtotal", style = MaterialTheme.typography.titleMedium)
                            Text("₹" + fmt(subtotal), style = MaterialTheme.typography.titleMedium)
                        }
                        Button(onClick = { checkoutOpen = !checkoutOpen }, modifier = Modifier.fillMaxWidth()) { Text(if (checkoutOpen) "Hide Checkout" else "Proceed to Checkout") }
                        if (checkoutOpen) {
                            OutlinedTextField(customerName, { customerName = it }, label = { Text("Customer name") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                            OutlinedTextField(mobile, { mobile = it }, label = { Text("Mobile number") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
                            Text("Order Type", style = MaterialTheme.typography.titleSmall)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (deliveryEnabled) FilterChip(selected = orderType == "home_delivery", onClick = { orderType = "home_delivery" }, label = { Text("Home Delivery") })
                                if (pickupEnabled) FilterChip(selected = orderType == "pickup", onClick = { orderType = "pickup" }, label = { Text("Pickup") })
                            }
                            if (orderType == "home_delivery") {
                                OutlinedTextField(address, { address = it }, label = { Text("Full delivery address") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
                                Text("Delivery charge aur minimum order store ke rules ke hisaab se calculate honge.", style = MaterialTheme.typography.bodySmall)
                            } else OutlinedTextField(pickupTime, { pickupTime = it }, label = { Text("Pickup arrival time") }, modifier = Modifier.fillMaxWidth())
                            Text("Payment Method")
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilterChip(selected = paymentMethod == "upi", onClick = { paymentMethod = "upi" }, label = { Text("UPI") })
                                FilterChip(selected = paymentMethod == "cash", onClick = { paymentMethod = "cash" }, label = { Text("Cash") })
                            }
                            OutlinedTextField(note, { note = it }, label = { Text("Order note (optional)") }, modifier = Modifier.fillMaxWidth(), minLines = 2)
                            Button(onClick = {
                                placingOrder = true
                                scope.launch {
                                    try {
                                        require(customerName.trim().length >= 2) { "Customer name dalein." }
                                        require(mobile.filter(Char::isDigit).length in 10..15) { "Valid mobile number dalein." }
                                        require(shopOpen) { "Store abhi orders accept nahi kar raha." }
                                        require(if (orderType == "home_delivery") deliveryEnabled else pickupEnabled) { "Selected order type abhi available nahi hai." }
                                        require(cart.isNotEmpty()) { "Cart khaali hai." }
                                        if (orderType == "home_delivery") require(address.trim().length >= 8) { "Complete delivery address dalein." }
                                        if (orderType == "pickup") require(pickupTime.trim().length >= 2) { "Pickup arrival time dalein." }
                                        val items = JSONArray()
                                        cart.forEach { (id, qty) -> items.put(JSONObject().put("product_id", id).put("quantity", qty)) }
                                        val payload = JSONObject()
                                            .put("p_customer_name", customerName.trim())
                                            .put("p_customer_mobile", mobile.filter(Char::isDigit))
                                            .put("p_order_type", orderType)
                                            .put("p_delivery_address", if (orderType == "home_delivery") address.trim() else JSONObject.NULL)
                                            .put("p_pickup_time", if (orderType == "pickup") pickupTime.trim() else JSONObject.NULL)
                                            .put("p_payment_method", paymentMethod)
                                            .put("p_customer_note", if (note.trim().isBlank()) JSONObject.NULL else note.trim())
                                            .put("p_items", items)
                                            .put("p_customer_latitude", JSONObject.NULL)
                                            .put("p_customer_longitude", JSONObject.NULL)
                                        val result = repository.placeOrder(payload)
                                        require(result.optString("order_id").isNotBlank()) { "Order confirmation nahi mila." }
                                        prefs.edit().putString("customer_name", customerName.trim()).putString("customer_mobile", mobile.filter(Char::isDigit)).putString("customer_address", address.trim()).apply()
                                        StoreFcmRegistration.saveCustomerMobile(context, mobile)
                                        FirebaseMessaging.getInstance().token.addOnSuccessListener { token -> StoreFcmRegistration.register(context, token, "customer") }
                                        persistCart(emptyMap())
                                        checkoutOpen = false
                                        message = "Order #" + result.optString("order_number") + " successfully place ho gaya."
                                        loadOrders()
                                    } catch (e: Exception) { message = "Order place nahi hua: " + (e.message ?: "Please try again.") }
                                    finally { placingOrder = false }
                                }
                            }, enabled = !placingOrder, modifier = Modifier.fillMaxWidth()) {
                                Text(if (placingOrder) "Order place ho raha hai..." else "Confirm & Place Order")
                            }
                        }
                    }
                }
            }
            Divider()
            Text("My Orders / Track Order", style = MaterialTheme.typography.titleLarge)
            OutlinedTextField(mobile, { mobile = it }, label = { Text("Registered mobile number") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            Button(onClick = { StoreFcmRegistration.saveCustomerMobile(context, mobile); scope.launch { loadOrders() } },
                enabled = !orderLoading && mobile.filter(Char::isDigit).length in 10..15, modifier = Modifier.fillMaxWidth()) {
                Text(if (orderLoading) "Orders load ho rahe hain..." else "My Orders / Track Order")
            }
            orders.forEach { order ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Order #" + order.number + " · ₹" + order.total, style = MaterialTheme.typography.titleMedium)
                        Text("Status: " + order.status)
                        Text("Payment: " + order.paymentStatus)
                        Text("Order ID: " + order.id, style = MaterialTheme.typography.bodySmall)
                        if (order.items.isNotBlank()) Text(order.items, style = MaterialTheme.typography.bodySmall)
                        if (!order.paymentStatus.equals("paid", true)) {
                            val settings = paymentSettings
                            val upiId = settings?.optString("upi_id").orEmpty().trim()
                            val payee = settings?.optString("payee_name").orEmpty().ifBlank { "Yaseen Kirana Store" }
                            val enabled = settings?.optBoolean("upi_enabled", false) ?: false
                            val amount = order.total.toDoubleOrNull() ?: 0.0
                            if (enabled && upiId.isNotBlank() && amount > 0) {
                                val uri = remember(order.id, upiId, payee, amount) {
                                    Uri.Builder().scheme("upi").authority("pay")
                                        .appendQueryParameter("pa", upiId).appendQueryParameter("pn", payee)
                                        .appendQueryParameter("am", fmt(amount)).appendQueryParameter("cu", "INR")
                                        .appendQueryParameter("tn", "Yaseen Order " + order.number).build().toString()
                                }
                                val bitmap = remember(uri) { createQrBitmap(uri) }
                                if (bitmap != null) {
                                    Text("Payment QR · ₹" + fmt(amount), style = MaterialTheme.typography.titleMedium)
                                    Image(bitmap.asImageBitmap(), contentDescription = "UPI payment QR", modifier = Modifier.size(210.dp).align(Alignment.CenterHorizontally))
                                    Text(upiId, style = MaterialTheme.typography.bodySmall)
                                    Text("Admin ke Paid mark karne tak QR yahin rahega.", style = MaterialTheme.typography.bodySmall)
                                }
                            } else Text("Payment QR abhi available nahi hai. UPI settings check karein.", style = MaterialTheme.typography.bodySmall)
                        } else Text("✓ Payment Admin ne Paid mark kar diya hai.", color = MaterialTheme.colorScheme.primary)
                        if (order.status in listOf("accepted", "processing")) {
                            TextButton(onClick = {
                                scope.launch {
                                    try { repository.cancelCustomerOrder(order.id, mobile); loadOrders(); message = "Order cancellation ho gaya." }
                                    catch (e: Exception) { message = e.message ?: "Order cancel nahi hua." }
                                }
                            }) { Text("Cancel Order (15 min window)") }
                        }
                    }
                }
            }
            Text(message, style = MaterialTheme.typography.bodySmall, color = if (message.startsWith("Order place nahi hua")) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.secondary)
            Text("Native Customer app · Kotlin + Jetpack Compose", style = MaterialTheme.typography.bodySmall)
        }
    }
}

private fun fmt(value: Double): String = String.format(Locale.US, "%.2f", value)
private fun createQrBitmap(contents: String): Bitmap? = try {
    val hints = mapOf(EncodeHintType.MARGIN to 2, EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M)
    val matrix = QRCodeWriter().encode(contents, BarcodeFormat.QR_CODE, 640, 640, hints)
    Bitmap.createBitmap(matrix.width, matrix.height, Bitmap.Config.ARGB_8888).also { bitmap ->
        for (x in 0 until matrix.width) for (y in 0 until matrix.height) bitmap.setPixel(x, y, if (matrix[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
    }
} catch (_: Exception) { null }
