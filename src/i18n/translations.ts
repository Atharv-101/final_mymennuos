import type { LangCode, TableStatus } from '../types/index.ts';

export const TRANSLATIONS: Record<LangCode, Record<string, string>> = {
  en: {
    brand: 'MyMenuOS',
    byVendor: 'by ATH Innovations',
    cashierPos: 'Cashier POS',
    captainPanel: 'Captain Floor',
    kitchenKds: 'Kitchen KDS',
    inventory: 'Inventory',
    reports: 'Reports & P&L',
    ownerAdmin: 'Owner & Admin',
    superAdmin: 'Super Admin',
    customerQr: 'QR Ordering',
    signOut: 'Sign Out',
    available: 'Available',
    occupied: 'Occupied',
    preparing: 'Preparing',
    ready: 'Food Ready',
    bill_requested: 'Bill Requested',
    reserved: 'Reserved',
    placeOrder: 'Place Order',
    callCaptain: 'Call Captain',
    requestBill: 'Request Bill',
    runningBill: 'Running Bill',
    addToCart: 'Add',
    vegOnly: 'Veg Only',
    allItems: 'All Items',
    sendKot: 'Send to Kitchen (Auto KOT)',
    settleBill: 'Settle & Print Invoice',
    openTable: 'Activate Table Session',
    localServer: 'Local Server',
    cloudSync: 'Cloud Sync',
    printers: 'Printers',
    offlineMode: 'Offline Local Mode',
    onlineMode: 'Online',
    received: 'Received',
    served: 'Served',
  },
  hi: {
    brand: 'MyMenuOS',
    byVendor: 'ATH Innovations द्वारा',
    cashierPos: 'कैशियर POS',
    captainPanel: 'कैप्टन पैनल',
    kitchenKds: 'किचन KDS',
    inventory: 'इन्वेंटरी',
    reports: 'रिपोर्ट्स व लाभ-हानि',
    ownerAdmin: 'ओनर व एडमिन',
    superAdmin: 'सुपर एडमिन',
    customerQr: 'QR ऑर्डरिंग',
    signOut: 'लॉग आउट',
    available: 'उपलब्ध',
    occupied: 'व्यस्त',
    preparing: 'बन रहा है',
    ready: 'तैयार है',
    bill_requested: 'बिल मांगा गया',
    reserved: 'आरक्षित',
    placeOrder: 'ऑर्डर दें',
    callCaptain: 'कैप्टन बुलाएं',
    requestBill: 'बिल मंगवाएं',
    runningBill: 'चालू बिल',
    addToCart: 'जोड़ें',
    vegOnly: 'केवल शाकाहारी',
    allItems: 'सभी व्यंजन',
    sendKot: 'किचन भेजें (ऑटो KOT)',
    settleBill: 'बिल जमा करें व प्रिंट',
    openTable: 'टेबल सत्र शुरू करें',
    localServer: 'लोकल सर्वर',
    cloudSync: 'क्लाउड सिंक',
    printers: 'प्रिंटर',
    offlineMode: 'ऑफ़लाइन लोकल मोड',
    onlineMode: 'ऑनलाइन',
    received: 'प्राप्त',
    served: 'परोसा गया',
  },
  mr: {
    brand: 'MyMenuOS',
    byVendor: 'ATH Innovations तर्फे',
    cashierPos: 'कॅशियर POS',
    captainPanel: 'कॅप्टन पॅनेल',
    kitchenKds: 'किचन KDS',
    inventory: 'इन्व्हेंटरी',
    reports: 'अहवाल व नफा-तोटा',
    ownerAdmin: 'ओनर व अ‍ॅडमिन',
    superAdmin: 'सुपर अ‍ॅडमिन',
    customerQr: 'QR ऑर्डरिंग',
    signOut: 'लॉग आउट',
    available: 'उपलब्ध',
    occupied: 'व्यस्त',
    preparing: 'तयार होत आहे',
    ready: 'जेवण तयार',
    bill_requested: 'बिल मागितले',
    reserved: 'राखीव',
    placeOrder: 'ऑर्डर करा',
    callCaptain: 'कॅप्टन बोलवा',
    requestBill: 'बिल मागवा',
    runningBill: 'चालू बिल',
    addToCart: 'जोडा',
    vegOnly: 'फक्त शाकाहारी',
    allItems: 'सर्व पदार्थ',
    sendKot: 'किचनला पाठवा (ऑटो KOT)',
    settleBill: 'बिल भरा व प्रिंट करा',
    openTable: 'टेबल सुरू करा',
    localServer: 'लोकल सर्व्हर',
    cloudSync: 'क्लाउड सिंक',
    printers: 'प्रिंटर',
    offlineMode: 'ऑफलाइन लोकल मोड',
    onlineMode: 'ऑनलाइन',
    received: 'प्राप्त',
    served: 'वाढले',
  },
};

export function t(lang: LangCode, key: string): string {
  return TRANSLATIONS[lang]?.[key] || TRANSLATIONS.en[key] || key;
}

export function formatINR(amount: number): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: num % 1 === 0 ? 0 : 2,
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
  }).format(num);
}

export function getTableStatusMeta(status: TableStatus, lang: LangCode) {
  switch (status) {
    case 'available':
      return {
        label: t(lang, 'available'),
        dot: 'bg-emerald-500',
        surface: 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70',
        text: 'text-emerald-800 dark:text-emerald-300',
      };
    case 'occupied':
      return {
        label: t(lang, 'occupied'),
        dot: 'bg-rose-500',
        surface: 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/70',
        text: 'text-rose-800 dark:text-rose-300',
      };
    case 'preparing':
      return {
        label: t(lang, 'preparing'),
        dot: 'bg-amber-500',
        surface: 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/70',
        text: 'text-amber-800 dark:text-amber-300',
      };
    case 'ready':
      return {
        label: t(lang, 'ready'),
        dot: 'bg-blue-500',
        surface: 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/70',
        text: 'text-blue-800 dark:text-blue-300',
      };
    case 'bill_requested':
      return {
        label: t(lang, 'bill_requested'),
        dot: 'bg-purple-500',
        surface: 'bg-purple-50/70 dark:bg-purple-950/30 border-purple-200 dark:border-purple-800/70',
        text: 'text-purple-800 dark:text-purple-300',
      };
    case 'reserved':
      return {
        label: t(lang, 'reserved'),
        dot: 'bg-slate-400',
        surface: 'bg-slate-100/80 dark:bg-slate-800/50 border-slate-300 dark:border-slate-700',
        text: 'text-slate-700 dark:text-slate-300',
      };
  }
}
