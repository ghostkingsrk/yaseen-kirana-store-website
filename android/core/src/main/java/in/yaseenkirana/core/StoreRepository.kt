package `in`.yaseenkirana.core

import org.json.JSONArray

/**
 * Shared data access for both native apps.
 * Admin mutations must use a valid Supabase Auth session and be enforced by RLS/admin checks.
 */
class StoreRepository(private val api: SupabaseRestClient) {
    suspend fun categories(): JSONArray =
        api.select("store_categories", "select=id,name_en,name_hi,slug,description_hi,image_url,sort_order,is_active&is_active=eq.true", "sort_order.asc")

    suspend fun products(): JSONArray =
        api.select("store_products", "select=*&is_available=eq.true", "sort_order.asc", 300)

    suspend fun banners(): JSONArray =
        api.select("store_banners", "select=*&is_active=eq.true", "sort_order.asc")

    suspend fun offers(): JSONArray =
        api.select("store_offers", "select=*&is_active=eq.true", "sort_order.asc")

    suspend fun shopControl(): JSONArray =
        api.select("store_shop_control", "select=*", limit = 1)

    suspend fun deliverySettings(): JSONArray =
        api.select("store_delivery_settings", "select=*", limit = 1)

    suspend fun paymentSettings(): JSONArray =
        api.select("store_payment_settings", "select=*", limit = 1)

    suspend fun placeOrder(body: org.json.JSONObject): org.json.JSONObject =
        api.rpc("place_store_order", body)

    suspend fun customerOrders(mobile: String): JSONArray =
        api.rpcArray("get_customer_store_orders", org.json.JSONObject().put("p_mobile", mobile))

    suspend fun cancelCustomerOrder(orderId: String, mobile: String): org.json.JSONObject =
        api.rpc("customer_cancel_store_order", org.json.JSONObject().put("p_order_id", orderId).put("p_mobile", mobile))

    suspend fun adminOrders(): JSONArray =
        api.rpcArray("admin_list_store_orders")

    suspend fun findCounterBarcode(barcode: String): org.json.JSONObject? {
        val encoded = java.net.URLEncoder.encode(barcode, "UTF-8")
        val rows = api.select("store_counter_barcode_items", "select=id,barcode,product_name,unit,unit_price&barcode=eq.$encoded", limit = 1)
        return if (rows.length() > 0) rows.getJSONObject(0) else null
    }

    suspend fun createCounterSale(clientBillId: String, customerName: Any, customerMobile: Any, paymentMethod: String, paymentStatus: String, notes: Any, items: JSONArray): org.json.JSONObject =
        api.rpc("create_counter_sale_idempotent", org.json.JSONObject()
            .put("p_client_bill_id", clientBillId)
            .put("p_customer_name", customerName)
            .put("p_customer_mobile", customerMobile)
            .put("p_payment_method", paymentMethod)
            .put("p_payment_status", paymentStatus)
            .put("p_notes", notes)
            .put("p_items", items))

    suspend fun adminNotifications(): JSONArray =
        api.select("store_notifications", "select=*", "created_at.desc", 100)
}
