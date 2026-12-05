import QRCode from 'qrcode';
import type {
  Branch,
  Category,
  DiningTable,
  InvoiceRecord,
  KotTicket,
  MenuItem,
  OrderItem,
  PrintJob,
  PrinterConfig,
  ServiceRequest,
  StaffUser,
  TableStatus,
  UserRole,
} from '../types/index.ts';
import {
  hasPendingSupabaseSync,
  isSupabaseConfigured,
  loadSupabaseSnapshot,
  saveSupabaseSnapshot,
} from './supabase.ts';

const STORAGE_KEY = 'mymenuos_offline_state_v1';

interface LocalRestaurant {
  id: string;
  name: string;
  legal_name: string;
  gstin: string;
  fssai: string;
  phone: string;
  email: string;
  address: string;
  plan: 'starter_monthly' | 'pro_monthly' | 'pro_yearly' | 'enterprise_yearly';
  status: 'active' | 'trial' | 'suspended';
  trial_ends_at: string | null;
  subscription_expires_at: string | null;
  monthly_fee: number;
  features_json: string;
  gst_rate: number;
  service_charge_rate: number;
  auto_round: number;
  currency: string;
}

interface LocalUser {
  id: string;
  restaurant_id: string | null;
  branch_id: string | null;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  password: string;
  pin: string | null;
  is_active: number;
}

interface LocalOrder {
  id: string;
  order_number: string;
  restaurant_id: string;
  branch_id: string;
  table_id: string | null;
  captain_id: string | null;
  order_type: 'dine_in' | 'takeaway' | 'parcel';
  source: 'qr' | 'captain' | 'cashier';
  customer_name: string;
  customer_phone: string;
  status: 'active' | 'billed' | 'cancelled';
  notes: string;
  idempotency_key?: string | null;
  created_at: string;
}

interface LocalTableRow {
  id: string;
  restaurant_id: string;
  branch_id: string;
  code: string;
  name: string;
  floor_zone: string;
  capacity: number;
  status: TableStatus;
  captain_id: string | null;
  active_session_token: string | null;
  occupied_at: string | null;
}

interface LocalShift {
  id: string;
  restaurant_id: string;
  branch_id: string;
  cashier_id: string;
  cashier_name: string;
  opening_cash: number;
  cash_sales: number;
  upi_sales: number;
  card_sales: number;
  total_sales: number;
  closing_cash: number | null;
  variance: number | null;
  status: 'open' | 'closed';
  opened_at: string;
  closed_at: string | null;
}

interface LocalIngredient {
  id: string;
  restaurant_id: string;
  branch_id: string;
  name: string;
  sku: string;
  unit: string;
  current_stock: number;
  min_stock: number;
  unit_cost: number;
  supplier_name: string | null;
  expiry_date: string | null;
}

interface LocalRecipe {
  id: string;
  restaurant_id: string;
  menu_item_id: string;
  ingredient_id: string;
  qty_per_serving: number;
}

interface LocalInvLog {
  id: string;
  restaurant_id: string;
  branch_id: string;
  ingredient_id: string;
  ingredient_name: string;
  unit: string;
  change_qty: number;
  reason: string;
  notes: string;
  created_at: string;
}

interface LocalSupplier {
  id: string;
  restaurant_id: string;
  name: string;
  contact_person: string;
  phone: string;
  category: string;
  balance_payable: number;
}

interface LocalPO {
  id: string;
  restaurant_id: string;
  branch_id: string;
  po_number: string;
  supplier_id: string;
  supplier_name: string;
  ingredient_id: string;
  qty: number;
  total_amount: number;
  status: 'ordered' | 'received';
  created_at: string;
}

interface LocalSavedReport {
  id: string;
  restaurant_id: string;
  branch_id: string | null;
  title: string;
  report_type: string;
  date_from: string;
  date_to: string;
  summary_json: string;
  payload_json: string;
  created_by_name: string;
  created_at: string;
}

interface LocalExpense {
  id: string;
  restaurant_id: string;
  branch_id: string;
  category: string;
  description: string;
  amount: number;
  payment_mode: string;
  expense_date: string;
}

interface LocalReservation {
  id: string;
  restaurant_id: string;
  branch_id: string;
  table_id: string | null;
  table_code: string | null;
  customer_name: string;
  customer_phone: string;
  party_size: number;
  reserved_for: string;
  status: string;
}

interface LocalCustomer {
  id: string;
  restaurant_id: string;
  name: string;
  phone: string;
  visits: number;
  total_spent: number;
  loyalty_points: number;
}

interface LocalTicket {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  subject: string;
  priority: string;
  status: 'open' | 'in_progress' | 'resolved';
  message: string;
  created_at: string;
}

interface LocalAuditLog {
  id: string;
  restaurant_id: string | null;
  user_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  created_at: string;
}

interface LocalState {
  seq: number;
  restaurants: LocalRestaurant[];
  branches: Branch[];
  users: LocalUser[];
  categories: (Category & { restaurant_id: string })[];
  menuItems: (MenuItem & { restaurant_id: string })[];
  tables: LocalTableRow[];
  orders: LocalOrder[];
  orderItems: OrderItem[];
  kots: (Omit<KotTicket, 'items'> & { restaurant_id: string; branch_id: string })[];
  printJobs: (PrintJob & { restaurant_id: string; branch_id: string })[];
  printers: (PrinterConfig & { restaurant_id: string; branch_id: string })[];
  serviceRequests: (ServiceRequest & { restaurant_id: string; branch_id: string })[];
  invoices: (InvoiceRecord & { restaurant_id: string; branch_id: string; table_id: string | null; idempotency_key?: string | null })[];
  shifts: LocalShift[];
  ingredients: LocalIngredient[];
  recipes: LocalRecipe[];
  invLogs: LocalInvLog[];
  suppliers: LocalSupplier[];
  purchaseOrders: LocalPO[];
  savedReports: LocalSavedReport[];
  expenses: LocalExpense[];
  reservations: LocalReservation[];
  customers: LocalCustomer[];
  tickets: LocalTicket[];
  auditLogs: LocalAuditLog[];
  lastSyncedAt: string | null;
}

const DISH_IMAGES = {
  paneerTikka: '/src/assets/images/dish_paneer_tikka_1796451371636.jpg',
  butterChicken: '/src/assets/images/dish_butter_chicken_1796451373407.jpg',
  biryani: '/src/assets/images/dish_hyderabadi_biryani_1796451374169.jpg',
  masalaDosa: '/src/assets/images/dish_masala_dosa_1796451373818.jpg',
  coldBrew: '/src/assets/images/dish_cold_brew_1796451374483.jpg',
  gulabJamun: '/src/assets/images/dish_gulab_jamun_1796451376096.jpg',
};

function createInitialState(): LocalState {
  const nowMinus = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();
  const restId = 'rest_spiceroute';
  const brMain = 'br_pune_kp';
  const brBaner = 'br_pune_baner';
  const today = new Date().toISOString().slice(0, 10);

  return {
    seq: 105,
    restaurants: [
      {
        id: restId,
        name: 'Spice Route Kitchen',
        legal_name: 'Spice Route Hospitality Pvt. Ltd.',
        gstin: '27AABCS1429B1Z5',
        fssai: '11523036000482',
        phone: '+91 20 2615 4820',
        email: 'owner@spiceroute.in',
        address: 'Lane 7, Koregaon Park, Pune, Maharashtra 411001',
        plan: 'pro_yearly',
        status: 'active',
        trial_ends_at: null,
        subscription_expires_at: '2027-03-31',
        monthly_fee: 3499,
        features_json: JSON.stringify({ qrOrdering: true, kds: true, inventory: true, multiBranch: true }),
        gst_rate: 5,
        service_charge_rate: 0,
        auto_round: 1,
        currency: 'INR',
      },
    ],
    branches: [
      {
        id: brMain,
        restaurant_id: restId,
        name: 'Koregaon Park Flagship',
        code: 'KP-01',
        address: 'Lane 7, Koregaon Park, Pune 411001',
        phone: '+91 20 2615 4820',
        is_active: 1,
      },
      {
        id: brBaner,
        restaurant_id: restId,
        name: 'Baner High Street',
        code: 'BN-02',
        address: 'Baner High Street, Pune 411045',
        phone: '+91 20 2729 9104',
        is_active: 1,
      },
    ],
    users: [
      { id: 'usr_super', restaurant_id: null, branch_id: null, name: 'ATH Platform Admin', email: 'superadmin@athinnovations.in', phone: '+91 98220 00001', role: 'super_admin', password: 'Demo@123', pin: '1234', is_active: 1 },
      { id: 'usr_owner', restaurant_id: restId, branch_id: brMain, name: 'Atharv Deshmukh', email: 'owner@spiceroute.in', phone: '+91 98220 11223', role: 'owner', password: 'Demo@123', pin: '1234', is_active: 1 },
      { id: 'usr_manager', restaurant_id: restId, branch_id: brMain, name: 'Neha Kulkarni', email: 'manager@spiceroute.in', phone: '+91 98220 11224', role: 'manager', password: 'Demo@123', pin: '1234', is_active: 1 },
      { id: 'usr_cashier', restaurant_id: restId, branch_id: brMain, name: 'Rohan Joshi', email: 'cashier@spiceroute.in', phone: '+91 98220 11225', role: 'cashier', password: 'Demo@123', pin: null, is_active: 1 },
      { id: 'usr_captain1', restaurant_id: restId, branch_id: brMain, name: 'Vikram Pawar', email: 'captain@spiceroute.in', phone: '+91 98220 11226', role: 'captain', password: 'Demo@123', pin: null, is_active: 1 },
      { id: 'usr_kitchen', restaurant_id: restId, branch_id: brMain, name: 'Chef Rajesh Naik', email: 'kitchen@spiceroute.in', phone: '+91 98220 11227', role: 'kitchen', password: 'Demo@123', pin: null, is_active: 1 },
    ],
    categories: [
      { id: 'cat_starters', restaurant_id: restId, name: 'Tandoor & Starters', name_hi: 'तंदूर और स्टार्टर्स', name_mr: 'तंदूर आणि स्टार्टर्स', department: 'Tandoor', sort_order: 1 },
      { id: 'cat_mains', restaurant_id: restId, name: 'Signature Curries', name_hi: 'स्पेशल करी', name_mr: 'खास भाज्या व करी', department: 'Main Kitchen', sort_order: 2 },
      { id: 'cat_biryani', restaurant_id: restId, name: 'Biryani & Rice', name_hi: 'बिरयानी और चावल', name_mr: 'बिर्याणी आणि भात', department: 'Main Kitchen', sort_order: 3 },
      { id: 'cat_south', restaurant_id: restId, name: 'South Indian Tiffin', name_hi: 'साउथ इंडियन', name_mr: 'दक्षिण भारतीय', department: 'Main Kitchen', sort_order: 4 },
      { id: 'cat_breads', restaurant_id: restId, name: 'Artisan Breads', name_hi: 'रोटी और नान', name_mr: 'रोटी आणि नान', department: 'Tandoor', sort_order: 5 },
      { id: 'cat_beverages', restaurant_id: restId, name: 'Coffee & Coolers', name_hi: 'कॉफी और पेय', name_mr: 'कॉफी आणि पेये', department: 'Beverages Bar', sort_order: 6 },
      { id: 'cat_desserts', restaurant_id: restId, name: 'Indian Desserts', name_hi: 'मिठाई', name_mr: 'गोड पदार्थ', department: 'Main Kitchen', sort_order: 7 },
    ],
    menuItems: [
      {
        id: 'item_paneer_tikka', restaurant_id: restId, category_id: 'cat_starters', category_name: 'Tandoor & Starters',
        name: 'Smoked Angara Paneer Tikka', name_hi: 'स्मोक्ड अंगारा पनीर टिक्का', name_mr: 'स्मोक्ड अंगारा पनीर टिक्का',
        description: 'Charcoal-roasted cottage cheese marinated in hung curd, Kashmiri chilli, and roasted ajwain.',
        price: 340, cost_price: 112, is_veg: 1, department: 'Tandoor', image_url: DISH_IMAGES.paneerTikka,
        variants_json: JSON.stringify([{ name: 'Regular (6 pcs)', priceDelta: 0 }, { name: 'Jumbo Platter (10 pcs)', priceDelta: 180 }]),
        addons_json: JSON.stringify([{ name: 'Extra Mint Chutney', price: 30 }, { name: 'Roasted Garlic Dip', price: 45 }]),
        is_available: 1, prep_time_mins: 16, gst_rate: 5,
      },
      {
        id: 'item_butter_chicken', restaurant_id: restId, category_id: 'cat_mains', category_name: 'Signature Curries',
        name: 'Old Delhi Butter Chicken', name_hi: 'बटर चिकन', name_mr: 'बटर चिकन',
        description: 'Tandoor-charred chicken simmered in velvety tomato, cultured butter, and roasted kasuri methi gravy.',
        price: 440, cost_price: 165, is_veg: 0, department: 'Main Kitchen', image_url: DISH_IMAGES.butterChicken,
        variants_json: JSON.stringify([{ name: 'Half Portion', priceDelta: -140 }, { name: 'Full Handi', priceDelta: 0 }]),
        addons_json: JSON.stringify([{ name: 'Extra Butter Dollop', price: 40 }]),
        is_available: 1, prep_time_mins: 20, gst_rate: 5,
      },
      {
        id: 'item_paneer_lababdar', restaurant_id: restId, category_id: 'cat_mains', category_name: 'Signature Curries',
        name: 'Shahi Paneer Lababdar', name_hi: 'शाही पनीर लबाबदार', name_mr: 'शाही पनीर लबाबदार',
        description: 'Malai paneer cubes folded into a rich cashew-tomato reduction with roasted cumin.',
        price: 380, cost_price: 125, is_veg: 1, department: 'Main Kitchen', image_url: '',
        variants_json: JSON.stringify([{ name: 'Regular', priceDelta: 0 }, { name: 'Jain (No Onion/Garlic)', priceDelta: 0 }]),
        addons_json: JSON.stringify([{ name: 'Extra Paneer Cubes', price: 80 }]),
        is_available: 1, prep_time_mins: 18, gst_rate: 5,
      },
      {
        id: 'item_hyd_biryani', restaurant_id: restId, category_id: 'cat_biryani', category_name: 'Biryani & Rice',
        name: 'Hyderabadi Dum Chicken Biryani', name_hi: 'हैदराबादी दम चिकन बिरयानी', name_mr: 'हैदराबादी दम चिकन बिर्याणी',
        description: 'Long-grain basmati rice layered with saffron milk, birista onions, and spiced chicken.',
        price: 420, cost_price: 152, is_veg: 0, department: 'Main Kitchen', image_url: DISH_IMAGES.biryani,
        variants_json: JSON.stringify([{ name: 'Single Matka', priceDelta: 0 }, { name: 'Family Handi', priceDelta: 560 }]),
        addons_json: JSON.stringify([{ name: 'Extra Burhani Raita', price: 45 }]),
        is_available: 1, prep_time_mins: 22, gst_rate: 5,
      },
      {
        id: 'item_masala_dosa', restaurant_id: restId, category_id: 'cat_south', category_name: 'South Indian Tiffin',
        name: 'Mysore Ghee Roast Masala Dosa', name_hi: 'मैसूर घी मसाला डोसा', name_mr: 'म्हैसूर तूप मसाला डोसा',
        description: 'Crisp fermented crepe roasted in pure A2 cow ghee with garlic podi, potato bhaji & sambar.',
        price: 210, cost_price: 58, is_veg: 1, department: 'Main Kitchen', image_url: DISH_IMAGES.masalaDosa,
        variants_json: JSON.stringify([{ name: 'Regular Ghee', priceDelta: 0 }, { name: 'Cheese Burst', priceDelta: 65 }]),
        addons_json: JSON.stringify([]),
        is_available: 1, prep_time_mins: 12, gst_rate: 5,
      },
      {
        id: 'item_garlic_naan', restaurant_id: restId, category_id: 'cat_breads', category_name: 'Artisan Breads',
        name: 'Burnt Garlic Butter Naan', name_hi: 'गार्लिक बटर नान', name_mr: 'गार्लिक बटर नान',
        description: 'Hand-stretched sourdough leavened flatbread baked in clay oven and brushed with garlic butter.',
        price: 95, cost_price: 22, is_veg: 1, department: 'Tandoor', image_url: '',
        variants_json: JSON.stringify([]),
        addons_json: JSON.stringify([]),
        is_available: 1, prep_time_mins: 8, gst_rate: 5,
      },
      {
        id: 'item_cold_brew', restaurant_id: restId, category_id: 'cat_beverages', category_name: 'Coffee & Coolers',
        name: 'Chikmagalur Jaggery Cold Brew', name_hi: 'कोल्ड ब्रू कॉफी', name_mr: 'कोल्ड ब्रू कॉफी',
        description: '18-hour single-origin Arabica cold brew sweetened with organic palm jaggery over crystal ice.',
        price: 190, cost_price: 42, is_veg: 1, department: 'Beverages Bar', image_url: DISH_IMAGES.coldBrew,
        variants_json: JSON.stringify([]),
        addons_json: JSON.stringify([{ name: 'Oat Milk', price: 45 }]),
        is_available: 1, prep_time_mins: 5, gst_rate: 5,
      },
      {
        id: 'item_gulab_jamun', restaurant_id: restId, category_id: 'cat_desserts', category_name: 'Indian Desserts',
        name: 'Saffron Khoya Gulab Jamun', name_hi: 'गुलाब जामुन', name_mr: 'गुलाब जामून',
        description: 'Warm khoya dumplings steeped in cardamom and Kashmiri saffron sugar syrup.',
        price: 165, cost_price: 46, is_veg: 1, department: 'Main Kitchen', image_url: DISH_IMAGES.gulabJamun,
        variants_json: JSON.stringify([]),
        addons_json: JSON.stringify([{ name: 'Vanilla Bean Scoop', price: 65 }]),
        is_available: 1, prep_time_mins: 6, gst_rate: 5,
      },
    ],
    tables: [
      { id: 'tbl_t1', restaurant_id: restId, branch_id: brMain, code: 'T1', name: 'Table 01', floor_zone: 'Main Hall', capacity: 4, status: 'preparing', captain_id: 'usr_captain1', active_session_token: 'SES-T1-LIVE', occupied_at: nowMinus(26) },
      { id: 'tbl_t2', restaurant_id: restId, branch_id: brMain, code: 'T2', name: 'Table 02', floor_zone: 'Main Hall', capacity: 4, status: 'ready', captain_id: 'usr_captain1', active_session_token: 'SES-T2-LIVE', occupied_at: nowMinus(40) },
      { id: 'tbl_t3', restaurant_id: restId, branch_id: brMain, code: 'T3', name: 'Table 03', floor_zone: 'Main Hall', capacity: 2, status: 'available', captain_id: null, active_session_token: null, occupied_at: null },
      { id: 'tbl_t4', restaurant_id: restId, branch_id: brMain, code: 'T4', name: 'Table 04', floor_zone: 'Main Hall', capacity: 6, status: 'bill_requested', captain_id: 'usr_captain1', active_session_token: 'SES-T4-LIVE', occupied_at: nowMinus(58) },
      { id: 'tbl_t5', restaurant_id: restId, branch_id: brMain, code: 'T5', name: 'Table 05', floor_zone: 'Main Hall', capacity: 4, status: 'available', captain_id: null, active_session_token: null, occupied_at: null },
      { id: 'tbl_t6', restaurant_id: restId, branch_id: brMain, code: 'T6', name: 'Table 06', floor_zone: 'Main Hall', capacity: 4, status: 'occupied', captain_id: 'usr_captain1', active_session_token: 'SES-T6-LIVE', occupied_at: nowMinus(10) },
      { id: 'tbl_g1', restaurant_id: restId, branch_id: brMain, code: 'G1', name: 'Garden 01', floor_zone: 'Garden Terrace', capacity: 4, status: 'available', captain_id: null, active_session_token: null, occupied_at: null },
      { id: 'tbl_g2', restaurant_id: restId, branch_id: brMain, code: 'G2', name: 'Garden 02', floor_zone: 'Garden Terrace', capacity: 6, status: 'reserved', captain_id: null, active_session_token: null, occupied_at: null },
    ],
    orders: [
      { id: 'ord_live_t1', order_number: 'ORD-1001', restaurant_id: restId, branch_id: brMain, table_id: 'tbl_t1', captain_id: 'usr_captain1', order_type: 'dine_in', source: 'qr', customer_name: 'Siddharth Rao', customer_phone: '9822012345', status: 'active', notes: '', created_at: nowMinus(22) },
      { id: 'ord_live_t2', order_number: 'ORD-1002', restaurant_id: restId, branch_id: brMain, table_id: 'tbl_t2', captain_id: 'usr_captain1', order_type: 'dine_in', source: 'captain', customer_name: 'Priya Menon', customer_phone: '9822055443', status: 'active', notes: '', created_at: nowMinus(35) },
      { id: 'ord_live_t4', order_number: 'ORD-1003', restaurant_id: restId, branch_id: brMain, table_id: 'tbl_t4', captain_id: 'usr_captain1', order_type: 'dine_in', source: 'captain', customer_name: 'Karan Malhotra', customer_phone: '9822099881', status: 'active', notes: '', created_at: nowMinus(52) },
      { id: 'ord_hist_1', order_number: 'ORD-0998', restaurant_id: restId, branch_id: brMain, table_id: 'tbl_t3', captain_id: 'usr_captain1', order_type: 'dine_in', source: 'captain', customer_name: 'Ananya Sharma', customer_phone: '9822011122', status: 'billed', notes: '', created_at: nowMinus(180) },
    ],
    orderItems: [
      { id: 'oi_1', order_id: 'ord_live_t1', kot_id: 'kot_1', menu_item_id: 'item_paneer_tikka', item_name: 'Smoked Angara Paneer Tikka', department: 'Tandoor', quantity: 1, unit_price: 340, variant_name: 'Regular (6 pcs)', addons_json: '[]', addons_total: 0, instructions: 'Less spicy', status: 'preparing', cancel_reason: '', cancelled_by: null, created_at: nowMinus(22) },
      { id: 'oi_2', order_id: 'ord_live_t1', kot_id: 'kot_2', menu_item_id: 'item_cold_brew', item_name: 'Chikmagalur Jaggery Cold Brew', department: 'Beverages Bar', quantity: 2, unit_price: 190, variant_name: '', addons_json: '[]', addons_total: 0, instructions: '', status: 'ready', cancel_reason: '', cancelled_by: null, created_at: nowMinus(20) },
      { id: 'oi_3', order_id: 'ord_live_t2', kot_id: 'kot_3', menu_item_id: 'item_butter_chicken', item_name: 'Old Delhi Butter Chicken', department: 'Main Kitchen', quantity: 1, unit_price: 440, variant_name: 'Full Handi', addons_json: '[]', addons_total: 0, instructions: '', status: 'ready', cancel_reason: '', cancelled_by: null, created_at: nowMinus(35) },
      { id: 'oi_4', order_id: 'ord_live_t4', kot_id: 'kot_4', menu_item_id: 'item_hyd_biryani', item_name: 'Hyderabadi Dum Chicken Biryani', department: 'Main Kitchen', quantity: 2, unit_price: 420, variant_name: 'Single Matka', addons_json: '[]', addons_total: 0, instructions: '', status: 'served', cancel_reason: '', cancelled_by: null, created_at: nowMinus(52) },
      { id: 'oi_5', order_id: 'ord_hist_1', kot_id: null, menu_item_id: 'item_paneer_lababdar', item_name: 'Shahi Paneer Lababdar', department: 'Main Kitchen', quantity: 2, unit_price: 380, variant_name: 'Regular', addons_json: '[]', addons_total: 0, instructions: '', status: 'served', cancel_reason: '', cancelled_by: null, created_at: nowMinus(180) },
    ],
    kots: [
      { id: 'kot_1', kot_number: 'KOT-101', order_id: 'ord_live_t1', order_number: 'ORD-1001', order_type: 'dine_in', table_id: 'tbl_t1', table_code: 'T1', table_name: 'Table 01', department: 'Tandoor', kot_type: 'regular', source_label: 'QR (T1)', status: 'preparing', created_at: nowMinus(22), restaurant_id: restId, branch_id: brMain },
      { id: 'kot_2', kot_number: 'KOT-102', order_id: 'ord_live_t1', order_number: 'ORD-1001', order_type: 'dine_in', table_id: 'tbl_t1', table_code: 'T1', table_name: 'Table 01', department: 'Beverages Bar', kot_type: 'regular', source_label: 'QR (T1)', status: 'ready', created_at: nowMinus(20), restaurant_id: restId, branch_id: brMain },
      { id: 'kot_3', kot_number: 'KOT-103', order_id: 'ord_live_t2', order_number: 'ORD-1002', order_type: 'dine_in', table_id: 'tbl_t2', table_code: 'T2', table_name: 'Table 02', department: 'Main Kitchen', kot_type: 'regular', source_label: 'Captain Vikram', status: 'ready', created_at: nowMinus(35), restaurant_id: restId, branch_id: brMain },
    ],
    printJobs: [
      { id: 'pj_1', restaurant_id: restId, branch_id: brMain, printer_id: 'prt_tandoor', printer_name: 'Tandoor Thermal 80mm', department: 'Tandoor', connection_type: 'spooler', job_type: 'kot', reference_id: 'kot_1', reference_number: 'KOT-101', paper_width_mm: 80, plain_text: 'SPICE ROUTE KITCHEN\nKOT-101 | Table 01\n1x Smoked Angara Paneer Tikka (Less spicy)', escpos_base64: '', status: 'printed', attempts: 1, last_error: '', created_at: nowMinus(22), printed_at: nowMinus(22) },
    ],
    printers: [
      { id: 'prt_main', restaurant_id: restId, branch_id: brMain, name: 'Main Kitchen 80mm LAN', department: 'Main Kitchen', role: 'kot', connection_type: 'lan', host: '192.168.1.201', port: 9100, paper_width_mm: 80, status: 'online', last_error: '', is_active: 1 },
      { id: 'prt_tandoor', restaurant_id: restId, branch_id: brMain, name: 'Tandoor Thermal 80mm', department: 'Tandoor', role: 'kot', connection_type: 'spooler', host: '192.168.1.202', port: 9100, paper_width_mm: 80, status: 'online', last_error: '', is_active: 1 },
      { id: 'prt_bill', restaurant_id: restId, branch_id: brMain, name: 'Cashier Desk Bill 80mm', department: 'Cashier', role: 'bill', connection_type: 'usb', host: 'USB-001', port: 9100, paper_width_mm: 80, status: 'online', last_error: '', is_active: 1 },
    ],
    serviceRequests: [
      { id: 'sr_1', restaurant_id: restId, branch_id: brMain, table_id: 'tbl_t4', table_code: 'T4', table_name: 'Table 04', request_type: 'request_bill', message: 'Ready for final GST bill', status: 'pending', created_at: nowMinus(5) },
    ],
    invoices: [
      {
        id: 'inv_hist_1', invoice_number: 'INV-2026-0098', order_id: 'ord_hist_1', restaurant_id: restId, branch_id: brMain, table_id: 'tbl_t3',
        table_code: 'T3', table_name: 'Table 03', cashier_name: 'Rohan Joshi', customer_name: 'Ananya Sharma', customer_phone: '9822011122',
        subtotal: 760, discount_type: 'none', discount_value: 0, discount_amount: 0, cgst_amount: 19, sgst_amount: 19, gst_rate: 5,
        service_charge: 0, round_off: 0, grand_total: 798, paid_amount: 798, balance_due: 0, payment_status: 'paid',
        payment_breakdown_json: JSON.stringify([{ method: 'upi', amount: 798 }]), split_label: '', refund_amount: 0, refund_reason: '',
        items_snapshot_json: JSON.stringify([{ name: 'Shahi Paneer Lababdar', qty: 2, price: 380, total: 760 }]),
        created_at: nowMinus(170),
      },
    ],
    shifts: [
      {
        id: 'shf_open_1', restaurant_id: restId, branch_id: brMain, cashier_id: 'usr_cashier', cashier_name: 'Rohan Joshi',
        opening_cash: 5000, cash_sales: 0, upi_sales: 798, card_sales: 0, total_sales: 798, closing_cash: null, variance: null,
        status: 'open', opened_at: nowMinus(240), closed_at: null,
      },
    ],
    ingredients: [
      { id: 'ing_paneer', restaurant_id: restId, branch_id: brMain, name: 'Fresh Malai Paneer', sku: 'ING-001', unit: 'kg', current_stock: 14.5, min_stock: 5, unit_cost: 360, supplier_name: 'Sahyadri Dairy Farms', expiry_date: '2026-12-09' },
      { id: 'ing_chicken', restaurant_id: restId, branch_id: brMain, name: 'Boneless Chicken Tikka Cut', sku: 'ING-002', unit: 'kg', current_stock: 18, min_stock: 6, unit_cost: 290, supplier_name: 'Deccan Fresh Meats', expiry_date: '2026-12-07' },
      { id: 'ing_basmati', restaurant_id: restId, branch_id: brMain, name: 'Aged Royal Basmati Rice', sku: 'ING-003', unit: 'kg', current_stock: 32, min_stock: 10, unit_cost: 145, supplier_name: 'Pune Agro Traders', expiry_date: '2027-06-01' },
      { id: 'ing_butter', restaurant_id: restId, branch_id: brMain, name: 'Cultured Table Butter', sku: 'ING-004', unit: 'kg', current_stock: 3.2, min_stock: 4, unit_cost: 540, supplier_name: 'Sahyadri Dairy Farms', expiry_date: '2026-12-18' },
    ],
    recipes: [
      { id: 'rec_1', restaurant_id: restId, menu_item_id: 'item_paneer_tikka', ingredient_id: 'ing_paneer', qty_per_serving: 0.22 },
      { id: 'rec_2', restaurant_id: restId, menu_item_id: 'item_butter_chicken', ingredient_id: 'ing_chicken', qty_per_serving: 0.25 },
      { id: 'rec_3', restaurant_id: restId, menu_item_id: 'item_hyd_biryani', ingredient_id: 'ing_basmati', qty_per_serving: 0.2 },
    ],
    invLogs: [
      { id: 'ilog_1', restaurant_id: restId, branch_id: brMain, ingredient_id: 'ing_paneer', ingredient_name: 'Fresh Malai Paneer', unit: 'kg', change_qty: -0.22, reason: 'order_sale', notes: 'Auto recipe deduction (ORD-1001)', created_at: nowMinus(22) },
    ],
    suppliers: [
      { id: 'sup_1', restaurant_id: restId, name: 'Sahyadri Dairy Farms', contact_person: 'Mahesh Shinde', phone: '+91 98230 44112', category: 'Dairy', balance_payable: 12400 },
      { id: 'sup_2', restaurant_id: restId, name: 'Pune Agro Traders', contact_person: 'Suresh Patil', phone: '+91 98230 77889', category: 'Grains & Spices', balance_payable: 8200 },
    ],
    purchaseOrders: [
      { id: 'po_1', restaurant_id: restId, branch_id: brMain, po_number: 'PO-2026-041', supplier_id: 'sup_1', supplier_name: 'Sahyadri Dairy Farms', ingredient_id: 'ing_butter', qty: 10, total_amount: 5400, status: 'ordered', created_at: nowMinus(300) },
    ],
    savedReports: [
      {
        id: 'rep_init_1', restaurant_id: restId, branch_id: brMain, title: `Daily Sales & GST Archive (${today})`,
        report_type: 'comprehensive', date_from: today, date_to: today,
        summary_json: JSON.stringify({ grossSales: 798, netSales: 798, invoiceCount: 1, totalGst: 38, totalDiscounts: 0 }),
        payload_json: JSON.stringify({ generatedAt: new Date().toISOString() }),
        created_by_name: 'System Auto-Archive', created_at: nowMinus(160),
      },
    ],
    expenses: [
      { id: 'exp_1', restaurant_id: restId, branch_id: brMain, category: 'Raw Materials', description: 'Fresh coriander, tomatoes & green chillies', amount: 1850, payment_mode: 'cash', expense_date: today },
    ],
    reservations: [
      { id: 'res_1', restaurant_id: restId, branch_id: brMain, table_id: 'tbl_g2', table_code: 'G2', customer_name: 'Meera Kulkarni', customer_phone: '+91 98500 22114', party_size: 6, reserved_for: `${today} 20:30`, status: 'confirmed' },
    ],
    customers: [
      { id: 'cust_1', restaurant_id: restId, name: 'Ananya Sharma', phone: '9822011122', visits: 4, total_spent: 4290, loyalty_points: 214 },
      { id: 'cust_2', restaurant_id: restId, name: 'Siddharth Rao', phone: '9822012345', visits: 2, total_spent: 2180, loyalty_points: 109 },
    ],
    tickets: [
      { id: 'tkt_1', restaurant_id: restId, restaurant_name: 'Spice Route Kitchen', subject: 'Add 58mm Bluetooth Printer Profile', priority: 'medium', status: 'open', message: 'Need guidance pairing secondary bar thermal printer.', created_at: nowMinus(400) },
    ],
    auditLogs: [
      { id: 'aud_1', restaurant_id: restId, user_name: 'Rohan Joshi', action: 'INVOICE_SETTLED', entity_type: 'invoice', entity_id: 'inv_hist_1', created_at: nowMinus(170) },
    ],
    lastSyncedAt: null,
  };
}

let cachedState: LocalState | null = null;
let supabaseHydrated = false;
let supabaseSaveTimer: ReturnType<typeof setTimeout> | null = null;
let currentUser: StaffUser | null = null;

type Listener = (...args: unknown[]) => void;
const localListeners = new Map<string, Set<Listener>>();

const broadcast = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mymenuos_live') : null;
if (broadcast) {
  broadcast.onmessage = (ev) => {
    const msg = ev.data as { event?: string; payload?: unknown; reloadState?: boolean } | null;
    if (!msg) return;
    if (msg.reloadState) {
      cachedState = null;
    }
    if (msg.event) {
      const set = localListeners.get(msg.event);
      if (set) {
        set.forEach((fn) => fn(msg.payload));
      }
    }
  };
}

export function subscribeLocalEvent(event: string, fn: Listener): void {
  if (!localListeners.has(event)) localListeners.set(event, new Set());
  localListeners.get(event)!.add(fn);
}

export function unsubscribeLocalEvent(event: string, fn: Listener): void {
  localListeners.get(event)?.delete(fn);
}

function emitLocalEvent(event: string, payload?: unknown): void {
  const set = localListeners.get(event);
  if (set) set.forEach((fn) => fn(payload));
  broadcast?.postMessage({ event, payload, reloadState: true });
}

function loadState(): LocalState {
  if (cachedState) return cachedState;
  const defaults = createInitialState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalState>;
      cachedState = {
        ...defaults,
        ...parsed,
        restaurants: Array.isArray(parsed.restaurants) ? parsed.restaurants : defaults.restaurants,
        branches: Array.isArray(parsed.branches) ? parsed.branches : defaults.branches,
        users: Array.isArray(parsed.users) ? parsed.users : defaults.users,
        categories: Array.isArray(parsed.categories) ? parsed.categories : defaults.categories,
        menuItems: Array.isArray(parsed.menuItems) ? parsed.menuItems : defaults.menuItems,
        tables: Array.isArray(parsed.tables) ? parsed.tables : defaults.tables,
        orders: Array.isArray(parsed.orders) ? parsed.orders : defaults.orders,
        orderItems: Array.isArray(parsed.orderItems) ? parsed.orderItems : defaults.orderItems,
        kots: Array.isArray(parsed.kots) ? parsed.kots : defaults.kots,
        printJobs: Array.isArray(parsed.printJobs) ? parsed.printJobs : defaults.printJobs,
        printers: Array.isArray(parsed.printers) ? parsed.printers : defaults.printers,
        serviceRequests: Array.isArray(parsed.serviceRequests) ? parsed.serviceRequests : defaults.serviceRequests,
        invoices: Array.isArray(parsed.invoices) ? parsed.invoices : defaults.invoices,
        shifts: Array.isArray(parsed.shifts) ? parsed.shifts : defaults.shifts,
        ingredients: Array.isArray(parsed.ingredients) ? parsed.ingredients : defaults.ingredients,
        recipes: Array.isArray(parsed.recipes) ? parsed.recipes : defaults.recipes,
        invLogs: Array.isArray(parsed.invLogs) ? parsed.invLogs : defaults.invLogs,
        suppliers: Array.isArray(parsed.suppliers) ? parsed.suppliers : defaults.suppliers,
        purchaseOrders: Array.isArray(parsed.purchaseOrders) ? parsed.purchaseOrders : defaults.purchaseOrders,
        savedReports: Array.isArray(parsed.savedReports) ? parsed.savedReports : defaults.savedReports,
        expenses: Array.isArray(parsed.expenses) ? parsed.expenses : defaults.expenses,
        reservations: Array.isArray(parsed.reservations) ? parsed.reservations : defaults.reservations,
        customers: Array.isArray(parsed.customers) ? parsed.customers : defaults.customers,
        tickets: Array.isArray(parsed.tickets) ? parsed.tickets : defaults.tickets,
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : defaults.auditLogs,
      };
      return cachedState;
    }
  } catch {
    // Fallback to initial seed
  }
  cachedState = defaults;
  saveState(cachedState, false);
  return cachedState;
}

function saveState(state: LocalState, syncCloud = true): void {
  cachedState = state;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota issues
  }
  if (syncCloud) {
    if (supabaseSaveTimer) clearTimeout(supabaseSaveTimer);
    supabaseSaveTimer = setTimeout(() => {
      saveSupabaseSnapshot(state).then((res) => {
        if (res.ok) {
          state.lastSyncedAt = new Date().toISOString();
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          } catch {
            // Ignore
          }
        }
      });
    }, 600);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (hasPendingSupabaseSync()) {
      const latest = loadState();
      saveSupabaseSnapshot(latest).then((res) => {
        if (res.ok) {
          latest.lastSyncedAt = new Date().toISOString();
          saveState(latest, false);
        }
      });
    }
  });
}

async function ensureSupabaseHydrated(): Promise<void> {
  if (supabaseHydrated) return;
  supabaseHydrated = true;
  const remote = await loadSupabaseSnapshot<LocalState>();
  if (remote && Array.isArray(remote.restaurants) && Array.isArray(remote.users)) {
    cachedState = remote;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(remote));
    } catch {
      // Ignore
    }
  }
}

function nextId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function toStaffUser(u: LocalUser, state: LocalState): StaffUser {
  const rest = state.restaurants.find((r) => r.id === u.restaurant_id);
  const br = state.branches.find((b) => b.id === u.branch_id);
  return {
    id: u.id,
    restaurant_id: u.restaurant_id,
    branch_id: u.branch_id,
    name: u.name,
    email: u.email,
    role: u.role,
    restaurant_name: rest?.name,
    branch_name: br?.name,
    permissions: {
      canCancel: ['super_admin', 'owner', 'manager'].includes(u.role),
      canDiscount: ['super_admin', 'owner', 'manager', 'cashier'].includes(u.role),
      canRefund: ['super_admin', 'owner', 'manager'].includes(u.role),
      canManageMenu: ['super_admin', 'owner', 'manager'].includes(u.role),
    },
  };
}

function getEffectiveRestId(state: LocalState): string {
  return currentUser?.restaurant_id || state.restaurants[0]?.id || 'rest_spiceroute';
}

function buildHydratedTables(state: LocalState, branchId: string): DiningTable[] {
  const restId = getEffectiveRestId(state);
  const rows = state.tables.filter((t) => t.restaurant_id === restId && (!branchId || t.branch_id === branchId));
  return rows.map((t) => {
    const captain = state.users.find((u) => u.id === t.captain_id);
    const activeOrder = state.orders.find((o) => o.table_id === t.id && o.status === 'active') || null;
    const orderItems = activeOrder ? state.orderItems.filter((oi) => oi.order_id === activeOrder.id) : [];
    const activeItems = orderItems.filter((i) => i.status !== 'cancelled');
    const runningSubtotal = Number(
      activeItems.reduce((sum, i) => sum + i.quantity * (i.unit_price + (i.addons_total || 0)), 0).toFixed(2)
    );
    const kots: KotTicket[] = activeOrder
      ? state.kots
          .filter((k) => k.order_id === activeOrder.id)
          .map((k) => ({ ...k, items: orderItems.filter((oi) => oi.kot_id === k.id) }))
      : [];
    const pendingReqs = state.serviceRequests.filter((sr) => sr.table_id === t.id && sr.status === 'pending');
    const occupiedMins = t.occupied_at ? Math.max(1, Math.floor((Date.now() - new Date(t.occupied_at).getTime()) / 60_000)) : 0;

    return {
      id: t.id,
      code: t.code,
      name: t.name,
      floor_zone: t.floor_zone,
      capacity: t.capacity,
      status: t.status,
      captain_id: t.captain_id,
      captain_name: captain?.name || null,
      active_session_token: t.active_session_token,
      occupied_at: t.occupied_at,
      occupied_minutes: occupiedMins,
      active_order: activeOrder
        ? {
            id: activeOrder.id,
            order_number: activeOrder.order_number,
            customer_name: activeOrder.customer_name,
            created_at: activeOrder.created_at,
          }
        : null,
      item_count: activeItems.reduce((s, i) => s + i.quantity, 0),
      running_subtotal: runningSubtotal,
      order_items: orderItems,
      kots,
      pending_requests: pendingReqs,
    };
  });
}

function buildComprehensiveReport(state: LocalState, from: string, to: string) {
  const restId = getEffectiveRestId(state);
  const invoices = state.invoices.filter((i) => i.restaurant_id === restId);
  const grossSales = Number(invoices.reduce((s, i) => s + i.grand_total, 0).toFixed(2));
  const totalRefunds = Number(invoices.reduce((s, i) => s + (i.refund_amount || 0), 0).toFixed(2));
  const netSales = Number((grossSales - totalRefunds).toFixed(2));
  const totalDiscounts = Number(invoices.reduce((s, i) => s + i.discount_amount, 0).toFixed(2));
  const totalCgst = Number(invoices.reduce((s, i) => s + i.cgst_amount, 0).toFixed(2));
  const totalSgst = Number(invoices.reduce((s, i) => s + i.sgst_amount, 0).toFixed(2));
  const totalServiceCharge = Number(invoices.reduce((s, i) => s + i.service_charge, 0).toFixed(2));
  const expenses = state.expenses.filter((e) => e.restaurant_id === restId);
  const totalExpenses = Number(expenses.reduce((s, e) => s + e.amount, 0).toFixed(2));
  const estimatedFoodCost = Number((netSales * 0.31).toFixed(2));
  const totalStockValue = Number(
    state.ingredients.filter((i) => i.restaurant_id === restId).reduce((s, i) => s + i.current_stock * i.unit_cost, 0).toFixed(2)
  );

  const payMap = new Map<string, number>();
  for (const inv of invoices) {
    try {
      const list = JSON.parse(inv.payment_breakdown_json || '[]') as { method: string; amount: number }[];
      for (const p of list) {
        payMap.set(p.method.toUpperCase(), (payMap.get(p.method.toUpperCase()) || 0) + Number(p.amount || 0));
      }
    } catch {
      // Ignore
    }
  }

  const itemMap = new Map<string, { name: string; category: string; qty: number; revenue: number }>();
  for (const oi of state.orderItems.filter((i) => i.status !== 'cancelled')) {
    const mi = state.menuItems.find((m) => m.id === oi.menu_item_id);
    const cur = itemMap.get(oi.item_name) || { name: oi.item_name, category: mi?.category_name || 'Menu', qty: 0, revenue: 0 };
    cur.qty += oi.quantity;
    cur.revenue += oi.quantity * (oi.unit_price + (oi.addons_total || 0));
    itemMap.set(oi.item_name, cur);
  }

  const today = new Date().toISOString().slice(0, 10);
  return {
    range: { from, to },
    summary: {
      grossSales,
      netSales,
      invoiceCount: invoices.length,
      avgOrderValue: invoices.length > 0 ? Number((grossSales / invoices.length).toFixed(2)) : 0,
      totalDiscounts,
      totalRefunds,
      totalCgst,
      totalSgst,
      totalGst: Number((totalCgst + totalSgst).toFixed(2)),
      totalServiceCharge,
      totalExpenses,
      estimatedFoodCost,
      foodCostPct: netSales > 0 ? Number(((estimatedFoodCost / netSales) * 100).toFixed(1)) : 0,
      netProfit: Number((netSales - estimatedFoodCost - totalExpenses).toFixed(2)),
      totalStockValue,
    },
    dailySales: [{ date: today, sales: grossSales, orders: invoices.length, tax: Number((totalCgst + totalSgst).toFixed(2)) }],
    hourlySales: [{ hour: `${new Date().getHours()}:00`, sales: grossSales, orders: invoices.length }],
    paymentBreakdown: Array.from(payMap.entries()).map(([method, amount]) => ({ method, amount })),
    itemSales: Array.from(itemMap.values()).sort((a, b) => b.revenue - a.revenue),
    categorySales: Array.from(
      Array.from(itemMap.values()).reduce((acc, it) => {
        const prev = acc.get(it.category) || { category: it.category, revenue: 0, qty: 0 };
        prev.revenue += it.revenue;
        prev.qty += it.qty;
        acc.set(it.category, prev);
        return acc;
      }, new Map<string, { category: string; revenue: number; qty: number }>())
    ).map(([, v]) => v),
    tableRevenue: state.tables
      .filter((t) => t.restaurant_id === restId)
      .map((t) => {
        const tinvs = invoices.filter((i) => i.table_id === t.id);
        return { table: t.code, orders: tinvs.length, revenue: tinvs.reduce((s, i) => s + i.grand_total, 0) };
      })
      .filter((r) => r.orders > 0),
    captainPerformance: state.users
      .filter((u) => u.role === 'captain')
      .map((c) => {
        const cOrders = state.orders.filter((o) => o.captain_id === c.id);
        return { captain: c.name, orders: cOrders.length, revenue: grossSales };
      }),
    branchPerformance: state.branches
      .filter((b) => b.restaurant_id === restId)
      .map((b) => {
        const binvs = invoices.filter((i) => i.branch_id === b.id);
        return { branch: b.name, orders: binvs.length, revenue: binvs.reduce((s, i) => s + i.grand_total, 0) };
      }),
    cancelledItems: state.orderItems
      .filter((i) => i.status === 'cancelled')
      .map((i) => ({
        item_name: i.item_name,
        quantity: i.quantity,
        unit_price: i.unit_price,
        cancel_reason: i.cancel_reason || 'Cancelled',
        cancelled_by: i.cancelled_by || 'Staff',
        created_at: i.created_at,
      })),
    expenses,
    stockValuation: state.ingredients
      .filter((i) => i.restaurant_id === restId)
      .map((i) => ({
        name: i.name,
        unit: i.unit,
        current_stock: i.current_stock,
        unit_cost: i.unit_cost,
        value: Number((i.current_stock * i.unit_cost).toFixed(2)),
      })),
    customers: state.customers.filter((c) => c.restaurant_id === restId),
  };
}

export async function handleLocalApiRequest<T>(rawPath: string, options: RequestInit = {}): Promise<T> {
  await ensureSupabaseHydrated();
  const state = loadState();
  const method = (options.method || 'GET').toUpperCase();
  const [pathname, queryStr = ''] = rawPath.split('?');
  const params = new URLSearchParams(queryStr);
  const body = options.body && typeof options.body === 'string' ? JSON.parse(options.body) : {};
  const restId = getEffectiveRestId(state);
  const branchId = params.get('branchId') || currentUser?.branch_id || state.branches[0]?.id || 'br_pune_kp';

  // ---------------- AUTH ----------------
  if (pathname === '/api/auth/demo-accounts' && method === 'GET') {
    const accounts = state.users
      .filter((u) => u.is_active)
      .map((u) => ({
        name: u.name,
        email: u.email,
        role: u.role,
        restaurant_name: state.restaurants.find((r) => r.id === u.restaurant_id)?.name || 'ATH Innovations',
      }));
    return { accounts } as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = state.users.find((u) => u.email.toLowerCase() === email && u.is_active);
    if (!user || user.password !== password) {
      throw new Error('Invalid email or password (Demo password: Demo@123)');
    }
    currentUser = toStaffUser(user, state);
    return { token: `local_${user.id}`, user: currentUser } as T;
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const active = currentUser ? state.users.find((u) => u.id === currentUser!.id) : state.users[1];
    if (active) currentUser = toStaffUser(active, state);
    const branches = state.branches.filter((b) => !currentUser?.restaurant_id || b.restaurant_id === currentUser.restaurant_id);
    return { user: currentUser, branches } as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    currentUser = null;
    return { ok: true } as T;
  }

  // ---------------- CUSTOMER QR ----------------
  if (pathname === '/api/qr/tables-public' && method === 'GET') {
    return {
      tables: state.tables.map((t) => ({
        code: t.code,
        name: t.name,
        status: t.status,
        active_session_token: t.active_session_token,
      })),
    } as T;
  }

  const qrMatch = pathname.match(/^\/api\/qr\/table\/([^/]+)$/);
  if (qrMatch && method === 'GET') {
    const code = decodeURIComponent(qrMatch[1]).toUpperCase();
    const tbl = state.tables.find((t) => t.code.toUpperCase() === code);
    if (!tbl) throw new Error('Table not found');
    const rest = state.restaurants.find((r) => r.id === tbl.restaurant_id) || state.restaurants[0];
    const branch = state.branches.find((b) => b.id === tbl.branch_id);
    const captain = state.users.find((u) => u.id === tbl.captain_id);
    const tokenParam = params.get('session') || '';
    const sessionActive = Boolean(
      tbl.active_session_token &&
        tbl.status !== 'available' &&
        tbl.status !== 'reserved' &&
        (!tokenParam || tokenParam === tbl.active_session_token)
    );
    const activeOrder = state.orders.find((o) => o.table_id === tbl.id && o.status === 'active') || null;
    const orderItems = activeOrder ? state.orderItems.filter((i) => i.order_id === activeOrder.id) : [];
    const kots: KotTicket[] = activeOrder
      ? state.kots
          .filter((k) => k.order_id === activeOrder.id)
          .map((k) => ({ ...k, items: orderItems.filter((oi) => oi.kot_id === k.id) }))
      : [];
    const pendingRequests = state.serviceRequests.filter((sr) => sr.table_id === tbl.id && sr.status === 'pending');
    const categories = state.categories.filter((c) => c.restaurant_id === rest.id);
    const menuItems = state.menuItems
      .filter((m) => m.restaurant_id === rest.id && m.is_available)
      .map((m) => ({
        ...m,
        category_name: categories.find((c) => c.id === m.category_id)?.name || 'Menu',
      }));

    return {
      table: {
        id: tbl.id,
        code: tbl.code,
        name: tbl.name,
        floor_zone: tbl.floor_zone,
        status: tbl.status,
        captain_name: captain?.name || null,
        restaurant_name: rest.name,
        restaurant_address: rest.address,
        branch_name: branch?.name || 'Main Branch',
        gst_rate: rest.gst_rate,
        service_charge_rate: rest.service_charge_rate,
        session_active: sessionActive,
        session_token: tbl.active_session_token,
      },
      categories,
      items: menuItems,
      activeOrder: activeOrder ? { id: activeOrder.id, order_number: activeOrder.order_number } : null,
      orderItems,
      kots,
      pendingRequests,
    } as T;
  }

  if (pathname === '/api/qr/order' && method === 'POST') {
    const code = String(body.tableCode || '').toUpperCase();
    const tbl = state.tables.find((t) => t.code.toUpperCase() === code);
    if (!tbl || !tbl.active_session_token || tbl.status === 'available' || tbl.status === 'reserved') {
      throw new Error('Table session is inactive. Please ask a captain to open your table.');
    }
    return createOrAppendOrder(state, {
      restaurantId: tbl.restaurant_id,
      branchId: tbl.branch_id,
      tableId: tbl.id,
      orderType: 'dine_in',
      source: 'qr',
      customerName: body.customerName || 'QR Guest',
      customerPhone: body.customerPhone || '',
      items: body.items || [],
      idempotencyKey: body.idempotencyKey,
    }) as T;
  }

  if (pathname === '/api/qr/service-request' && method === 'POST') {
    const code = String(body.tableCode || '').toUpperCase();
    const tbl = state.tables.find((t) => t.code.toUpperCase() === code);
    if (!tbl) throw new Error('Table not found');
    const sr = {
      id: nextId('sr'),
      restaurant_id: tbl.restaurant_id,
      branch_id: tbl.branch_id,
      table_id: tbl.id,
      table_code: tbl.code,
      table_name: tbl.name,
      request_type: body.requestType || 'call_captain',
      message: body.message || '',
      status: 'pending' as const,
      created_at: new Date().toISOString(),
    };
    state.serviceRequests.unshift(sr);
    if (sr.request_type === 'request_bill') {
      tbl.status = 'bill_requested';
    }
    saveState(state);
    emitLocalEvent('tables:updated');
    return { request: sr } as T;
  }

  // ---------------- TABLES & MENU ----------------
  if (pathname === '/api/tables' && method === 'GET') {
    return { tables: buildHydratedTables(state, branchId) } as T;
  }

  if (pathname === '/api/service-requests' && method === 'GET') {
    const requests = state.serviceRequests.filter(
      (sr) => sr.restaurant_id === restId && sr.branch_id === branchId && sr.status === 'pending'
    );
    return { requests } as T;
  }

  const openTblMatch = pathname.match(/^\/api\/tables\/([^/]+)\/(open|open-session)$/);
  if (openTblMatch && method === 'POST') {
    const tbl = state.tables.find((t) => t.id === openTblMatch[1]);
    if (!tbl) throw new Error('Table not found');
    tbl.status = 'occupied';
    tbl.captain_id = currentUser?.id || tbl.captain_id;
    tbl.active_session_token = `SES-${tbl.code}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    tbl.occupied_at = new Date().toISOString();
    saveState(state);
    emitLocalEvent('tables:updated');
    return { table: tbl } as T;
  }

  const statusTblMatch = pathname.match(/^\/api\/tables\/([^/]+)\/status$/);
  if (statusTblMatch && method === 'PATCH') {
    const tbl = state.tables.find((t) => t.id === statusTblMatch[1]);
    if (!tbl) throw new Error('Table not found');
    tbl.status = body.status;
    if (body.status === 'available') {
      tbl.active_session_token = null;
      tbl.occupied_at = null;
      tbl.captain_id = null;
    }
    saveState(state);
    emitLocalEvent('tables:updated');
    return { table: tbl } as T;
  }

  const transferPathMatch = pathname.match(/^\/api\/tables\/([^/]+)\/transfer$/);
  if ((pathname === '/api/tables/transfer' || transferPathMatch) && method === 'POST') {
    const fromId = transferPathMatch ? transferPathMatch[1] : body.fromTableId;
    const toId = body.targetTableId || body.toTableId;
    const fromTbl = state.tables.find((t) => t.id === fromId);
    const toTbl = state.tables.find((t) => t.id === toId);
    if (!fromTbl || !toTbl) throw new Error('Table not found');
    const ord = state.orders.find((o) => o.table_id === fromTbl.id && o.status === 'active');
    if (ord) {
      ord.table_id = toTbl.id;
      state.kots.filter((k) => k.order_id === ord.id).forEach((k) => {
        k.table_id = toTbl.id;
        k.table_code = toTbl.code;
        k.table_name = toTbl.name;
      });
    }
    toTbl.status = fromTbl.status;
    toTbl.captain_id = fromTbl.captain_id;
    toTbl.active_session_token = fromTbl.active_session_token || `SES-${toTbl.code}`;
    toTbl.occupied_at = fromTbl.occupied_at || new Date().toISOString();
    fromTbl.status = 'available';
    fromTbl.captain_id = null;
    fromTbl.active_session_token = null;
    fromTbl.occupied_at = null;
    saveState(state);
    emitLocalEvent('tables:updated');
    return { ok: true } as T;
  }

  const mergePathMatch = pathname.match(/^\/api\/tables\/([^/]+)\/merge$/);
  if ((pathname === '/api/tables/merge' || mergePathMatch) && method === 'POST') {
    const tgtId = mergePathMatch ? mergePathMatch[1] : body.targetTableId;
    const src = state.tables.find((t) => t.id === body.sourceTableId);
    const tgt = state.tables.find((t) => t.id === tgtId);
    if (!src || !tgt) throw new Error('Table not found');
    const srcOrd = state.orders.find((o) => o.table_id === src.id && o.status === 'active');
    const tgtOrd = state.orders.find((o) => o.table_id === tgt.id && o.status === 'active');
    if (srcOrd && tgtOrd) {
      state.orderItems.filter((i) => i.order_id === srcOrd.id).forEach((i) => (i.order_id = tgtOrd.id));
      state.kots.filter((k) => k.order_id === srcOrd.id).forEach((k) => {
        k.order_id = tgtOrd.id;
        k.table_id = tgt.id;
        k.table_code = tgt.code;
        k.table_name = tgt.name;
      });
      srcOrd.status = 'cancelled';
    } else if (srcOrd) {
      srcOrd.table_id = tgt.id;
    }
    src.status = 'available';
    src.active_session_token = null;
    src.occupied_at = null;
    saveState(state);
    emitLocalEvent('tables:updated');
    return { ok: true } as T;
  }

  const splitPathMatch = pathname.match(/^\/api\/tables\/([^/]+)\/split$/);
  if (splitPathMatch && method === 'POST') {
    const srcTbl = state.tables.find((t) => t.id === splitPathMatch[1]);
    const tgtTbl = state.tables.find((t) => t.id === body.targetTableId);
    const itemIds = Array.isArray(body.orderItemIds) ? (body.orderItemIds as string[]) : [];
    if (!srcTbl || !tgtTbl || itemIds.length === 0) throw new Error('Invalid split request');
    let tgtOrd = state.orders.find((o) => o.table_id === tgtTbl.id && o.status === 'active');
    if (!tgtOrd) {
      state.seq += 1;
      tgtOrd = {
        id: nextId('ord'),
        order_number: `ORD-${1000 + state.seq}`,
        restaurant_id: tgtTbl.restaurant_id,
        branch_id: tgtTbl.branch_id,
        table_id: tgtTbl.id,
        captain_id: currentUser?.id || srcTbl.captain_id,
        order_type: 'dine_in',
        source: 'captain',
        customer_name: 'Split Guest',
        customer_phone: '',
        status: 'active',
        notes: `Split from ${srcTbl.code}`,
        created_at: new Date().toISOString(),
      };
      state.orders.unshift(tgtOrd);
      tgtTbl.status = 'occupied';
      tgtTbl.captain_id = currentUser?.id || srcTbl.captain_id;
      tgtTbl.active_session_token = `SES-${tgtTbl.code}-SPLIT`;
      tgtTbl.occupied_at = new Date().toISOString();
    }
    state.orderItems.filter((oi) => itemIds.includes(oi.id)).forEach((oi) => (oi.order_id = tgtOrd!.id));
    saveState(state);
    emitLocalEvent('tables:updated');
    return { ok: true } as T;
  }

  const reqBillMatch = pathname.match(/^\/api\/tables\/([^/]+)\/request-bill$/);
  if (reqBillMatch && method === 'POST') {
    const tbl = state.tables.find((t) => t.id === reqBillMatch[1]);
    if (!tbl) throw new Error('Table not found');
    tbl.status = 'bill_requested';
    state.serviceRequests.unshift({
      id: nextId('sr'),
      restaurant_id: tbl.restaurant_id,
      branch_id: tbl.branch_id,
      table_id: tbl.id,
      table_code: tbl.code,
      table_name: tbl.name,
      request_type: 'request_bill',
      message: 'Final bill requested by captain',
      status: 'pending',
      created_at: new Date().toISOString(),
    });
    saveState(state);
    emitLocalEvent('tables:updated');
    return { ok: true } as T;
  }

  const srResolve = pathname.match(/^\/api\/service-requests\/([^/]+)\/resolve$/);
  if (srResolve && method === 'PATCH') {
    const sr = state.serviceRequests.find((s) => s.id === srResolve[1]);
    if (sr) sr.status = 'resolved';
    saveState(state);
    emitLocalEvent('tables:updated');
    return { ok: true } as T;
  }

  if (pathname === '/api/menu' && method === 'GET') {
    const categories = state.categories.filter((c) => c.restaurant_id === restId);
    const items = state.menuItems
      .filter((m) => m.restaurant_id === restId)
      .map((m) => ({
        ...m,
        category_name: categories.find((c) => c.id === m.category_id)?.name || 'Menu',
      }));
    return { categories, items } as T;
  }

  // ---------------- ORDERS & KDS ----------------
  if (pathname === '/api/orders' && method === 'POST') {
    return createOrAppendOrder(state, {
      restaurantId: restId,
      branchId,
      tableId: body.tableId || null,
      orderType: body.orderType || 'dine_in',
      source: body.source || (currentUser?.role === 'captain' ? 'captain' : 'cashier'),
      customerName: body.customerName || 'Walk-in Guest',
      customerPhone: body.customerPhone || '',
      items: body.items || [],
      idempotencyKey: body.idempotencyKey,
    }) as T;
  }

  const cancelItemMatch = pathname.match(/^\/api\/order-items\/([^/]+)\/cancel$/);
  const cancelOrderItemMatch = pathname.match(/^\/api\/orders\/([^/]+)\/cancel-item$/);
  if ((cancelItemMatch || cancelOrderItemMatch) && method === 'POST') {
    const targetItemId = cancelItemMatch ? cancelItemMatch[1] : body.orderItemId;
    const oi = state.orderItems.find((i) => i.id === targetItemId);
    if (!oi) throw new Error('Order item not found');
    if (!['owner', 'manager', 'super_admin'].includes(currentUser?.role || '') && body.managerPin !== '1234') {
      throw new Error('Manager PIN required (Demo PIN: 1234)');
    }
    oi.status = 'cancelled';
    oi.cancel_reason = body.reason || 'Cancelled by staff';
    oi.cancelled_by = currentUser?.name || 'Staff';
    state.seq += 1;
    const cancelKotNumber = `CKOT-${state.seq}`;
    saveState(state);
    emitLocalEvent('tables:updated');
    emitLocalEvent('kds:updated');
    return { ok: true, cancelKotNumber } as T;
  }

  if ((pathname === '/api/kds' || pathname === '/api/kots') && method === 'GET') {
    const includeServed = params.get('includeServed') === 'true';
    const kots: KotTicket[] = state.kots
      .filter(
        (k) =>
          k.restaurant_id === restId &&
          k.branch_id === branchId &&
          k.status !== 'cancelled' &&
          (includeServed || k.status !== 'served')
      )
      .map((k) => ({
        ...k,
        elapsed_seconds: Math.max(1, Math.floor((Date.now() - new Date(k.created_at).getTime()) / 1000)),
        items: state.orderItems.filter((oi) => oi.kot_id === k.id),
        print_job: state.printJobs.find((p) => p.reference_id === k.id) || null,
      }));
    const printers = state.printers.filter((p) => p.restaurant_id === restId && p.branch_id === branchId);
    return { kots, printers } as T;
  }

  const kdsStatusMatch = pathname.match(/^\/api\/(kds|kots)\/([^/]+)\/status$/);
  if (kdsStatusMatch && method === 'PATCH') {
    const kot = state.kots.find((k) => k.id === kdsStatusMatch[2]);
    if (!kot) throw new Error('KOT not found');
    kot.status = body.status;
    state.orderItems.filter((oi) => oi.kot_id === kot.id && oi.status !== 'cancelled').forEach((oi) => (oi.status = body.status));
    if (kot.table_id) {
      const tbl = state.tables.find((t) => t.id === kot.table_id);
      if (tbl && tbl.status !== 'bill_requested') {
        if (body.status === 'preparing') tbl.status = 'preparing';
        else if (body.status === 'ready') tbl.status = 'ready';
      }
    }
    saveState(state);
    emitLocalEvent('kds:updated');
    emitLocalEvent('tables:updated');
    return { ok: true } as T;
  }

  if (pathname === '/api/print-jobs' && method === 'GET') {
    return { jobs: state.printJobs.filter((p) => p.restaurant_id === restId) } as T;
  }

  if (/^\/api\/print-jobs\/[^/]+\/(retry|reprint)$/.test(pathname) && method === 'POST') {
    const id = pathname.split('/')[3];
    const job = state.printJobs.find((p) => p.id === id);
    if (job) {
      job.status = 'printed';
      job.attempts += 1;
      job.printed_at = new Date().toISOString();
    }
    saveState(state);
    return { ok: true, status: 'printed', job } as T;
  }

  // ---------------- BILLING & SHIFTS ----------------
  if (pathname === '/api/invoices' && method === 'GET') {
    return { invoices: state.invoices.filter((i) => i.restaurant_id === restId) } as T;
  }

  if (pathname === '/api/invoices/settle' && method === 'POST') {
    if (body.idempotencyKey) {
      const existing = state.invoices.find((i) => i.idempotency_key === body.idempotencyKey);
      if (existing) return { invoice: existing, deduplicated: true } as T;
    }
    const order = state.orders.find((o) => o.id === body.orderId);
    if (!order) throw new Error('Order not found');
    const rest = state.restaurants.find((r) => r.id === order.restaurant_id)!;
    const allItems = state.orderItems.filter((i) => i.order_id === order.id && i.status !== 'cancelled');
    const billedItems =
      Array.isArray(body.splitItemIds) && body.splitItemIds.length > 0
        ? allItems.filter((i) => body.splitItemIds.includes(i.id))
        : allItems;
    const subtotal = Number(billedItems.reduce((s, i) => s + i.quantity * (i.unit_price + (i.addons_total || 0)), 0).toFixed(2));
    let discountAmount = 0;
    if (body.discountType === 'percent') {
      discountAmount = Number(((subtotal * Math.min(100, Number(body.discountValue || 0))) / 100).toFixed(2));
    } else if (body.discountType === 'fixed') {
      discountAmount = Number(Math.min(subtotal, Number(body.discountValue || 0)).toFixed(2));
    }
    const taxable = Math.max(0, subtotal - discountAmount);
    const gstRate = body.gstRate ?? rest.gst_rate ?? 5;
    const scRate = body.serviceChargeRate ?? rest.service_charge_rate ?? 0;
    const serviceCharge = Number(((taxable * scRate) / 100).toFixed(2));
    const totalGst = Number(((taxable * gstRate) / 100).toFixed(2));
    const cgst = Number((totalGst / 2).toFixed(2));
    const sgst = Number((totalGst - cgst).toFixed(2));
    const preRound = taxable + totalGst + serviceCharge;
    const grandTotal = body.autoRound !== false ? Math.round(preRound) : Number(preRound.toFixed(2));
    const roundOff = Number((grandTotal - preRound).toFixed(2));
    const payments = (body.payments || [{ method: 'cash', amount: grandTotal }]) as { method: string; amount: number }[];
    const paidAmount = Number(payments.filter((p) => p.method !== 'credit').reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2));
    const balanceDue = Number(Math.max(0, grandTotal - paidAmount).toFixed(2));
    const tbl = state.tables.find((t) => t.id === order.table_id);

    state.seq += 1;
    const inv: LocalState['invoices'][number] = {
      id: nextId('inv'),
      invoice_number: `INV-2026-${String(state.seq).padStart(4, '0')}`,
      order_id: order.id,
      restaurant_id: order.restaurant_id,
      branch_id: order.branch_id,
      table_id: order.table_id,
      table_code: tbl?.code || 'TW',
      table_name: tbl?.name || 'Takeaway',
      cashier_name: currentUser?.name || 'Cashier',
      customer_name: body.customerName || order.customer_name || 'Walk-in Guest',
      customer_phone: body.customerPhone || order.customer_phone || '',
      subtotal,
      discount_type: body.discountType || 'none',
      discount_value: Number(body.discountValue || 0),
      discount_amount: discountAmount,
      cgst_amount: cgst,
      sgst_amount: sgst,
      gst_rate: gstRate,
      service_charge: serviceCharge,
      round_off: roundOff,
      grand_total: grandTotal,
      paid_amount: paidAmount,
      balance_due: balanceDue,
      payment_status: balanceDue <= 0.01 ? 'paid' : paidAmount > 0 ? 'partial' : 'pending',
      payment_breakdown_json: JSON.stringify(payments),
      split_label: body.splitLabel || '',
      refund_amount: 0,
      refund_reason: '',
      items_snapshot_json: JSON.stringify(
        billedItems.map((i) => ({ name: i.item_name, qty: i.quantity, price: i.unit_price + (i.addons_total || 0), total: i.quantity * (i.unit_price + (i.addons_total || 0)) }))
      ),
      idempotency_key: body.idempotencyKey || null,
      created_at: new Date().toISOString(),
    };
    state.invoices.unshift(inv);

    const openShift = state.shifts.find((s) => s.branch_id === order.branch_id && s.status === 'open');
    if (openShift) {
      openShift.cash_sales += payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0);
      openShift.upi_sales += payments.filter((p) => p.method === 'upi').reduce((s, p) => s + p.amount, 0);
      openShift.card_sales += payments.filter((p) => p.method === 'card').reduce((s, p) => s + p.amount, 0);
      openShift.total_sales += paidAmount;
    }

    if (body.releaseTable !== false && (!body.splitItemIds || body.splitItemIds.length === 0)) {
      order.status = 'billed';
      state.kots.filter((k) => k.order_id === order.id).forEach((k) => (k.status = 'served'));
      if (tbl) {
        tbl.status = 'available';
        tbl.captain_id = null;
        tbl.active_session_token = null;
        tbl.occupied_at = null;
        state.serviceRequests.filter((sr) => sr.table_id === tbl.id && sr.status === 'pending').forEach((sr) => (sr.status = 'resolved'));
      }
    }

    const pj: LocalState['printJobs'][number] = {
      id: nextId('pj'),
      restaurant_id: order.restaurant_id,
      branch_id: order.branch_id,
      printer_id: 'prt_bill',
      printer_name: 'Cashier Desk Bill 80mm',
      department: 'Cashier',
      connection_type: 'usb',
      job_type: 'invoice',
      reference_id: inv.id,
      reference_number: inv.invoice_number,
      paper_width_mm: 80,
      plain_text: `${rest.name}\n${inv.invoice_number}\nTotal: INR ${grandTotal}`,
      escpos_base64: '',
      status: 'printed',
      attempts: 1,
      last_error: '',
      created_at: new Date().toISOString(),
      printed_at: new Date().toISOString(),
    };
    state.printJobs.unshift(pj);
    saveState(state);
    emitLocalEvent('tables:updated');
    emitLocalEvent('kds:updated');
    return { invoice: inv, printResult: { jobId: pj.id, status: 'printed' } } as T;
  }

  if (/^\/api\/invoices\/[^/]+\/reprint$/.test(pathname) && method === 'POST') {
    return { ok: true } as T;
  }

  const refundMatch = pathname.match(/^\/api\/invoices\/([^/]+)\/refund$/);
  if (refundMatch && method === 'POST') {
    const inv = state.invoices.find((i) => i.id === refundMatch[1]);
    if (!inv) throw new Error('Invoice not found');
    inv.refund_amount = Number(body.amount || inv.grand_total);
    inv.refund_reason = body.reason || 'Customer refund';
    inv.payment_status = 'refunded';
    saveState(state);
    return { ok: true, invoice: inv } as T;
  }

  if ((pathname === '/api/shifts' || pathname === '/api/shifts/current') && method === 'GET') {
    const list = state.shifts.filter((s) => s.branch_id === branchId);
    return { currentShift: list.find((s) => s.status === 'open') || null, history: list } as T;
  }

  if (pathname === '/api/shifts/open' && method === 'POST') {
    const shf: LocalShift = {
      id: nextId('shf'),
      restaurant_id: restId,
      branch_id: branchId,
      cashier_id: currentUser?.id || 'usr_cashier',
      cashier_name: currentUser?.name || 'Cashier',
      opening_cash: Number(body.openingCash || 0),
      cash_sales: 0,
      upi_sales: 0,
      card_sales: 0,
      total_sales: 0,
      closing_cash: null,
      variance: null,
      status: 'open',
      opened_at: new Date().toISOString(),
      closed_at: null,
    };
    state.shifts.unshift(shf);
    saveState(state);
    return { shift: shf } as T;
  }

  if (pathname === '/api/shifts/close' && method === 'POST') {
    const shf = state.shifts.find((s) => s.branch_id === branchId && s.status === 'open');
    if (!shf) throw new Error('No open shift found');
    const expectedCash = shf.opening_cash + shf.cash_sales;
    const closingCash = Number(body.closingCash || expectedCash);
    const variance = Number((closingCash - expectedCash).toFixed(2));
    shf.closing_cash = closingCash;
    shf.variance = variance;
    shf.status = 'closed';
    shf.closed_at = new Date().toISOString();

    const today = new Date().toISOString().slice(0, 10);
    state.savedReports.unshift({
      id: nextId('rep'),
      restaurant_id: restId,
      branch_id: branchId,
      title: `Shift EOD Close — ${shf.cashier_name} (${today})`,
      report_type: 'shift_eod',
      date_from: today,
      date_to: today,
      summary_json: JSON.stringify({ grossSales: shf.total_sales, cashSales: shf.cash_sales, upiSales: shf.upi_sales, cardSales: shf.card_sales, variance }),
      payload_json: JSON.stringify(shf),
      created_by_name: shf.cashier_name,
      created_at: new Date().toISOString(),
    });
    saveState(state);
    return { expectedCash, variance } as T;
  }

  // ---------------- INVENTORY ----------------
  if (pathname === '/api/inventory' && method === 'GET') {
    const recipes = state.recipes
      .filter((r) => r.restaurant_id === restId)
      .map((r) => {
        const mi = state.menuItems.find((m) => m.id === r.menu_item_id);
        const ing = state.ingredients.find((i) => i.id === r.ingredient_id);
        return {
          ...r,
          menu_item_name: mi?.name || 'Item',
          menu_price: mi?.price || 0,
          ingredient_name: ing?.name || 'Ingredient',
          unit: ing?.unit || 'kg',
          unit_cost: ing?.unit_cost || 0,
        };
      });
    return {
      ingredients: state.ingredients.filter((i) => i.restaurant_id === restId),
      recipes,
      logs: state.invLogs.filter((l) => l.restaurant_id === restId),
      suppliers: state.suppliers.filter((s) => s.restaurant_id === restId),
      purchaseOrders: state.purchaseOrders.filter((p) => p.restaurant_id === restId),
    } as T;
  }

  if (pathname === '/api/inventory/ingredients' && method === 'POST') {
    const ing: LocalIngredient = {
      id: nextId('ing'),
      restaurant_id: restId,
      branch_id: branchId,
      name: body.name,
      sku: `ING-${Math.floor(100 + Math.random() * 900)}`,
      unit: body.unit || 'kg',
      current_stock: Number(body.currentStock || 0),
      min_stock: Number(body.minStock || 2),
      unit_cost: Number(body.unitCost || 0),
      supplier_name: body.supplierName || null,
      expiry_date: body.expiryDate || null,
    };
    state.ingredients.push(ing);
    saveState(state);
    return { ingredient: ing } as T;
  }

  if (pathname === '/api/inventory/adjust' && method === 'POST') {
    const ing = state.ingredients.find((i) => i.id === body.ingredientId);
    if (!ing) throw new Error('Ingredient not found');
    const qty = Number(body.changeQty || 0);
    ing.current_stock = Number(Math.max(0, ing.current_stock + qty).toFixed(3));
    state.invLogs.unshift({
      id: nextId('ilog'),
      restaurant_id: restId,
      branch_id: branchId,
      ingredient_id: ing.id,
      ingredient_name: ing.name,
      unit: ing.unit,
      change_qty: qty,
      reason: body.reason || 'adjustment',
      notes: body.notes || '',
      created_at: new Date().toISOString(),
    });
    saveState(state);
    return { ok: true } as T;
  }

  if (pathname === '/api/inventory/recipes' && method === 'POST') {
    state.recipes.push({
      id: nextId('rec'),
      restaurant_id: restId,
      menu_item_id: body.menuItemId,
      ingredient_id: body.ingredientId,
      qty_per_serving: Number(body.qtyPerServing || 0.1),
    });
    saveState(state);
    return { ok: true } as T;
  }

  if (pathname === '/api/purchase-orders' && method === 'POST') {
    const sup = state.suppliers.find((s) => s.id === body.supplierId);
    const po: LocalPO = {
      id: nextId('po'),
      restaurant_id: restId,
      branch_id: branchId,
      po_number: `PO-${Math.floor(1000 + Math.random() * 9000)}`,
      supplier_id: body.supplierId,
      supplier_name: sup?.name || 'Supplier',
      ingredient_id: body.ingredientId,
      qty: Number(body.qty || 1),
      total_amount: Number(body.qty || 1) * Number(body.unitCost || 0),
      status: 'ordered',
      created_at: new Date().toISOString(),
    };
    state.purchaseOrders.unshift(po);
    saveState(state);
    return { po } as T;
  }

  const poRec = pathname.match(/^\/api\/purchase-orders\/([^/]+)\/receive$/);
  if (poRec && method === 'PATCH') {
    const po = state.purchaseOrders.find((p) => p.id === poRec[1]);
    if (po && po.status !== 'received') {
      po.status = 'received';
      const ing = state.ingredients.find((i) => i.id === po.ingredient_id);
      if (ing) ing.current_stock += po.qty;
    }
    saveState(state);
    return { ok: true } as T;
  }

  // ---------------- REPORTS & ARCHIVES ----------------
  if (pathname === '/api/reports/comprehensive' && method === 'GET') {
    return buildComprehensiveReport(state, params.get('from') || '', params.get('to') || '') as T;
  }

  if (pathname === '/api/reports/saved' && method === 'GET') {
    const allTenants = params.get('allTenants') === 'true';
    const reports = state.savedReports
      .filter((r) => allTenants || r.restaurant_id === restId)
      .map((r) => ({
        ...r,
        restaurant_name: state.restaurants.find((t) => t.id === r.restaurant_id)?.name || 'Restaurant',
        branch_name: state.branches.find((b) => b.id === r.branch_id)?.name || 'All Branches',
      }));
    return { reports } as T;
  }

  if (pathname === '/api/reports/saved' && method === 'POST') {
    const rep: LocalSavedReport = {
      id: nextId('rep'),
      restaurant_id: restId,
      branch_id: branchId,
      title: body.title || 'Saved Report Snapshot',
      report_type: body.reportType || 'comprehensive',
      date_from: body.dateFrom || new Date().toISOString().slice(0, 10),
      date_to: body.dateTo || new Date().toISOString().slice(0, 10),
      summary_json: JSON.stringify(body.summary || {}),
      payload_json: JSON.stringify(body.payload || {}),
      created_by_name: currentUser?.name || 'Owner',
      created_at: new Date().toISOString(),
    };
    state.savedReports.unshift(rep);
    saveState(state);
    return { report: rep } as T;
  }

  const savedRepOne = pathname.match(/^\/api\/reports\/saved\/([^/]+)$/);
  if (savedRepOne && method === 'GET') {
    const rep = state.savedReports.find((r) => r.id === savedRepOne[1]);
    if (!rep) throw new Error('Saved report not found');
    return { report: rep } as T;
  }

  if (pathname === '/api/orders/archive' && method === 'GET') {
    const allTenants = params.get('allTenants') === 'true';
    const statusFilter = params.get('status') || '';
    const search = (params.get('search') || '').toLowerCase();
    const orders = state.orders
      .filter((o) => (allTenants || o.restaurant_id === restId) && (!statusFilter || o.status === statusFilter))
      .map((o) => {
        const inv = state.invoices.find((i) => i.order_id === o.id);
        const items = state.orderItems.filter((oi) => oi.order_id === o.id);
        const subtotal = items.filter((i) => i.status !== 'cancelled').reduce((s, i) => s + i.quantity * i.unit_price, 0);
        return {
          ...o,
          restaurant_name: state.restaurants.find((r) => r.id === o.restaurant_id)?.name || '',
          branch_name: state.branches.find((b) => b.id === o.branch_id)?.name || '',
          table_name: state.tables.find((t) => t.id === o.table_id)?.name || null,
          captain_name: state.users.find((u) => u.id === o.captain_id)?.name || null,
          invoice_number: inv?.invoice_number || null,
          billed_total: inv?.grand_total || subtotal,
          items_subtotal: subtotal,
          payment_status: inv?.payment_status || null,
          items,
        };
      })
      .filter(
        (o) =>
          !search ||
          o.order_number.toLowerCase().includes(search) ||
          o.customer_name.toLowerCase().includes(search) ||
          (o.invoice_number || '').toLowerCase().includes(search)
      );
    return { orders } as T;
  }

  // ---------------- OWNER ADMIN ----------------
  if (pathname === '/api/admin/overview' && method === 'GET') {
    const rest = state.restaurants.find((r) => r.id === restId) || state.restaurants[0];
    return {
      restaurant: rest,
      branches: state.branches.filter((b) => b.restaurant_id === rest.id),
      employees: state.users
        .filter((u) => u.restaurant_id === rest.id)
        .map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          phone: u.phone,
          role: u.role,
          branch_name: state.branches.find((b) => b.id === u.branch_id)?.name || 'All',
          is_active: u.is_active,
        })),
      offers: [],
      customers: state.customers.filter((c) => c.restaurant_id === rest.id),
      expenses: state.expenses.filter((e) => e.restaurant_id === rest.id),
      reservations: state.reservations.filter((r) => r.restaurant_id === rest.id),
      auditLogs: state.auditLogs.filter((a) => a.restaurant_id === rest.id),
      backups: [{ filename: 'local_snapshot_latest.json', sizeBytes: JSON.stringify(state).length, createdAt: new Date().toISOString() }],
      syncStatus: {
        localServerStatus: 'online',
        sqliteMode: isSupabaseConfigured() ? 'SUPABASE + LOCAL' : 'BROWSER OFFLINE',
        cloudConfigured: isSupabaseConfigured(),
        cloudTarget: isSupabaseConfigured() ? 'Supabase Linked (Active)' : 'Offline-First Mode (Configure VITE_SUPABASE_URL to sync)',
        pendingCount: 0,
        syncedCount: state.orders.length + state.invoices.length,
        failedCount: 0,
        lastSyncedAt: state.lastSyncedAt,
      },
      dbInfo: {
        path: isSupabaseConfigured() ? 'Supabase + Local Browser Cache' : 'Local Offline Storage',
        sizeBytes: JSON.stringify(state).length,
        walMode: 'OFFLINE-FIRST',
      },
    } as T;
  }

  if (pathname === '/api/menu-items' && method === 'POST') {
    const item: MenuItem & { restaurant_id: string } = {
      id: nextId('item'),
      restaurant_id: restId,
      category_id: body.categoryId || state.categories[0]?.id || 'cat_mains',
      name: body.name,
      name_hi: body.name,
      name_mr: body.name,
      description: body.description || '',
      price: Number(body.price || 0),
      cost_price: Number(body.costPrice || 0),
      is_veg: body.isVeg ? 1 : 0,
      department: body.department || 'Main Kitchen',
      image_url: '',
      variants_json: '[]',
      addons_json: '[]',
      is_available: 1,
      prep_time_mins: 15,
      gst_rate: 5,
    };
    state.menuItems.push(item);
    saveState(state);
    return { item } as T;
  }

  const menuPatch = pathname.match(/^\/api\/menu-items\/([^/]+)$/);
  if (menuPatch && method === 'PATCH') {
    const item = state.menuItems.find((m) => m.id === menuPatch[1]);
    if (item) Object.assign(item, body);
    saveState(state);
    return { item } as T;
  }

  if (pathname === '/api/tables-admin' && method === 'POST') {
    const tbl: LocalTableRow = {
      id: nextId('tbl'),
      restaurant_id: restId,
      branch_id: branchId,
      code: String(body.code || 'T9').toUpperCase(),
      name: body.name || 'New Table',
      floor_zone: body.floorZone || 'Main Hall',
      capacity: Number(body.capacity || 4),
      status: 'available',
      captain_id: null,
      active_session_token: null,
      occupied_at: null,
    };
    state.tables.push(tbl);
    saveState(state);
    return { table: tbl } as T;
  }

  const qrGenMatch = pathname.match(/^\/api\/(tables-admin|tables)\/([^/]+)\/qr$/);
  if (qrGenMatch && method === 'GET') {
    const tbl = state.tables.find((t) => t.id === qrGenMatch[2]);
    if (!tbl) throw new Error('Table not found');
    const qrUrl = `${window.location.origin}/?qr=${encodeURIComponent(tbl.code)}${tbl.active_session_token ? `&session=${encodeURIComponent(tbl.active_session_token)}` : ''}`;
    const dataUrl = await QRCode.toDataURL(qrUrl, { width: 280, margin: 2 });
    return { tableCode: tbl.code, tableName: tbl.name, qrUrl, dataUrl } as T;
  }

  if (pathname === '/api/printers' && method === 'GET') {
    return { printers: state.printers.filter((p) => p.restaurant_id === restId) } as T;
  }

  if (pathname === '/api/printers' && method === 'POST') {
    const prt = {
      id: nextId('prt'),
      restaurant_id: restId,
      branch_id: branchId,
      name: body.name,
      department: body.department || 'Main Kitchen',
      role: body.role || 'kot',
      connection_type: body.connectionType || 'spooler',
      host: body.host || '192.168.1.205',
      port: Number(body.port || 9100),
      paper_width_mm: body.paperWidthMm || 80,
      status: 'online',
      last_error: '',
      is_active: 1,
    };
    state.printers.push(prt);
    saveState(state);
    return { printer: prt } as T;
  }

  if (/^\/api\/printers\/[^/]+\/test$/.test(pathname) && method === 'POST') {
    return { status: 'printed', plainText: '=== MYMENUOS TEST PRINT ===\nThermal Printer Ready\nPowered by ATH Innovations' } as T;
  }

  if (pathname === '/api/employees' && method === 'POST') {
    const u: LocalUser = {
      id: nextId('usr'),
      restaurant_id: restId,
      branch_id: branchId,
      name: body.name,
      email: body.email,
      phone: body.phone || '',
      role: body.role || 'captain',
      password: body.password || 'Demo@123',
      pin: body.pin || null,
      is_active: 1,
    };
    state.users.push(u);
    saveState(state);
    return { user: u } as T;
  }

  if (pathname === '/api/expenses' && method === 'POST') {
    state.expenses.unshift({
      id: nextId('exp'),
      restaurant_id: restId,
      branch_id: branchId,
      category: body.category || 'General',
      description: body.description || '',
      amount: Number(body.amount || 0),
      payment_mode: body.paymentMode || 'cash',
      expense_date: new Date().toISOString().slice(0, 10),
    });
    saveState(state);
    return { ok: true } as T;
  }

  if (pathname === '/api/reservations' && method === 'POST') {
    const tbl = state.tables.find((t) => t.id === body.tableId);
    state.reservations.unshift({
      id: nextId('res'),
      restaurant_id: restId,
      branch_id: branchId,
      table_id: body.tableId || null,
      table_code: tbl?.code || null,
      customer_name: body.customerName,
      customer_phone: body.customerPhone || '',
      party_size: Number(body.partySize || 4),
      reserved_for: body.reservedFor || '',
      status: 'confirmed',
    });
    if (tbl) tbl.status = 'reserved';
    saveState(state);
    return { ok: true } as T;
  }

  if (pathname === '/api/settings' && method === 'PATCH') {
    const rest = state.restaurants.find((r) => r.id === restId);
    if (rest) {
      if (body.name) rest.name = body.name;
      if (body.gstin !== undefined) rest.gstin = body.gstin;
      if (body.fssai !== undefined) rest.fssai = body.fssai;
      if (body.address !== undefined) rest.address = body.address;
      if (body.gstRate !== undefined) rest.gst_rate = Number(body.gstRate);
      if (body.serviceChargeRate !== undefined) rest.service_charge_rate = Number(body.serviceChargeRate);
      if (body.autoRound !== undefined) rest.auto_round = body.autoRound ? 1 : 0;
    }
    saveState(state);
    emitLocalEvent('restaurant:updated');
    return { ok: true } as T;
  }

  if (pathname === '/api/branches' && method === 'POST') {
    const br: Branch = {
      id: nextId('br'),
      restaurant_id: restId,
      name: body.name,
      code: body.code || 'BR-NEW',
      address: body.address || '',
      phone: body.phone || '',
      is_active: 1,
    };
    state.branches.push(br);
    saveState(state);
    emitLocalEvent('restaurant:updated');
    return { branch: br } as T;
  }

  if (pathname === '/api/backups' && method === 'POST') {
    saveState(state);
    return { backup: { filename: `mymenuos_snapshot_${Date.now()}.json` } } as T;
  }

  if (pathname === '/api/backups/verify' && method === 'POST') {
    return { message: 'Local snapshot integrity verified successfully.' } as T;
  }

  if (pathname === '/api/sync/run' && method === 'POST') {
    if (!isSupabaseConfigured()) {
      return {
        synced: 0,
        failed: 0,
        message: 'Running in offline-first mode. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to sync with Supabase.',
      } as T;
    }
    const res = await saveSupabaseSnapshot(state);
    if (res.ok) {
      state.lastSyncedAt = new Date().toISOString();
      saveState(state, false);
      return { synced: state.orders.length + state.invoices.length, failed: 0, message: 'Synchronized complete POS state with Supabase.' } as T;
    }
    return { synced: 0, failed: 1, message: `Supabase sync deferred (${res.error || 'offline'}). Local data remains safe.` } as T;
  }

  // ---------------- SUPER ADMIN ----------------
  if (pathname === '/api/super-admin/overview' && method === 'GET') {
    const tenants = state.restaurants.map((r) => ({
      ...r,
      branch_count: state.branches.filter((b) => b.restaurant_id === r.id).length,
      staff_count: state.users.filter((u) => u.restaurant_id === r.id).length,
      printer_count: state.printers.filter((p) => p.restaurant_id === r.id).length,
      order_count: state.orders.filter((o) => o.restaurant_id === r.id).length,
      saved_report_count: state.savedReports.filter((s) => s.restaurant_id === r.id).length,
      gmv_total: state.invoices.filter((i) => i.restaurant_id === r.id).reduce((s, i) => s + i.grand_total, 0),
    }));
    const mrr = tenants.filter((t) => t.status === 'active').reduce((s, t) => s + t.monthly_fee, 0);
    return {
      metrics: {
        totalTenants: tenants.length,
        activeTenants: tenants.filter((t) => t.status === 'active').length,
        trialTenants: tenants.filter((t) => t.status === 'trial').length,
        mrr,
        arr: mrr * 12,
        softwareVersion: 'MyMenuOS v2.5 (Supabase Ready)',
        uptimeSeconds: Math.floor(performance.now() / 1000),
        memoryMb: 64,
      },
      tenants,
      tickets: state.tickets,
    } as T;
  }

  if (pathname === '/api/super-admin/tenants' && method === 'POST') {
    const newRestId = nextId('rest');
    const newBrId = nextId('br');
    state.restaurants.push({
      id: newRestId,
      name: body.name,
      legal_name: body.legalName || body.name,
      gstin: body.gstin || '',
      fssai: body.fssai || '',
      phone: body.phone || '',
      email: body.ownerEmail || '',
      address: body.address || '',
      plan: body.plan || 'pro_yearly',
      status: 'active',
      trial_ends_at: null,
      subscription_expires_at: '2027-12-31',
      monthly_fee: Number(body.monthlyFee || 2499),
      features_json: '{}',
      gst_rate: 5,
      service_charge_rate: 0,
      auto_round: 1,
      currency: 'INR',
    });
    state.branches.push({
      id: newBrId,
      restaurant_id: newRestId,
      name: `${body.name} Main`,
      code: 'BR-01',
      address: body.address || '',
      phone: body.phone || '',
      is_active: 1,
    });
    state.users.push({
      id: nextId('usr'),
      restaurant_id: newRestId,
      branch_id: newBrId,
      name: body.ownerName || 'Owner',
      email: body.ownerEmail,
      phone: body.phone || '',
      role: 'owner',
      password: body.ownerPassword || 'Demo@123',
      pin: '1234',
      is_active: 1,
    });
    saveState(state);
    emitLocalEvent('restaurant:updated');
    return { ok: true, id: newRestId } as T;
  }

  const tenantDetailsMatch = pathname.match(/^\/api\/super-admin\/tenants\/([^/]+)\/details$/);
  if (tenantDetailsMatch && method === 'GET') {
    const tid = tenantDetailsMatch[1];
    const r = state.restaurants.find((t) => t.id === tid);
    if (!r) throw new Error('Restaurant not found');
    return {
      restaurant: {
        ...r,
        branch_count: state.branches.filter((b) => b.restaurant_id === tid).length,
        staff_count: state.users.filter((u) => u.restaurant_id === tid).length,
        printer_count: state.printers.filter((p) => p.restaurant_id === tid).length,
        gmv_total: state.invoices.filter((i) => i.restaurant_id === tid).reduce((s, i) => s + i.grand_total, 0),
      },
      branches: state.branches.filter((b) => b.restaurant_id === tid),
      users: state.users.filter((u) => u.restaurant_id === tid),
      menuItems: state.menuItems.filter((m) => m.restaurant_id === tid),
      tables: state.tables
        .filter((t) => t.restaurant_id === tid)
        .map((t) => ({ ...t, branch_name: state.branches.find((b) => b.id === t.branch_id)?.name || '' })),
      orders: state.orders
        .filter((o) => o.restaurant_id === tid)
        .map((o) => {
          const inv = state.invoices.find((i) => i.order_id === o.id);
          return {
            ...o,
            branch_name: state.branches.find((b) => b.id === o.branch_id)?.name || '',
            table_name: state.tables.find((t) => t.id === o.table_id)?.name || null,
            invoice_number: inv?.invoice_number || null,
            billed_total: inv?.grand_total || 0,
          };
        }),
      savedReports: state.savedReports.filter((s) => s.restaurant_id === tid),
    } as T;
  }

  const tenantPatch = pathname.match(/^\/api\/super-admin\/tenants\/([^/]+)$/);
  if (tenantPatch && method === 'PATCH') {
    const r = state.restaurants.find((t) => t.id === tenantPatch[1]);
    if (r) {
      if (body.name !== undefined) r.name = body.name;
      if (body.legalName !== undefined) r.legal_name = body.legalName;
      if (body.gstin !== undefined) r.gstin = body.gstin;
      if (body.fssai !== undefined) r.fssai = body.fssai;
      if (body.phone !== undefined) r.phone = body.phone;
      if (body.email !== undefined) r.email = body.email;
      if (body.address !== undefined) r.address = body.address;
      if (body.plan !== undefined) r.plan = body.plan;
      if (body.status !== undefined) r.status = body.status;
      if (body.monthlyFee !== undefined) r.monthly_fee = Number(body.monthlyFee);
      if (body.gstRate !== undefined) r.gst_rate = Number(body.gstRate);
      if (body.serviceChargeRate !== undefined) r.service_charge_rate = Number(body.serviceChargeRate);
      if (body.autoRound !== undefined) r.auto_round = body.autoRound ? 1 : 0;
    }
    saveState(state);
    emitLocalEvent('restaurant:updated');
    return { ok: true } as T;
  }

  const tenantBranchAdd = pathname.match(/^\/api\/super-admin\/tenants\/([^/]+)\/branches$/);
  if (tenantBranchAdd && method === 'POST') {
    state.branches.push({
      id: nextId('br'),
      restaurant_id: tenantBranchAdd[1],
      name: body.name,
      code: body.code || 'BR',
      address: body.address || '',
      phone: body.phone || '',
      is_active: 1,
    });
    saveState(state);
    return { ok: true } as T;
  }

  const saBranchPatch = pathname.match(/^\/api\/super-admin\/branches\/([^/]+)$/);
  if (saBranchPatch && method === 'PATCH') {
    const b = state.branches.find((x) => x.id === saBranchPatch[1]);
    if (b) {
      if (body.name !== undefined) b.name = body.name;
      if (body.code !== undefined) b.code = body.code;
      if (body.address !== undefined) b.address = body.address;
      if (body.phone !== undefined) b.phone = body.phone;
      if (body.isActive !== undefined) b.is_active = body.isActive ? 1 : 0;
    }
    saveState(state);
    return { ok: true } as T;
  }

  const saUserPatch = pathname.match(/^\/api\/super-admin\/users\/([^/]+)$/);
  if (saUserPatch && method === 'PATCH') {
    const u = state.users.find((x) => x.id === saUserPatch[1]);
    if (u) {
      if (body.name !== undefined) u.name = body.name;
      if (body.email !== undefined) u.email = body.email;
      if (body.phone !== undefined) u.phone = body.phone;
      if (body.role !== undefined) u.role = body.role;
      if (body.isActive !== undefined) u.is_active = body.isActive ? 1 : 0;
      if (body.newPassword) u.password = body.newPassword;
      if (body.newPin) u.pin = body.newPin;
    }
    saveState(state);
    return { ok: true } as T;
  }

  const saMenuPatch = pathname.match(/^\/api\/super-admin\/menu-items\/([^/]+)$/);
  if (saMenuPatch && method === 'PATCH') {
    const m = state.menuItems.find((x) => x.id === saMenuPatch[1]);
    if (m) {
      if (body.name !== undefined) m.name = body.name;
      if (body.price !== undefined) m.price = Number(body.price);
      if (body.costPrice !== undefined) m.cost_price = Number(body.costPrice);
      if (body.department !== undefined) m.department = body.department;
      if (body.isVeg !== undefined) m.is_veg = body.isVeg ? 1 : 0;
      if (body.isAvailable !== undefined) m.is_available = body.isAvailable ? 1 : 0;
    }
    saveState(state);
    return { ok: true } as T;
  }

  const saTblPatch = pathname.match(/^\/api\/super-admin\/tables\/([^/]+)$/);
  if (saTblPatch && method === 'PATCH') {
    const t = state.tables.find((x) => x.id === saTblPatch[1]);
    if (t) {
      if (body.code !== undefined) t.code = body.code;
      if (body.name !== undefined) t.name = body.name;
      if (body.floorZone !== undefined) t.floor_zone = body.floorZone;
      if (body.capacity !== undefined) t.capacity = Number(body.capacity);
      if (body.status !== undefined) t.status = body.status;
    }
    saveState(state);
    return { ok: true } as T;
  }

  const saOrdPatch = pathname.match(/^\/api\/super-admin\/orders\/([^/]+)$/);
  if (saOrdPatch && method === 'PATCH') {
    const o = state.orders.find((x) => x.id === saOrdPatch[1]);
    if (o) {
      if (body.customerName !== undefined) o.customer_name = body.customerName;
      if (body.customerPhone !== undefined) o.customer_phone = body.customerPhone;
      if (body.status !== undefined) o.status = body.status;
      if (body.notes !== undefined) o.notes = body.notes;
    }
    saveState(state);
    return { ok: true } as T;
  }

  const saTicketPatch = pathname.match(/^\/api\/super-admin\/tickets\/([^/]+)$/);
  if (saTicketPatch && method === 'PATCH') {
    const tk = state.tickets.find((x) => x.id === saTicketPatch[1]);
    if (tk && body.status) tk.status = body.status;
    saveState(state);
    return { ok: true } as T;
  }

  return { ok: true } as T;
}

function createOrAppendOrder(
  state: LocalState,
  input: {
    restaurantId: string;
    branchId: string;
    tableId: string | null;
    orderType: 'dine_in' | 'takeaway' | 'parcel';
    source: 'qr' | 'captain' | 'cashier';
    customerName: string;
    customerPhone: string;
    items: { menuItemId: string; quantity: number; variantName?: string; variantDelta?: number; addons?: { name: string; price: number }[]; instructions?: string }[];
    idempotencyKey?: string;
  }
) {
  if (input.idempotencyKey) {
    const dup = state.orders.find((o) => o.idempotency_key === input.idempotencyKey);
    if (dup) return { orderId: dup.id, orderNumber: dup.order_number, deduplicated: true };
  }

  let order = input.tableId ? state.orders.find((o) => o.table_id === input.tableId && o.status === 'active') : undefined;
  const tbl = input.tableId ? state.tables.find((t) => t.id === input.tableId) : undefined;

  if (!order) {
    state.seq += 1;
    order = {
      id: nextId('ord'),
      order_number: `ORD-${1000 + state.seq}`,
      restaurant_id: input.restaurantId,
      branch_id: input.branchId,
      table_id: input.tableId,
      captain_id: currentUser?.id || tbl?.captain_id || null,
      order_type: input.orderType,
      source: input.source,
      customer_name: input.customerName || 'Guest',
      customer_phone: input.customerPhone || '',
      status: 'active',
      notes: '',
      idempotency_key: input.idempotencyKey || null,
      created_at: new Date().toISOString(),
    };
    state.orders.unshift(order);
  }

  if (tbl) {
    tbl.status = 'preparing';
    if (!tbl.active_session_token) tbl.active_session_token = `SES-${tbl.code}-LIVE`;
    if (!tbl.occupied_at) tbl.occupied_at = new Date().toISOString();
  }

  const byDept = new Map<string, typeof input.items>();
  for (const line of input.items) {
    const mi = state.menuItems.find((m) => m.id === line.menuItemId);
    if (!mi) continue;
    const list = byDept.get(mi.department) || [];
    list.push(line);
    byDept.set(mi.department, list);
  }

  const createdKots: { kotId: string; kotNumber: string; department: string }[] = [];
  for (const [dept, lines] of byDept.entries()) {
    state.seq += 1;
    const kotId = nextId('kot');
    const kotNum = `KOT-${state.seq}`;
    createdKots.push({ kotId, kotNumber: kotNum, department: dept });
    state.kots.unshift({
      id: kotId,
      kot_number: kotNum,
      order_id: order.id,
      order_number: order.order_number,
      order_type: order.order_type,
      table_id: order.table_id,
      table_code: tbl?.code || null,
      table_name: tbl?.name || 'Takeaway',
      department: dept,
      kot_type: 'regular',
      source_label: input.source === 'qr' ? `QR (${tbl?.code || 'Guest'})` : `${currentUser?.name || 'Staff'}`,
      status: 'received',
      created_at: new Date().toISOString(),
      restaurant_id: input.restaurantId,
      branch_id: input.branchId,
    });

    const ticketLines: string[] = [];
    for (const line of lines) {
      const mi = state.menuItems.find((m) => m.id === line.menuItemId)!;
      const addons = line.addons || [];
      const addonsTotal = addons.reduce((s, a) => s + Number(a.price || 0), 0);
      const unitPrice = mi.price + Number(line.variantDelta || 0);
      state.orderItems.push({
        id: nextId('oi'),
        order_id: order.id,
        kot_id: kotId,
        menu_item_id: mi.id,
        item_name: mi.name,
        department: dept,
        quantity: Number(line.quantity || 1),
        unit_price: unitPrice,
        variant_name: line.variantName || '',
        addons_json: JSON.stringify(addons),
        addons_total: addonsTotal,
        instructions: line.instructions || '',
        status: 'received',
        cancel_reason: '',
        cancelled_by: null,
        created_at: new Date().toISOString(),
      });
      ticketLines.push(`${line.quantity}x ${mi.name}${line.instructions ? ` (${line.instructions})` : ''}`);

      // Deduct recipes
      state.recipes
        .filter((r) => r.menu_item_id === mi.id)
        .forEach((rec) => {
          const ing = state.ingredients.find((i) => i.id === rec.ingredient_id);
          if (ing) {
            const delta = Number((rec.qty_per_serving * line.quantity).toFixed(3));
            ing.current_stock = Number(Math.max(0, ing.current_stock - delta).toFixed(3));
          }
        });
    }

    state.printJobs.unshift({
      id: nextId('pj'),
      restaurant_id: input.restaurantId,
      branch_id: input.branchId,
      printer_id: null,
      printer_name: `${dept} Printer`,
      department: dept,
      connection_type: 'spooler',
      job_type: 'kot',
      reference_id: kotId,
      reference_number: kotNum,
      paper_width_mm: 80,
      plain_text: `${kotNum} | ${tbl?.name || 'Takeaway'}\n${ticketLines.join('\n')}`,
      escpos_base64: '',
      status: 'printed',
      attempts: 1,
      last_error: '',
      created_at: new Date().toISOString(),
      printed_at: new Date().toISOString(),
    });
  }

  saveState(state);
  emitLocalEvent('tables:updated');
  emitLocalEvent('kds:updated');
  if (tbl) emitLocalEvent('table:updated');
  return { orderId: order.id, orderNumber: order.order_number, kots: createdKots };
}
