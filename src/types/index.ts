export type UserRole = 'super_admin' | 'owner' | 'manager' | 'cashier' | 'captain' | 'kitchen';
export type LangCode = 'en' | 'hi' | 'mr';
export type PanelKey = 'cashier' | 'captain' | 'kitchen' | 'inventory' | 'reports' | 'admin' | 'super_admin' | 'customer_qr';

export interface StaffUser {
  id: string;
  restaurant_id: string | null;
  branch_id: string | null;
  name: string;
  email: string;
  role: UserRole;
  restaurant_name?: string;
  branch_name?: string;
  permissions: Record<string, boolean>;
}

export interface Branch {
  id: string;
  restaurant_id: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  is_active: number;
}

export interface MenuVariant {
  name: string;
  priceDelta: number;
}

export interface MenuAddon {
  name: string;
  price: number;
}

export interface Category {
  id: string;
  name: string;
  name_hi: string;
  name_mr: string;
  department: string;
  sort_order: number;
}

export interface MenuItem {
  id: string;
  category_id: string;
  category_name?: string;
  name: string;
  name_hi: string;
  name_mr: string;
  description: string;
  price: number;
  cost_price: number;
  is_veg: number;
  department: string;
  image_url: string;
  variants_json: string;
  addons_json: string;
  is_available: number;
  prep_time_mins: number;
  gst_rate: number;
}

export interface OrderItem {
  id: string;
  order_id: string;
  kot_id: string | null;
  menu_item_id: string;
  item_name: string;
  department: string;
  quantity: number;
  unit_price: number;
  variant_name: string;
  addons_json: string;
  addons_total: number;
  instructions: string;
  status: 'received' | 'preparing' | 'ready' | 'served' | 'cancelled';
  cancel_reason: string;
  cancelled_by: string | null;
  created_at: string;
}

export interface KotTicket {
  id: string;
  kot_number: string;
  order_id: string;
  order_number?: string;
  order_type?: string;
  table_id: string | null;
  table_code?: string | null;
  table_name?: string | null;
  department: string;
  kot_type: 'regular' | 'cancellation';
  source_label: string;
  status: 'received' | 'preparing' | 'ready' | 'served' | 'cancelled';
  created_at: string;
  elapsed_seconds?: number;
  items: OrderItem[];
  print_job?: {
    id: string;
    status: string;
    attempts: number;
    last_error: string;
    paper_width_mm: number;
  } | null;
}

export interface ServiceRequest {
  id: string;
  table_id: string;
  table_code?: string;
  table_name?: string;
  request_type: 'call_captain' | 'request_bill' | 'water' | 'cutlery' | 'other';
  message: string;
  status: 'pending' | 'resolved';
  created_at: string;
}

export type TableStatus = 'available' | 'occupied' | 'preparing' | 'ready' | 'bill_requested' | 'reserved';

export interface DiningTable {
  id: string;
  code: string;
  name: string;
  floor_zone: string;
  capacity: number;
  status: TableStatus;
  captain_id: string | null;
  captain_name: string | null;
  active_session_token: string | null;
  occupied_at: string | null;
  occupied_minutes: number;
  active_order: {
    id: string;
    order_number: string;
    customer_name: string;
    created_at: string;
  } | null;
  item_count: number;
  running_subtotal: number;
  order_items: OrderItem[];
  kots: KotTicket[];
  pending_requests: ServiceRequest[];
}

export interface PrintJob {
  id: string;
  printer_id: string | null;
  printer_name?: string;
  department?: string;
  connection_type?: string;
  job_type: 'kot' | 'cancel_kot' | 'invoice' | 'test';
  reference_id: string;
  reference_number: string;
  paper_width_mm: number;
  plain_text: string;
  escpos_base64: string;
  status: 'queued' | 'printed' | 'failed' | 'retrying';
  attempts: number;
  last_error: string;
  created_at: string;
  printed_at: string | null;
}

export interface PrinterConfig {
  id: string;
  name: string;
  department: string;
  role: 'kot' | 'bill';
  connection_type: 'lan' | 'usb' | 'bluetooth' | 'spooler';
  host: string;
  port: number;
  paper_width_mm: 58 | 80;
  status: string;
  last_error: string;
  is_active: number;
}

export interface InvoiceRecord {
  id: string;
  invoice_number: string;
  order_id: string;
  table_code?: string;
  table_name?: string;
  cashier_name?: string;
  customer_name: string;
  customer_phone: string;
  subtotal: number;
  discount_type: string;
  discount_value: number;
  discount_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  gst_rate: number;
  service_charge: number;
  round_off: number;
  grand_total: number;
  paid_amount: number;
  balance_due: number;
  payment_status: 'paid' | 'partial' | 'pending' | 'refunded';
  payment_breakdown_json: string;
  split_label: string;
  refund_amount: number;
  refund_reason: string;
  items_snapshot_json: string;
  created_at: string;
}

export interface CartLine {
  menuItem: MenuItem;
  quantity: number;
  variantName: string;
  variantDelta: number;
  addons: MenuAddon[];
  instructions: string;
}
