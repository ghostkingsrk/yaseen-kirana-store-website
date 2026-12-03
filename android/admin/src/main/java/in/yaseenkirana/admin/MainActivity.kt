package `in`.yaseenkirana.admin

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessaging
import `in`.yaseenkirana.core.SupabaseAuthClient
import `in`.yaseenkirana.core.StoreFcmRegistration
import `in`.yaseenkirana.core.StoreRepository
import `in`.yaseenkirana.core.SupabaseRestClient
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private lateinit var auth: SupabaseAuthClient
    private var pendingOrderId by mutableStateOf("")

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
                AdminApp(auth, pendingOrderId, onSignedIn = { registerFcm() }, onSignOut = { auth.signOut(); pendingOrderId = "" })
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

    private fun registerFcm() {
        FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
            StoreFcmRegistration.register(this, token, "admin")
        }
    }
}

@Composable
private fun AdminApp(auth: SupabaseAuthClient, orderId: String, onSignedIn: () -> Unit, onSignOut: () -> Unit) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var loggedIn by remember { mutableStateOf(!auth.currentAccessToken().isNullOrBlank()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var orderRows by remember { mutableStateOf<List<String>>(emptyList()) }
    var orderError by remember { mutableStateOf("") }
    var ordersLoading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val repository = remember(auth) { StoreRepository(SupabaseRestClient(accessToken = { auth.currentAccessToken() })) }

    LaunchedEffect(loggedIn) {
        if (loggedIn) {
            ordersLoading = true
            try {
                val rows = repository.adminOrders()
                orderRows = (0 until rows.length()).map { i ->
                    val row = rows.getJSONObject(i)
                    "Order #${row.optString("order_number")} • ${row.optString("customer_name")} • ₹${row.optString("total")} • ${row.optString("order_status")} • ${row.optString("id")}"
                }
                orderError = ""
            } catch (e: Exception) { orderError = e.message ?: "Orders load nahi hue." }
            finally { ordersLoading = false }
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
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Store Dashboard", style = MaterialTheme.typography.titleLarge)
                    TextButton(onClick = { loggedIn = false; onSignOut() }) { Text("Logout") }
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
                Button(onClick = {
                    scope.launch {
                        ordersLoading = true
                        try {
                            val rows = repository.adminOrders()
                            orderRows = (0 until rows.length()).map { i ->
                                val row = rows.getJSONObject(i)
                                "Order #${row.optString("order_number")} • ${row.optString("customer_name")} • ₹${row.optString("total")} • ${row.optString("order_status")} • ${row.optString("id")}"
                            }
                            orderError = ""
                        } catch (e: Exception) { orderError = e.message ?: "Orders load nahi hue." }
                        finally { ordersLoading = false }
                    }
                }, enabled = !ordersLoading) { Text(if (ordersLoading) "Refreshing..." else "Refresh Orders") }
                if (orderError.isNotBlank()) Text(orderError, color = MaterialTheme.colorScheme.error)
                if (orderRows.isEmpty() && !ordersLoading) Text("Abhi koi order nahi mila.", style = MaterialTheme.typography.bodySmall)
                orderRows.forEach { row -> Card(Modifier.fillMaxWidth()) { Text(row, Modifier.padding(12.dp), style = MaterialTheme.typography.bodySmall) } }
                val modules = listOf("Products & Pricing", "Categories", "Offers & Banners", "Delivery Management", "Offline Barcode Billing", "Inventory & Sales", "Customer Complaints", "Shop Control", "UPI Payment Settings", "Notification History")
                modules.forEach { name ->
                    Card(Modifier.fillMaxWidth()) { Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(name, style = MaterialTheme.typography.titleMedium)
                        Text("›", color = MaterialTheme.colorScheme.primary)
                    } }
                }
                Text("Native Admin foundation ready. Feature screens and live data connections are being added.", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}
