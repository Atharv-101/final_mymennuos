import crypto from 'crypto';
import { db } from './database.ts';
import { hashSecret } from '../auth/auth.ts';

export const DISH_IMAGES = {
  paneerTikka: '/src/assets/images/dish_paneer_tikka_1796451371636.jpg',
  butterChicken: '/src/assets/images/dish_butter_chicken_1796451373407.jpg',
  biryani: '/src/assets/images/dish_hyderabadi_biryani_1796451374169.jpg',
  masalaDosa: '/src/assets/images/dish_masala_dosa_1796451373818.jpg',
  coldBrew: '/src/assets/images/dish_cold_brew_1796451374483.jpg',
  gulabJamun: '/src/assets/images/dish_gulab_jamun_1796451376096.jpg',
};

function ensureInitialSavedReports(): void {
  const count = (db.prepare(`SELECT COUNT(*) as c FROM saved_reports`).get() as { c: number }).c;
  if (count > 0) return;
  const rest = db.prepare(`SELECT id FROM restaurants WHERE id = 'rest_spiceroute'`).get() as { id: string } | undefined;
  if (!rest) return;
  const today = new Date().toISOString().slice(0, 10);
  const from30 = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const invTotals = db
    .prepare(
      `SELECT COUNT(*) as cnt, COALESCE(SUM(grand_total), 0) as gross, COALESCE(SUM(cgst_amount + sgst_amount), 0) as gst, COALESCE(SUM(discount_amount), 0) as disc
       FROM invoices WHERE restaurant_id = 'rest_spiceroute'`
    )
    .get() as { cnt: number; gross: number; gst: number; disc: number };
  const summary = {
    grossSales: Number(invTotals.gross.toFixed(2)),
    netSales: Number(invTotals.gross.toFixed(2)),
    invoiceCount: invTotals.cnt,
    avgOrderValue: invTotals.cnt > 0 ? Number((invTotals.gross / invTotals.cnt).toFixed(2)) : 0,
    totalDiscounts: Number(invTotals.disc.toFixed(2)),
    totalRefunds: 0,
    totalGst: Number(invTotals.gst.toFixed(2)),
    netProfit: Number((invTotals.gross * 0.45).toFixed(2)),
  };
  db.prepare(
    `INSERT INTO saved_reports (id, restaurant_id, branch_id, title, report_type, date_from, date_to, all_branches, summary_json, payload_json, created_by, created_by_name)
     VALUES (?, 'rest_spiceroute', 'br_pune_kp', ?, 'comprehensive', ?, ?, 1, ?, ?, 'usr_owner', 'Rajesh Deshmukh')`
  ).run(
    'rep_seed_monthly',
    `Monthly Sales & GST Archive (${from30} to ${today})`,
    from30,
    today,
    JSON.stringify(summary),
    JSON.stringify({ range: { from: from30, to: today }, summary })
  );
}

export function seedDatabase(): void {
  const existing = db.prepare(`SELECT COUNT(*) as c FROM restaurants`).get() as { c: number };
  if (existing.c > 0) {
    ensureInitialSavedReports();
    return;
  }

  const restId = 'rest_spiceroute';
  const restId2 = 'rest_deccan_cafe';
  const branchMain = 'br_pune_kp';
  const branchBaner = 'br_pune_baner';
  const branchCafe = 'br_deccan_fc';

  const tx = db.transaction(() => {
    // 1. Restaurants (Multi-tenant SaaS)
    db.prepare(
      `INSERT INTO restaurants (id, name, legal_name, gstin, fssai, phone, email, address, plan, status, trial_ends_at, subscription_expires_at, monthly_fee, gst_rate, service_charge_rate, auto_round)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      restId,
      'Spice Route Kitchen',
      'Spice Route Hospitality Pvt. Ltd.',
      '27AABCS1429B1Z5',
      '11523036000482',
      '+91 20 2615 4820',
      'ops@spiceroutekitchen.in',
      'Lane 7, Koregaon Park, Pune, Maharashtra 411001',
      'pro_yearly',
      'active',
      null,
      '2027-12-31',
      2999,
      5.0,
      0.0,
      1
    );

    db.prepare(
      `INSERT INTO restaurants (id, name, legal_name, gstin, fssai, phone, email, address, plan, status, trial_ends_at, subscription_expires_at, monthly_fee, gst_rate, service_charge_rate, auto_round)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      restId2,
      'Deccan Filter House',
      'Deccan Artisanal Foods LLP',
      '27AABCD8812F1Z9',
      '11524019001105',
      '+91 20 2565 9012',
      'hello@deccanfilter.in',
      'FC Road, Shivajinagar, Pune, Maharashtra 411004',
      'starter_monthly',
      'trial',
      '2026-12-20',
      '2026-12-20',
      1499,
      5.0,
      0.0,
      1
    );

    // 2. Branches
    db.prepare(`INSERT INTO branches (id, restaurant_id, name, code, address, phone) VALUES (?, ?, ?, ?, ?, ?)`).run(
      branchMain, restId, 'Koregaon Park Flagship', 'KP-01', 'Lane 7, Koregaon Park, Pune', '+91 20 2615 4820'
    );
    db.prepare(`INSERT INTO branches (id, restaurant_id, name, code, address, phone) VALUES (?, ?, ?, ?, ?, ?)`).run(
      branchBaner, restId, 'Baner High Street', 'BN-02', 'Balewadi High Street, Baner, Pune', '+91 20 2729 1140'
    );
    db.prepare(`INSERT INTO branches (id, restaurant_id, name, code, address, phone) VALUES (?, ?, ?, ?, ?, ?)`).run(
      branchCafe, restId2, 'FC Road Flagship', 'FC-01', 'Fergusson College Road, Pune', '+91 20 2565 9012'
    );

    // 3. Staff Users (All passwords hashed via scrypt; manager PIN = 1234)
    const demoPass = hashSecret('Demo@123');
    const managerPinHash = hashSecret('1234');

    const insertUser = db.prepare(
      `INSERT INTO users (id, restaurant_id, branch_id, name, email, phone, role, password_hash, pin_hash, permissions_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    insertUser.run('usr_super', null, null, 'Atharv Gangarde', 'superadmin@athinnovations.in', '+91 98220 00001', 'super_admin', demoPass, managerPinHash, JSON.stringify({ all: true }));
    insertUser.run('usr_owner', restId, branchMain, 'Rajesh Deshmukh', 'owner@spiceroute.in', '+91 98220 11223', 'owner', demoPass, managerPinHash, JSON.stringify({ all: true, cancel_item: true, discount: true, refund: true }));
    insertUser.run('usr_manager', restId, branchMain, 'Snehal Kulkarni', 'manager@spiceroute.in', '+91 98220 11224', 'manager', demoPass, managerPinHash, JSON.stringify({ cancel_item: true, discount: true, refund: true, reports: true }));
    insertUser.run('usr_cashier', restId, branchMain, 'Priya Joshi', 'cashier@spiceroute.in', '+91 98220 11225', 'cashier', demoPass, null, JSON.stringify({ billing: true, shift: true, takeaway: true, discount_limit: 15 }));
    insertUser.run('usr_captain1', restId, branchMain, 'Rohan Patil', 'captain@spiceroute.in', '+91 98220 11226', 'captain', demoPass, null, JSON.stringify({ take_order: true, modify_order: true, transfer_table: true }));
    insertUser.run('usr_captain2', restId, branchMain, 'Vikram Shinde', 'vikram@spiceroute.in', '+91 98220 11227', 'captain', demoPass, null, JSON.stringify({ take_order: true, modify_order: true, transfer_table: true }));
    insertUser.run('usr_kitchen', restId, branchMain, 'Chef Mahesh Nair', 'kitchen@spiceroute.in', '+91 98220 11228', 'kitchen', demoPass, null, JSON.stringify({ kds: true, kot_print: true }));

    // 4. Dining Tables (12 tables in Main Branch across 3 zones)
    const insertTable = db.prepare(
      `INSERT INTO dining_tables (id, restaurant_id, branch_id, code, name, floor_zone, capacity, status, captain_id, active_session_token, occupied_at, pos_x, pos_y)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const nowMinus = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();

    insertTable.run('tbl_t1', restId, branchMain, 'T1', 'Table 01', 'Main Hall', 4, 'preparing', 'usr_captain1', 'SES-T1-LIVE', nowMinus(28), 0, 0);
    insertTable.run('tbl_t2', restId, branchMain, 'T2', 'Table 02', 'Main Hall', 4, 'ready', 'usr_captain1', 'SES-T2-LIVE', nowMinus(42), 1, 0);
    insertTable.run('tbl_t3', restId, branchMain, 'T3', 'Table 03', 'Main Hall', 2, 'available', null, null, null, 2, 0);
    insertTable.run('tbl_t4', restId, branchMain, 'T4', 'Table 04', 'Main Hall', 6, 'bill_requested', 'usr_captain2', 'SES-T4-LIVE', nowMinus(64), 3, 0);
    insertTable.run('tbl_t5', restId, branchMain, 'T5', 'Table 05', 'Main Hall', 4, 'available', null, null, null, 0, 1);
    insertTable.run('tbl_t6', restId, branchMain, 'T6', 'Table 06', 'Main Hall', 4, 'occupied', 'usr_captain2', 'SES-T6-LIVE', nowMinus(12), 1, 1);
    insertTable.run('tbl_g1', restId, branchMain, 'G1', 'Garden 01', 'Garden Terrace', 4, 'available', null, null, null, 2, 1);
    insertTable.run('tbl_g2', restId, branchMain, 'G2', 'Garden 02', 'Garden Terrace', 6, 'reserved', null, null, null, 3, 1);
    insertTable.run('tbl_g3', restId, branchMain, 'G3', 'Garden 03', 'Garden Terrace', 4, 'available', null, null, null, 0, 2);
    insertTable.run('tbl_p1', restId, branchMain, 'P1', 'Lounge 01', 'Private Lounge', 8, 'available', null, null, null, 1, 2);
    insertTable.run('tbl_p2', restId, branchMain, 'P2', 'Lounge 02', 'Private Lounge', 10, 'reserved', null, null, null, 2, 2);
    insertTable.run('tbl_b1', restId, branchMain, 'B1', 'Counter 01', 'Main Hall', 2, 'available', null, null, null, 3, 2);

    // 5. Categories (English, Hindi, Marathi)
    const insertCat = db.prepare(
      `INSERT INTO categories (id, restaurant_id, name, name_hi, name_mr, department, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    insertCat.run('cat_starters', restId, 'Tandoor & Starters', 'तंदूर और स्टार्टर्स', 'तंदूर आणि स्टार्टर्स', 'Tandoor', 1);
    insertCat.run('cat_mains', restId, 'Signature Curries', 'स्पेशल करी', 'खास भाज्या व करी', 'Main Kitchen', 2);
    insertCat.run('cat_biryani', restId, 'Biryani & Rice', 'बिरयानी और चावल', 'बिर्याणी आणि भात', 'Main Kitchen', 3);
    insertCat.run('cat_south', restId, 'South Indian Tiffin', 'साउथ इंडियन', 'दक्षिण भारतीय', 'Main Kitchen', 4);
    insertCat.run('cat_breads', restId, 'Artisan Breads', 'रोटी और नान', 'रोटी आणि नान', 'Tandoor', 5);
    insertCat.run('cat_beverages', restId, 'Coffee & Coolers', 'कॉफी और पेय', 'कॉफी आणि पेये', 'Beverages Bar', 6);
    insertCat.run('cat_desserts', restId, 'Indian Desserts', 'मिठाई', 'गोड पदार्थ', 'Main Kitchen', 7);

    // 6. Menu Items (with Variants, Add-ons & authentic Dish Photos)
    const insertItem = db.prepare(
      `INSERT INTO menu_items (id, restaurant_id, category_id, name, name_hi, name_mr, description, price, cost_price, is_veg, department, image_url, variants_json, addons_json, is_available, prep_time_mins, gst_rate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    insertItem.run(
      'item_paneer_tikka', restId, 'cat_starters',
      'Smoked Angara Paneer Tikka', 'स्मोक्ड अंगारा पनीर टिक्का', 'स्मोक्ड अंगारा पनीर टिक्का',
      'Charcoal-roasted cottage cheese marinated in hung curd, Kashmiri chilli, and roasted ajwain, served with mint chutney.',
      340, 112, 1, 'Tandoor', DISH_IMAGES.paneerTikka,
      JSON.stringify([{ name: 'Regular (6 pcs)', priceDelta: 0 }, { name: 'Jumbo Platter (10 pcs)', priceDelta: 180 }]),
      JSON.stringify([{ name: 'Extra Mint Chutney', price: 30 }, { name: 'Roasted Garlic Dip', price: 45 }]),
      1, 16, 5
    );

    insertItem.run(
      'item_murgh_malai', restId, 'cat_starters',
      'Murgh Malai Kebab', 'मुर्ग मलाई कबाब', 'मुर्ग मलाई कबाब',
      'Tender chicken supremes steeped in cream cheese, cardamom, and white pepper, blistered in clay tandoor.',
      390, 145, 0, 'Tandoor', '',
      JSON.stringify([{ name: 'Regular (6 pcs)', priceDelta: 0 }, { name: 'Large (10 pcs)', priceDelta: 210 }]),
      JSON.stringify([{ name: 'Extra Cheese Glaze', price: 60 }]),
      1, 18, 5
    );

    insertItem.run(
      'item_crispy_corn', restId, 'cat_starters',
      'Spiced Crispy Lotus & Corn', 'क्रिस्पी कॉर्न', 'कुरकुरीत कॉर्न',
      'Wok-tossed sweet corn kernels and lotus stem finished with cracked Tellicherry pepper and curry leaves.',
      260, 74, 1, 'Main Kitchen', '',
      JSON.stringify([]),
      JSON.stringify([{ name: 'Extra Schezwan Dip', price: 35 }]),
      1, 12, 5
    );

    insertItem.run(
      'item_butter_chicken', restId, 'cat_mains',
      'Old Delhi Butter Chicken', 'बटर चिकन', 'बटर चिकन',
      'Tandoor-charred chicken simmered in a velvety heirloom tomato, cultured butter, and roasted kasuri methi makhani gravy.',
      440, 165, 0, 'Main Kitchen', DISH_IMAGES.butterChicken,
      JSON.stringify([{ name: 'Half Portion', priceDelta: -140 }, { name: 'Full Handi', priceDelta: 0 }]),
      JSON.stringify([{ name: 'Extra Butter Dollop', price: 40 }, { name: 'Side Laccha Onion', price: 30 }]),
      1, 20, 5
    );

    insertItem.run(
      'item_paneer_lababdar', restId, 'cat_mains',
      'Shahi Paneer Lababdar', 'शाही पनीर लबाबदार', 'शाही पनीर लबाबदार',
      'Soft malai paneer cubes folded into a rich cashew-tomato reduction with grated paneer and roasted cumin.',
      380, 125, 1, 'Main Kitchen', '',
      JSON.stringify([{ name: 'Regular', priceDelta: 0 }, { name: 'Jain (No Onion/Garlic)', priceDelta: 0 }]),
      JSON.stringify([{ name: 'Extra Paneer Cubes', price: 80 }]),
      1, 18, 5
    );

    insertItem.run(
      'item_dal_makhani', restId, 'cat_mains',
      '24-Hour Slow Dal Makhani', 'दाल मखनी', 'दाल मखनी',
      'Whole black urad lentils slow-simmered overnight over charcoal embers with white butter and fresh cream.',
      310, 82, 1, 'Main Kitchen', '',
      JSON.stringify([]),
      JSON.stringify([{ name: 'Desi Ghee Tadka', price: 50 }]),
      1, 14, 5
    );

    insertItem.run(
      'item_hyd_biryani', restId, 'cat_biryani',
      'Hyderabadi Dum Chicken Biryani', 'हैदराबादी दम चिकन बिरयानी', 'हैदराबादी दम चिकन बिर्याणी',
      'Long-grain aged basmati rice layered with saffron milk, crispy birista onions, and spiced bone-in chicken sealed in clay matka.',
      420, 152, 0, 'Main Kitchen', DISH_IMAGES.biryani,
      JSON.stringify([{ name: 'Single Matka', priceDelta: 0 }, { name: 'Family Handi (Serves 3)', priceDelta: 560 }]),
      JSON.stringify([{ name: 'Extra Burhani Raita', price: 45 }, { name: 'Mirchi Ka Salan', price: 60 }, { name: 'Boiled Egg', price: 35 }]),
      1, 22, 5
    );

    insertItem.run(
      'item_subz_biryani', restId, 'cat_biryani',
      'Awadhi Subz Dum Biryani', 'अवधी वेज दम बिरयानी', 'अवधी व्हेज दम बिर्याणी',
      'Fragrant basmati rice steamed with seasonal root vegetables, paneer, rose water, and roasted cashews.',
      340, 108, 1, 'Main Kitchen', DISH_IMAGES.biryani,
      JSON.stringify([{ name: 'Single Matka', priceDelta: 0 }, { name: 'Family Handi', priceDelta: 440 }]),
      JSON.stringify([{ name: 'Extra Boondi Raita', price: 40 }]),
      1, 20, 5
    );

    insertItem.run(
      'item_masala_dosa', restId, 'cat_south',
      'Mysore Ghee Roast Masala Dosa', 'मैसूर घी मसाला डोसा', 'म्हैसूर तूप मसाला डोसा',
      'Crisp fermented crepe roasted in pure A2 cow ghee with red garlic podi, spiced potato bhaji, drumstick sambar & chutneys.',
      210, 58, 1, 'Main Kitchen', DISH_IMAGES.masalaDosa,
      JSON.stringify([{ name: 'Regular Ghee', priceDelta: 0 }, { name: 'Cheese Burst', priceDelta: 65 }]),
      JSON.stringify([{ name: 'Extra Ghee Podi', price: 35 }, { name: 'Extra Coconut Chutney', price: 25 }]),
      1, 12, 5
    );

    insertItem.run(
      'item_garlic_naan', restId, 'cat_breads',
      'Burnt Garlic Butter Naan', 'गार्लिक बटर नान', 'गार्लिक बटर नान',
      'Hand-stretched leavened flatbread baked in tandoor, brushed with roasted garlic and salted butter.',
      85, 22, 1, 'Tandoor', '',
      JSON.stringify([{ name: 'Whole Wheat Option', priceDelta: 10 }, { name: 'Classic Maida', priceDelta: 0 }]),
      JSON.stringify([]),
      1, 8, 5
    );

    insertItem.run(
      'item_tandoori_roti', restId, 'cat_breads',
      'Tandoori Wheat Roti', 'तंदूरी रोटी', 'तंदूरी रोटी',
      'Crisp whole-wheat flatbread cooked on hot clay walls.',
      45, 11, 1, 'Tandoor', '',
      JSON.stringify([{ name: 'Plain', priceDelta: 0 }, { name: 'Butter', priceDelta: 10 }]),
      JSON.stringify([]),
      1, 6, 5
    );

    insertItem.run(
      'item_cold_brew', restId, 'cat_beverages',
      'Malabar Spiced Cold Brew & Filter Coffee', 'मसाला कोल्ड ब्रू / फिल्टर कॉफी', 'मसाला कोल्ड ब्रू / फिल्टर कॉफी',
      'Chikmagalur single-estate Arabica slow-steeped for 18 hours with green cardamom or served hot in brass davara.',
      180, 42, 1, 'Beverages Bar', DISH_IMAGES.coldBrew,
      JSON.stringify([{ name: 'Iced Spiced Cold Brew', priceDelta: 0 }, { name: 'Hot Brass Filter Coffee', priceDelta: -40 }]),
      JSON.stringify([{ name: 'Oat Milk', price: 45 }, { name: 'Hazelnut Syrup', price: 35 }]),
      1, 5, 5
    );

    insertItem.run(
      'item_kokum_fizz', restId, 'cat_beverages',
      'Konkan Kokum & Mint Cooler', 'कोकम कूलर', 'कोकम सरबत',
      'Sun-dried Ratnagiri kokum extract muddled with fresh mint, roasted jeera, and sparkling soda.',
      140, 28, 1, 'Beverages Bar', '',
      JSON.stringify([]),
      JSON.stringify([]),
      1, 4, 5
    );

    insertItem.run(
      'item_gulab_jamun', restId, 'cat_desserts',
      'Saffron Pistachio Gulab Jamun', 'केसर पिस्ता गुलाब जामुन', 'केशर पिस्ता गुलाब जामून',
      'Warm khoya dumplings poached in cardamom-saffron rose syrup, finished with Iranian pistachio slivers.',
      175, 48, 1, 'Main Kitchen', DISH_IMAGES.gulabJamun,
      JSON.stringify([{ name: 'Warm Classic (2 pcs)', priceDelta: 0 }, { name: 'With Vanilla Bean Ice Cream', priceDelta: 65 }]),
      JSON.stringify([]),
      1, 6, 5
    );

    // 7. Suppliers & Ingredients & Recipes
    const insertSup = db.prepare(
      `INSERT INTO suppliers (id, restaurant_id, name, contact_person, phone, email, gstin, category, balance_payable) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertSup.run('sup_sahyadri', restId, 'Sahyadri Fresh Farms', 'Suresh Pawar', '+91 98231 44501', 'orders@sahyadrifarms.in', '27AAECS4412K1Z1', 'Dairy & Vegetables', 14800);
    insertSup.run('sup_deccan_meats', restId, 'Deccan Prime Poultry & Meats', 'Imran Shaikh', '+91 98231 77822', 'supply@deccanmeats.in', '27AABCD1190M1Z4', 'Poultry & Meats', 22400);
    insertSup.run('sup_malabar', restId, 'Malabar Spice & Grain Co.', 'Ananya Menon', '+91 98450 33219', 'sales@malabarspice.in', '27AABCM9901R1Z2', 'Spices, Rice & Coffee', 9600);

    const insertIng = db.prepare(
      `INSERT INTO ingredients (id, restaurant_id, branch_id, name, sku, unit, current_stock, min_stock, unit_cost, supplier_id, expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertIng.run('ing_paneer', restId, branchMain, 'Fresh Malai Paneer', 'ING-001', 'kg', 14.5, 6.0, 340, 'sup_sahyadri', '2026-12-08');
    insertIng.run('ing_chicken', restId, branchMain, 'Boneless Chicken Tikka Cut', 'ING-002', 'kg', 18.0, 8.0, 290, 'sup_deccan_meats', '2026-12-07');
    insertIng.run('ing_basmati', restId, branchMain, 'Aged Basmati Rice (1121)', 'ING-003', 'kg', 42.0, 15.0, 135, 'sup_malabar', '2027-06-30');
    insertIng.run('ing_butter', restId, branchMain, 'Cultured White Butter', 'ING-004', 'kg', 4.2, 5.0, 540, 'sup_sahyadri', '2026-12-18');
    insertIng.run('ing_tomato', restId, branchMain, 'Heirloom Puree Tomatoes', 'ING-005', 'kg', 24.0, 10.0, 48, 'sup_sahyadri', '2026-12-09');
    insertIng.run('ing_coffee', restId, branchMain, 'Chikmagalur Arabica Roast', 'ING-006', 'kg', 2.4, 3.0, 820, 'sup_malabar', '2027-03-15');
    insertIng.run('ing_ghee', restId, branchMain, 'Pure A2 Cow Ghee', 'ING-007', 'L', 7.5, 4.0, 680, 'sup_sahyadri', '2027-04-01');
    insertIng.run('ing_khoya', restId, branchMain, 'Fresh Buffalo Khoya', 'ING-008', 'kg', 3.1, 4.0, 420, 'sup_sahyadri', '2026-12-06');

    const insertRec = db.prepare(`INSERT INTO recipes (id, menu_item_id, ingredient_id, qty_per_serving) VALUES (?, ?, ?, ?)`);
    insertRec.run('rec_1', 'item_paneer_tikka', 'ing_paneer', 0.22);
    insertRec.run('rec_2', 'item_paneer_lababdar', 'ing_paneer', 0.20);
    insertRec.run('rec_3', 'item_paneer_lababdar', 'ing_tomato', 0.18);
    insertRec.run('rec_4', 'item_butter_chicken', 'ing_chicken', 0.24);
    insertRec.run('rec_5', 'item_butter_chicken', 'ing_butter', 0.06);
    insertRec.run('rec_6', 'item_butter_chicken', 'ing_tomato', 0.22);
    insertRec.run('rec_7', 'item_hyd_biryani', 'ing_chicken', 0.22);
    insertRec.run('rec_8', 'item_hyd_biryani', 'ing_basmati', 0.18);
    insertRec.run('rec_9', 'item_hyd_biryani', 'ing_ghee', 0.03);
    insertRec.run('rec_10', 'item_subz_biryani', 'ing_basmati', 0.18);
    insertRec.run('rec_11', 'item_masala_dosa', 'ing_ghee', 0.025);
    insertRec.run('rec_12', 'item_cold_brew', 'ing_coffee', 0.025);
    insertRec.run('rec_13', 'item_gulab_jamun', 'ing_khoya', 0.07);

    // 8. Printers (Department-mapped ESC/POS Thermal Printers)
    const insertPrinter = db.prepare(
      `INSERT INTO printers (id, restaurant_id, branch_id, name, department, role, connection_type, host, port, paper_width_mm, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertPrinter.run('prt_main_kot', restId, branchMain, 'Main Kitchen KOT (Epson TM-T82)', 'Main Kitchen', 'kot', 'spooler', '192.168.1.201', 9100, 80, 'ready');
    insertPrinter.run('prt_tandoor_kot', restId, branchMain, 'Tandoor Station KOT (58mm)', 'Tandoor', 'kot', 'spooler', '192.168.1.202', 9100, 58, 'ready');
    insertPrinter.run('prt_bar_kot', restId, branchMain, 'Beverages Bar KOT (58mm)', 'Beverages Bar', 'kot', 'spooler', '192.168.1.203', 9100, 58, 'ready');
    insertPrinter.run('prt_cashier_bill', restId, branchMain, 'Cashier Counter Bill Printer (80mm)', 'Billing Counter', 'bill', 'spooler', '192.168.1.210', 9100, 80, 'ready');

    // 9. Offers, Customers, Reservations, Expenses
    db.prepare(`INSERT INTO offers (id, restaurant_id, code, title, discount_type, discount_value, min_order_amount, valid_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'off_1', restId, 'SPICE10', '10% Off Above ₹1,000', 'percent', 10, 1000, '2027-03-31'
    );
    db.prepare(`INSERT INTO offers (id, restaurant_id, code, title, discount_type, discount_value, min_order_amount, valid_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'off_2', restId, 'FLAT150', 'Flat ₹150 Weekday Lunch', 'fixed', 150, 800, '2027-01-31'
    );

    db.prepare(`INSERT INTO customers (id, restaurant_id, name, phone, email, visits, total_spent, loyalty_points) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'cust_1', restId, 'Aditi Gokhale', '+91 98224 55102', 'aditi.g@gmail.com', 9, 16420, 820
    );
    db.prepare(`INSERT INTO customers (id, restaurant_id, name, phone, email, visits, total_spent, loyalty_points) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'cust_2', restId, 'Siddharth Malhotra', '+91 98229 88321', 'siddharth.m@outlook.com', 5, 9850, 490
    );
    db.prepare(`INSERT INTO customers (id, restaurant_id, name, phone, email, visits, total_spent, loyalty_points) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'cust_3', restId, 'Meera Deshpande', '+91 97650 12990', 'meera.d@yahoo.in', 14, 28940, 1440
    );

    db.prepare(`INSERT INTO reservations (id, restaurant_id, branch_id, table_id, customer_name, customer_phone, party_size, reserved_for, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'res_1', restId, branchMain, 'tbl_g2', 'Dr. Kulkarni Family', '+91 98221 90011', 6, '2026-12-05 20:00', 'confirmed', 'Anniversary dinner, window preferred'
    );
    db.prepare(`INSERT INTO reservations (id, restaurant_id, branch_id, table_id, customer_name, customer_phone, party_size, reserved_for, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'res_2', restId, branchMain, 'tbl_p2', 'Persistent Tech Team', '+91 98230 76540', 10, '2026-12-05 21:00', 'confirmed', 'Corporate dinner, Jain menu options needed'
    );

    db.prepare(`INSERT INTO expenses (id, restaurant_id, branch_id, category, description, amount, payment_mode, expense_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, date('now'), ?)`).run(
      'exp_1', restId, branchMain, 'Raw Materials', 'Morning fresh vegetables & herbs procurement', 4850, 'upi', 'usr_manager'
    );
    db.prepare(`INSERT INTO expenses (id, restaurant_id, branch_id, category, description, amount, payment_mode, expense_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, date('now', '-1 day'), ?)`).run(
      'exp_2', restId, branchMain, 'Utilities & Gas', 'Commercial LPG cylinder refill (4 cylinders)', 7400, 'bank_transfer', 'usr_owner'
    );
    db.prepare(`INSERT INTO expenses (id, restaurant_id, branch_id, category, description, amount, payment_mode, expense_date, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, date('now', '-2 day'), ?)`).run(
      'exp_3', restId, branchMain, 'Housekeeping', 'Kitchen exhaust deep cleaning & sanitizers', 3200, 'cash', 'usr_manager'
    );

    // 10. Open Cashier Shift
    db.prepare(
      `INSERT INTO cashier_shifts (id, restaurant_id, branch_id, cashier_id, opening_cash, cash_sales, upi_sales, card_sales, total_sales, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`
    ).run('shf_today', restId, branchMain, 'usr_cashier', 5000, 4120, 7890, 3640, 15650);

    // 11. Active Live Orders & KOTs (Tables T1, T2, T4, T6)
    db.prepare(
      `INSERT INTO orders (id, order_number, restaurant_id, branch_id, table_id, order_type, source, captain_id, customer_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'dine_in', 'qr', ?, ?, 'active', ?)`
    ).run('ord_live_1', 'ORD-261205-001', restId, branchMain, 'tbl_t1', 'usr_captain1', 'Table 01 Guest', nowMinus(26));

    db.prepare(
      `INSERT INTO kots (id, kot_number, order_id, restaurant_id, branch_id, table_id, department, kot_type, source_label, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Tandoor', 'regular', 'QR Menu (T1)', 'preparing', ?)`
    ).run('kot_live_1a', 'KOT-101', 'ord_live_1', restId, branchMain, 'tbl_t1', nowMinus(25));

    db.prepare(
      `INSERT INTO kots (id, kot_number, order_id, restaurant_id, branch_id, table_id, department, kot_type, source_label, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Main Kitchen', 'regular', 'QR Menu (T1)', 'received', ?)`
    ).run('kot_live_1b', 'KOT-102', 'ord_live_1', restId, branchMain, 'tbl_t1', nowMinus(11));

    db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('oi_1', 'ord_live_1', 'kot_live_1a', 'item_paneer_tikka', 'Smoked Angara Paneer Tikka', 'Tandoor', 2, 340, 'Regular (6 pcs)', 'Medium spicy, extra lemon', 'preparing');
    db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('oi_2', 'ord_live_1', 'kot_live_1b', 'item_butter_chicken', 'Old Delhi Butter Chicken', 'Main Kitchen', 1, 440, 'Full Handi', 'Less cream', 'received');
    db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('oi_3', 'ord_live_1', 'kot_live_1a', 'item_garlic_naan', 'Burnt Garlic Butter Naan', 'Tandoor', 3, 85, 'Classic Maida', 'Well done & crisp', 'preparing');

    // Table T2 (Food Ready)
    db.prepare(
      `INSERT INTO orders (id, order_number, restaurant_id, branch_id, table_id, order_type, source, captain_id, customer_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'dine_in', 'captain', ?, ?, 'active', ?)`
    ).run('ord_live_2', 'ORD-261205-002', restId, branchMain, 'tbl_t2', 'usr_captain1', 'Aditi Gokhale', nowMinus(38));

    db.prepare(
      `INSERT INTO kots (id, kot_number, order_id, restaurant_id, branch_id, table_id, department, kot_type, source_label, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Main Kitchen', 'regular', 'Capt. Rohan Patil', 'ready', ?)`
    ).run('kot_live_2', 'KOT-103', 'ord_live_2', restId, branchMain, 'tbl_t2', nowMinus(18));

    db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('oi_4', 'ord_live_2', 'kot_live_2', 'item_hyd_biryani', 'Hyderabadi Dum Chicken Biryani', 'Main Kitchen', 2, 420, 'Single Matka', 'Serve with extra salan', 'ready');
    db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('oi_5', 'ord_live_2', 'kot_live_2', 'item_cold_brew', 'Malabar Spiced Cold Brew & Filter Coffee', 'Beverages Bar', 2, 180, 'Iced Spiced Cold Brew', 'Less ice', 'served');

    // Table T4 (Bill Requested)
    db.prepare(
      `INSERT INTO orders (id, order_number, restaurant_id, branch_id, table_id, order_type, source, captain_id, customer_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'dine_in', 'captain', ?, ?, 'active', ?)`
    ).run('ord_live_4', 'ORD-261205-003', restId, branchMain, 'tbl_t4', 'usr_captain2', 'Siddharth Malhotra', nowMinus(60));

    db.prepare(
      `INSERT INTO kots (id, kot_number, order_id, restaurant_id, branch_id, table_id, department, kot_type, source_label, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Main Kitchen', 'regular', 'Capt. Vikram Shinde', 'served', ?)`
    ).run('kot_live_4', 'KOT-104', 'ord_live_4', restId, branchMain, 'tbl_t4', nowMinus(52));

    db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('oi_6', 'ord_live_4', 'kot_live_4', 'item_paneer_lababdar', 'Shahi Paneer Lababdar', 'Main Kitchen', 2, 380, 'Regular', '', 'served');
    db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('oi_7', 'ord_live_4', 'kot_live_4', 'item_dal_makhani', '24-Hour Slow Dal Makhani', 'Main Kitchen', 1, 310, '', '', 'served');
    db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('oi_8', 'ord_live_4', 'kot_live_4', 'item_garlic_naan', 'Burnt Garlic Butter Naan', 'Tandoor', 5, 85, 'Classic Maida', '', 'served');
    db.prepare(
      `INSERT INTO order_items (id, order_id, kot_id, menu_item_id, item_name, department, quantity, unit_price, variant_name, instructions, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('oi_9', 'ord_live_4', 'kot_live_4', 'item_gulab_jamun', 'Saffron Pistachio Gulab Jamun', 'Main Kitchen', 3, 175, 'Warm Classic (2 pcs)', '', 'served');

    // Service Request for T4
    db.prepare(
      `INSERT INTO service_requests (id, restaurant_id, branch_id, table_id, request_type, message, status)
       VALUES (?, ?, ?, ?, 'request_bill', 'Please bring the final GST bill to Table 04', 'pending')`
    ).run('sr_live_1', restId, branchMain, 'tbl_t4');

    // 12. Historical Settled Invoices (for rich Analytics & Reports right out of the box)
    const sampleHistory = [
      { id: 'inv_h1', num: 'INV-2612-001', daysAgo: 0, hourOffset: -4, table: 'tbl_t3', cap: 'usr_captain1', cust: 'Meera Deshpande', phone: '+91 97650 12990', sub: 1640, disc: 0, mode: 'upi', items: [{ name: 'Old Delhi Butter Chicken', qty: 2, price: 440, cat: 'Signature Curries' }, { name: 'Hyderabadi Dum Chicken Biryani', qty: 1, price: 420, cat: 'Biryani & Rice' }, { name: 'Burnt Garlic Butter Naan', qty: 4, price: 85, cat: 'Artisan Breads' }] },
      { id: 'inv_h2', num: 'INV-2612-002', daysAgo: 0, hourOffset: -3, table: 'tbl_t5', cap: 'usr_captain2', cust: 'Rohan Joshi', phone: '+91 98220 34111', sub: 1210, disc: 100, mode: 'card', items: [{ name: 'Smoked Angara Paneer Tikka', qty: 2, price: 340, cat: 'Tandoor & Starters' }, { name: '24-Hour Slow Dal Makhani', qty: 1, price: 310, cat: 'Signature Curries' }, { name: 'Mysore Ghee Roast Masala Dosa', qty: 1, price: 210, cat: 'South Indian Tiffin' }] },
      { id: 'inv_h3', num: 'INV-2612-003', daysAgo: 0, hourOffset: -2, table: 'tbl_g1', cap: 'usr_captain1', cust: 'Kavita Rao', phone: '+91 98224 77100', sub: 2280, disc: 0, mode: 'upi', items: [{ name: 'Hyderabadi Dum Chicken Biryani', qty: 3, price: 420, cat: 'Biryani & Rice' }, { name: 'Murgh Malai Kebab', qty: 2, price: 390, cat: 'Tandoor & Starters' }, { name: 'Malabar Spiced Cold Brew & Filter Coffee', qty: 2, price: 180, cat: 'Coffee & Coolers' }] },
      { id: 'inv_h4', num: 'INV-2612-004', daysAgo: 0, hourOffset: -1, table: 'tbl_b1', cap: 'usr_captain2', cust: 'Walk-in Guest', phone: '', sub: 965, disc: 0, mode: 'cash', items: [{ name: 'Shahi Paneer Lababdar', qty: 1, price: 380, cat: 'Signature Curries' }, { name: 'Awadhi Subz Dum Biryani', qty: 1, price: 340, cat: 'Biryani & Rice' }, { name: 'Saffron Pistachio Gulab Jamun', qty: 1, price: 175, cat: 'Indian Desserts' }] },
      { id: 'inv_h5', num: 'INV-2612-005', daysAgo: 1, hourOffset: -5, table: 'tbl_t1', cap: 'usr_captain1', cust: 'Aditi Gokhale', phone: '+91 98224 55102', sub: 3120, disc: 312, mode: 'card', items: [{ name: 'Old Delhi Butter Chicken', qty: 3, price: 440, cat: 'Signature Curries' }, { name: 'Smoked Angara Paneer Tikka', qty: 3, price: 340, cat: 'Tandoor & Starters' }, { name: 'Hyderabadi Dum Chicken Biryani', qty: 2, price: 420, cat: 'Biryani & Rice' }] },
      { id: 'inv_h6', num: 'INV-2612-006', daysAgo: 2, hourOffset: -4, table: 'tbl_p1', cap: 'usr_captain2', cust: 'Corporate Group', phone: '+91 98220 99002', sub: 5480, disc: 250, mode: 'upi', items: [{ name: 'Hyderabadi Dum Chicken Biryani', qty: 6, price: 420, cat: 'Biryani & Rice' }, { name: 'Old Delhi Butter Chicken', qty: 4, price: 440, cat: 'Signature Curries' }, { name: 'Malabar Spiced Cold Brew & Filter Coffee', qty: 6, price: 180, cat: 'Coffee & Coolers' }] },
      { id: 'inv_h7', num: 'INV-2612-007', daysAgo: 3, hourOffset: -3, table: 'tbl_t2', cap: 'usr_captain1', cust: 'Nikhil Patwardhan', phone: '+91 98225 66012', sub: 1890, disc: 0, mode: 'cash', items: [{ name: 'Mysore Ghee Roast Masala Dosa', qty: 4, price: 210, cat: 'South Indian Tiffin' }, { name: 'Smoked Angara Paneer Tikka', qty: 2, price: 340, cat: 'Tandoor & Starters' }, { name: 'Saffron Pistachio Gulab Jamun', qty: 2, price: 175, cat: 'Indian Desserts' }] },
    ];

    for (const h of sampleHistory) {
      const ordId = `ord_${h.id}`;
      const ts = new Date(Date.now() - h.daysAgo * 86_400_000 + h.hourOffset * 3_600_000).toISOString();
      const taxable = Math.max(0, h.sub - h.disc);
      const gst = Number((taxable * 0.05).toFixed(2));
      const cgst = Number((gst / 2).toFixed(2));
      const sgst = Number((gst - cgst).toFixed(2));
      const rawTotal = taxable + gst;
      const grand = Math.round(rawTotal);
      const roundOff = Number((grand - rawTotal).toFixed(2));

      db.prepare(
        `INSERT INTO orders (id, order_number, restaurant_id, branch_id, table_id, order_type, source, captain_id, customer_name, customer_phone, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'dine_in', 'captain', ?, ?, ?, 'billed', ?)`
      ).run(ordId, `ORD-${h.num}`, restId, branchMain, h.table, h.cap, h.cust, h.phone, ts);

      db.prepare(
        `INSERT INTO invoices (id, invoice_number, order_id, restaurant_id, branch_id, table_id, cashier_id, customer_name, customer_phone, subtotal, discount_type, discount_value, discount_amount, cgst_amount, sgst_amount, gst_rate, service_charge, round_off, grand_total, paid_amount, balance_due, payment_status, payment_breakdown_json, items_snapshot_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 5.0, 0, ?, ?, ?, 0, 'paid', ?, ?, ?)`
      ).run(
        h.id, h.num, ordId, restId, branchMain, h.table, 'usr_cashier', h.cust, h.phone,
        h.sub, h.disc > 0 ? 'fixed' : 'none', h.disc, h.disc, cgst, sgst, roundOff, grand, grand,
        JSON.stringify([{ method: h.mode, amount: grand }]),
        JSON.stringify(h.items),
        ts
      );
    }

    // 13. Support Tickets (Super Admin)
    db.prepare(
      `INSERT INTO support_tickets (id, restaurant_id, subject, priority, status, message) VALUES (?, ?, ?, ?, ?, ?)`
    ).run('tkt_1', restId, 'Configure 2nd Tandoor LAN thermal printer on 192.168.1.202', 'medium', 'in_progress', 'Need static IP reservation verified for Tandoor 58mm Epson unit.');
    db.prepare(
      `INSERT INTO support_tickets (id, restaurant_id, subject, priority, status, message) VALUES (?, ?, ?, ?, ?, ?)`
    ).run('tkt_2', restId2, 'Upgrade from Starter Trial to Pro Annual plan', 'high', 'open', 'Ready to onboard Baner branch next week and enable Inventory module.');

    // 14. Initial Audit Log
    db.prepare(
      `INSERT INTO audit_logs (id, restaurant_id, branch_id, user_id, user_name, action, entity_type, entity_id, details_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `aud_${crypto.randomUUID().slice(0, 10)}`,
      restId,
      branchMain,
      'usr_owner',
      'Rajesh Deshmukh',
      'SYSTEM_INITIALIZED',
      'branch',
      branchMain,
      JSON.stringify({ mode: 'offline_first_wal', printers: 4, tables: 12 })
    );
  });

  tx();
  ensureInitialSavedReports();
}
