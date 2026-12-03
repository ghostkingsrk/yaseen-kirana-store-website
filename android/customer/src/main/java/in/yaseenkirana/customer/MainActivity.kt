package `in`.yaseenkirana.customer

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessaging
import `in`.yaseenkirana.core.StoreFcmRegistration
import `in`.yaseenkirana.core.StoreRepository
import `in`.yaseenkirana.core.SupabaseRestClient
import kotlinx.coroutines.launch
import org.json.JSONArray

class MainActivity : ComponentActivity() {
    private var orderId by mutableStateOf("")
    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        orderId = intent?.getStringExtra("order_id").orEmpty()
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        registerFcm()
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = androidx.compose.ui.graphics.Color(0xFF173D32), secondary = androidx.compose.ui.graphics.Color(0xFFC9A96E))) {
                CustomerApp(orderId)
            }
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        orderId = intent.getStringExtra("order_id").orEmpty()
    }

    private fun registerFcm() {
        FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
            StoreFcmRegistration.register(this, token, "customer")
        }
    }
}

private data class ProductRow(val id: String, val categoryId: String, val name: String, val detail: String, val price: String)
private data class CategoryRow(val id: String, val name: String)
private data class CustomerOrder(val id: String, val number: String, val total: String, val status: String)

@Composable
private fun CustomerApp(orderId: String) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    var mobile by remember { mutableStateOf(context.getSharedPreferences("yaseen_store_session", 0).getString("customer_mobile", "").orEmpty()) }
    var search by remember { mutableStateOf("") }
    var categories by remember { mutableStateOf<List<CategoryRow>>(emptyList()) }
    var products by remember { mutableStateOf<List<ProductRow>>(emptyList()) }
    var selectedCategory by remember { mutableStateOf("") }
    var cartCount by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var orders by remember { mutableStateOf<List<CustomerOrder>>(emptyList()) }
    var orderLoading by remember { mutableStateOf(false) }
    val repository = remember { StoreRepository(SupabaseRestClient()) }
    var message by remember { mutableStateOf("Store se products load ho rahe hain...") }

    LaunchedEffect(Unit) {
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
                    row.optString("description_hi"), "₹" + row.optString("price", "0") + " / " + row.optString("unit", "piece"))
            }
            message = if (products.isEmpty()) "Abhi products available nahi hain." else "Fresh products aapke store se load hue."
        } catch (e: Exception) {
            message = "Store data load nahi hua: " + (e.message ?: "Connection check karein.")
        } finally { loading = false }
    }

    val visible = products.filter { p ->
        (search.isBlank() || p.name.contains(search, true) || p.detail.contains(search, true)) &&
            (selectedCategory.isBlank() || p.categoryId == selectedCategory)
    }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Column {
                    Text("Yaseen Kirana Store", style = MaterialTheme.typography.headlineSmall)
                    Text("Ghar ka ration, ab aasani se", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall)
                }
                AssistChip(onClick = { }, label = { Text("Cart $cartCount") })
            }
            if (orderId.isNotBlank()) {
                Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                    Column(Modifier.padding(12.dp)) {
                        Text("Order notification", style = MaterialTheme.typography.titleMedium)
                        Text("Order ID: $orderId")
                    }
                }
            }
            OutlinedTextField(search, { search = it }, label = { Text("Atta, dal, oil ya product search karein") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            Text("Shop by Category", style = MaterialTheme.typography.titleLarge)
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(selected = selectedCategory.isBlank(), onClick = { selectedCategory = "" }, label = { Text("All") })
                categories.forEach { category ->
                    FilterChip(selected = selectedCategory == category.id, onClick = { selectedCategory = category.id }, label = { Text(category.name) })
                }
            }
            Text(message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.secondary)
            Text("Popular Products", style = MaterialTheme.typography.titleLarge)
            visible.forEach { product ->
                Card(Modifier.fillMaxWidth()) {
                    Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(Modifier.weight(1f)) {
                            Text(product.name, style = MaterialTheme.typography.titleMedium)
                            if (product.detail.isNotBlank()) Text(product.detail, maxLines = 2, style = MaterialTheme.typography.bodySmall)
                            Text(product.price, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleSmall)
                        }
                        Button(onClick = { cartCount++ }) { Text("Add") }
                    }
                }
            }
            if (loading) CircularProgressIndicator()
            Divider()
            Text("My Orders / Track Order", style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(mobile, { mobile = it }, label = { Text("Registered mobile number") }, modifier = Modifier.fillMaxWidth())
            Button(onClick = {
                StoreFcmRegistration.saveCustomerMobile(context, mobile)
                FirebaseMessaging.getInstance().token.addOnSuccessListener { token -> StoreFcmRegistration.register(context, token, "customer") }
                orderLoading = true
                scope.launch {
                    try {
                        val found = repository.customerOrders(mobile)
                        orders = (0 until found.length()).map { i ->
                            val order = found.getJSONObject(i)
                            CustomerOrder(order.optString("id"), order.optString("order_number"), order.optString("total"), order.optString("order_status"))
                        }
                        message = if (orders.isEmpty()) "Is mobile par abhi order nahi mila." else "Aapke orders load ho gaye."
                    } catch (e: Exception) { message = "Orders load nahi hue: ${e.message ?: "Try again."}" }
                    finally { orderLoading = false }
                }
            }, enabled = !orderLoading && mobile.filter(Char::isDigit).length >= 10, modifier = Modifier.fillMaxWidth()) {
                Text(if (orderLoading) "Orders load ho rahe hain..." else "My Orders / Track Order")
            }
            orders.forEach { order ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Order #${order.number} • ₹${order.total}", style = MaterialTheme.typography.titleMedium)
                        Text("Status: ${order.status}", style = MaterialTheme.typography.bodyMedium)
                        Text("Order ID: ${order.id}", style = MaterialTheme.typography.bodySmall)
                        if (order.status in listOf("accepted", "processing")) {
                            TextButton(onClick = {
                                scope.launch {
                                    try {
                                        repository.cancelCustomerOrder(order.id, mobile)
                                        val refreshed = repository.customerOrders(mobile)
                                        orders = (0 until refreshed.length()).map { i ->
                                            val row = refreshed.getJSONObject(i)
                                            CustomerOrder(row.optString("id"), row.optString("order_number"), row.optString("total"), row.optString("order_status"))
                                        }
                                        message = "Order cancellation request process ho gaya."
                                    } catch (e: Exception) { message = e.message ?: "Order cancel nahi hua." }
                                }
                            }) { Text("Cancel Order (15 min window)") }
                        }
                    }
                }
            }
            Text("Native Customer app foundation • Kotlin + Jetpack Compose", style = MaterialTheme.typography.bodySmall)
        }
    }
}
